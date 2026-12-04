import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

/**
 * GoDaddy, read only. A Personal Access Token (scope `domains.domain:read`) lists the account's domains
 * (Domains API v3, `GET /v3/domains/domain-names`, cursor paging by `links` rel=next). Only the fixed host api.godaddy.com,
 * GET only, `redirect: "error"`, the token is sealed and never sent back. Nothing is ever written to GoDaddy.
 *
 * Mailboxes: GoDaddy documents Business Email reads (`list_mailboxes`) only as MCP tools behind a customer OAuth, with no
 * REST endpoint for a PAT, so mailboxes are NOT read here (a domain is the item to link). Written from the documented shape and
 * tested against a mock only: a field that comes back named differently is left empty.
 */
export const GODADDY_PROVIDER = "godaddy";
export const GODADDY_BASE = "https://api.godaddy.com";
const PAGE = 200;

export class GoDaddyError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export type GoDaddySettings = {
  enabled: boolean;
  token: string | null;
  customerNumber: string;
  lastTest?: { ok: boolean; at: string; error?: string; domains?: number };
  lastSync?: { ok: boolean; at: string; error?: string; domains?: number; removed?: number };
};

export async function godaddySettings(): Promise<GoDaddySettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, GODADDY_PROVIDER));
  const c = (row?.config ?? {}) as Partial<GoDaddySettings>;
  let token: string | null = null;
  try {
    token = row?.secret ? unseal(row.secret) : null;
  } catch {
    token = null;
  }
  return { enabled: row?.enabled ?? false, token, customerNumber: c.customerNumber ?? "", lastTest: c.lastTest, lastSync: c.lastSync };
}

export async function saveGoDaddySettings(actorId: string | null, p: Partial<GoDaddySettings>) {
  const next = { ...(await godaddySettings()), ...p };
  const values = {
    enabled: next.enabled,
    config: { customerNumber: next.customerNumber, lastTest: next.lastTest, lastSync: next.lastSync },
    secret: next.token ? seal(next.token) : null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.integrations)
    .values({ provider: GODADDY_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
}

export const godaddyReady = (s: GoDaddySettings) => s.enabled && Boolean(s.token);

async function get<T>(s: GoDaddySettings, path: string): Promise<T> {
  // only a path of the Domains API on the fixed host: a `links` href can never send the token elsewhere
  if (!/^\/v[123]\/domains(\/|\?|$)/.test(path)) throw new GoDaddyError("godaddy_bad_path");
  let res: Response;
  try {
    res = await fetch(`${GODADDY_BASE}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${s.token}`, accept: "application/json", ...(s.customerNumber ? { "x-shopper-id": s.customerNumber } : {}) },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new GoDaddyError("godaddy_network");
  }
  if (res.status === 401 || res.status === 403) throw new GoDaddyError("godaddy_unauthorized");
  if (res.status === 429) throw new GoDaddyError("godaddy_rate_limited");
  if (!res.ok) throw new GoDaddyError(`godaddy_http_${res.status}`);
  return (await res.json()) as T;
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const day = (v: unknown): string | null => {
  const t = str(v);
  return t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString().slice(0, 10) : null;
};

export type GoDaddyDomain = { domain: string; status: string; expiresOn: string | null; autoRenew: boolean; createdOn: string | null };

export function mapDomain(r: unknown): GoDaddyDomain | null {
  const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
  const domain = str(o.domain ?? o.domainName).toLowerCase();
  if (!domain) return null;
  return {
    domain,
    status: str(o.status),
    expiresOn: day(o.expiresAt ?? o.expires),
    autoRenew: o.autoRenew === true || o.renewAuto === true,
    createdOn: day(o.createdAt ?? o.registeredAt),
  };
}

type DomainPage = { items?: unknown[]; links?: { rel?: string; href?: string }[] } | unknown[];

/** Every domain of the account (follows the next links; a plain array — the older shape — ends the loop) */
export async function listDomains(s: GoDaddySettings): Promise<GoDaddyDomain[]> {
  const out: GoDaddyDomain[] = [];
  let path: string | null = `/v3/domains/domain-names?pageSize=${PAGE}&lifecycleGroups=REGISTERED,PENDING,PENDING_TERMINAL`;
  for (let i = 0; i < 50 && path; i++) {
    const j: DomainPage = await get<DomainPage>(s, path);
    const items = Array.isArray(j) ? j : (j.items ?? []);
    for (const r of items) {
      const d = mapDomain(r);
      if (d) out.push(d);
    }
    const next: string | undefined = Array.isArray(j) ? undefined : j.links?.find((l) => l.rel === "next")?.href;
    path = next ? next.replace(/^https:\/\/api\.godaddy\.com/, "") : null;
  }
  return out;
}

export async function testGoDaddy(actorId: string | null) {
  const s = await godaddySettings();
  let r: NonNullable<GoDaddySettings["lastTest"]>;
  try {
    const list = await listDomains(s);
    r = { ok: true, at: new Date().toISOString(), domains: list.length };
  } catch (e) {
    r = { ok: false, at: new Date().toISOString(), error: e instanceof GoDaddyError ? e.code : "godaddy_failed" };
  }
  await saveGoDaddySettings(actorId, { lastTest: r });
  return r;
}

let running: Promise<NonNullable<GoDaddySettings["lastSync"]>> | null = null;
/** Copy the domains; what GoDaddy no longer lists is dropped here. One run at a time. */
export function syncGoDaddy(actorId: string | null) {
  running ??= (async () => {
    const s = await godaddySettings();
    let r: NonNullable<GoDaddySettings["lastSync"]>;
    try {
      if (!s.token) throw new GoDaddyError("godaddy_incomplete");
      const list = await listDomains(s);
      const d = db();
      const seenAt = new Date();
      for (const x of list) {
        const v = { name: x.domain, expiresOn: x.expiresOn, autoRenew: x.autoRenew, status: x.status, createdOn: x.createdOn, seenAt };
        await d
          .insert(schema.godaddyItems)
          .values({ kind: "domain", externalId: x.domain, ...v })
          .onConflictDoUpdate({ target: [schema.godaddyItems.kind, schema.godaddyItems.externalId], set: v });
      }
      const have = await d.select().from(schema.godaddyItems).where(eq(schema.godaddyItems.kind, "domain"));
      const keep = new Set(list.map((x) => x.domain));
      const gone = have.filter((h) => !keep.has(h.externalId)).map((h) => h.id);
      if (gone.length) await d.delete(schema.godaddyItems).where(inArray(schema.godaddyItems.id, gone));
      r = { ok: true, at: seenAt.toISOString(), domains: list.length, removed: gone.length };
    } catch (e) {
      r = { ok: false, at: new Date().toISOString(), error: e instanceof GoDaddyError ? e.code : e instanceof Error ? e.message : "godaddy_failed" };
    }
    await saveGoDaddySettings(actorId, { lastSync: r });
    return r;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Every 6 h from the server tick, when on */
export async function godaddyTick() {
  const s = await godaddySettings();
  if (!godaddyReady(s)) return;
  if (s.lastSync && Date.now() - Date.parse(s.lastSync.at) < 6 * 3_600_000) return;
  await syncGoDaddy(null);
}
