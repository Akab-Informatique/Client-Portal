import { M365Error, isGuid, m365Token, tempPassword, validId } from "../m365Tenant.ts";
import { CAPABILITIES, type AuditEvent, type CaPolicy, type Capability, type CapabilityState, type DirUser, type InboxRule, type OAuthGrant, type ResponseAction, type SignIn } from "../../../shared/itdr.ts";
import { PRIVILEGED_ROLES } from "../../../shared/itdr.ts";

/**
 * Thin, typed Microsoft Graph reads and response actions for ITDR. The host is fixed, paging follows `@odata.nextLink` only when it stays
 * on the Graph host, a 429 is retried once, every call has a 20 s timeout. Errors are `M365Error` with a stable code:
 * `not_permitted` (permission missing), `license_required` (Entra P1/P2 missing), `not_found`, `rate_limited`, `unauthorized`, `rejected`, `unreachable`.
 */
export type TenantCreds = { tenantId: string; clientId: string; clientSecret: string };

const HOST = "https://graph.microsoft.com/";
const BASE = "https://graph.microsoft.com/v1.0";
const MAX_RETRY_WAIT_MS = 30_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function raw(c: TenantCreds, method: string, urlOrPath: string, body?: unknown, retried = false): Promise<any> {
  const url = urlOrPath.startsWith("https://") ? urlOrPath : `${BASE}${urlOrPath}`;
  if (!url.startsWith(HOST)) throw new M365Error("rejected", 400);
  const token = await m365Token(c);
  const res = await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${token}`, accept: "application/json", ConsistencyLevel: "eventual", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429 && !retried) {
    const after = Number(res.headers.get("retry-after") ?? "5");
    await wait(Math.min(MAX_RETRY_WAIT_MS, Math.max(1, Number.isFinite(after) ? after : 5) * 1000));
    return raw(c, method, urlOrPath, body, true);
  }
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
    if (res.status === 429) throw new M365Error("rate_limited", 429);
    if (res.status === 404) throw new M365Error("not_found", 404);
    if (res.status === 401) throw new M365Error("unauthorized", 403);
    if (res.status === 403 || res.status === 402) {
      if (code.includes("NonPremium") || msg.includes("premium") || msg.includes("license") || msg.includes("licence") || msg.includes("p1") || msg.includes("p2")) throw new M365Error("license_required", 403);
      throw new M365Error("not_permitted", 403);
    }
    if (res.status === 400 || res.status === 409) {
      if (msg.includes("license") || msg.includes("premium")) throw new M365Error("license_required", 400);
      throw new M365Error("rejected", 400);
    }
    throw new M365Error("unreachable", 502);
  }
  return j;
}

/** Every item of a collection, following nextLink (server side only), up to `max` items */
async function pages(c: TenantCreds, path: string, max = 5000, maxPages = 60, onPage?: (count: number) => void): Promise<any[]> {
  const out: any[] = [];
  let next: string | null = path;
  for (let i = 0; next && i < maxPages && out.length < max; i++) {
    const j: any = await raw(c, "GET", next);
    out.push(...((j?.value as any[]) ?? []));
    if (onPage) onPage(out.length);
    const nl: unknown = j?.["@odata.nextLink"];
    next = typeof nl === "string" && nl.startsWith(HOST) ? nl : null;
  }
  return out.slice(0, max);
}

const s = (v: unknown) => (v == null ? "" : String(v));
function sinceOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new M365Error("rejected", 400);
  return d.toISOString();
}

// ── Users (with roles, MFA registration and risk) ──
export async function gUsers(c: TenantCreds, notes?: Partial<Record<Capability, CapabilityState>>): Promise<DirUser[]> {
  const fields = "id,displayName,userPrincipalName,accountEnabled,createdDateTime,userType";
  let raws: any[];
  try {
    raws = await pages(c, `/users?$select=${fields},signInActivity&$top=999`, 50_000);
  } catch (e) {
    if (e instanceof M365Error && (e.code === "not_permitted" || e.code === "license_required")) raws = await pages(c, `/users?$select=${fields}&$top=999`, 50_000);
    else throw e;
  }
  const note = (k: Capability, e: unknown) => {
    if (notes) notes[k] = { ok: false, error: e instanceof M365Error ? e.code : "unreachable" };
  };

  // directory roles
  const roles = new Map<string, string[]>();
  try {
    const dr = await pages(c, "/directoryRoles?$select=id,displayName", 200);
    for (const r of dr) {
      if (!isGuid(s(r.id))) continue;
      try {
        const members = await pages(c, `/directoryRoles/${r.id}/members?$select=id&$top=999`, 5000);
        for (const m of members) {
          const arr = roles.get(s(m.id)) ?? [];
          arr.push(s(r.displayName));
          roles.set(s(m.id), arr);
        }
      } catch {
        /* one role unreadable: keep going */
      }
    }
    if (notes) notes.roles = { ok: true };
  } catch (e) {
    note("roles", e);
  }

  // MFA registration
  const mfa = new Map<string, { registered: boolean; methods: string[] }>();
  try {
    const reg = await pages(c, "/reports/authenticationMethods/userRegistrationDetails?$top=999", 50_000);
    for (const r of reg) mfa.set(s(r.id), { registered: Boolean(r.isMfaRegistered), methods: ((r.methodsRegistered as string[]) ?? []).map(String) });
    if (notes) notes.methods = { ok: true };
  } catch (e) {
    note("methods", e);
  }

  // Entra ID Protection risk
  const risk = new Map<string, { level: DirUser["riskLevel"]; state: string }>();
  let riskOk = false;
  try {
    const rr = await pages(c, "/identityProtection/riskyUsers?$top=500", 20_000);
    for (const r of rr) {
      const state = s(r.riskState);
      const active = state === "atRisk" || state === "confirmedCompromised";
      const lv = s(r.riskLevel).toLowerCase();
      risk.set(s(r.id), { level: active ? (lv === "low" || lv === "medium" || lv === "high" ? lv : "low") : "none", state });
    }
    riskOk = true;
    if (notes) notes.risk = { ok: true };
  } catch (e) {
    note("risk", e);
  }
  const rolesOk = !notes || notes.roles?.ok !== false;
  const mfaOk = mfa.size > 0 || !notes || notes.methods?.ok !== false;

  return raws
    .filter((u) => isGuid(s(u.id)))
    .map((u): DirUser => {
      const id = s(u.id);
      const m = mfa.get(id);
      const rk = risk.get(id);
      const last = u.signInActivity?.lastSignInDateTime ?? u.signInActivity?.lastNonInteractiveSignInDateTime ?? null;
      void rolesOk;
      return {
        id,
        upn: s(u.userPrincipalName),
        name: s(u.displayName) || s(u.userPrincipalName),
        enabled: u.accountEnabled !== false,
        createdAt: s(u.createdDateTime),
        lastSignInAt: last ? s(last) : null,
        isGuest: s(u.userType).toLowerCase() === "guest" || s(u.userPrincipalName).includes("#EXT#"),
        roles: roles.get(id) ?? [],
        mfaRegistered: m ? m.registered : mfaOk && mfa.size > 0 ? false : null,
        methods: m?.methods ?? [],
        riskLevel: riskOk ? (rk?.level ?? "none") : "unknown",
        riskState: rk?.state ?? (riskOk ? "none" : ""),
      };
    });
}

// ── Sign-ins ──
export async function gSignIns(c: TenantCreds, sinceIso: string, max = 20_000, opts?: { maxPages?: number; onPage?: (count: number) => void }): Promise<SignIn[]> {
  const since = sinceOf(sinceIso);
  const list = await pages(c, `/auditLogs/signIns?$filter=${encodeURIComponent(`createdDateTime ge ${since}`)}&$top=500`, max, opts?.maxPages ?? 80, opts?.onPage);
  return list.map((r): SignIn => {
    const loc = r.location ?? {};
    const dd = r.deviceDetail ?? {};
    const err = Number(r.status?.errorCode ?? 0);
    const req = s(r.authenticationRequirement);
    return {
      id: s(r.id),
      at: s(r.createdDateTime),
      userId: s(r.userId),
      upn: s(r.userPrincipalName),
      app: s(r.appDisplayName),
      ip: s(r.ipAddress),
      country: s(loc.countryOrRegion).slice(0, 2).toUpperCase(),
      city: s(loc.city),
      lat: typeof loc.geoCoordinates?.latitude === "number" ? loc.geoCoordinates.latitude : null,
      lon: typeof loc.geoCoordinates?.longitude === "number" ? loc.geoCoordinates.longitude : null,
      ok: err === 0,
      errorCode: err,
      failure: err === 0 ? "" : s(r.status?.failureReason).slice(0, 160),
      client: s(r.clientAppUsed),
      mfa: req === "multiFactorAuthentication" ? true : req === "singleFactorAuthentication" ? false : null,
      riskLevel: s(r.riskLevelDuringSignIn) || "none",
      device: [s(dd.operatingSystem), s(dd.browser)].filter(Boolean).join(" · ").slice(0, 120),
      compliant: typeof dd.isCompliant === "boolean" ? dd.isCompliant : null,
    };
  });
}

// ── Directory audit ──
export async function gAudit(c: TenantCreds, sinceIso: string, opts?: { max?: number; maxPages?: number; onPage?: (count: number) => void }): Promise<AuditEvent[]> {
  const since = sinceOf(sinceIso);
  const list = await pages(c, `/auditLogs/directoryAudits?$filter=${encodeURIComponent(`activityDateTime ge ${since}`)}&$top=200`, opts?.max ?? 5000, opts?.maxPages ?? 40, opts?.onPage);
  return list.map((r): AuditEvent => {
    const actor = r.initiatedBy?.user?.userPrincipalName ?? r.initiatedBy?.app?.displayName ?? r.initiatedBy?.user?.displayName ?? "";
    const t = (r.targetResources as any[])?.[0] ?? {};
    return {
      id: s(r.id),
      at: s(r.activityDateTime),
      activity: s(r.activityDisplayName),
      category: s(r.category),
      actor: s(actor),
      target: s(t.userPrincipalName || t.displayName || t.id),
      targetType: s(t.type),
      result: s(r.result),
      detail: {
        modified: ((t.modifiedProperties as any[]) ?? []).slice(0, 12).map((p) => ({ name: s(p.displayName), old: s(p.oldValue).slice(0, 300), new: s(p.newValue).slice(0, 300) })),
      },
    };
  });
}

// ── Inbox rules (capped, polite: a few at a time) ──
const addrs = (a: any): string[] => ((a as any[]) ?? []).map((x) => s(x?.emailAddress?.address)).filter(Boolean);
export async function gInboxRules(c: TenantCreds, userIds: { id: string; upn: string }[]): Promise<InboxRule[]> {
  const out: InboxRule[] = [];
  let failures = 0;
  let permission = 0;
  const targets = userIds.filter((u) => isGuid(u.id)).slice(0, 300);
  for (let i = 0; i < targets.length; i += 4) {
    await Promise.all(
      targets.slice(i, i + 4).map(async (u) => {
        try {
          const j = await raw(c, "GET", `/users/${u.id}/mailFolders/inbox/messageRules`);
          for (const r of (j?.value as any[]) ?? []) {
            const a = r.actions ?? {};
            out.push({
              id: s(r.id),
              userId: u.id,
              upn: u.upn,
              name: s(r.displayName).slice(0, 200),
              enabled: r.isEnabled !== false,
              forwardTo: [...addrs(a.forwardTo), ...addrs(a.forwardAsAttachmentTo)],
              redirectTo: addrs(a.redirectTo),
              deletes: Boolean(a.delete || a.permanentDelete),
              markRead: Boolean(a.markAsRead),
              moveTo: s(a.moveToFolder),
            });
          }
        } catch (e) {
          if (e instanceof M365Error && e.code === "not_found") return; // no mailbox
          failures++;
          if (e instanceof M365Error && (e.code === "not_permitted" || e.code === "license_required")) permission++;
        }
      }),
    );
    if (permission >= 3 && out.length === 0) break;
  }
  if (targets.length > 0 && out.length === 0 && permission > 0 && failures >= Math.min(targets.length, 3)) throw new M365Error("not_permitted", 403);
  return out;
}

// ── OAuth consents ──
export async function gGrants(c: TenantCreds): Promise<OAuthGrant[]> {
  const grants = await pages(c, "/oauth2PermissionGrants?$top=500", 5000);
  const sps = new Map<string, { name: string; appId: string; verified: boolean | null }>();
  try {
    for (const p of await pages(c, "/servicePrincipals?$select=id,displayName,appId,verifiedPublisher&$top=999", 20_000)) {
      sps.set(s(p.id), { name: s(p.displayName), appId: s(p.appId), verified: p.verifiedPublisher ? Boolean(p.verifiedPublisher.verifiedPublisherId) : false });
    }
  } catch {
    /* names are a bonus */
  }
  return grants.map((g): OAuthGrant => {
    const sp = sps.get(s(g.clientId));
    return {
      id: s(g.id),
      app: sp?.name ?? s(g.clientId),
      appId: sp?.appId ?? s(g.clientId),
      user: g.consentType === "AllPrincipals" ? "" : s(g.principalId),
      scopes: s(g.scope).split(/\s+/).filter(Boolean),
      consentType: g.consentType === "AllPrincipals" ? "AllPrincipals" : "Principal",
      publisherVerified: sp ? sp.verified : null,
    };
  });
}

// ── Conditional Access ──
export async function gPolicies(c: TenantCreds): Promise<CaPolicy[]> {
  const list = await pages(c, "/identity/conditionalAccess/policies", 500);
  return list.map((p): CaPolicy => {
    const types = ((p.conditions?.clientAppTypes as string[]) ?? []).map(String);
    const controls = ((p.grantControls?.builtInControls as string[]) ?? []).map(String);
    const apps = ((p.conditions?.applications?.includeApplications as string[]) ?? []).map(String);
    const state = s(p.state);
    return {
      id: s(p.id),
      name: s(p.displayName),
      state: state === "enabled" || state === "disabled" ? state : "enabledForReportingButNotEnforced",
      blocksLegacy: controls.includes("block") && (types.includes("exchangeActiveSync") || types.includes("other")),
      requiresMfa: controls.includes("mfa") || Boolean(p.grantControls?.authenticationStrength),
      appliesToAll: apps.includes("All"),
    };
  });
}

// ── One user's authentication methods ──
export async function gUserMethods(c: TenantCreds, userId: string): Promise<{ id: string; type: string; detail: string }[]> {
  if (!isGuid(userId)) throw new M365Error("rejected", 400);
  const j = await raw(c, "GET", `/users/${userId}/authentication/methods`);
  return ((j?.value as any[]) ?? []).map((m) => {
    const type = s(m["@odata.type"]).replace("#microsoft.graph.", "").replace(/AuthenticationMethod$/, "");
    const detail = s(m.displayName || m.phoneNumber || m.emailAddress || m.deviceTag || "").slice(0, 120);
    return { id: s(m.id), type, detail };
  });
}

// ── Response actions ──
export async function gAction(c: TenantCreds, action: ResponseAction, userId: string, extra?: { ruleId?: string; upn?: string }): Promise<{ tempPassword?: string }> {
  if (!isGuid(userId)) throw new M365Error("rejected", 400);
  switch (action) {
    case "revoke_sessions":
      await raw(c, "POST", `/users/${userId}/revokeSignInSessions`, {});
      return {};
    case "disable_account":
      await raw(c, "PATCH", `/users/${userId}`, { accountEnabled: false });
      return {};
    case "enable_account":
      await raw(c, "PATCH", `/users/${userId}`, { accountEnabled: true });
      return {};
    case "force_password_change": {
      const pw = tempPassword();
      await raw(c, "PATCH", `/users/${userId}`, { passwordProfile: { password: pw, forceChangePasswordNextSignIn: true } });
      return { tempPassword: pw };
    }
    case "confirm_compromised":
      await raw(c, "POST", "/identityProtection/riskyUsers/confirmCompromised", { userIds: [userId] });
      return {};
    case "dismiss_risk":
      await raw(c, "POST", "/identityProtection/riskyUsers/dismiss", { userIds: [userId] });
      return {};
    case "delete_inbox_rule": {
      const rid = extra?.ruleId ?? "";
      if (!rid || !validId(rid)) throw new M365Error("rejected", 400);
      await raw(c, "DELETE", `/users/${userId}/mailFolders/inbox/messageRules/${encodeURIComponent(rid)}`);
      return {};
    }
    default:
      throw new M365Error("rejected", 400);
  }
}

// ── Probe: what can this tenant's app read? ──
const state = (e: unknown): CapabilityState => ({ ok: false, error: e instanceof M365Error ? e.code : "unreachable" });
async function tryCall(path: string, c: TenantCreds): Promise<CapabilityState> {
  try {
    await raw(c, "GET", path);
    return { ok: true };
  } catch (e) {
    return state(e);
  }
}
function tokenRoles(token: string): string[] {
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { roles?: string[] };
    return Array.isArray(p.roles) ? p.roles : [];
  } catch {
    return [];
  }
}

export async function gProbe(c: TenantCreds): Promise<Partial<Record<Capability, CapabilityState>>> {
  const token = await m365Token(c); // a bad secret / tenant throws here
  const out: Partial<Record<Capability, CapabilityState>> = {};
  out.users = await tryCall("/users?$top=1&$select=id", c);
  out.signins = await tryCall("/auditLogs/signIns?$top=1", c);
  out.audit = await tryCall("/auditLogs/directoryAudits?$top=1", c);
  out.risk = await tryCall("/identityProtection/riskyUsers?$top=1", c);
  out.methods = await tryCall("/reports/authenticationMethods/userRegistrationDetails?$top=1", c);
  out.policies = await tryCall("/identity/conditionalAccess/policies?$top=1", c);
  out.apps = await tryCall("/oauth2PermissionGrants?$top=1", c);
  out.roles = await tryCall("/directoryRoles?$top=1", c);
  // mailbox rules: try a few users, a user with no mailbox (404) is not a permission problem
  try {
    const j = await raw(c, "GET", "/users?$top=3&$select=id");
    const ids = ((j?.value as any[]) ?? []).map((u) => s(u.id)).filter(isGuid);
    let res: CapabilityState = { ok: true };
    for (const id of ids) {
      try {
        await raw(c, "GET", `/users/${id}/mailFolders/inbox/messageRules?$top=1`);
        res = { ok: true };
        break;
      } catch (e) {
        if (e instanceof M365Error && e.code === "not_found") continue;
        res = state(e);
        break;
      }
    }
    out.mail_rules = res;
  } catch (e) {
    out.mail_rules = state(e);
  }
  // sent-mail forensics: read a sent-items folder of one of a few users (no mailbox = 404, not a permission problem)
  try {
    const j = await raw(c, "GET", "/users?$top=3&$select=id");
    const ids = ((j?.value as any[]) ?? []).map((u) => s(u.id)).filter(isGuid);
    let res: CapabilityState = { ok: true };
    for (const id of ids) {
      try {
        await raw(c, "GET", `/users/${id}/mailFolders/sentitems/messages?$top=1&$select=id`);
        res = { ok: true };
        break;
      } catch (e) {
        if (e instanceof M365Error && e.code === "not_found") continue;
        res = state(e);
        break;
      }
    }
    out.mail_forensics = res;
  } catch (e) {
    out.mail_forensics = state(e);
  }
  // actions are never tried (they would change something): the app roles in the token say what is granted
  const roles = new Set(tokenRoles(token));
  const needed = ["User.ReadWrite.All", "User.RevokeSessions.All"];
  const missing = needed.filter((r) => !roles.has(r));
  out.actions = missing.length === 0 ? { ok: true } : { ok: false, error: `missing:${missing.join(",")}` };
  out.mail_purge = roles.has("Mail.ReadWrite") ? { ok: true } : { ok: false, error: "missing:Mail.ReadWrite" };
  for (const k of CAPABILITIES) if (!out[k]) out[k] = { ok: false, error: "unknown" };
  return out;
}

export const isPrivileged = (roles: string[]) => roles.some((r) => PRIVILEGED_ROLES.includes(r));
