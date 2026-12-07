/**
 * ITDR detections: PURE functions over data already collected (no I/O, deterministic with `now`).
 * One Finding = one thing to look at; its `fingerprint` is stable so the same finding is the same alert (it counts, never floods).
 */
import { LEGACY_CLIENTS, PRIVILEGED_ROLES, type AuditEvent, type CaPolicy, type DetectionKind, type DirUser, type InboxRule, type OAuthGrant, type Severity, type SignIn } from "../../../shared/itdr";

export type Finding = { kind: DetectionKind; severity: Severity; title: string; userId: string | null; upn: string | null; detail: Record<string, unknown>; fingerprint: string };
export type DetectInput = { now: Date; users: DirUser[]; signIns: SignIn[]; audit: AuditEvent[]; rules: InboxRule[]; grants: OAuthGrant[]; policies: CaPolicy[]; known?: { seen: Set<string> } };

const HOUR = 3_600_000;
const MIN = 60_000;
const DAY = 86_400_000;
/** Sign-in results that are an interruption (MFA prompt, "stay signed in?"), not a failure of the credentials */
const INTERRUPT_CODES = new Set([50074, 50076, 50072, 50158, 50140, 500121, 50079]);
const LEGACY = new Set(LEGACY_CLIENTS.map((c) => c.toLowerCase()));
const PRIV = new Set(PRIVILEGED_ROLES.map((r) => r.toLowerCase()));
const TOP_ROLES = new Set(["global administrator", "privileged role administrator", "privileged authentication administrator"]);

const t = (iso: string) => Date.parse(iso);
const hourKey = (ms: number) => new Date(ms).toISOString().slice(0, 13);
const iso = (ms: number) => new Date(ms).toISOString();
const lc = (s: string | null | undefined) => (s ?? "").toLowerCase();
const isPriv = (u: DirUser | undefined) => !!u && u.roles.some((r) => PRIV.has(r.toLowerCase()));
const isTop = (u: DirUser | undefined) => !!u && u.roles.some((r) => TOP_ROLES.has(r.toLowerCase()));
const SEV_ORDER: Severity[] = ["info", "low", "medium", "high", "critical"];
const down = (s: Severity): Severity => SEV_ORDER[Math.max(0, SEV_ORDER.indexOf(s) - 1)];
const isFailure = (s: SignIn) => !s.ok && !INTERRUPT_CODES.has(s.errorCode);

function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function emailsIn(list: string[]): string[] {
  const out: string[] = [];
  for (const s of list) for (const m of s.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) out.push(m.toLowerCase());
  return out;
}
const domainOf = (addr: string) => addr.split("@")[1] ?? "";

// ---------- shared assessments (also used by the posture) ----------

/** Is this inbox rule suspicious, and how much? null = ordinary rule */
export function assessRule(r: InboxRule): { severity: Severity; reason: "external_forward" | "internal_forward" | "delete" | "hide"; external: string[]; targets: string[] } | null {
  if (!r.enabled) return null;
  const targets = emailsIn([...(r.forwardTo ?? []), ...(r.redirectTo ?? [])]);
  const own = domainOf(lc(r.upn));
  const external = targets.filter((a) => {
    const d = domainOf(a);
    return own ? d !== own && !d.endsWith("." + own) : true;
  });
  if (external.length) return { severity: "critical", reason: "external_forward", external, targets };
  if (targets.length || (r.forwardTo?.length ?? 0) + (r.redirectTo?.length ?? 0) > 0) return { severity: "high", reason: "internal_forward", external: [], targets };
  if (r.deletes) return { severity: r.markRead ? "high" : "medium", reason: "delete", external: [], targets: [] };
  if (r.markRead && /rss|abonnements|subscriptions|archive|conversation history|historique des conversations|flux/i.test(r.moveTo || "")) return { severity: "high", reason: "hide", external: [], targets: [] };
  return null;
}

const BASIC_SCOPES = new Set(["openid", "profile", "email", "user.read", "offline_access"]);
const RISKY_SCOPES = new Set(
  [
    "Mail.ReadWrite", "Mail.Read", "Mail.Send", "Mail.ReadWrite.All", "Mail.Read.All", "Mail.Send.All", "MailboxSettings.ReadWrite",
    "Files.ReadWrite.All", "Files.Read.All", "Sites.ReadWrite.All", "Sites.FullControl.All", "full_access_as_app", "EWS.AccessAsUser.All", "Directory.ReadWrite.All",
    "User.ReadWrite.All", "Application.ReadWrite.All", "RoleManagement.ReadWrite.Directory", "Contacts.ReadWrite", "Calendars.ReadWrite", "Chat.ReadWrite", "Notes.ReadWrite.All",
  ].map((s) => s.toLowerCase()),
);

/** Is this app consent risky? Apps with a verified publisher are never flagged. null = fine */
export function assessGrant(g: OAuthGrant): { severity: Severity; risky: string[] } | null {
  if (g.publisherVerified === true) return null;
  const scopes = (g.scopes ?? []).map((s) => s.trim()).filter(Boolean);
  const risky = scopes.filter((s) => RISKY_SCOPES.has(s.toLowerCase()));
  const nonBasic = scopes.filter((s) => !BASIC_SCOPES.has(s.toLowerCase()));
  const all = g.consentType === "AllPrincipals";
  if (risky.length) {
    const severity: Severity = all && g.publisherVerified === false ? "critical" : g.publisherVerified === false || all ? "high" : "medium";
    return { severity, risky };
  }
  if (all && nonBasic.length) return { severity: g.publisherVerified === false ? "medium" : "low", risky: nonBasic };
  return null;
}

// ---------- detections ----------

type Ctx = { byId: Map<string, DirUser>; byUpn: Map<string, DirUser>; now: number; known: Set<string> };

function userOf(ctx: Ctx, idOrUpn: string | null | undefined): DirUser | undefined {
  if (!idOrUpn) return undefined;
  return ctx.byId.get(idOrUpn) ?? ctx.byUpn.get(idOrUpn.toLowerCase());
}

function impossibleTravel(signIns: SignIn[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const byUser = groupBy(signIns.filter((s) => s.ok && s.lat != null && s.lon != null && s.ip), (s) => s.userId);
  for (const [userId, list] of byUser) {
    list.sort((a, b) => t(a.at) - t(b.at));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      if (a.ip === b.ip) continue;
      const dtMs = t(b.at) - t(a.at);
      if (!(dtMs >= 0)) continue;
      const dtH = Math.max(dtMs / HOUR, 1 / 60);
      if (a.country && a.country === b.country && dtMs < 2 * HOUR) continue;
      const km = haversineKm(a.lat as number, a.lon as number, b.lat as number, b.lon as number);
      if (km <= 500) continue;
      const speed = km / dtH;
      if (speed <= 900) continue;
      const u = userOf(ctx, userId);
      out.push({
        kind: "impossible_travel",
        severity: isPriv(u) ? "critical" : "high",
        title: `Déplacement impossible : ${b.upn || a.upn} (${a.city || a.country || "?"} → ${b.city || b.country || "?"})`,
        userId,
        upn: b.upn || a.upn || null,
        detail: {
          from: { ip: a.ip, country: a.country, city: a.city, at: a.at, app: a.app },
          to: { ip: b.ip, country: b.country, city: b.city, at: b.at, app: b.app },
          ips: [a.ip, b.ip],
          countries: [a.country, b.country],
          distanceKm: Math.round(km),
          minutes: Math.round(dtMs / MIN),
          speedKmh: Math.round(speed),
        },
        fingerprint: `impossible_travel:${userId}:${a.ip}:${b.ip}:${hourKey(t(b.at))}`,
      });
    }
  }
  return out;
}

function newCountry(signIns: SignIn[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const byUser = groupBy(signIns.filter((s) => s.ok), (s) => s.userId);
  for (const [userId, list] of byUser) {
    list.sort((a, b) => t(a.at) - t(b.at));
    const seen = new Set<string>();
    let prior = 0;
    for (const s of list) {
      const c = s.country;
      if (c && !seen.has(c) && prior >= 5 && seen.size > 0 && !ctx.known.has(`${userId}:${c}`)) {
        const u = userOf(ctx, userId);
        out.push({
          kind: "new_country",
          severity: isPriv(u) ? "high" : "medium",
          title: `Nouveau pays de connexion : ${s.upn} depuis ${c}`,
          userId,
          upn: s.upn || null,
          detail: { country: c, city: s.city, ip: s.ip, at: s.at, app: s.app, previousCountries: [...seen].sort(), priorSignIns: prior },
          fingerprint: `new_country:${userId}:${c}`,
        });
      }
      if (c) seen.add(c);
      prior++;
    }
  }
  return out;
}

function passwordSpray(signIns: SignIn[]): Finding[] {
  const out: Finding[] = [];
  const fails = signIns.filter((s) => isFailure(s) && s.ip);
  const groups = groupBy(fails, (s) => `${s.ip}|${hourKey(t(s.at))}`);
  for (const [key, list] of groups) {
    const accounts = new Set(list.map((s) => s.userId || s.upn));
    if (accounts.size < 8) continue;
    const [ip, hour] = key.split("|");
    const ms = t(list[0].at);
    const targeted = new Set(list.map((s) => s.userId));
    const hit = signIns.find((s) => s.ok && s.ip === ip && hourKey(t(s.at)) === hour && targeted.has(s.userId));
    out.push({
      kind: "password_spray",
      severity: hit ? "critical" : "high",
      title: `Pulvérisation de mots de passe depuis ${ip} (${accounts.size} comptes)`,
      userId: null,
      upn: null,
      detail: {
        ips: [ip],
        accounts: accounts.size,
        failures: list.length,
        countries: [...new Set(list.map((s) => s.country).filter(Boolean))],
        hour: `${hour}:00Z`,
        firstAt: iso(Math.min(...list.map((s) => t(s.at)))),
        lastAt: iso(Math.max(...list.map((s) => t(s.at)))),
        sampleUsers: [...new Set(list.map((s) => s.upn))].slice(0, 10),
        succeededAfter: hit ? hit.upn : null,
        hourStart: iso(ms),
      },
      fingerprint: `password_spray:${ip}:${hour}`,
    });
  }
  return out;
}

function bruteForce(signIns: SignIn[]): Finding[] {
  const out = new Map<string, Finding>();
  const byUser = groupBy(signIns.filter((s) => s.userId), (s) => s.userId);
  for (const [userId, all] of byUser) {
    const fails = all.filter(isFailure).sort((a, b) => t(a.at) - t(b.at));
    let i = 0;
    while (i < fails.length) {
      let j = i;
      while (j + 1 < fails.length && t(fails[j + 1].at) - t(fails[i].at) <= 30 * MIN) j++;
      const n = j - i + 1;
      if (n >= 10) {
        const first = t(fails[i].at);
        const last = t(fails[j].at);
        const success = all.find((s) => s.ok && t(s.at) >= last && t(s.at) <= last + 30 * MIN);
        const fp = `brute_force:${userId}:${hourKey(first)}`;
        const slice = fails.slice(i, j + 1);
        const prev = out.get(fp);
        if (!prev || (prev.detail.failures as number) < n) {
          out.set(fp, {
            kind: "brute_force",
            severity: success ? "high" : "medium",
            title: `Force brute sur ${fails[i].upn} (${n} échecs en 30 min${success ? ", suivis d'une réussite" : ""})`,
            userId,
            upn: fails[i].upn || null,
            detail: {
              failures: n,
              ips: [...new Set(slice.map((s) => s.ip).filter(Boolean))],
              countries: [...new Set(slice.map((s) => s.country).filter(Boolean))],
              firstAt: iso(first),
              lastAt: iso(last),
              succeededAfter: success ? { at: success.at, ip: success.ip, country: success.country } : null,
            },
            fingerprint: fp,
          });
        }
        i = j + 1;
      } else i++;
    }
  }
  return [...out.values()];
}

function legacyAuth(signIns: SignIn[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  const legacy = signIns.filter((s) => s.ok && s.userId && LEGACY.has(lc(s.client)));
  for (const [key, list] of groupBy(legacy, (s) => `${s.userId}|${lc(s.client)}`)) {
    const first = list[0];
    const u = userOf(ctx, first.userId);
    list.sort((a, b) => t(a.at) - t(b.at));
    out.push({
      kind: "legacy_auth",
      severity: isPriv(u) ? "critical" : "medium",
      title: `Connexion par protocole hérité (${first.client}) : ${first.upn}`,
      userId: first.userId,
      upn: first.upn || null,
      detail: {
        client: first.client,
        count: list.length,
        ips: [...new Set(list.map((s) => s.ip).filter(Boolean))].slice(0, 10),
        countries: [...new Set(list.map((s) => s.country).filter(Boolean))],
        firstAt: list[0].at,
        lastAt: list[list.length - 1].at,
        privileged: isPriv(u),
      },
      fingerprint: `legacy_auth:${key.split("|")[0]}:${first.client}`,
    });
  }
  return out;
}

const MFA_ACTIVITIES = /^(user|admin) (registered|deleted|updated|changed)( all required| default)? (security info|authentication method|default security info)|^(user|admin) (registered|deleted) security info|^(user|admin) changed default security info|^update authentication method|^add authentication method|^delete authentication method/i;
const AUTH_DETAIL = /strongauthentication|authenticationmethod|authentication method|phonenumber|fido|authenticator/i;

function mfaMethodAdded(audit: AuditEvent[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const e of audit) {
    const act = e.activity.trim();
    const isAuthEvent = MFA_ACTIVITIES.test(act) || /security info/i.test(act) || (/^update user$/i.test(act) && AUTH_DETAIL.test(JSON.stringify(e.detail ?? {})));
    if (!isAuthEvent) continue;
    if (/failure|failed/i.test(e.result)) continue;
    const u = userOf(ctx, e.target) ?? userOf(ctx, String(e.detail?.userPrincipalName ?? ""));
    const created = u ? t(u.createdAt) : NaN;
    const fresh = Number.isFinite(created) && t(e.at) - created < 3 * DAY && t(e.at) >= created;
    let severity: Severity = isPriv(u) ? "high" : "medium";
    if (fresh && !isPriv(u)) severity = "low"; // normal onboarding
    out.push({
      kind: "mfa_method_added",
      severity,
      title: `Méthode d'authentification modifiée : ${u?.upn ?? e.target}`,
      userId: u?.id ?? null,
      upn: u?.upn ?? (e.target || null),
      detail: { activity: act, actor: e.actor, at: e.at, result: e.result, privileged: isPriv(u), newAccount: fresh },
      fingerprint: `mfa_method_added:${u?.id ?? e.target}:${e.id}`,
    });
  }
  return out;
}

function mfaDisabledAdmin(users: DirUser[]): Finding[] {
  return users
    .filter((u) => u.enabled && isPriv(u) && u.mfaRegistered === false)
    .map((u) => ({
      kind: "mfa_disabled_admin" as const,
      severity: (isTop(u) ? "critical" : "high") as Severity,
      title: `Compte privilégié sans MFA : ${u.upn}`,
      userId: u.id,
      upn: u.upn,
      detail: { roles: u.roles, methods: u.methods, lastSignInAt: u.lastSignInAt },
      fingerprint: `mfa_disabled_admin:${u.id}`,
    }));
}

const ROLE_ADD = /^add (eligible )?member to role|^add member to role/i;
function adminRoleAssigned(audit: AuditEvent[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const e of audit) {
    if (!ROLE_ADD.test(e.activity.trim())) continue;
    if (/failure|failed/i.test(e.result)) continue;
    const role = String(e.detail?.role ?? e.detail?.roleName ?? e.detail?.displayName ?? "").trim();
    if (role && !PRIV.has(role.toLowerCase())) continue;
    const who = String(e.detail?.userPrincipalName ?? e.target ?? "");
    const u = userOf(ctx, who) ?? userOf(ctx, e.target);
    const severity: Severity = role ? (TOP_ROLES.has(role.toLowerCase()) ? "critical" : "high") : "medium";
    out.push({
      kind: "admin_role_assigned",
      severity,
      title: `Rôle privilégié attribué : ${u?.upn ?? (who || "?")}${role ? ` (${role})` : ""}`,
      userId: u?.id ?? null,
      upn: u?.upn ?? (who || null),
      detail: { role: role || null, actor: e.actor, at: e.at },
      fingerprint: `admin_role_assigned:${e.id}`,
    });
  }
  return out;
}

function inboxRules(rules: InboxRule[]): Finding[] {
  const out: Finding[] = [];
  for (const r of rules) {
    const a = assessRule(r);
    if (!a) continue;
    const title =
      a.reason === "external_forward"
        ? `Règle de boîte : transfert vers l'extérieur (${a.external.join(", ")}) — ${r.upn}`
        : a.reason === "internal_forward"
          ? `Règle de boîte : transfert interne — ${r.upn}`
          : a.reason === "delete"
            ? `Règle de boîte : suppression de courriels — ${r.upn}`
            : `Règle de boîte : courriels masqués (${r.moveTo}) — ${r.upn}`;
    out.push({
      kind: "inbox_rule_forward",
      severity: a.severity,
      title,
      userId: r.userId || null,
      upn: r.upn || null,
      detail: { ruleId: r.id, rule: r.name, forwardTo: r.forwardTo, redirectTo: r.redirectTo, externalAddresses: a.external, deletes: r.deletes, markRead: r.markRead, moveTo: r.moveTo, reason: a.reason },
      fingerprint: `inbox_rule_forward:${r.userId}:${r.id || r.name}`,
    });
  }
  return out;
}

function oauthConsents(grants: OAuthGrant[]): Finding[] {
  const out: Finding[] = [];
  for (const g of grants) {
    const a = assessGrant(g);
    if (!a) continue;
    out.push({
      kind: "oauth_risky_consent",
      severity: a.severity,
      title: `Application à permissions étendues : ${g.app}${g.consentType === "AllPrincipals" ? " (tout le monde)" : g.user ? ` (${g.user})` : ""}`,
      userId: null,
      upn: g.user || null,
      detail: { app: g.app, appId: g.appId, scopes: g.scopes, riskyScopes: a.risky, consentType: g.consentType, publisherVerified: g.publisherVerified, user: g.user },
      fingerprint: `oauth_risky_consent:${g.id}`,
    });
  }
  return out;
}

const CA_EVENT = /conditional access policy/i;
const CA_OFF = /"state"\s*:\s*"?disabled|\bdisabled\b|"enabled"\s*:\s*false/i;
function caChanged(audit: AuditEvent[]): Finding[] {
  const out: Finding[] = [];
  for (const e of audit) {
    if (!CA_EVENT.test(e.activity) || !/^(add|update|delete)/i.test(e.activity.trim())) continue;
    const verb = e.activity.trim().split(/\s+/)[0].toLowerCase();
    const raw = JSON.stringify(e.detail ?? {});
    const disabled = verb === "update" && CA_OFF.test(raw);
    const severity: Severity = verb === "delete" || disabled ? "high" : "medium";
    const policy = String(e.detail?.policy ?? e.detail?.policyName ?? e.target ?? "");
    out.push({
      kind: "conditional_access_changed",
      severity,
      title: `Accès conditionnel : politique ${verb === "add" ? "créée" : verb === "delete" ? "supprimée" : disabled ? "désactivée" : "modifiée"}${policy ? ` (${policy})` : ""}`,
      userId: null,
      upn: e.actor || null,
      detail: { activity: e.activity, policy, actor: e.actor, at: e.at, disabled },
      fingerprint: `conditional_access_changed:${e.id}`,
    });
  }
  return out;
}

const RISK_DONE = /dismissed|remediated|confirmedsafe|safe/i;
function riskyUsers(users: DirUser[]): Finding[] {
  const out: Finding[] = [];
  for (const u of users) {
    if (u.riskLevel !== "medium" && u.riskLevel !== "high") continue;
    if (RISK_DONE.test(u.riskState || "")) continue;
    const compromised = /confirmedcompromised/i.test(u.riskState || "");
    out.push({
      kind: "risky_user",
      severity: compromised ? "critical" : u.riskLevel === "high" ? "high" : "medium",
      title: `Utilisateur à risque ${u.riskLevel === "high" ? "élevé" : "moyen"} : ${u.upn}`,
      userId: u.id,
      upn: u.upn,
      detail: { riskLevel: u.riskLevel, riskState: u.riskState, roles: u.roles },
      fingerprint: `risky_user:${u.id}`,
    });
  }
  return out;
}

function riskySignIns(signIns: SignIn[]): Finding[] {
  const out: Finding[] = [];
  const risky = signIns.filter((s) => s.riskLevel === "medium" || s.riskLevel === "high");
  for (const [key, list] of groupBy(risky, (s) => `${s.userId}|all`)) {
    const high = list.some((s) => s.riskLevel === "high");
    const anyOk = list.some((s) => s.ok);
    let severity: Severity = high ? "high" : "medium";
    if (!anyOk) severity = down(severity);
    const [userId, day] = key.split("|");
    out.push({
      kind: "risky_signin",
      severity,
      title: `Connexion à risque ${high ? "élevé" : "moyen"} : ${list[0].upn}`,
      userId,
      upn: list[0].upn || null,
      detail: {
        count: list.length,
        riskLevel: high ? "high" : "medium",
        succeeded: anyOk,
        ips: [...new Set(list.map((s) => s.ip).filter(Boolean))].slice(0, 10),
        countries: [...new Set(list.map((s) => s.country).filter(Boolean))],
        apps: [...new Set(list.map((s) => s.app).filter(Boolean))].slice(0, 5),
        firstAt: list.map((s) => s.at).sort()[0],
        signInIds: list.slice(0, 10).map((s) => s.id),
      },
      fingerprint: `risky_signin:${userId}:${day}`,
    });
  }
  return out;
}

function userCreatedAdmin(users: DirUser[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const u of users) {
    if (!isPriv(u)) continue;
    const created = t(u.createdAt);
    if (!Number.isFinite(created) || created > ctx.now || ctx.now - created >= 7 * DAY) continue;
    out.push({
      kind: "user_created_admin",
      severity: isTop(u) ? "critical" : "high",
      title: `Nouveau compte déjà administrateur : ${u.upn}`,
      userId: u.id,
      upn: u.upn,
      detail: { createdAt: u.createdAt, roles: u.roles, ageHours: Math.round((ctx.now - created) / HOUR) },
      fingerprint: `user_created_admin:${u.id}`,
    });
  }
  return out;
}

const ANOMALY_TEXT = /anonymi[sz]ed|anomalous ?token|token ?(issuer|replay)|\btor\b|malicious|attacker|suspicious ip/i;
function tokenAnomaly(signIns: SignIn[], audit: AuditEvent[], ctx: Ctx): Finding[] {
  const out: Finding[] = [];
  for (const s of signIns) {
    if ((s.riskLevel !== "medium" && s.riskLevel !== "high") || !ANOMALY_TEXT.test(s.failure || "")) continue;
    out.push({
      kind: "token_anomaly",
      severity: "high",
      title: `Anomalie de jeton ou d'adresse anonyme : ${s.upn}`,
      userId: s.userId,
      upn: s.upn || null,
      detail: { ip: s.ip, country: s.country, at: s.at, app: s.app, riskLevel: s.riskLevel, reason: s.failure },
      fingerprint: `token_anomaly:${s.id}`,
    });
  }
  for (const e of audit) {
    if (!/anomalousToken|anonymizedIPAddress|tokenIssuerAnomaly|tokenReplay/i.test(JSON.stringify(e.detail ?? {}) + " " + e.activity)) continue;
    const u = userOf(ctx, e.target);
    out.push({
      kind: "token_anomaly",
      severity: "high",
      title: `Anomalie de jeton signalée par Microsoft : ${u?.upn ?? e.target}`,
      userId: u?.id ?? null,
      upn: u?.upn ?? (e.target || null),
      detail: { activity: e.activity, at: e.at, ...(e.detail ?? {}) },
      fingerprint: `token_anomaly:${e.id}`,
    });
  }
  return out;
}

function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const a = m.get(k);
    if (a) a.push(x);
    else m.set(k, [x]);
  }
  return m;
}

const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

export function detectAll(i: DetectInput): Finding[] {
  const ctx: Ctx = {
    byId: new Map(i.users.map((u) => [u.id, u])),
    byUpn: new Map(i.users.map((u) => [u.upn.toLowerCase(), u])),
    now: i.now.getTime(),
    known: i.known?.seen ?? new Set(),
  };
  const all = [
    ...impossibleTravel(i.signIns, ctx),
    ...newCountry(i.signIns, ctx),
    ...passwordSpray(i.signIns),
    ...bruteForce(i.signIns),
    ...legacyAuth(i.signIns, ctx),
    ...mfaMethodAdded(i.audit, ctx),
    ...mfaDisabledAdmin(i.users),
    ...adminRoleAssigned(i.audit, ctx),
    ...inboxRules(i.rules),
    ...oauthConsents(i.grants),
    ...caChanged(i.audit),
    ...riskyUsers(i.users),
    ...riskySignIns(i.signIns),
    ...userCreatedAdmin(i.users, ctx),
    ...tokenAnomaly(i.signIns, i.audit, ctx),
  ];
  // one finding per fingerprint (keeps the most severe), most severe first
  const byFp = new Map<string, Finding>();
  for (const f of all) {
    const p = byFp.get(f.fingerprint);
    if (!p || SEV_RANK[f.severity] < SEV_RANK[p.severity]) byFp.set(f.fingerprint, f);
  }
  return [...byFp.values()].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.fingerprint.localeCompare(b.fingerprint));
}
