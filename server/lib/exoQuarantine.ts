import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

/**
 * Microsoft 365 quarantine of a client, read and released from the INKY page.
 *
 * One multi-tenant Entra app registration (the same for every client) signs in to each client tenant with a certificate
 * (client credentials, `Exchange.ManageAsApp`) and calls Exchange Online's admin endpoint (the one the Exchange PowerShell module uses):
 * Get-QuarantineMessage, Release-QuarantineMessage, Delete-QuarantineMessage. Fixed hosts only, never an address from the browser;
 * the private key is sealed and never sent back. The tenant of an INKY team is chosen by an administrator (`tenants`).
 */
export const EXO_PROVIDER = "inky.quarantine";
const LOGIN = "https://login.microsoftonline.com";
const EXO = "https://outlook.office365.com";
/** Exchange wants an anchor mailbox in app-only mode: this is the system mailbox Microsoft documents for it */
const SYSTEM_MAILBOX = "{bb558c35-97f1-4cb9-8ff7-d53741dc928c}";

export type TenantTest = { ok: boolean; at: string; error?: string; detail?: string };
/** `key` of a link: an INKY team id, or `client:<portal client id>` for a client that does not use INKY */
export type TenantLink = { tenantId: string; label: string; lastTest?: TenantTest; /** the portal client it belongs to */ clientId?: string; /** the client's own people may use the client portal page */ clientAccess?: boolean };
export const CLIENT_KEY = /^client:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const linkOfClient = (s: ExoSettings, clientId: string) => Object.entries(s.tenants).find(([, t]) => t.clientId === clientId);
export type ExoSettings = { /** addresses whose mail only people with inky.quarantineAll see */ protectedAddresses: string[]; enabled: boolean; clientId: string; certPem: string; thumbprint: string; expiresAt: string | null; keyPem: string | null; tenants: Record<string, TenantLink> };

export class ExoError extends Error {
  constructor(
    public code: string,
    public status = 502,
    public detail?: string,
  ) {
    super(code);
  }
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^([a-z0-9-]+\.)+[a-z]{2,}$/i;
export const validTenant = (v: string) => GUID.test(v) || DOMAIN.test(v);
/** a quarantine identity looks like `<guid>\<guid>` */
export const validIdentity = (v: string) => /^[0-9a-fA-F-]{36}\\[0-9a-fA-F-]{36}$/.test(v);

// ── settings ─────────────────────────────────────────────────────────────────
export async function exoSettings(): Promise<ExoSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, EXO_PROVIDER));
  const c = (row?.config ?? {}) as { protectedAddresses?: string[]; clientId?: string; certPem?: string; thumbprint?: string; expiresAt?: string | null; tenants?: Record<string, TenantLink> };
  let keyPem: string | null = null;
  try {
    keyPem = row?.secret ? unseal(row.secret) : null;
  } catch {
    keyPem = null;
  }
  return { protectedAddresses: Array.isArray(c.protectedAddresses) ? c.protectedAddresses : [], enabled: row?.enabled ?? false, clientId: c.clientId ?? "", certPem: c.certPem ?? "", thumbprint: c.thumbprint ?? "", expiresAt: c.expiresAt ?? null, keyPem, tenants: c.tenants ?? {} };
}

export async function saveExoSettings(actorId: string | null, p: Partial<ExoSettings>) {
  const next = { ...(await exoSettings()), ...p };
  const values = {
    enabled: next.enabled,
    config: { protectedAddresses: next.protectedAddresses, clientId: next.clientId, certPem: next.certPem, thumbprint: next.thumbprint, expiresAt: next.expiresAt, tenants: next.tenants },
    secret: next.keyPem ? seal(next.keyPem) : null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.integrations)
    .values({ provider: EXO_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
  tokens.clear();
}

export const exoReady = (s: ExoSettings) => s.enabled && Boolean(s.clientId && s.certPem && s.keyPem);

// ── certificate: made here, so nothing has to be typed in a console ───────────
const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const len = n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]);
  return Buffer.concat([Buffer.from([tag]), len, body]);
};
const oid = (s: string) => {
  const p = s.split(".").map(Number);
  const out: number[] = [p[0]! * 40 + p[1]!];
  for (const n of p.slice(2)) {
    const bytes = [n & 127];
    for (let v = n >> 7; v > 0; v >>= 7) bytes.unshift((v & 127) | 128);
    out.push(...bytes);
  }
  return der(0x06, Buffer.from(out));
};
const utc = (d: Date) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"));
const SHA256_RSA = der(0x30, oid("1.2.840.113549.1.1.11"), der(0x05));

const certThumbprint = (c: crypto.X509Certificate) => crypto.createHash("sha1").update(c.raw).digest("hex").toUpperCase();

/** A self-signed RSA 2048 certificate valid 3 years: its public part goes to Entra, its key stays sealed here */
export function makeCertificate(name = "AKAB Quarantine"): { certPem: string; keyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const from = new Date(Date.now() - 5 * 60_000);
  const to = new Date(from.getTime() + 3 * 365 * 24 * 3600_000);
  const dn = der(0x30, der(0x31, der(0x30, oid("2.5.4.3"), der(0x0c, Buffer.from(name)))));
  const serial = crypto.randomBytes(16);
  serial[0]! &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;
  const tbs = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), SHA256_RSA, dn, der(0x30, utc(from), utc(to)), dn, publicKey.export({ type: "spki", format: "der" }) as Buffer);
  const sig = crypto.sign("sha256", tbs, privateKey);
  const cert = der(0x30, tbs, SHA256_RSA, der(0x03, Buffer.concat([Buffer.from([0]), sig])));
  const b64 = cert.toString("base64").replace(/(.{64})/g, "$1\n").trim();
  return { certPem: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`, keyPem: privateKey.export({ type: "pkcs8", format: "pem" }) as string };
}

/** Checks a pasted or made pair: the certificate parses, the key is its own, and says what to show */
export function inspectCertificate(certPem: string, keyPem: string): { thumbprint: string; expiresAt: string } {
  let cert: crypto.X509Certificate;
  try {
    cert = new crypto.X509Certificate(certPem);
  } catch {
    throw new ExoError("exo_cert_invalid", 400);
  }
  try {
    const pub = crypto.createPublicKey(keyPem).export({ type: "spki", format: "der" });
    if (!Buffer.from(pub as Buffer).equals(cert.publicKey.export({ type: "spki", format: "der" }) as Buffer)) throw new Error("mismatch");
  } catch {
    throw new ExoError("exo_key_mismatch", 400);
  }
  return { thumbprint: certThumbprint(cert), expiresAt: new Date(cert.validTo).toISOString() };
}

// ── tokens ───────────────────────────────────────────────────────────────────
const tokens = new Map<string, { token: string; until: number }>();
const tenantIds = new Map<string, string>();

async function timed(url: string, init: RequestInit & { signal?: never }) {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new ExoError("exo_unreachable", 502, e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message).slice(0, 120) : undefined);
  }
}

/** A tenant given as a domain becomes its id (public discovery document); an id stays as it is */
export async function resolveTenant(input: string): Promise<string> {
  if (GUID.test(input)) return input.toLowerCase();
  if (!DOMAIN.test(input)) throw new ExoError("exo_tenant_invalid", 400);
  const known = tenantIds.get(input.toLowerCase());
  if (known) return known;
  const r = await timed(`${LOGIN}/${encodeURIComponent(input)}/v2.0/.well-known/openid-configuration`, { headers: { accept: "application/json" } });
  if (!r.ok) throw new ExoError("exo_tenant_unknown", 404);
  const m = String(((await r.json().catch(() => ({}))) as { issuer?: string }).issuer ?? "").match(/microsoftonline\.com\/([0-9a-f-]{36})\//i);
  if (!m) throw new ExoError("exo_tenant_unknown", 404);
  tenantIds.set(input.toLowerCase(), m[1]!.toLowerCase());
  return m[1]!.toLowerCase();
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
function assertion(s: ExoSettings, tenant: string) {
  const cert = new crypto.X509Certificate(s.certPem);
  const header = { alg: "RS256", typ: "JWT", x5t: b64u(crypto.createHash("sha1").update(cert.raw).digest()) };
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud: `${LOGIN}/${tenant}/oauth2/v2.0/token`, iss: s.clientId, sub: s.clientId, jti: crypto.randomUUID(), nbf: now - 30, exp: now + 540 };
  const unsigned = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
  return `${unsigned}.${b64u(crypto.sign("sha256", Buffer.from(unsigned), s.keyPem!))}`;
}

async function tokenFor(s: ExoSettings, tenant: string): Promise<string> {
  const k = `${s.clientId}:${tenant}`;
  const c = tokens.get(k);
  if (c && c.until > Date.now() + 60_000) return c.token;
  const r = await timed(`${LOGIN}/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: s.clientId, scope: `${EXO}/.default`, grant_type: "client_credentials", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: assertion(s, tenant) }).toString(),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!r.ok || !j.access_token) {
    const text = String(j.error_description ?? j.error ?? "");
    const aadsts = text.match(/AADSTS\d+/)?.[0];
    // 700016 / 700027 / 7000215: the app is not in this tenant yet, or the certificate is not on the registration
    const code = aadsts === "AADSTS700016" || aadsts === "AADSTS650052" ? "exo_consent_needed" : aadsts === "AADSTS700027" || aadsts === "AADSTS700024" ? "exo_cert_not_registered" : aadsts === "AADSTS90002" ? "exo_tenant_unknown" : "exo_token_refused";
    throw new ExoError(code, 502, aadsts);
  }
  tokens.set(k, { token: j.access_token, until: Date.now() + (j.expires_in ?? 3000) * 1000 });
  return j.access_token;
}

// ── one cmdlet ───────────────────────────────────────────────────────────────
type Params = Record<string, string | number | boolean | string[]>;
export async function invoke(s: ExoSettings, tenantId: string, cmdlet: string, params: Params): Promise<Record<string, unknown>[]> {
  if (!/^[A-Za-z]+-[A-Za-z]+$/.test(cmdlet)) throw new ExoError("exo_invalid", 400);
  const token = await tokenFor(s, tenantId);
  const r = await timed(`${EXO}/adminapi/beta/${tenantId}/InvokeCommand`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json", "x-anchormailbox": `APP:SystemMailbox${SYSTEM_MAILBOX}@${tenantId}`, prefer: "odata.maxpagesize=1000" },
    body: JSON.stringify({ CmdletInput: { CmdletName: cmdlet, Parameters: params } }),
  });
  const text = await r.text();
  let j: { value?: unknown; error?: { code?: string; message?: string; innererror?: { message?: string } } } = {};
  try {
    j = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!r.ok || j.error) {
    const msg = String(j.error?.innererror?.message ?? j.error?.message ?? "").replace(/\s+/g, " ").slice(0, 200);
    if (r.status === 401 || r.status === 403 || /not.*authorized|access denied|insufficient|role/i.test(msg)) throw new ExoError("exo_no_role", 502, msg);
    throw new ExoError("exo_failed", 502, msg || `HTTP ${r.status}`);
  }
  return Array.isArray(j.value) ? (j.value as Record<string, unknown>[]) : [];
}

// ── the quarantine ───────────────────────────────────────────────────────────
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []);

export type QuarantineItem = {
  id: string;
  messageId: string;
  sender: string;
  recipients: string[];
  subject: string;
  size: number;
  receivedAt: string;
  expiresAt: string | null;
  type: string;
  policy: string;
  policyType: string;
  direction: string;
  released: boolean;
  releaseStatus: string;
  requested: boolean;
  reportedFalsePositive: boolean;
};

export function mapItem(r: Record<string, unknown>): QuarantineItem {
  const status = str(r.ReleaseStatus).toUpperCase();
  return {
    id: str(r.Identity),
    messageId: str(r.MessageId),
    sender: str(r.SenderAddress).toLowerCase(),
    recipients: list(r.RecipientAddress).map((x) => x.toLowerCase()),
    subject: str(r.Subject).slice(0, 300),
    size: Number(r.Size) || 0,
    receivedAt: str(r.ReceivedTime),
    expiresAt: str(r.Expires) || null,
    type: str(r.Type) || str(r.QuarantineTypes),
    policy: str(r.PolicyName),
    policyType: str(r.PolicyType),
    direction: str(r.Direction),
    released: r.Released === true || status === "RELEASED",
    releaseStatus: status,
    requested: status === "REQUESTED",
    reportedFalsePositive: r.ReportedAsNotJunk === true,
  };
}

const ymd = (d: Date) => d.toISOString();

/** The messages of the last N days, newest first (pages of 100, 5 pages at most) */
export async function listQuarantine(s: ExoSettings, tenantId: string, days: number, f: { type?: string; recipient?: string; sender?: string } = {}) {
  const out: QuarantineItem[] = [];
  let more = false;
  for (let page = 1; page <= 5; page++) {
    const rows = await invoke(s, tenantId, "Get-QuarantineMessage", {
      StartReceivedDate: ymd(new Date(Date.now() - days * 86_400_000)),
      EndReceivedDate: ymd(new Date(Date.now() + 3600_000)),
      PageSize: 100,
      Page: page,
      ...(f.type ? { Type: f.type } : {}),
      ...(f.recipient ? { RecipientAddress: f.recipient } : {}),
      ...(f.sender ? { SenderAddress: f.sender } : {}),
    });
    out.push(...rows.map(mapItem).filter((m) => validIdentity(m.id)));
    if (rows.length < 100) break;
    if (page === 5) more = true;
  }
  out.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  return { messages: out, more, days };
}

/** A message is protected when its sender or any recipient is on the list */
export const isProtected = (m: { sender: string; recipients: string[] }, list: string[]) => list.length > 0 && [m.sender, ...m.recipients].some((x) => list.includes(x.toLowerCase()));

/** One message by its identity (null when Exchange does not know it) */
export async function fetchOne(s: ExoSettings, tenantId: string, id: string): Promise<QuarantineItem | null> {
  try {
    const rows = await invoke(s, tenantId, "Get-QuarantineMessage", { Identity: id });
    return rows[0] ? mapItem(rows[0]) : null;
  } catch {
    return null;
  }
}

export type ActionResult = { id: string; ok: boolean; error?: string };

/** Releases to every recipient; each message on its own so one refusal (a policy, an expired message) never stops the others */
export async function releaseMessages(s: ExoSettings, tenantId: string, ids: string[], o: { reportFalsePositive: boolean; /** only this recipient (a user releasing their own mail) */ to?: string }): Promise<ActionResult[]> {
  const res: ActionResult[] = [];
  for (const id of ids) {
    try {
      await invoke(s, tenantId, "Release-QuarantineMessage", { Identity: id, ...(o.to ? { User: o.to } : { ReleaseToAll: true }), ...(o.reportFalsePositive ? { ReportFalsePositive: true } : {}) });
      res.push({ id, ok: true });
    } catch (e) {
      res.push({ id, ok: false, error: e instanceof ExoError ? (e.detail ?? e.code) : "exo_failed" });
    }
  }
  return res;
}

export async function deleteMessages(s: ExoSettings, tenantId: string, ids: string[]): Promise<ActionResult[]> {
  const res: ActionResult[] = [];
  for (const id of ids) {
    try {
      await invoke(s, tenantId, "Delete-QuarantineMessage", { Identity: id });
      res.push({ id, ok: true });
    } catch (e) {
      res.push({ id, ok: false, error: e instanceof ExoError ? (e.detail ?? e.code) : "exo_failed" });
    }
  }
  return res;
}

/** The test of a tenant: a token, then one read of the quarantine (which also proves the role) */
export async function testTenant(s: ExoSettings, teamId: string): Promise<TenantTest> {
  const link = s.tenants[teamId];
  const at = new Date().toISOString();
  let r: TenantTest;
  try {
    if (!link) throw new ExoError("exo_tenant_missing", 404);
    const tenant = await resolveTenant(link.tenantId);
    await invoke(s, tenant, "Get-QuarantineMessage", { PageSize: 1, Page: 1 });
    r = { ok: true, at };
  } catch (e) {
    r = e instanceof ExoError ? { ok: false, at, error: e.code, detail: e.detail } : { ok: false, at, error: "exo_failed" };
  }
  if (link) await saveExoSettings(null, { tenants: { ...s.tenants, [teamId]: { ...link, lastTest: r } } });
  return r;
}
