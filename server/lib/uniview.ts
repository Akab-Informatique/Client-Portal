import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

/**
 * Uniview (Datto Backup Portal, formerly the Unitrends MSP portal, portal.backup.net): backup health, read only.
 * The portal's public API: an OAuth2 client (a Client ID and a Client Secret made in the portal under Settings › API Access)
 * gets a bearer token at login.backup.net (client_credentials, Basic authentication), then GET calls to
 * public-api.backup.net: customers, appliances, assets (with their last backup), BackupIQ alerts and the Spanning
 * (Microsoft 365 / Google) domains. Only GET, only these two fixed hosts, the secret is sealed and never sent back.
 * Answers are kept 5 minutes in memory, the token until it expires.
 *
 * The endpoints and field names come from the portal's own OpenAPI file (apidoc-public-api.backup.net) and are tested
 * against a mock only, not against a real account. Stage two (not built): turning a failing backup into an alert / ticket.
 */
export const UNIVIEW_PROVIDER = "uniview";
export const UNIVIEW_API = "https://public-api.backup.net";
export const UNIVIEW_LOGIN = "https://login.backup.net/connect/token";
const PAGE = 100;
const TTL = 5 * 60_000;

export class UniviewError extends Error {
  constructor(
    public code: string,
    public detail?: string,
  ) {
    super(code);
  }
}

export type UniviewSettings = {
  enabled: boolean;
  clientId: string;
  clientSecret: string | null;
  lastTest?: { ok: boolean; at: string; error?: string; detail?: string; devices?: number };
  /** Alert tickets made by the portal itself (off until switched on; server/lib/univiewAuto.ts) */
  automation: { enabled: boolean; /** user ids who get the alerts; none = everyone with the Uniview right */ recipients?: string[] | null; lastRun?: { at: string; ok: boolean; opened: number; closed: number; updated: number; unmatched: string[]; error?: string } };
};

export async function univiewSettings(): Promise<UniviewSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, UNIVIEW_PROVIDER));
  const c = (row?.config ?? {}) as { clientId?: string; lastTest?: UniviewSettings["lastTest"]; automation?: UniviewSettings["automation"] };
  let secret: string | null = null;
  try {
    secret = row?.secret ? unseal(row.secret) : null;
  } catch {
    secret = null;
  }
  return { enabled: row?.enabled ?? false, clientId: c.clientId ?? "", clientSecret: secret, lastTest: c.lastTest, automation: c.automation ?? { enabled: false } };
}

const cache = new Map<string, { at: number; value: unknown }>();
const tokens = new Map<string, { token: string; until: number }>();
export const forgetUniviewCache = () => {
  cache.clear();
  tokens.clear();
};

export async function saveUniviewSettings(actorId: string | null, p: Partial<UniviewSettings>) {
  const next = { ...(await univiewSettings()), ...p };
  const values = {
    enabled: next.enabled,
    config: { clientId: next.clientId, lastTest: next.lastTest, automation: next.automation },
    secret: next.clientSecret ? seal(next.clientSecret) : null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.integrations)
    .values({ provider: UNIVIEW_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
  if (Object.keys(p).some((k) => k !== "automation")) forgetUniviewCache();
}

export const univiewReady = (s: UniviewSettings) => s.enabled && Boolean(s.clientId && s.clientSecret);

const said = async (res: Response) => (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);

/** A bearer token for the client (OAuth2 client_credentials, the credentials as Basic authentication) */
const asking = new Map<string, Promise<string>>();
function tokenOf(s: UniviewSettings): Promise<string> {
  const hit = tokens.get(s.clientId);
  if (hit && Date.now() < hit.until) return Promise.resolve(hit.token);
  // calls made together share one request for the token
  let p = asking.get(s.clientId);
  if (!p) {
    p = newToken(s).finally(() => asking.delete(s.clientId));
    asking.set(s.clientId, p);
  }
  return p;
}
async function newToken(s: UniviewSettings): Promise<string> {
  const res = await fetch(UNIVIEW_LOGIN, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${s.clientId}:${s.clientSecret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: "grant_type=client_credentials",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new UniviewError("uniview_unauthorized", `HTTP ${res.status} — ${await said(res)}`);
  if (!res.ok) throw new UniviewError(`uniview_http_${res.status}`);
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new UniviewError("uniview_unauthorized", "no access_token");
  tokens.set(s.clientId, { token: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 60) * 1000 });
  return j.access_token;
}

async function get(s: UniviewSettings, path: string): Promise<{ items: unknown; pages: number }> {
  const ck = `${s.clientId}|${path}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < TTL) return hit.value as { items: unknown; pages: number };
  const token = await tokenOf(s);
  const res = await fetch(`${UNIVIEW_API}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (res.status === 401 || res.status === 403) {
    tokens.delete(s.clientId);
    throw new UniviewError("uniview_unauthorized", `HTTP ${res.status} — ${await said(res)}`);
  }
  if (res.status === 429) throw new UniviewError("uniview_rate_limited");
  if (!res.ok) throw new UniviewError(`uniview_http_${res.status}`);
  const value = { items: await res.json(), pages: Number(res.headers.get("paging-total-pages")) || 1 };
  cache.set(ck, { at: Date.now(), value });
  return value;
}

/** Every page of a list (the API pages with page_number / page_size and says the total in a header) */
const shapes = new Map<string, string>();
/** A list may come as a bare array or inside an object (items / data / results) */
const listOf = (v: unknown): unknown[] | null => {
  if (Array.isArray(v)) return v;
  const r = rec(v);
  for (const k of ["items", "data", "results", "records", "value"]) if (Array.isArray(r[k])) return r[k] as unknown[];
  return null;
};
async function all(s: UniviewSettings, path: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= 50; page++) {
    const r = await get(s, `${path}${sep}page_number=${page}&page_size=${PAGE}`);
    const list = listOf(r.items);
    if (list) out.push(...(list as Record<string, unknown>[]));
    else shapes.set(path.split("?")[0]!, typeof r.items === "object" && r.items ? `object { ${Object.keys(r.items as object).slice(0, 8).join(", ")} }` : typeof r.items);
    if (page >= r.pages) break;
  }
  return out;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const first = (...v: unknown[]) => v.map(str).find((x) => x) ?? "";
const when = (v: unknown): string | null => {
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null;
};

export type Health = "ok" | "warning" | "critical" | "paused";
const rank: Record<Health, number> = { paused: 0, ok: 1, warning: 2, critical: 3 };
const worst = (a: Health, b: Health): Health => (rank[a] >= rank[b] ? a : b);

export type UniviewAsset = {
  id: string;
  name: string;
  kind: string;
  ip: string;
  lastBackup: string | null;
  ageHours: number | null;
  status: string;
  replication: string;
  health: Health;
  reasons: string[];
  /** Everything else the portal says about it (shown in the window), keys are text keys of the page */
  info: Record<string, string>;
};
export type UniviewAlert = { severity: string; type: string; message: string; at: string | null; asset: string };
export type UniviewDevice = {
  /** appliance asset tag, the tag of cloud / endpoint assets, or a Spanning domain id */
  id: string;
  kind: "appliance" | "assets" | "saas" | "endpoint";
  name: string;
  client: string;
  online: boolean | null;
  freePct: number | null;
  version: string;
  alerts: UniviewAlert[];
  assets: UniviewAsset[];
  health: Health;
  reasons: string[];
};

const WARN_H = 26;
const CRIT_H = 50;
/** Laptops are often off: an endpoint is late after 3 days and critical after 7 */
const ENDPOINT_LIMITS = { warn: 72, crit: 168 };

/** A protected system: failed = critical, warning = warning, a backup older than 26 h = warning, older than 50 h or none = critical, a failed replication = warning */
export function assetHealth(a: { lastBackup: string | null; status: string; replication: string }, now = Date.now(), limits: { warn: number; crit: number } = { warn: WARN_H, crit: CRIT_H }): { health: Health; reasons: string[]; ageHours: number | null } {
  const age = a.lastBackup ? (now - Date.parse(a.lastBackup)) / 3_600_000 : null;
  const reasons: string[] = [];
  let health: Health = "ok";
  const st = a.status.toLowerCase();
  if (st === "failed") {
    health = "critical";
    reasons.push("backup_failed");
  } else if (st === "warning") {
    health = "warning";
    reasons.push("backup_warning");
  }
  if (age == null) {
    health = worst(health, "critical");
    reasons.push("no_backup");
  } else if (age > limits.crit) {
    health = worst(health, "critical");
    reasons.push("backup_old");
  } else if (age > limits.warn) {
    health = worst(health, "warning");
    reasons.push("backup_late");
  }
  if (a.replication.toLowerCase() === "failed") {
    health = worst(health, "warning");
    reasons.push("replication_failed");
  }
  return { health, reasons, ageHours: age };
}

const bytesText = (n: number) => (n >= 1024 ** 4 ? `${(n / 1024 ** 4).toFixed(2)} TB` : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n > 0 ? `${Math.round(n / 1024 ** 2)} MB` : "");
/** Keeps only the filled values */
const info = (o: Record<string, unknown>): Record<string, string> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "boolean" ? (v ? "yes" : "no") : str(v)]).filter(([, v]) => v));
const hoursOf = (h: number | null) => (h == null ? null : Math.round(h * 10) / 10);

export const mapAsset = (raw: Record<string, unknown>, now = Date.now()): UniviewAsset => {
  const lb = rec(raw.last_backup);
  const lastBackup = when(lb.complete_time) ?? when(lb.start_time);
  const status = str(lb.status);
  const replication = str(lb.replication_status);
  const h = assetHealth({ lastBackup, status, replication }, now);
  return { id: first(raw.key, raw.name), name: first(raw.name, raw.ip, raw.key), kind: str(raw.type), ip: str(raw.ip), lastBackup, ageHours: hoursOf(h.ageHours), status, replication, health: h.health, reasons: h.reasons, info: info({ mac: raw.mac, key: raw.key, started: when(lb.start_time), backupType: lb.type, size: bytesText(num(lb.size)), assetTag: raw.asset_tag }) };
};

const sev = (s: string): Health => (/alarm|critical/i.test(s) ? "critical" : "warning");

export function mapDevice(base: Pick<UniviewDevice, "id" | "kind" | "name" | "client" | "online" | "freePct" | "version">, assets: UniviewAsset[], alerts: UniviewAlert[]): UniviewDevice {
  let health: Health = assets.reduce<Health>((h, a) => worst(h, a.health), "ok");
  const reasons: string[] = [];
  if (base.online === false) {
    health = "critical";
    reasons.push("device_offline");
  }
  if (base.freePct != null && base.freePct < 5) {
    health = worst(health, "critical");
    reasons.push("space_critical");
  } else if (base.freePct != null && base.freePct < 10) {
    health = worst(health, "warning");
    reasons.push("space_low");
  }
  for (const a of alerts) health = worst(health, sev(a.severity));
  if (alerts.length) reasons.push("alerts");
  return { ...base, alerts, assets, health, reasons };
}

/** Spanning (Microsoft 365 / Google Workspace backup): one line per domain, health from its last backup */
export function mapDomain(d: Record<string, unknown>, customers: Map<string, string>, now = Date.now()): UniviewDevice {
  const lb = rec(d.lastBackup);
  const lastBackup = when(lb.timestamp) ?? when(d.lastBackupTimestamp);
  const rawStatus = first(lb.status, d.lastBackupStatus);
  const status = /fail|error/i.test(rawStatus) ? "Failed" : /warn|partial/i.test(rawStatus) ? "Warning" : rawStatus;
  const h = assetHealth({ lastBackup, status, replication: "" }, now);
  const asset: UniviewAsset = { id: str(d.id), name: str(d.name), kind: "saas", ip: "", lastBackup, ageHours: hoursOf(h.ageHours), status, replication: "", health: h.health, reasons: h.reasons, info: info({ region: d.region, seats: d.numberOfUsers, licensesUsed: d.numberOfLicensesInUse, expires: when(d.expirationDate) }) };
  return mapDevice({ id: str(d.id), kind: "saas", name: str(d.name), client: customers.get(str(d.customerId)) ?? "", online: null, freePct: null, version: "" }, [asset], []);
}

const norm = (status: string) => (/fail|error/i.test(status) ? "Failed" : /warn|partial|problem/i.test(status) ? "Warning" : status);

/** Endpoint Backup (/api/epb/v1/assets): the computers protected by the agent, one line per customer */
export function mapEndpoint(raw: Record<string, unknown>, now = Date.now()): UniviewAsset {
  const lastBackup = when(raw.lastSuccessfulBackupTimestamp);
  const status = norm(str(raw.status));
  const off = raw.backupEnabled === false;
  const h = off ? { health: "paused" as Health, reasons: ["backup_disabled"], ageHours: lastBackup ? (now - Date.parse(lastBackup)) / 3_600_000 : null } : assetHealth({ lastBackup, status, replication: "" }, now, ENDPOINT_LIMITS);
  return { id: str(raw.id), name: first(raw.name, raw.id), kind: first(raw.licenseType, "Endpoint"), ip: first(raw.os), lastBackup, ageHours: hoursOf(h.ageHours), status: str(raw.status), replication: "", health: h.health, reasons: h.reasons, info: info({ os: raw.os, license: raw.licenseType, storage: bytesText(num(raw.storageUsedBytes)), backupEnabled: raw.backupEnabled, lastOnline: when(raw.lastOnlineTimestamp), created: when(raw.createdTimestamp), policy: raw.policyId, mac: raw.mac, id: raw.id }) };
}

/** Microsoft Entra / 365 backup domains (/v1/entra/domains): health from the latest of the last 30 backups */
export function mapEntra(d: Record<string, unknown>, now = Date.now()): UniviewDevice {
  const runs = (Array.isArray(d.last30Backups) ? (d.last30Backups as unknown[]) : []).map(rec).sort((a, b) => Date.parse(str(b.backupTimestamp)) - Date.parse(str(a.backupTimestamp)));
  const last = runs[0];
  const lastBackup = when(last?.backupTimestamp);
  const status = norm(first(last?.backupStatus, d.backupStatusForLast7Days));
  const h = assetHealth({ lastBackup, status, replication: "" }, now);
  const asset: UniviewAsset = { id: str(d.msId), name: str(d.name), kind: "saas", ip: first(d.licenseSubtype), lastBackup, ageHours: hoursOf(h.ageHours), status, replication: "", health: h.health, reasons: h.reasons, info: info({ region: d.region, seats: d.numberOfSeats, licensesUsed: d.numberOfUsedLicenses, expires: when(d.expirationDate), problems: last?.problemsCount }) };
  return mapDevice({ id: first(d.internalId, d.msId), kind: "saas", name: str(d.name), client: first(d.mappedCustomerName), online: null, freePct: null, version: "" }, [asset], []);
}

export async function univiewOverview() {
  const s = await univiewSettings();
  if (!univiewReady(s)) throw new UniviewError("uniview_not_configured");
  const now = Date.now();
  const soft = <T>(p: Promise<T>, empty: T) =>
    p.catch((e) => {
      if (e instanceof UniviewError && e.code === "uniview_unauthorized") throw e;
      return empty;
    });
  const [customers, appliances, assets, alerts, domains, epb, entra] = await Promise.all([
    all(s, "/v1/customers"),
    all(s, "/v1/appliances"),
    all(s, "/v1/assets?include[backups]=last"),
    soft(all(s, "/v1/backupiq/alerts?is_dismissed=false&is_muted=false"), [] as Record<string, unknown>[]),
    soft(all(s, "/v2/spanning/domains"), [] as Record<string, unknown>[]),
    soft(all(s, "/api/epb/v1/assets"), [] as Record<string, unknown>[]),
    soft(all(s, "/v1/entra/domains"), [] as Record<string, unknown>[]),
  ]);
  const names = new Map(customers.map((c) => [str(c.id), str(c.name)]));
  const alertsBy = new Map<string, UniviewAlert[]>();
  for (const a of alerts) {
    const tag = str(a.asset_tag);
    const row: UniviewAlert = { severity: str(a.severity), type: str(a.type), message: str(a.message).slice(0, 200), at: when(a.created_time), asset: first(a.appliance_name, a.asset_tag) };
    alertsBy.set(tag, [...(alertsBy.get(tag) ?? []), row]);
  }
  const assetsBy = new Map<string, Record<string, unknown>[]>();
  for (const a of assets) assetsBy.set(str(a.asset_tag), [...(assetsBy.get(str(a.asset_tag)) ?? []), a]);
  const devices: UniviewDevice[] = [];
  const used = new Set<string>();
  for (const ap of appliances) {
    const tag = str(ap.asset_tag);
    used.add(tag);
    const size = num(ap.total_mb_size);
    devices.push(
      mapDevice(
        { id: tag, kind: "appliance", name: first(ap.name, tag), client: names.get(str(ap.customer_id)) ?? "", online: ap.is_online === true, freePct: size > 0 ? Math.round((num(ap.total_mb_free) / size) * 100) : null, version: str(ap.version) },
        (assetsBy.get(tag) ?? []).map((r) => mapAsset(r, now)),
        alertsBy.get(tag) ?? [],
      ),
    );
  }
  // protected systems that no appliance holds (cloud / endpoint backup): one line per tag
  for (const [tag, rows] of assetsBy) {
    if (used.has(tag)) continue;
    devices.push(mapDevice({ id: tag, kind: "assets", name: tag || "—", client: names.get(str(rows[0]?.customer_id)) ?? "", online: null, freePct: null, version: "" }, rows.map((r) => mapAsset(r, now)), alertsBy.get(tag) ?? []));
  }
  for (const d of domains) devices.push(mapDomain(d, names, now));
  for (const d of entra) devices.push(mapEntra(d, now));
  // Endpoint Backup: one line per customer with its computers
  const byCustomer = new Map<string, Record<string, unknown>[]>();
  for (const a of epb) byCustomer.set(str(a.customerId), [...(byCustomer.get(str(a.customerId)) ?? []), a]);
  for (const [cid, rows] of byCustomer) {
    const client = first(names.get(cid), rows[0]?.customerName);
    devices.push(mapDevice({ id: `epb:${cid}`, kind: "endpoint", name: client || "Endpoint Backup", client, online: null, freePct: null, version: "" }, rows.map((r) => mapEndpoint(r, now)), []));
  }
  // what each call returned: shown when the page is empty, to tell which one comes back with nothing
  const diag = { customers: customers.length, appliances: appliances.length, assets: assets.length, alerts: alerts.length, domains: domains.length, endpoints: epb.length, entra: entra.length, shapes: Object.fromEntries(shapes) };
  return { devices, diag, fetchedAt: new Date().toISOString() };
}

export type UniviewBackup = { start: string | null; end: string | null; sizeBytes: number; type: string; status: string; replication: string };

/** The last two weeks of backups of one protected system (appliance assets only; the key comes from the page's own data) */
export async function univiewBackups(assetKey: string): Promise<UniviewBackup[]> {
  const s = await univiewSettings();
  if (!univiewReady(s)) throw new UniviewError("uniview_not_configured");
  const from = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const rows = await all(s, `/v1/backups?asset_key=${encodeURIComponent(assetKey)}&start_time_from=${encodeURIComponent(from)}`);
  return rows
    .map((r) => ({ start: when(r.start_time), end: when(r.complete_time), sizeBytes: num(r.size), type: str(r.type), status: str(r.status), replication: str(r.replication_status) }))
    .sort((a, b) => Date.parse(b.start ?? "") - Date.parse(a.start ?? ""))
    .slice(0, 30);
}

/** Counts for the dashboard widget (devices = protected systems; a line with none counts as one) */
export async function univiewSummary() {
  const o = await univiewOverview();
  const units = o.devices.flatMap((d) => (d.assets.length ? d.assets.map((a) => a.health) : [d.health]));
  const n = (h: Health) => units.filter((x) => x === h).length;
  return { ok: n("ok"), warning: n("warning"), critical: n("critical"), paused: n("paused"), total: units.length, customers: o.devices.length, fetchedAt: o.fetchedAt };
}

export async function testUniview(actorId: string | null) {
  const s = await univiewSettings();
  if (!s.clientId || !s.clientSecret) throw new UniviewError("uniview_incomplete");
  let lastTest: NonNullable<UniviewSettings["lastTest"]>;
  try {
    forgetUniviewCache();
    const appliances = await all(s, "/v1/appliances");
    lastTest = { ok: true, at: new Date().toISOString(), devices: appliances.length };
  } catch (e) {
    lastTest = { ok: false, at: new Date().toISOString(), error: e instanceof UniviewError ? e.code : "uniview_unreachable", detail: e instanceof UniviewError ? e.detail : e instanceof Error ? e.message.slice(0, 120) : undefined };
  }
  await saveUniviewSettings(actorId, { lastTest });
  return lastTest;
}
