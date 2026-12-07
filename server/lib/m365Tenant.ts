import { createHash, randomInt } from "node:crypto";

/**
 * A company's own Microsoft 365 tenant, reached with ITS Entra app registration (client credentials: tenant ID, application ID, secret).
 * Nothing is shared between companies. Hosts are fixed; the tenant is validated before it goes into a URL; paging uses a token, never a
 * link sent by the browser.
 */
export type M365Creds = { tenantId?: string; clientId?: string; clientSecret?: string };
export class M365Error extends Error {
  constructor(
    public code: string,
    public status = 502,
  ) {
    super(code);
  }
}
const GRAPH = "https://graph.microsoft.com/v1.0";
const TENANT = /^[A-Za-z0-9][A-Za-z0-9.-]{2,99}$/;
const tokens = new Map<string, { token: string; until: number }>();

export async function m365Token(c: M365Creds): Promise<string> {
  if (!TENANT.test(c.tenantId ?? "")) throw new M365Error("bad_tenant", 400);
  const cacheKey = `${c.tenantId}|${c.clientId}|${createHash("sha256").update(c.clientSecret ?? "").digest("hex").slice(0, 16)}`;
  const hit = tokens.get(cacheKey);
  if (hit && hit.until > Date.now()) return hit.token;
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenantId!)}/oauth2/v2.0/token`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId ?? "", client_secret: c.clientSecret ?? "", scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new M365Error("unauthorized", 403);
  if (!res.ok) throw new M365Error("unreachable", 502);
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new M365Error("unauthorized", 403);
  tokens.set(cacheKey, { token: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 300) * 1000 });
  return j.access_token;
}

async function call(c: M365Creds, method: string, path: string, body?: unknown, advanced = false): Promise<any> {
  const token = await m365Token(c);
  const res = await fetch(`${GRAPH}${path}`, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(advanced ? { ConsistencyLevel: "eventual" } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let j: any = null;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const code = String(j?.error?.code ?? "");
    const msg = String(j?.error?.message ?? "").toLowerCase();
    if (res.status === 404) throw new M365Error("not_found", 404);
    if (res.status === 401) throw new M365Error("unauthorized", 403);
    if (res.status === 403) throw new M365Error("not_permitted", 403);
    if (res.status === 400 && (msg.includes("already exists") || msg.includes("another object with the same value"))) throw new M365Error("already_exists", 409);
    if (res.status === 400 && msg.includes("usagelocation")) throw new M365Error("usage_location_required", 400);
    if (res.status === 400 && (msg.includes("license") || code.includes("License"))) throw new M365Error("license_rejected", 400);
    if (res.status === 400 || res.status === 409) throw new M365Error("rejected", 400);
    throw new M365Error("unreachable", 502);
  }
  return j;
}

export const validId = (k: string) => /^[\w.+@%-]{1,255}$/.test(k);
export const isGuid = (k: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k);
export function tempPassword(): string {
  const a = "abcdefghjkmnpqrstuvwxyz";
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const d = "23456789";
  const s = "!@#$%*?";
  const all = a + A + d;
  const pick = (x: string) => x[randomInt(x.length)];
  const rest = Array.from({ length: 12 }, () => pick(all));
  return [pick(a), pick(A), pick(d), pick(s), ...rest].sort(() => randomInt(3) - 1).join("");
}

/** Tenant-wide free / trial SKUs that are not subscriptions the company pays for */
const FREE_SKUS = new Set(["FLOW_FREE", "POWER_BI_STANDARD", "TEAMS_EXPLORATORY", "TEAMS_COMMERCIAL_TRIAL", "MICROSOFT_BUSINESS_CENTER", "STREAM", "WINDOWS_STORE", "CCIBOTS_PRIVPREV_VIRAL", "DYN365_ENTERPRISE_P1_IW", "RMSBASIC", "POWERAPPS_VIRAL", "MCOPSTNC", "PROJECT_MADEIRA_PREVIEW_IW_SKU", "SPZA_IW", "MS_TEAMS_IW", "FORMS_PRO", "AAD_BASIC", "EXCHANGEDESKLESS_GOV_PREVIEW"]);
/** The paid names a company recognizes (the rest show their part number) */
const NAMES: Record<string, string> = {
  O365_BUSINESS_ESSENTIALS: "Microsoft 365 Business Basic",
  O365_BUSINESS_PREMIUM: "Microsoft 365 Business Standard",
  SPB: "Microsoft 365 Business Premium",
  SMB_BUSINESS_ESSENTIALS: "Microsoft 365 Business Basic",
  SMB_BUSINESS_PREMIUM: "Microsoft 365 Business Standard",
  O365_BUSINESS: "Microsoft 365 Apps for business",
  SPE_E3: "Microsoft 365 E3",
  SPE_E5: "Microsoft 365 E5",
  ENTERPRISEPACK: "Office 365 E3",
  ENTERPRISEPREMIUM: "Office 365 E5",
  STANDARDPACK: "Office 365 E1",
  EXCHANGESTANDARD: "Exchange Online (Plan 1)",
  EXCHANGEENTERPRISE: "Exchange Online (Plan 2)",
  EXCHANGEDESKLESS: "Exchange Online Kiosk",
  POWER_BI_PRO: "Power BI Pro",
  PROJECTPREMIUM: "Project Plan 5",
  PROJECTPROFESSIONAL: "Project Plan 3",
  VISIOCLIENT: "Visio Plan 2",
  EMS: "Enterprise Mobility + Security E3",
  EMSPREMIUM: "Enterprise Mobility + Security E5",
  ATP_ENTERPRISE: "Defender for Office 365 (Plan 1)",
  DESKLESSPACK: "Office 365 F3",
  SPE_F1: "Microsoft 365 F3",
  M365_F1: "Microsoft 365 F1",
  TEAMS_ESSENTIALS: "Microsoft Teams Essentials",
  MCOMEETADV: "Microsoft Teams Audio Conferencing",
  MCOEV: "Microsoft Teams Phone Standard",
  PHONESYSTEM_VIRTUALUSER: "Microsoft Teams Phone Resource Account",
  WIN10_VDA_E3: "Windows 10/11 Enterprise E3",
  INTUNE_A: "Intune",
};

export type Sku = { id: string; part: string; name: string; purchased: number; assigned: number; available: number };
export type MUser = { id: string; name: string; upn: string; enabled: boolean; title: string | null; licenses: string[]; created: string | null };

export const m365 = {
  /** Cheap check for the integration test */
  async ping(c: M365Creds) {
    await call(c, "GET", "/organization?$select=id");
  },
  async organization(c: M365Creds) {
    const j = await call(c, "GET", "/organization?$select=id,displayName,verifiedDomains");
    const o = (j?.value as any[])?.[0];
    return { name: String(o?.displayName ?? ""), domains: ((o?.verifiedDomains as { name: string; isDefault?: boolean }[]) ?? []).map((d) => ({ name: String(d.name), isDefault: Boolean(d.isDefault) })) };
  },
  /** Every subscription SKU of the tenant (paid or not) */
  async skus(c: M365Creds): Promise<(Sku & { free: boolean })[]> {
    const j = await call(c, "GET", "/subscribedSkus?$select=skuId,skuPartNumber,consumedUnits,prepaidUnits,capabilityStatus,appliesTo");
    return ((j?.value as any[]) ?? [])
      .filter((s) => s.appliesTo === "User")
      .map((s) => {
        const part = String(s.skuPartNumber);
        const enabled = Number(s.prepaidUnits?.enabled ?? 0);
        const consumed = Number(s.consumedUnits ?? 0);
        return { id: String(s.skuId), part, name: NAMES[part] ?? part.replace(/_/g, " "), purchased: enabled, assigned: consumed, available: Math.max(0, enabled - consumed), free: FREE_SKUS.has(part) || enabled >= 10000 || enabled === 0 };
      });
  },
  async users(c: M365Creds, o: { q?: string; token?: string; licensedOnly: boolean }, skuNames: Map<string, string>): Promise<{ users: MUser[]; next: string | null }> {
    const p = new URLSearchParams({ $select: "id,displayName,userPrincipalName,accountEnabled,assignedLicenses,jobTitle,createdDateTime", $top: "100", $count: "true" });
    const filters = ["accountEnabled eq true", ...(o.licensedOnly ? ["assignedLicenses/$count ne 0"] : [])];
    p.set("$filter", filters.join(" and "));
    p.set("$orderby", "displayName");
    const q = (o.q ?? "").replace(/["\\]/g, "").trim();
    if (q) p.set("$search", `"displayName:${q}" OR "userPrincipalName:${q}"`);
    if (o.token) p.set("$skiptoken", o.token);
    const j = await call(c, "GET", `/users?${p}`, undefined, true);
    const next = typeof j?.["@odata.nextLink"] === "string" ? new URL(j["@odata.nextLink"]).searchParams.get("$skiptoken") : null;
    const users = ((j?.value as any[]) ?? []).map((u) => ({
      id: String(u.id),
      name: String(u.displayName ?? u.userPrincipalName),
      upn: String(u.userPrincipalName),
      enabled: Boolean(u.accountEnabled),
      title: u.jobTitle ?? null,
      licenses: ((u.assignedLicenses as { skuId: string }[]) ?? []).map((l) => skuNames.get(String(l.skuId)) ?? String(l.skuId)),
      created: u.createdDateTime ?? null,
    }));
    return { users, next };
  },
  async createUser(c: M365Creds, u: { displayName: string; givenName?: string; surname?: string; upn: string; usageLocation: string; password: string }) {
    const j = await call(c, "POST", "/users", {
      accountEnabled: true,
      displayName: u.displayName,
      givenName: u.givenName,
      surname: u.surname,
      mailNickname: u.upn.split("@")[0].replace(/[^\w.-]/g, ""),
      userPrincipalName: u.upn,
      usageLocation: u.usageLocation,
      passwordProfile: { forceChangePasswordNextSignIn: true, password: u.password },
    });
    return { id: String(j.id), upn: String(j.userPrincipalName), name: String(j.displayName) };
  },
  async setUsageLocation(c: M365Creds, id: string, loc: string) {
    await call(c, "PATCH", `/users/${encodeURIComponent(id)}`, { usageLocation: loc });
  },
  async userLicenses(c: M365Creds, id: string): Promise<string[]> {
    const j = await call(c, "GET", `/users/${encodeURIComponent(id)}?$select=assignedLicenses`);
    return ((j?.assignedLicenses as { skuId: string }[]) ?? []).map((l) => String(l.skuId));
  },
  /** Deletes a user: Microsoft keeps it 30 days in « Deleted users », where it can be restored */
  async deleteUser(c: M365Creds, id: string) {
    await call(c, "DELETE", `/users/${encodeURIComponent(id)}`);
  },
  async assign(c: M365Creds, id: string, add: string[], remove: string[]) {
    await call(c, "POST", `/users/${encodeURIComponent(id)}/assignLicense`, { addLicenses: add.map((skuId) => ({ skuId, disabledPlans: [] })), removeLicenses: remove });
  },
};
