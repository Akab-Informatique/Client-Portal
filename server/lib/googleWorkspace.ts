import { createSign, randomInt, randomUUID } from "node:crypto";

/**
 * A company's own Google Workspace, reached with ITS service account (domain-wide delegation, impersonating a delegated admin of its own).
 * Nothing is shared between companies: every call uses the credentials of the signed-in company. Hosts are fixed (never taken from the
 * browser nor from the key file).
 */
export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/admin.directory.user",
  "https://www.googleapis.com/auth/admin.directory.user.security",
  "https://www.googleapis.com/auth/admin.directory.group",
  "https://www.googleapis.com/auth/apps.licensing",
  "https://www.googleapis.com/auth/drive",
];
/** What a company authorized before shared drives and security could be managed: still works (read the drives, users and groups) until it adds the two new scopes */
export const LEGACY_SCOPES = [
  "https://www.googleapis.com/auth/admin.directory.user",
  "https://www.googleapis.com/auth/admin.directory.group",
  "https://www.googleapis.com/auth/apps.licensing",
  "https://www.googleapis.com/auth/drive.readonly",
];
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DIRECTORY = "https://admin.googleapis.com/admin/directory/v1";
const LICENSING = "https://licensing.googleapis.com/apps/licensing/v1";
const DRIVE = "https://www.googleapis.com/drive/v3";

export type GoogleCreds = { serviceAccountKey?: string; adminEmail?: string };
export class GoogleError extends Error {
  constructor(
    public code: string,
    public status = 502,
  ) {
    super(code);
  }
}

type Key = { client_email: string; private_key: string };
export function parseKey(raw: string | undefined): Key {
  try {
    const k = JSON.parse(raw ?? "") as Partial<Key>;
    if (typeof k.client_email === "string" && /^[\w.+-]+@[\w.-]+$/.test(k.client_email) && typeof k.private_key === "string" && k.private_key.includes("PRIVATE KEY")) return { client_email: k.client_email, private_key: k.private_key };
  } catch {
    /* falls through */
  }
  throw new GoogleError("bad_key", 400);
}

const b64 = (x: string | Buffer) => Buffer.from(x).toString("base64url");
const tokens = new Map<string, { token: string; until: number }>();
const legacy = new Set<string>();

/** An access token for the delegated admin, kept in memory until a few minutes before it ends */
export async function tokenFor(c: GoogleCreds): Promise<string> {
  const key = parseKey(c.serviceAccountKey);
  const admin = (c.adminEmail ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin)) throw new GoogleError("bad_admin_email", 400);
  const cacheKey = `${key.client_email}|${admin}`;
  const hit = tokens.get(cacheKey);
  if (hit && hit.until > Date.now()) return hit.token;
  // the full set of scopes first; a company that only authorized the older four keeps working with those
  try {
    return await tokenWith(key, admin, cacheKey, legacy.has(cacheKey) ? LEGACY_SCOPES : GOOGLE_SCOPES);
  } catch (e) {
    if (e instanceof GoogleError && e.code === "not_delegated" && !legacy.has(cacheKey)) {
      const t = await tokenWith(key, admin, cacheKey, LEGACY_SCOPES);
      legacy.add(cacheKey);
      return t;
    }
    throw e;
  }
}
async function tokenWith(key: Key, admin: string, cacheKey: string, scopes: string[]): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64(JSON.stringify({ iss: key.client_email, sub: admin, scope: scopes.join(" "), aud: TOKEN_URL, iat, exp: iat + 3600 }));
  let sig: string;
  try {
    const signer = createSign("RSA-SHA256");
    signer.update(`${head}.${claims}`);
    sig = signer.sign(key.private_key).toString("base64url");
  } catch {
    throw new GoogleError("bad_key", 400);
  }
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${sig}` }),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))) as { error?: string };
    throw new GoogleError(e.error === "unauthorized_client" ? "not_delegated" : "unauthorized", res.status === 400 || res.status === 401 || res.status === 403 ? 403 : 502);
  }
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new GoogleError("unauthorized", 403);
  tokens.set(cacheKey, { token: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 300) * 1000 });
  return j.access_token;
}
export const forgetToken = () => {
  tokens.clear();
  legacy.clear();
};

async function call(c: GoogleCreds, method: string, url: string, body?: unknown): Promise<any> {
  const token = await tokenFor(c);
  const res = await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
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
    const msg = String(j?.error?.message ?? "").toLowerCase();
    if (res.status === 404) throw new GoogleError("not_found", 404);
    if (res.status === 409 || msg.includes("already exists") || msg.includes("duplicate")) throw new GoogleError("already_exists", 409);
    if (res.status === 401) throw new GoogleError("unauthorized", 403);
    if (res.status === 403) throw new GoogleError(msg.includes("not authorized") || msg.includes("insufficient") ? "not_delegated" : "forbidden", 403);
    if (res.status === 400) throw new GoogleError("rejected", 400);
    throw new GoogleError("unreachable", 502);
  }
  return j;
}

const enc = encodeURIComponent;
/** A user or group key (an email or a numeric id) as the browser may send it */
export const validKey = (k: string) => /^[\w.+@-]{1,255}$/.test(k);
export function tempPassword(): string {
  const a = "abcdefghjkmnpqrstuvwxyz";
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const d = "23456789";
  const all = a + A + d;
  const pick = (s: string) => s[randomInt(s.length)];
  const rest = Array.from({ length: 13 }, () => pick(all));
  return [pick(a), pick(A), pick(d), ...rest].sort(() => randomInt(3) - 1).join("");
}

export type GUser = { id: string; email: string; name: string; suspended: boolean; admin: boolean; lastLogin: string | null; orgUnit: string; created: string | null };
const mapUser = (u: any): GUser => ({
  id: String(u.id),
  email: String(u.primaryEmail),
  name: String(u.name?.fullName ?? u.primaryEmail),
  suspended: Boolean(u.suspended),
  admin: Boolean(u.isAdmin),
  lastLogin: u.lastLoginTime && !String(u.lastLoginTime).startsWith("1970") ? String(u.lastLoginTime) : null,
  orgUnit: String(u.orgUnitPath ?? "/"),
  created: u.creationTime ?? null,
});

export const google = {
  /** Cheap check used by the integration test: one user of the domain */
  async ping(c: GoogleCreds) {
    await call(c, "GET", `${DIRECTORY}/users?customer=my_customer&maxResults=1&fields=users(id)`);
  },
  async users(c: GoogleCreds, o: { q?: string; pageToken?: string }) {
    const p = new URLSearchParams({ customer: "my_customer", maxResults: "100", orderBy: "email", fields: "nextPageToken,users(id,primaryEmail,name/fullName,suspended,isAdmin,lastLoginTime,orgUnitPath,creationTime)" });
    if (o.q) p.set("query", `email:${o.q.replace(/[^\w.@+-]/g, "")}* OR name:${o.q.replace(/[^\w\s.@+-]/g, "")}*`);
    if (o.pageToken) p.set("pageToken", o.pageToken);
    const j = await call(c, "GET", `${DIRECTORY}/users?${p}`);
    return { users: ((j?.users as unknown[]) ?? []).map(mapUser), next: (j?.nextPageToken as string | undefined) ?? null };
  },
  async createUser(c: GoogleCreds, u: { email: string; givenName: string; familyName: string; password: string }) {
    const j = await call(c, "POST", `${DIRECTORY}/users`, { primaryEmail: u.email, name: { givenName: u.givenName, familyName: u.familyName }, password: u.password, changePasswordAtNextLogin: true });
    return mapUser(j);
  },
  async resetPassword(c: GoogleCreds, key: string, password: string) {
    await call(c, "PUT", `${DIRECTORY}/users/${enc(key)}`, { password, changePasswordAtNextLogin: true });
  },
  async setSuspended(c: GoogleCreds, key: string, suspended: boolean) {
    await call(c, "PUT", `${DIRECTORY}/users/${enc(key)}`, { suspended });
  },
  async userEmail(c: GoogleCreds, key: string): Promise<string> {
    const j = await call(c, "GET", `${DIRECTORY}/users/${enc(key)}?fields=primaryEmail`);
    return String(j?.primaryEmail ?? "").toLowerCase();
  },
  async groups(c: GoogleCreds) {
    const j = await call(c, "GET", `${DIRECTORY}/groups?customer=my_customer&maxResults=200&fields=groups(id,email,name,description,directMembersCount)`);
    return ((j?.groups as any[]) ?? []).map((g) => ({ id: String(g.id), email: String(g.email), name: String(g.name ?? g.email), description: String(g.description ?? ""), members: Number(g.directMembersCount ?? 0) }));
  },
  async createGroup(c: GoogleCreds, g: { email: string; name: string; description?: string }) {
    const j = await call(c, "POST", `${DIRECTORY}/groups`, { email: g.email, name: g.name, description: g.description ?? "" });
    return { id: String(j.id), email: String(j.email), name: String(j.name ?? j.email), description: String(j.description ?? ""), members: 0 };
  },
  async deleteGroup(c: GoogleCreds, key: string) {
    await call(c, "DELETE", `${DIRECTORY}/groups/${enc(key)}`);
  },
  async members(c: GoogleCreds, key: string) {
    const j = await call(c, "GET", `${DIRECTORY}/groups/${enc(key)}/members?maxResults=200&fields=members(id,email,role,type,status)`);
    return ((j?.members as any[]) ?? []).map((m) => ({ id: String(m.id ?? m.email), email: String(m.email), role: String(m.role ?? "MEMBER"), type: String(m.type ?? "USER") }));
  },
  async addMember(c: GoogleCreds, key: string, m: { email: string; role: "MEMBER" | "MANAGER" | "OWNER" }) {
    await call(c, "POST", `${DIRECTORY}/groups/${enc(key)}/members`, { email: m.email, role: m.role });
  },
  async removeMember(c: GoogleCreds, key: string, member: string) {
    await call(c, "DELETE", `${DIRECTORY}/groups/${enc(key)}/members/${enc(member)}`);
  },
  /** How many licenses are assigned, product by product (the products a customer admin can list); a product that is not in the account is skipped */
  async licenses(c: GoogleCreds, domain: string) {
    const out: { product: string; sku: string; assigned: number }[] = [];
    let blocked: GoogleError | null = null;
    for (const product of ["Google-Apps", "Google-Drive-storage", "Google-Vault", "101001", "101005", "101031", "101033", "101034"]) {
      let page: string | undefined;
      const per = new Map<string, number>();
      try {
        for (let i = 0; i < 20; i++) {
          const p = new URLSearchParams({ customerId: domain, maxResults: "1000" });
          if (page) p.set("pageToken", page);
          const j = await call(c, "GET", `${LICENSING}/product/${enc(product)}/users?${p}`);
          for (const it of (j?.items as { skuId?: string }[]) ?? []) per.set(String(it.skuId), (per.get(String(it.skuId)) ?? 0) + 1);
          page = j?.nextPageToken;
          if (!page) break;
        }
      } catch (e) {
        if (e instanceof GoogleError && (e.code === "not_found" || e.code === "forbidden" || e.code === "rejected")) {
          if (e.code !== "not_found") blocked = e;
          continue;
        }
        throw e;
      }
      for (const [sku, assigned] of per) out.push({ product, sku, assigned });
    }
    // nothing found AND Google refused the questions (wrong domain, missing delegation): say so instead of "no license"
    if (!out.length && blocked) throw blocked;
    return out;
  },
  async sharedDrives(c: GoogleCreds) {
    const out: { id: string; name: string; created: string | null }[] = [];
    let page: string | undefined;
    for (let i = 0; i < 10; i++) {
      const p = new URLSearchParams({ useDomainAdminAccess: "true", pageSize: "100", fields: "nextPageToken,drives(id,name,createdTime)" });
      if (page) p.set("pageToken", page);
      const j = await call(c, "GET", `${DRIVE}/drives?${p}`);
      for (const d of (j?.drives as any[]) ?? []) out.push({ id: String(d.id), name: String(d.name), created: d.createdTime ? String(d.createdTime).slice(0, 10) : null });
      page = j?.nextPageToken;
      if (!page) break;
    }
    return out;
  },
  async createDrive(c: GoogleCreds, name: string) {
    const j = await call(c, "POST", `${DRIVE}/drives?requestId=${enc(randomUUID())}&fields=id,name,createdTime`, { name });
    return { id: String(j.id), name: String(j.name), created: j.createdTime ? String(j.createdTime).slice(0, 10) : null };
  },
  async renameDrive(c: GoogleCreds, id: string, name: string) {
    await call(c, "PATCH", `${DRIVE}/drives/${enc(id)}?useDomainAdminAccess=true`, { name });
  },
  async driveMembers(c: GoogleCreds, id: string): Promise<DriveMember[]> {
    const out: DriveMember[] = [];
    let page: string | undefined;
    for (let i = 0; i < 10; i++) {
      const p = new URLSearchParams({ supportsAllDrives: "true", useDomainAdminAccess: "true", pageSize: "100", fields: "nextPageToken,permissions(id,emailAddress,role,type,displayName)" });
      if (page) p.set("pageToken", page);
      const j = await call(c, "GET", `${DRIVE}/files/${enc(id)}/permissions?${p}`);
      for (const m of (j?.permissions as any[]) ?? []) out.push({ id: String(m.id), email: String(m.emailAddress ?? ""), name: String(m.displayName ?? m.emailAddress ?? ""), role: String(m.role ?? "reader"), type: String(m.type ?? "user") });
      page = j?.nextPageToken;
      if (!page) break;
    }
    return out;
  },
  async addDriveMember(c: GoogleCreds, id: string, m: { email: string; role: DriveRole; type: "user" | "group" }) {
    await call(c, "POST", `${DRIVE}/files/${enc(id)}/permissions?supportsAllDrives=true&useDomainAdminAccess=true&sendNotificationEmail=false`, { type: m.type, role: m.role, emailAddress: m.email });
  },
  async setDriveMemberRole(c: GoogleCreds, id: string, permission: string, role: DriveRole) {
    await call(c, "PATCH", `${DRIVE}/files/${enc(id)}/permissions/${enc(permission)}?supportsAllDrives=true&useDomainAdminAccess=true`, { role });
  },
  async removeDriveMember(c: GoogleCreds, id: string, permission: string) {
    await call(c, "DELETE", `${DRIVE}/files/${enc(id)}/permissions/${enc(permission)}?supportsAllDrives=true&useDomainAdminAccess=true`);
  },

  // one user, in detail
  async user(c: GoogleCreds, key: string): Promise<GUserDetail> {
    const fields = "id,primaryEmail,name,suspended,isAdmin,isDelegatedAdmin,lastLoginTime,orgUnitPath,creationTime,aliases,recoveryEmail,recoveryPhone,isEnrolledIn2Sv,isEnforcedIn2Sv,changePasswordAtNextLogin,archived,organizations,phones";
    const j = await call(c, "GET", `${DIRECTORY}/users/${enc(key)}?projection=full&fields=${enc(fields)}`);
    const org = ((j?.organizations as any[]) ?? [])[0] ?? {};
    const phones = (j?.phones as any[]) ?? [];
    const phone = phones.find((p) => p?.type === "work") ?? phones[0] ?? {};
    return {
      ...mapUser(j),
      givenName: String(j?.name?.givenName ?? ""),
      familyName: String(j?.name?.familyName ?? ""),
      aliases: ((j?.aliases as string[]) ?? []).map(String),
      recoveryEmail: String(j?.recoveryEmail ?? ""),
      recoveryPhone: String(j?.recoveryPhone ?? ""),
      twoStep: Boolean(j?.isEnrolledIn2Sv),
      twoStepEnforced: Boolean(j?.isEnforcedIn2Sv),
      mustChangePassword: Boolean(j?.changePasswordAtNextLogin),
      archived: Boolean(j?.archived),
      title: String(org.title ?? ""),
      department: String(org.department ?? ""),
      workPhone: String(phone.value ?? ""),
    };
  },
  async updateUser(c: GoogleCreds, key: string, u: UserEdit) {
    const b: Record<string, unknown> = {};
    if (u.givenName !== undefined || u.familyName !== undefined) b.name = { ...(u.givenName !== undefined ? { givenName: u.givenName } : {}), ...(u.familyName !== undefined ? { familyName: u.familyName } : {}) };
    if (u.recoveryEmail !== undefined) b.recoveryEmail = u.recoveryEmail;
    if (u.recoveryPhone !== undefined) b.recoveryPhone = u.recoveryPhone;
    if (u.title !== undefined || u.department !== undefined) b.organizations = [{ primary: true, ...(u.title !== undefined ? { title: u.title } : {}), ...(u.department !== undefined ? { department: u.department } : {}) }];
    if (u.workPhone !== undefined) b.phones = u.workPhone ? [{ type: "work", value: u.workPhone }] : [];
    if (u.mustChangePassword !== undefined) b.changePasswordAtNextLogin = u.mustChangePassword;
    await call(c, "PATCH", `${DIRECTORY}/users/${enc(key)}`, b);
  },
  async addAlias(c: GoogleCreds, key: string, alias: string) {
    await call(c, "POST", `${DIRECTORY}/users/${enc(key)}/aliases`, { alias });
  },
  async removeAlias(c: GoogleCreds, key: string, alias: string) {
    await call(c, "DELETE", `${DIRECTORY}/users/${enc(key)}/aliases/${enc(alias)}`);
  },
  async userGroups(c: GoogleCreds, key: string) {
    const j = await call(c, "GET", `${DIRECTORY}/groups?userKey=${enc(key)}&maxResults=200&fields=groups(id,email,name)`);
    return ((j?.groups as any[]) ?? []).map((g) => ({ id: String(g.id), email: String(g.email), name: String(g.name ?? g.email) }));
  },
  /** Signs the person out of every session and device (needs the security scope) */
  async signOut(c: GoogleCreds, key: string) {
    await call(c, "POST", `${DIRECTORY}/users/${enc(key)}/signOut`);
  },
  /** Turns off their two-step verification so they can set it up again (needs the security scope) */
  async turnOffTwoStep(c: GoogleCreds, key: string) {
    await call(c, "POST", `${DIRECTORY}/users/${enc(key)}/twoStepVerification/turnOff`);
  },
  /** New backup codes (the old ones stop working); shown once */
  async backupCodes(c: GoogleCreds, key: string): Promise<string[]> {
    await call(c, "POST", `${DIRECTORY}/users/${enc(key)}/verificationCodes/generate`);
    const j = await call(c, "GET", `${DIRECTORY}/users/${enc(key)}/verificationCodes`);
    return ((j?.items as any[]) ?? []).map((i) => String(i.verificationCode));
  },
};
export type DriveRole = "organizer" | "fileOrganizer" | "writer" | "commenter" | "reader";
export type DriveMember = { id: string; email: string; name: string; role: string; type: string };
export type UserEdit = { givenName?: string; familyName?: string; recoveryEmail?: string; recoveryPhone?: string; title?: string; department?: string; workPhone?: string; mustChangePassword?: boolean };
export type GUserDetail = GUser & { givenName: string; familyName: string; aliases: string[]; recoveryEmail: string; recoveryPhone: string; twoStep: boolean; twoStepEnforced: boolean; mustChangePassword: boolean; archived: boolean; title: string; department: string; workPhone: string };
