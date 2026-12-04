import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

/**
 * Uniview: Datto backup (BCDR / Siris, Alto…) health, read only. Datto's Partner Portal REST API (https://api.datto.com):
 * a public key and a secret key (Partner Portal › Admin › Integrations) as Basic authentication. Only GET calls, only the
 * fixed host api.datto.com, the secret key is sealed and never sent back. Answers are kept 5 minutes in memory.
 *
 * Written from the documented shape of `GET /v1/bcdr/device` and `GET /v1/bcdr/device/{serial}/asset` and tested against
 * a mock only, not against a real account: a field that comes back named differently is simply left empty.
 * Stage two (not built): turn a failing backup into a ticket / alert on its own.
 */
export const UNIVIEW_PROVIDER = "uniview";
export const UNIVIEW_BASE = "https://api.datto.com";
const PER_PAGE = 100;
const TTL = 5 * 60_000;

export class UniviewError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

export type UniviewSettings = {
  enabled: boolean;
  publicKey: string;
  secretKey: string | null;
  lastTest?: { ok: boolean; at: string; error?: string; devices?: number };
};

export async function univiewSettings(): Promise<UniviewSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, UNIVIEW_PROVIDER));
  const c = (row?.config ?? {}) as { publicKey?: string; lastTest?: UniviewSettings["lastTest"] };
  let secret: string | null = null;
  try {
    secret = row?.secret ? unseal(row.secret) : null;
  } catch {
    secret = null;
  }
  return { enabled: row?.enabled ?? false, publicKey: c.publicKey ?? "", secretKey: secret, lastTest: c.lastTest };
}

const cache = new Map<string, { at: number; value: unknown }>();
export const forgetUniviewCache = () => cache.clear();

export async function saveUniviewSettings(actorId: string | null, p: Partial<UniviewSettings>) {
  const next = { ...(await univiewSettings()), ...p };
  const values = {
    enabled: next.enabled,
    config: { publicKey: next.publicKey, lastTest: next.lastTest },
    secret: next.secretKey ? seal(next.secretKey) : null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.integrations)
    .values({ provider: UNIVIEW_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
  cache.clear();
}

export const univiewReady = (s: UniviewSettings) => s.enabled && Boolean(s.publicKey && s.secretKey);

async function get<T>(s: UniviewSettings, path: string): Promise<T> {
  const ck = `${s.publicKey}|${path}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  const res = await fetch(`${UNIVIEW_BASE}${path}`, {
    method: "GET",
    headers: { authorization: `Basic ${Buffer.from(`${s.publicKey}:${s.secretKey}`).toString("base64")}`, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401 || res.status === 403) throw new UniviewError("uniview_unauthorized");
  if (res.status === 429) throw new UniviewError("uniview_rate_limited");
  if (!res.ok) throw new UniviewError(`uniview_http_${res.status}`);
  const value = (await res.json()) as T;
  cache.set(ck, { at: Date.now(), value });
  return value;
}

type Page = { items?: unknown; pagination?: { totalPages?: number } };
async function all(s: UniviewSettings, path: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let page = 1; page <= 50; page++) {
    const j = await get<Page>(s, `${path}?_page=${page}&_perPage=${PER_PAGE}`);
    if (Array.isArray(j.items)) out.push(...(j.items as Record<string, unknown>[]));
    if (!j.pagination?.totalPages || page >= j.pagination.totalPages) break;
  }
  return out;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const first = (...v: unknown[]) => v.map(str).find((x) => x) ?? "";
/** Datto gives times as epoch seconds (or an ISO string) */
const when = (v: unknown): string | null => {
  if (typeof v === "number" && v > 0) return new Date((v > 1e12 ? v : v * 1000)).toISOString();
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null;
};
/** { size: 12.5, units: "GB" } → bytes */
const bytes = (v: unknown): number => {
  const r = rec(v);
  const n = num(r.size);
  const u = str(r.units).toUpperCase();
  const f = u.startsWith("T") ? 1024 ** 4 : u.startsWith("G") ? 1024 ** 3 : u.startsWith("M") ? 1024 ** 2 : u.startsWith("K") ? 1024 : 1;
  return Math.round(n * f);
};

export type Health = "ok" | "warning" | "critical" | "paused";
export type UniviewAsset = {
  id: string;
  name: string;
  kind: string;
  os: string;
  lastSnapshot: string | null;
  ageHours: number | null;
  screenshot: string;
  paused: boolean;
  archived: boolean;
  usedBytes: number;
  health: Health;
  reasons: string[];
};
export type UniviewDevice = {
  serial: string;
  name: string;
  model: string;
  client: string;
  lastSeen: string | null;
  online: boolean;
  alerts: number;
  localBytes: number;
  offsiteBytes: number;
  assets: UniviewAsset[];
  health: Health;
  reasons: string[];
  assetsError?: boolean;
};

const WARN_H = 26;
const CRIT_H = 50;
const worst = (a: Health, b: Health): Health => (rank[a] >= rank[b] ? a : b);
const rank: Record<Health, number> = { paused: 0, ok: 1, warning: 2, critical: 3 };

/** The health rules: a backup older than 26 h is a warning, older than 50 h (or none) critical; a failed screenshot verification is a warning. */
export function assetHealth(a: { lastSnapshot: string | null; paused: boolean; archived: boolean; screenshot: string }, now = Date.now()): { health: Health; reasons: string[]; ageHours: number | null } {
  const age = a.lastSnapshot ? (now - Date.parse(a.lastSnapshot)) / 3_600_000 : null;
  if (a.paused || a.archived) return { health: "paused", reasons: [a.archived ? "archived" : "paused"], ageHours: age };
  const reasons: string[] = [];
  let health: Health = "ok";
  if (age == null) {
    health = "critical";
    reasons.push("no_backup");
  } else if (age > CRIT_H) {
    health = "critical";
    reasons.push("backup_old");
  } else if (age > WARN_H) {
    health = "warning";
    reasons.push("backup_late");
  }
  if (a.screenshot === "failed") {
    health = worst(health, "warning");
    reasons.push("screenshot_failed");
  }
  return { health, reasons, ageHours: age };
}

export const mapAsset = (raw: Record<string, unknown>, now = Date.now()): UniviewAsset => {
  const lastSnapshot = when(raw.lastSnapshot ?? raw.lastSnapshotDate);
  const shot = first(raw.lastScreenshotAttemptStatus, raw.lastScreenshotStatus, rec(raw.lastScreenshot).status).toLowerCase();
  const screenshot = /fail|error/.test(shot) ? "failed" : /success|ok|pass/.test(shot) ? "ok" : "";
  const paused = raw.isPaused === true || raw.paused === true;
  const archived = raw.isArchived === true || raw.archived === true;
  const h = assetHealth({ lastSnapshot, paused, archived, screenshot }, now);
  return {
    id: first(raw.volumeId, raw.agentKey, raw.uuid, raw.name),
    name: first(raw.name, raw.hostname, raw.volume),
    kind: first(raw.type, raw.assetType),
    os: first(raw.os, raw.operatingSystem),
    lastSnapshot,
    ageHours: h.ageHours == null ? null : Math.round(h.ageHours * 10) / 10,
    screenshot,
    paused,
    archived,
    usedBytes: bytes(raw.usedSize ?? raw.protectedSize),
    health: h.health,
    reasons: h.reasons,
  };
};

export function mapDevice(raw: Record<string, unknown>, assets: UniviewAsset[], now = Date.now()): UniviewDevice {
  const lastSeen = when(raw.lastSeenDate ?? raw.lastSeen);
  const seenHours = lastSeen ? (now - Date.parse(lastSeen)) / 3_600_000 : null;
  const online = seenHours != null && seenHours < 2;
  const alerts = num(raw.alertCount);
  let health: Health = assets.reduce<Health>((h, a) => (a.health === "paused" ? h : worst(h, a.health)), "ok");
  const reasons: string[] = [];
  if (seenHours == null || seenHours > CRIT_H) {
    health = "critical";
    reasons.push("device_offline");
  } else if (seenHours > WARN_H) {
    health = worst(health, "warning");
    reasons.push("device_late");
  }
  if (alerts > 0) {
    health = worst(health, "warning");
    reasons.push("alerts");
  }
  return {
    serial: str(raw.serialNumber),
    name: first(raw.name, raw.serialNumber),
    model: first(raw.model, raw.deviceModel),
    client: first(raw.clientCompanyName, raw.organizationName, raw.organization),
    lastSeen,
    online,
    alerts,
    localBytes: bytes(raw.localStorageUsed),
    offsiteBytes: bytes(raw.offsiteStorageUsed),
    assets,
    health,
    reasons,
  };
}

export async function univiewOverview() {
  const s = await univiewSettings();
  if (!univiewReady(s)) throw new UniviewError("uniview_not_configured");
  const devices = (await all(s, "/v1/bcdr/device")).filter((d) => d.hidden !== true);
  const out: UniviewDevice[] = [];
  const now = Date.now();
  // four devices at a time: the API is rate limited
  for (let i = 0; i < devices.length; i += 4) {
    const chunk = await Promise.all(
      devices.slice(i, i + 4).map(async (d) => {
        let assets: UniviewAsset[] = [];
        let failed = false;
        try {
          const rows = await all(s, `/v1/bcdr/device/${encodeURIComponent(str(d.serialNumber))}/asset`);
          assets = rows.map((r) => mapAsset(r, now));
        } catch (e) {
          if (e instanceof UniviewError && e.code === "uniview_unauthorized") throw e;
          failed = true;
        }
        const m = mapDevice(d, assets, now);
        return failed ? { ...m, assetsError: true, health: worst(m.health, "warning" as Health), reasons: [...m.reasons, "assets_unavailable"] } : m;
      }),
    );
    out.push(...chunk);
  }
  return { devices: out, fetchedAt: new Date().toISOString() };
}

export async function testUniview(actorId: string | null) {
  const s = await univiewSettings();
  if (!s.publicKey || !s.secretKey) throw new UniviewError("uniview_incomplete");
  let lastTest: NonNullable<UniviewSettings["lastTest"]>;
  try {
    forgetUniviewCache();
    const j = await get<Page>(s, "/v1/bcdr/device?_page=1&_perPage=1");
    const total = (j.pagination as { count?: number } | undefined)?.count;
    lastTest = { ok: true, at: new Date().toISOString(), devices: typeof total === "number" ? total : Array.isArray(j.items) ? j.items.length : 0 };
  } catch (e) {
    lastTest = { ok: false, at: new Date().toISOString(), error: e instanceof UniviewError ? e.code : "uniview_unreachable" };
  }
  await saveUniviewSettings(actorId, { lastTest });
  return lastTest;
}
