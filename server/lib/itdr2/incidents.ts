import { and, asc, desc, eq, gte, inArray, or } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { LEGACY_CLIENTS, PRIVILEGED_ROLES, type AlertView, type DetectionKind, type DirUser, type InboxRule, type OAuthGrant, type PostureCheck, type Severity, type SignIn, type TenantView } from "../../../shared/itdr.ts";
import {
  gradeOf,
  type AttackImpact,
  type FixRow,
  type FixView,
  type IncidentDetail,
  type IncidentStatus,
  type IncidentSummary,
  type IncidentTag,
  type PersistenceItem,
  type RemediationStep,
  type ReportingView,
  type RiskRow,
  type TimelineRow,
  type UncommonRow,
} from "../../../shared/itdr2.ts";
import { classify, companyIps, type IpExtras } from "./ip.ts";

/** ITDR V2 read model. Nothing is stored: incidents are alerts grouped by account, the timeline is merged from V1's tables. */

export const DAY = 86_400_000;
export type AlertRow = typeof schema.itdrAlerts.$inferSelect;
export type SignInRow = typeof schema.itdrSignins.$inferSelect;
export type ActionRow = typeof schema.itdrActionLog.$inferSelect;

const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const MFA_BLOCKED = new Set([50074, 50076, 500121]);
const LEGACY = new Set(LEGACY_CLIENTS.map((c) => c.toLowerCase()));
const PRIV = new Set(PRIVILEGED_ROLES.map((r) => r.toLowerCase()));
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const lc = (s: string | null | undefined) => (s ?? "").toLowerCase();
const str = (v: unknown) => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

// ───────────────────────── grouping ─────────────────────────

/** An incident = every alert of one account: key = user id, else upn, else the alert id */
/** Alerts about the whole tenant (a policy changed, a consent for everyone…) have no real account: they form one "tenant" incident */
export const TENANT_KEY = "tenant";
export const keyOf = (a: { userId: string | null; upn: string | null; id: string }) => a.userId || (a.upn && a.upn.includes("@") ? a.upn : TENANT_KEY);

export function groupAlerts(rows: AlertRow[]): Map<string, AlertRow[]> {
  const out = new Map<string, AlertRow[]>();
  for (const r of rows) {
    const k = keyOf(r);
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

/** all false_positive → benign; all resolved / false_positive with at least one resolved → remediated; else open */
export function statusOf(alerts: { status: string }[]): IncidentStatus {
  if (alerts.every((a) => a.status === "false_positive")) return "benign";
  if (alerts.every((a) => a.status === "resolved" || a.status === "false_positive") && alerts.some((a) => a.status === "resolved")) return "remediated";
  return "open";
}

/** IPs an alert names as the suspicious side (for impossible travel only the destination) */
export function evidenceIps(a: { kind: string; detail: Record<string, unknown> }): string[] {
  const d = rec(a.detail);
  const out = new Set<string>();
  if (a.kind === "impossible_travel" && str(rec(d.to).ip)) out.add(str(rec(d.to).ip));
  else {
    if (str(d.ip)) out.add(str(d.ip));
    for (const ip of strs(d.ips)) out.add(ip);
  }
  return [...out];
}

const PERSISTENCE_KINDS = new Set<string>(["inbox_rule_forward", "oauth_risky_consent", "mfa_method_added", "admin_role_assigned", "user_created_admin"]);

type OkSignIn = { userId: string; upn: string; ip: string; ok: boolean; at: Date };
const mine = (s: { userId: string; upn: string }, key: string, alerts: { userId: string | null; upn: string | null }[]) =>
  s.userId === key || (alerts.some((a) => a.upn && lc(a.upn) === lc(s.upn)) && !!s.upn);

/** Tags of an incident. `signIns` = the tenant's sign-ins (any account, only ip / ok / user / at are read). */
export function tagsOf(alerts: AlertRow[], signIns: OkSignIn[], key: string, extras: IpExtras): IncidentTag[] {
  const kinds = new Set(alerts.map((a) => a.kind));
  const tags = new Set<IncidentTag>();
  if (kinds.has("inbox_rule_forward")) tags.add("inbox_rule");
  if (alerts.some((a) => a.kind === "inbox_rule_forward" && strs(rec(a.detail).externalAddresses).length > 0)) tags.add("external_forward");
  if (kinds.has("oauth_risky_consent")) tags.add("malicious_app");
  if (kinds.has("mfa_method_added")) tags.add("mfa_added");
  if (kinds.has("admin_role_assigned") || kinds.has("user_created_admin")) tags.add("privilege");
  if (kinds.has("legacy_auth")) tags.add("legacy_auth");
  if (kinds.has("new_country") || kinds.has("impossible_travel")) tags.add("foreign_login");
  if (kinds.has("risky_signin") || kinds.has("risky_user")) tags.add("ms_risk");
  if (kinds.has("token_anomaly")) tags.add("token_theft");
  // phishing: Microsoft flagged a sign-in that succeeded, or a foreign login came with an inbox rule / consent / MFA change
  if (alerts.some((a) => a.kind === "risky_signin" && rec(a.detail).succeeded === true) || (tags.has("foreign_login") && (tags.has("inbox_rule") || tags.has("malicious_app") || tags.has("mfa_added")))) tags.add("phishing");
  // datacenter_ip: a successful sign-in of the account from a hosting address inside the incident window
  const from = Math.min(...alerts.map((a) => a.firstSeenAt.getTime())) - 3 * DAY;
  const to = Math.max(...alerts.map((a) => a.lastSeenAt.getTime())) + DAY;
  if (signIns.some((s) => s.ok && mine(s, key, alerts) && s.at.getTime() >= from && s.at.getTime() <= to && classify(s.ip, extras).tag === "datacenter")) tags.add("datacenter_ip");
  return [...tags];
}

/**
 * confirmed (simple rule): at least one alert is high / critical, OR the account has a successful sign-in from an IP the alerts name
 * (or from a hosting address) AND an attacker action (inbox rule, risky consent, MFA method, privileged role).
 * Anything else is only signals ("À surveiller").
 */
export function isConfirmed(alerts: AlertRow[], signIns: OkSignIn[], key: string, extras: IpExtras): boolean {
  if (alerts.some((a) => a.severity === "high" || a.severity === "critical")) return true;
  if (!alerts.some((a) => PERSISTENCE_KINDS.has(a.kind))) return false;
  const bad = new Set(alerts.flatMap(evidenceIps));
  return signIns.some((s) => s.ok && mine(s, key, alerts) && (bad.has(s.ip) || classify(s.ip, extras).tag === "datacenter"));
}

export function summaryOf(tenant: TenantView, key: string, alerts: AlertRow[], signIns: OkSignIn[], extras: IpExtras, now = Date.now()): IncidentSummary {
  const sorted = [...alerts].sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime());
  const lastSeen = Math.max(...alerts.map((a) => a.lastSeenAt.getTime()));
  const worst = [...alerts].sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9))[0];
  const first = sorted[0];
  return {
    key,
    tenant: tenant.id,
    tenantName: tenant.name,
    userId: key === TENANT_KEY ? null : (alerts.find((a) => a.userId)?.userId ?? null),
    upn: key === TENANT_KEY ? null : (alerts.find((a) => a.upn)?.upn ?? null),
    name: key === TENANT_KEY ? "Changements à l'échelle du locataire" : null,
    status: statusOf(alerts),
    type: now - lastSeen <= DAY ? "live" : "autopsy",
    severity: worst.severity as Severity,
    raisedAt: first.firstSeenAt.toISOString(),
    lastSeenAt: new Date(lastSeen).toISOString(),
    alertCount: alerts.length,
    kinds: [...new Set(alerts.map((a) => a.kind as DetectionKind))],
    tags: tagsOf(alerts, signIns, key, extras),
    confirmed: isConfirmed(alerts, signIns, key, extras),
  };
}

// ───────────────────────── loaders ─────────────────────────

export async function snapshotOf(tenant: string) {
  const row = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, tenant)).limit(1))[0];
  return {
    at: row?.at ?? null,
    users: (row?.users ?? []) as DirUser[],
    rules: (row?.rules ?? []) as InboxRule[],
    grants: (row?.grants ?? []) as OAuthGrant[],
    checks: (row?.checks ?? []) as PostureCheck[],
    score: row?.score ?? null,
  };
}

/** Light sign-in rows (no `data`) of a tenant for the last `days` */
export async function lightSignIns(tenant: string, days: number): Promise<(OkSignIn & { country: string })[]> {
  const rows = await db()
    .select({ userId: schema.itdrSignins.userId, upn: schema.itdrSignins.upn, ip: schema.itdrSignins.ip, ok: schema.itdrSignins.ok, at: schema.itdrSignins.at, country: schema.itdrSignins.country })
    .from(schema.itdrSignins)
    .where(and(eq(schema.itdrSignins.tenant, tenant), gte(schema.itdrSignins.at, new Date(Date.now() - days * DAY))));
  return rows;
}

export const extrasFor = (rows: { ip: string; userId: string; ok: boolean }[]): IpExtras => ({ company: companyIps(rows) });

export async function incidentList(tenant: TenantView, status: "open" | "closed" | "all"): Promise<IncidentSummary[]> {
  const alerts = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.tenant, tenant.id));
  if (!alerts.length) return [];
  const signIns = await lightSignIns(tenant.id, 30);
  const extras = extrasFor(signIns);
  const snap = await snapshotOf(tenant.id);
  const items = [...groupAlerts(alerts)].map(([key, rows]) => {
    const s = summaryOf(tenant, key, rows, signIns, extras);
    const u = snap.users.find((x) => (s.userId && x.id.toLowerCase() === s.userId.toLowerCase()) || (s.upn && x.upn.toLowerCase() === s.upn.toLowerCase()));
    return { ...s, name: u?.name ?? s.name };
  });
  const keep = items.filter((i) => (status === "all" ? true : status === "open" ? i.status === "open" : i.status !== "open"));
  return keep.sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9) || b.lastSeenAt.localeCompare(a.lastSeenAt));
}

// ───────────────────────── detail ─────────────────────────

const PETRA_LABEL: Record<string, string> = {
  revoke_sessions: "AKAB : sessions révoquées",
  disable_account: "AKAB : compte désactivé",
  enable_account: "AKAB : compte réactivé",
  force_password_change: "AKAB : mot de passe réinitialisé",
  confirm_compromised: "AKAB : compte confirmé compromis",
  dismiss_risk: "AKAB : risque écarté",
  delete_inbox_rule: "AKAB : règle de boîte supprimée",
  purge_sent: "AKAB : courriels retirés des boîtes",
};

const cleanName = (s: string) => s || "—";

function signInRow(s: SignInRow, attacker: boolean, extras: IpExtras): TimelineRow {
  const d = s.data as unknown as Partial<SignIn>;
  const info = classify(s.ip, extras);
  const code = Number(d.errorCode ?? 0);
  const mfaWait = !s.ok && MFA_BLOCKED.has(code);
  return {
    id: `login:${s.id}`,
    at: s.at.toISOString(),
    source: "login",
    action: s.ok ? "Connexion réussie" : mfaWait ? "Défi MFA en attente" : "Connexion échouée",
    tone: attacker ? (s.ok ? "red" : "orange") : s.ok ? "green" : mfaWait ? "yellow" : "orange",
    target: str(d.app),
    ip: s.ip,
    ipTag: info.tag,
    isp: info.isp,
    city: str(d.city),
    region: "",
    country: s.country,
    attacker,
  };
}

function alertRow(a: AlertRow): TimelineRow | null {
  const d = rec(a.detail);
  const base = { ip: "", ipTag: null, isp: "", city: "", region: "", country: "", attacker: true } as const;
  const at = str(d.at) && !Number.isNaN(Date.parse(str(d.at))) ? new Date(str(d.at)).toISOString() : a.firstSeenAt.toISOString();
  switch (a.kind) {
    case "inbox_rule_forward":
      return { ...base, id: `alert:${a.id}`, at, source: "rule", action: "Règle de boîte créée", tone: "red", target: str(d.rule) };
    case "oauth_risky_consent":
      return { ...base, id: `alert:${a.id}`, at, source: "app", action: "Consentement d'application risqué", tone: "red", target: str(d.app) };
    case "mfa_method_added":
      return { ...base, id: `alert:${a.id}`, at, source: "auth", action: "Méthode MFA ajoutée", tone: "orange", target: str(d.activity) };
    case "admin_role_assigned":
      return { ...base, id: `alert:${a.id}`, at, source: "role", action: "Rôle privilégié attribué", tone: "red", target: str(d.role) };
    case "user_created_admin":
      return { ...base, id: `alert:${a.id}`, at, source: "role", action: "Nouveau compte administrateur", tone: "red", target: (Array.isArray(d.roles) ? strs(d.roles).join(", ") : "") };
    case "conditional_access_changed":
      return { ...base, id: `alert:${a.id}`, at, source: "directory", action: "Accès conditionnel modifié", tone: "violet", target: str(d.policy) };
    default:
      return null;
  }
}

export function persistenceOf(alerts: AlertRow[], user: DirUser | null, rules: InboxRule[], grants: OAuthGrant[], key: string): PersistenceItem[] {
  const out: PersistenceItem[] = [];
  const ruleIds = new Set(alerts.filter((a) => a.kind === "inbox_rule_forward").map((a) => str(rec(a.detail).ruleId)));
  const appIds = new Set(alerts.filter((a) => a.kind === "oauth_risky_consent").map((a) => str(rec(a.detail).appId)));
  const ids = [key, user?.id, user?.upn].filter(Boolean).map((x) => lc(x));
  for (const r of rules) {
    if (!ids.includes(lc(r.userId)) && !ids.includes(lc(r.upn))) continue;
    if (!ruleIds.has(r.id) && !r.forwardTo.length && !r.redirectTo.length && !r.deletes) continue;
    out.push({ kind: "inbox_rule", id: r.id, name: r.name, enabled: r.enabled, forwardTo: [...r.forwardTo, ...r.redirectTo], moveTo: r.moveTo, deletes: r.deletes });
  }
  for (const g of grants) {
    if (!ids.includes(lc(g.user)) || !appIds.has(g.appId)) continue;
    out.push({ kind: "oauth_grant", id: g.id, app: g.app, appId: g.appId, scopes: g.scopes });
  }
  if (user && alerts.some((a) => a.kind === "mfa_method_added")) {
    const at = alerts.find((a) => a.kind === "mfa_method_added");
    for (const m of user.methods) out.push({ kind: "mfa_method", id: m, method: m, at: at ? iso(at.firstSeenAt) : null });
  }
  if (user && alerts.some((a) => a.kind === "admin_role_assigned" || a.kind === "user_created_admin")) {
    for (const r of user.roles) if (PRIV.has(lc(r))) out.push({ kind: "role", id: r, role: r });
  }
  return out;
}

function bulletsOf(s: IncidentSummary, alerts: AlertRow[], attackerCountries: string[]): string[] {
  const who = s.name ?? s.upn ?? "Un compte";
  const out: string[] = [];
  out.push(s.confirmed ? `${who} montre des signes de compromission (${s.alertCount} alerte${s.alertCount > 1 ? "s" : ""}).` : `${who} a déclenché ${s.alertCount} signal${s.alertCount > 1 ? "aux" : ""} à surveiller, sans action malveillante confirmée.`);
  if (s.tags.includes("foreign_login")) out.push(`Une connexion réussie provient d'un lieu inhabituel${attackerCountries.length ? ` (${attackerCountries.join(", ")})` : ""}.`);
  if (s.tags.includes("datacenter_ip")) out.push("Une connexion réussie vient d'une adresse d'hébergement (centre de données), pas d'un poste de travail.");
  if (s.tags.includes("external_forward")) out.push("Une règle de boîte transfère les courriels vers une adresse externe.");
  else if (s.tags.includes("inbox_rule")) out.push("Une règle de boîte de réception a été créée, souvent pour cacher l'activité de l'attaquant.");
  if (s.tags.includes("malicious_app")) out.push("Une application a reçu des permissions étendues sur le compte.");
  if (s.tags.includes("mfa_added")) out.push("Une méthode d'authentification a été ajoutée pendant l'incident.");
  if (s.tags.includes("privilege")) out.push("Un rôle d'administrateur a été attribué.");
  if (s.tags.includes("legacy_auth")) out.push("Un protocole hérité (sans MFA) a servi à se connecter.");
  if (s.tags.includes("ms_risk")) out.push("Microsoft Entra ID Protection a aussi signalé un risque.");
  if (s.tags.includes("token_theft")) out.push("Un jeton de session anormal a été détecté (vol de jeton possible).");
  if (alerts.every((a) => a.status !== "open" && a.status !== "ack")) out.push("Toutes les alertes sont classées.");
  return out.slice(0, 5);
}

export async function incidentDetail(tenant: TenantView, key: string): Promise<IncidentDetail | null> {
  const all = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.tenant, tenant.id));
  const alerts = groupAlerts(all).get(key);
  if (!alerts) return null;
  const light = await lightSignIns(tenant.id, 30);
  const extras = extrasFor(light);
  const snap = await snapshotOf(tenant.id);
  let s = summaryOf(tenant, key, alerts, light, extras);
  const user = snap.users.find((x) => (s.userId && x.id.toLowerCase() === s.userId.toLowerCase()) || (s.upn && x.upn.toLowerCase() === s.upn.toLowerCase())) ?? null;
  s = { ...s, name: user?.name ?? s.name };

  const raised = new Date(s.raisedAt).getTime();
  const from = new Date(raised - 3 * DAY);
  const userConds = [s.userId ? eq(schema.itdrSignins.userId, s.userId) : null, s.upn ? eq(schema.itdrSignins.upn, s.upn) : null].filter(Boolean) as ReturnType<typeof eq>[];
  const rawSignIns = userConds.length
    ? (await db().select().from(schema.itdrSignins).where(and(eq(schema.itdrSignins.tenant, tenant.id), gte(schema.itdrSignins.at, from), userConds.length === 1 ? userConds[0] : or(...userConds))).orderBy(desc(schema.itdrSignins.at)).limit(500))
    : [];

  const bad = new Set(alerts.flatMap(evidenceIps));
  const isAttacker = (r: SignInRow) => bad.has(r.ip) || (r.ok && classify(r.ip, extras).tag === "datacenter");

  const actions = (await db().select().from(schema.itdrActionLog).where(eq(schema.itdrActionLog.tenant, tenant.id)).orderBy(asc(schema.itdrActionLog.at))).filter((a) => (s.userId && a.userId === s.userId) || (s.upn && lc(a.upn) === lc(s.upn)));
  const actorIds = [...new Set([...actions.map((a) => a.actorId), ...alerts.map((a) => a.handledBy)].filter(Boolean) as string[])];
  const names = new Map<string, string>();
  if (actorIds.length) for (const u of await db().select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, actorIds))) names.set(u.id, u.name);

  const timeline: TimelineRow[] = [];
  for (const r of rawSignIns) timeline.push(signInRow(r, isAttacker(r), extras));
  for (const a of alerts) {
    const row = alertRow(a);
    if (row) timeline.push(row);
  }
  for (const a of actions) {
    if (a.action === "skip" || a.at.getTime() < from.getTime()) continue;
    const label = PETRA_LABEL[a.action] ?? `AKAB : ${a.action}`;
    timeline.push({ id: `petra:${a.id}`, at: a.at.toISOString(), source: "petra", action: a.mode === "watch" ? `${label} (simulation)` : a.ok ? label : `${label} (échec)`, tone: !a.ok ? "orange" : a.mode === "watch" ? "grey" : "green", target: str(rec(a.detail).ruleId), ip: "", ipTag: null, isp: "", city: "", region: "", country: "", attacker: false });
  }
  timeline.sort((x, y) => x.at.localeCompare(y.at)); // oldest first

  const done = (names_: string[]) => actions.find((a) => names_.includes(a.action) && a.ok && a.mode !== "watch" && a.at.getTime() >= raised - DAY);
  const persistence = persistenceOf(alerts, user, snap.rules, snap.grants, key);
  const step = (k: RemediationStep["key"], hit: ActionRow | undefined, extra?: { done: boolean; at?: string | null; by?: string | null }): RemediationStep => ({
    key: k,
    done: Boolean(hit) || Boolean(extra?.done),
    doneAt: hit ? hit.at.toISOString() : (extra?.at ?? null),
    doneBy: hit?.actorId ? (names.get(hit.actorId) ?? null) : (extra?.by ?? (hit ? "AKAB (automatique)" : null)),
  });
  const lock = done(["revoke_sessions", "disable_account"]);
  const rule = done(["delete_inbox_rule"]);
  const handled = alerts.filter((a) => a.handledAt).sort((a, b) => (b.handledAt?.getTime() ?? 0) - (a.handledAt?.getTime() ?? 0))[0];
  const steps: RemediationStep[] = [
    step("lockout", lock),
    step("phish", done(["purge_sent"])),
    step("persistence", rule, { done: persistence.length === 0 }),
    step("password", done(["force_password_change"])),
    step("reenable", done(["enable_account"])),
    step("classify", undefined, { done: s.status !== "open", at: iso(handled?.handledAt), by: handled?.handledBy ? (names.get(handled.handledBy) ?? null) : null }),
  ];

  const attackerRows = timeline.filter((r) => r.attacker);
  const accessMinutes = attackerRows.length ? Math.round((Date.parse(attackerRows[attackerRows.length - 1].at) - Date.parse(attackerRows[0].at)) / 60_000) : null;
  const impact: AttackImpact = {
    accessed: { emails: null, documents: null },
    sent: { emails: null, documents: null },
    modified: { emails: null, documents: null },
    deleted: { emails: null, documents: null },
    accessMinutes,
    containedAt: lock && lock.at.getTime() >= raised ? lock.at.toISOString() : null,
    unavailable: ["mail_forensics", "audit_unified"],
  };

  const attackerCountries = [...new Set(attackerRows.filter((r) => r.source === "login" && r.tone === "red").map((r) => r.country).filter(Boolean))];
  const signIns = rawSignIns.map((r) => {
    const info = classify(r.ip, extras);
    return { ...(r.data as unknown as SignIn), id: r.id, at: r.at.toISOString(), userId: r.userId, upn: r.upn, ok: r.ok, country: r.country, ip: r.ip, ipTag: info.tag, isp: info.isp };
  });
  const alertViews: AlertView[] = alerts.map((r) => ({
    id: r.id, tenantId: r.tenant, kind: r.kind as DetectionKind, severity: r.severity as Severity, status: r.status as AlertView["status"], title: r.title, userId: r.userId, upn: r.upn, detail: rec(r.detail),
    firstSeenAt: r.firstSeenAt.toISOString(), lastSeenAt: r.lastSeenAt.toISOString(), count: r.count, note: r.note, handledBy: r.handledBy, handledAt: iso(r.handledAt),
    ticketId: r.ticketId ?? null, ticketNumber: r.ticketNumber ?? null, assignedTo: r.assignedTo ?? null, takenBy: r.takenBy ?? null, acknowledgedBy: [],
  }));

  return {
    ...s,
    bullets: bulletsOf(s, alerts, attackerCountries),
    impact,
    steps,
    persistence,
    user: user ? { id: user.id, upn: user.upn, name: cleanName(user.name), createdAt: user.createdAt || null, enabled: user.enabled, roles: user.roles, methods: user.methods, mfaRegistered: user.mfaRegistered, riskLevel: user.riskLevel } : null,
    alerts: alertViews,
    timeline,
    signIns,
  };
}

/** Same writes as V1's PATCH /tenants/:t/alerts/:id, for every alert of an incident (see the route) */
export const STATUS_FOR: Record<"remediated" | "benign" | "open", "resolved" | "false_positive" | "open"> = { remediated: "resolved", benign: "false_positive", open: "open" };

// ───────────────────────── reporting ─────────────────────────

export function failedTactic(r: { code: number; client: string; ip: string; ipUsers: number; userFails: number; extras: IpExtras }): FailedTactic {
  if (MFA_BLOCKED.has(r.code)) return "mfa_blocked";
  if (LEGACY.has(r.client.toLowerCase())) return "legacy_auth";
  if (r.ipUsers >= 5) return "password_spray";
  if (r.userFails >= 10) return "brute_force";
  if (classify(r.ip, r.extras).tag === "datacenter") return "suspicious_ip";
  return null;
}
type FailedTactic = "password_spray" | "brute_force" | "legacy_auth" | "mfa_blocked" | "suspicious_ip" | null;

export async function reportingOf(tenant: TenantView, days: number): Promise<ReportingView> {
  const since = new Date(Date.now() - days * DAY);
  const rows = await db().select().from(schema.itdrSignins).where(and(eq(schema.itdrSignins.tenant, tenant.id), gte(schema.itdrSignins.at, since))).orderBy(desc(schema.itdrSignins.at)).limit(50_000);
  const extras = extrasFor(rows);
  const failed = rows.filter((r) => !r.ok);
  const usersPerIp = new Map<string, Set<string>>();
  const failsPerUser = new Map<string, number>();
  for (const r of failed) {
    if (r.ip) usersPerIp.set(r.ip, (usersPerIp.get(r.ip) ?? new Set()).add(r.upn || r.userId));
    const u = r.upn || r.userId;
    failsPerUser.set(u, (failsPerUser.get(u) ?? 0) + 1);
  }
  // each failed sign-in counts for ONE tactic: MFA-blocked, legacy, spray, brute force, then hosting address (first that fits)
  const tactics = new Map<string, number>();
  const byCountry = new Map<string, number>();
  const daily = new Map<string, number>();
  const targets = new Map<string, { upn: string; count: number; countries: Set<string>; from: number; to: number }>();
  for (let i = days - 1; i >= 0; i--) daily.set(new Date(Date.now() - i * DAY).toISOString().slice(0, 10), 0);
  for (const r of failed) {
    const d = r.data as unknown as Partial<SignIn>;
    const t = failedTactic({ code: Number(d.errorCode ?? 0), client: str(d.client), ip: r.ip, ipUsers: usersPerIp.get(r.ip)?.size ?? 0, userFails: failsPerUser.get(r.upn || r.userId) ?? 0, extras });
    if (t) tactics.set(t, (tactics.get(t) ?? 0) + 1);
    if (r.country) byCountry.set(r.country, (byCountry.get(r.country) ?? 0) + 1);
    const day = r.at.toISOString().slice(0, 10);
    if (daily.has(day)) daily.set(day, (daily.get(day) ?? 0) + 1);
    const k = r.upn || r.userId;
    const tg = targets.get(k) ?? { upn: k, count: 0, countries: new Set<string>(), from: r.at.getTime(), to: r.at.getTime() };
    tg.count++;
    if (r.country) tg.countries.add(r.country);
    tg.from = Math.min(tg.from, r.at.getTime());
    tg.to = Math.max(tg.to, r.at.getTime());
    targets.set(k, tg);
  }

  // uncommon: alerts of the unusual kinds + successful sign-ins from hosting addresses
  const alerts = await db().select().from(schema.itdrAlerts).where(and(eq(schema.itdrAlerts.tenant, tenant.id), gte(schema.itdrAlerts.lastSeenAt, since)));
  const uncommon: UncommonRow[] = [];
  for (const a of alerts) {
    const d = rec(a.detail);
    if (a.kind === "new_country") uncommon.push({ at: str(d.at) || iso(a.firstSeenAt)!, upn: a.upn ?? "", kind: "new_country", ip: str(d.ip), ipTag: classify(str(d.ip), extras).tag, country: str(d.country), city: str(d.city), app: str(d.app) });
    else if (a.kind === "impossible_travel") { const to = rec(d.to); uncommon.push({ at: str(to.at) || iso(a.firstSeenAt)!, upn: a.upn ?? "", kind: "impossible_travel", ip: str(to.ip), ipTag: classify(str(to.ip), extras).tag, country: str(to.country), city: str(to.city), app: str(to.app) }); }
    else if (a.kind === "legacy_auth") { const ip = strs(d.ips)[0] ?? ""; uncommon.push({ at: str(d.lastAt) || iso(a.lastSeenAt)!, upn: a.upn ?? "", kind: "legacy_auth", ip, ipTag: classify(ip, extras).tag, country: strs(d.countries)[0] ?? "", city: "", app: str(d.client) }); }
  }
  for (const r of rows) {
    if (!r.ok) continue;
    const info = classify(r.ip, extras);
    if (info.tag !== "datacenter") continue;
    const d = r.data as unknown as Partial<SignIn>;
    uncommon.push({ at: r.at.toISOString(), upn: r.upn, kind: "datacenter_ip", ip: r.ip, ipTag: "datacenter", country: r.country, city: str(d.city), app: str(d.app) });
  }
  uncommon.sort((a, b) => b.at.localeCompare(a.at));

  // risks: users flagged by Microsoft + risky sign-ins
  const snap = await snapshotOf(tenant.id);
  const risks: RiskRow[] = [];
  for (const u of snap.users) if (u.riskLevel === "low" || u.riskLevel === "medium" || u.riskLevel === "high") risks.push({ at: iso(snap.at) ?? new Date().toISOString(), upn: u.upn, level: u.riskLevel, state: u.riskState, source: "user", detail: u.roles.join(", ") });
  for (const r of rows) {
    const d = r.data as unknown as Partial<SignIn>;
    const lvl = str(d.riskLevel);
    if (lvl === "low" || lvl === "medium" || lvl === "high") risks.push({ at: r.at.toISOString(), upn: r.upn, level: lvl, state: r.ok ? "success" : "failure", source: "signin", detail: str(d.app) || str(d.failure) });
  }
  risks.sort((a, b) => b.at.localeCompare(a.at));

  return {
    failed: {
      total: failed.length,
      byCountry: [...byCountry].map(([country, count]) => ({ country, count })).sort((a, b) => b.count - a.count),
      tactics: (["password_spray", "brute_force", "legacy_auth", "mfa_blocked", "suspicious_ip"] as const).map((key) => ({ key, count: tactics.get(key) ?? 0 })),
      daily: [...daily].map(([day, count]) => ({ day, count })),
      topTargets: [...targets.values()].sort((a, b) => b.count - a.count).slice(0, 10).map((t) => ({ upn: t.upn, count: t.count, countries: [...t.countries], from: new Date(t.from).toISOString(), to: new Date(t.to).toISOString() })),
    },
    uncommon: uncommon.slice(0, 200),
    risks: risks.slice(0, 200),
  };
}

// ───────────────────────── fix ─────────────────────────

/** V1 check key -> page group, severity and whether it is a quick win (one action closes it) */
export const FIX_TABLE: Record<string, { group: FixRow["group"]; severity: FixRow["severity"]; quickWin: boolean }> = {
  mfa_admins: { group: "admins", severity: "critical", quickWin: true },
  mfa_all: { group: "accounts", severity: "high", quickWin: false },
  legacy_auth_blocked: { group: "access", severity: "high", quickWin: true },
  legacy_signins: { group: "access", severity: "medium", quickWin: false },
  ca_baseline: { group: "access", severity: "high", quickWin: false },
  global_admin_count: { group: "admins", severity: "medium", quickWin: false },
  stale_accounts: { group: "accounts", severity: "low", quickWin: true },
  guest_accounts: { group: "accounts", severity: "low", quickWin: false },
  risky_consents: { group: "apps", severity: "high", quickWin: true },
  risky_users: { group: "accounts", severity: "high", quickWin: true },
  inbox_rules: { group: "mail", severity: "high", quickWin: true },
};

export function fixOf(checks: PostureCheck[], score: number | null): FixView {
  const rows: FixRow[] = checks.map((c) => {
    const m = FIX_TABLE[c.key] ?? { group: "accounts" as const, severity: "medium" as const, quickWin: false };
    return { key: c.key, group: m.group, severity: m.severity, status: c.status, facts: c.facts, quickWin: m.quickWin && (c.status === "fail" || c.status === "warn") };
  });
  return { score, grade: gradeOf(score), secure: rows.filter((r) => r.status === "pass").length, open: rows.filter((r) => r.status === "warn" || r.status === "fail").length, rows };
}
