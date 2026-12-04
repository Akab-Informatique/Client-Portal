import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { ownValues } from "./clientIntegrations.ts";

/**
 * GoDaddy, read only. The API key and secret are the ones pasted in Admin › Intégrations › GoDaddy (the "own" integration of
 * clientIntegrations.ts, fields apiKey / apiSecret / sandbox, header `sso-key key:secret`). Lists the account's domains
 * (v1 `GET /v1/domains`, marker paging) on the fixed GoDaddy hosts only, GET only, `redirect: "error"`.
 * Nothing is ever written to GoDaddy. Mailboxes are not read (no key-based API). Tested against a mock only.
 * The sync result is kept apart, in `integrations` provider `godaddy.sync` (never the integration's own row).
 */
export const SYNC_PROVIDER = "godaddy.sync";
const HOSTS = { prod: "https://api.godaddy.com", test: "https://api.ote-godaddy.com" };
const PAGE = 500;

export class GoDaddyError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export type GoDaddySettings = {
  enabled: boolean;
  apiKey: string;
  apiSecret: string;
  host: string;
  lastSync?: { ok: boolean; at: string; error?: string; domains?: number; removed?: number };
};

export async function godaddySettings(): Promise<GoDaddySettings> {
  const own = await ownValues("godaddy");
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, SYNC_PROVIDER));
  const c = (row?.config ?? {}) as { lastSync?: GoDaddySettings["lastSync"] };
  return { enabled: own.enabled, apiKey: own.values.apiKey ?? "", apiSecret: own.values.apiSecret ?? "", host: own.values.sandbox === "yes" ? HOSTS.test : HOSTS.prod, lastSync: c.lastSync };
}

async function saveSync(lastSync: NonNullable<GoDaddySettings["lastSync"]>) {
  const values = { enabled: true, config: { lastSync }, updatedAt: new Date() };
  await db().insert(schema.integrations).values({ provider: SYNC_PROVIDER, ...values }).onConflictDoUpdate({ target: schema.integrations.provider, set: values });
}

export const godaddyReady = (s: GoDaddySettings) => s.enabled && Boolean(s.apiKey && s.apiSecret);

async function get<T>(s: GoDaddySettings, path: string): Promise<T> {
  // only the Domains API of the fixed host
  if (!/^\/v1\/domains(\?|$)/.test(path)) throw new GoDaddyError("godaddy_bad_path");
  let res: Response;
  try {
    res = await fetch(`${s.host}${path}`, {
      method: "GET",
      headers: { authorization: `sso-key ${s.apiKey}:${s.apiSecret}`, accept: "application/json" },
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

/** Every domain of the account (v1, marker paging: the next page starts after the last domain seen) */
export async function listDomains(s: GoDaddySettings): Promise<GoDaddyDomain[]> {
  const out: GoDaddyDomain[] = [];
  let marker = "";
  for (let i = 0; i < 50; i++) {
    const page = await get<unknown[]>(s, `/v1/domains?limit=${PAGE}${marker ? `&marker=${encodeURIComponent(marker)}` : ""}`);
    const items = Array.isArray(page) ? page : [];
    for (const r of items) {
      const d = mapDomain(r);
      if (d) out.push(d);
    }
    if (items.length < PAGE) break;
    marker = out[out.length - 1]?.domain ?? "";
    if (!marker) break;
  }
  return out;
}

let running: Promise<NonNullable<GoDaddySettings["lastSync"]>> | null = null;
/** Copy the domains; what GoDaddy no longer lists is dropped here. One run at a time. */
export function syncGoDaddy(_actorId?: string | null) {
  running ??= (async () => {
    const s = await godaddySettings();
    let r: NonNullable<GoDaddySettings["lastSync"]>;
    try {
      if (!godaddyReady(s)) throw new GoDaddyError("godaddy_incomplete");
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
    await saveSync(r);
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
  await syncGoDaddy();
}
