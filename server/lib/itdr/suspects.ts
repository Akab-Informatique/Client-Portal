import { and, eq, gte, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { LEGACY_CLIENTS, PRIVILEGED_ROLES, type Capability, type DirUser, type InboxRule, type ResponseAction, type SignIn, type Suspect, type SuspectSignal, type SuspectsView } from "../../../shared/itdr.ts";
import { tenantView } from "./tenants.ts";

/** Who looks suspicious RIGHT NOW: a pure scoring over the stored snapshot, the stored sign-ins and the open alerts (no Graph call). */

const DAY = 86_400_000;
const PRIV = new Set(PRIVILEGED_ROLES.map((r) => r.toLowerCase()));
const LEGACY = new Set(LEGACY_CLIENTS.map((c) => c.toLowerCase()));
const isPriv = (u: DirUser) => u.roles.some((r) => PRIV.has(r.toLowerCase()));

export type SuspectAlert = { userId: string | null; upn: string | null; kind: string; severity: string; status: string; firstSeenAt: string | Date; lastSeenAt: string | Date };
export type SuspectInput = { now: Date; users: DirUser[]; signIns: SignIn[]; rules: InboxRule[]; alerts: SuspectAlert[]; capabilities?: Partial<Record<Capability, { ok: boolean }>> };

const ms = (d: string | Date) => (d instanceof Date ? d.getTime() : Date.parse(d));
export const levelOf = (score: number): Suspect["level"] => (score >= 75 ? "critical" : score >= 50 ? "high" : score >= 25 ? "medium" : "low");

export function rankSuspects(i: SuspectInput): { items: Suspect[]; clean: number } {
  const now = i.now.getTime();
  const within = (iso: string | Date | null | undefined, days: number) => {
    if (!iso) return false;
    const t = ms(iso);
    return Number.isFinite(t) && now - t <= days * DAY && t <= now + DAY;
  };
  const sinByUser = new Map<string, SignIn[]>();
  for (const s of i.signIns) if (s.userId) sinByUser.set(s.userId, [...(sinByUser.get(s.userId) ?? []), s]);
  const alertsByUser = new Map<string, SuspectAlert[]>();
  const alertsByUpn = new Map<string, SuspectAlert[]>();
  for (const a of i.alerts) {
    if (a.status === "false_positive") continue;
    if (a.userId) alertsByUser.set(a.userId, [...(alertsByUser.get(a.userId) ?? []), a]);
    else if (a.upn) alertsByUpn.set(a.upn.toLowerCase(), [...(alertsByUpn.get(a.upn.toLowerCase()) ?? []), a]);
  }
  const rulesByUser = new Map<string, InboxRule[]>();
  for (const r of i.rules) rulesByUser.set(r.userId, [...(rulesByUser.get(r.userId) ?? []), r]);

  const items: Suspect[] = [];
  let clean = 0;
  for (const u of i.users) {
    const sig: SuspectSignal[] = [];
    const add = (key: string, weight: number, text: string) => {
      if (!sig.some((x) => x.key === key)) sig.push({ key, weight, text });
    };
    const priv = isPriv(u);
    const mine = [...(alertsByUser.get(u.id) ?? []), ...(alertsByUpn.get(u.upn.toLowerCase()) ?? [])];
    const open = mine.filter((a) => a.status === "open" || a.status === "ack");
    if (open.some((a) => a.severity === "critical")) add("alert_critical", 40, "Une alerte critique est ouverte sur ce compte.");
    else if (open.some((a) => a.severity === "high")) add("alert_high", 25, "Une alerte de gravité élevée est ouverte sur ce compte.");
    if (u.riskLevel === "high") add("risk_high", 35, "Microsoft juge le risque de ce compte élevé.");
    else if (u.riskLevel === "medium") add("risk_medium", 18, "Microsoft juge le risque de ce compte moyen.");
    const recentAlert = (kinds: string[], days: number) => mine.some((a) => kinds.includes(a.kind) && within(a.lastSeenAt, days));
    if (recentAlert(["impossible_travel"], 7)) add("impossible_travel", 30, "Voyage impossible détecté ces 7 derniers jours.");
    if (recentAlert(["new_country"], 7)) add("new_country", 15, "Connexion depuis un nouveau pays ces 7 derniers jours.");
    if (recentAlert(["token_anomaly", "risky_signin"], 7)) add("anomaly", 25, "Connexion anonymisée ou anormale signalée par Microsoft ces 7 derniers jours.");
    if (recentAlert(["mfa_method_added"], 14)) add("mfa_changed", 22, "Une méthode d'authentification a été ajoutée ou modifiée récemment.");
    if (recentAlert(["admin_role_assigned"], 14)) add("role_granted", 25, "Un rôle privilégié a été accordé ces 14 derniers jours.");

    const ins = sinByUser.get(u.id) ?? [];
    const legacy = ins.find((s) => s.ok && LEGACY.has(s.client.toLowerCase()) && within(s.at, 14));
    if (legacy) add("legacy_auth", 22, `Connexion réussie par un protocole ancien (${legacy.client}) sans authentification multifacteur.`);
    const fails = ins.filter((s) => !s.ok && s.errorCode === 50126 && within(s.at, 7)).length;
    if (fails >= 10) add("failures", fails >= 30 ? 20 : 12, `${fails} échecs de mot de passe ces 7 derniers jours (cible de bourrage ou de force brute).`);

    const rules = rulesByUser.get(u.id) ?? [];
    const badRule = rules.find((r) => r.enabled && (r.forwardTo.length || r.redirectTo.length || r.deletes));
    if (badRule) add("inbox_rule", 30, badRule.deletes && !badRule.forwardTo.length && !badRule.redirectTo.length ? "Une règle de boîte supprime des messages automatiquement." : "Une règle de boîte transfère ou redirige les messages vers une autre adresse.");

    if (priv && u.enabled && u.mfaRegistered === false) add("priv_no_mfa", 28, "Compte privilégié sans méthode MFA forte.");
    if (priv && within(u.createdAt, 14)) add("new_privileged", 22, "Compte créé récemment et déjà privilégié.");
    // dormant account that suddenly signs in: old account, nothing in the window except the last few days
    if (u.enabled && !within(u.createdAt, 90) && ins.length > 0 && ins.length <= 3 && ins.every((s) => within(s.at, 3)) && u.lastSignInAt && within(u.lastSignInAt, 3)) {
      add("dormant_back", 12, "Compte resté silencieux qui vient de se reconnecter.");
    }

    if (!sig.length) {
      clean++;
      continue;
    }
    const score = Math.min(100, sig.reduce((n, s) => n + s.weight, 0));
    sig.sort((a, b) => b.weight - a.weight);
    const rec: ResponseAction[] = [];
    if (score >= 25) rec.push("revoke_sessions");
    if (badRule) rec.push("delete_inbox_rule");
    if (score >= 50) rec.push("confirm_compromised");
    if (score >= 75 && u.enabled) rec.push("force_password_change");
    items.push({ userId: u.id, upn: u.upn, name: u.name, score, level: levelOf(score), signals: sig, openAlerts: open.length, roles: u.roles, lastSignInAt: u.lastSignInAt, recommended: rec.slice(0, 3) });
  }
  items.sort((a, b) => b.score - a.score || a.upn.localeCompare(b.upn));
  return { items, clean };
}

const NEEDED: Capability[] = ["users", "signins", "audit", "risk", "methods", "mail_rules", "roles"];

export async function suspectsFor(tenant: string, minScore = 0): Promise<SuspectsView> {
  const now = new Date();
  const [snap] = await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, tenant));
  const users = (snap?.users ?? []) as DirUser[];
  const rules = (snap?.rules ?? []) as InboxRule[];
  const sinRows = await db()
    .select({ data: schema.itdrSignins.data })
    .from(schema.itdrSignins)
    .where(and(eq(schema.itdrSignins.tenant, tenant), gte(schema.itdrSignins.at, new Date(now.getTime() - 30 * DAY))))
    .limit(50_000);
  const signIns = sinRows.map((r) => r.data as unknown as SignIn);
  const alertRows = await db()
    .select()
    .from(schema.itdrAlerts)
    .where(and(eq(schema.itdrAlerts.tenant, tenant), inArray(schema.itdrAlerts.status, ["open", "ack", "resolved"])));
  const alerts: SuspectAlert[] = alertRows.map((a) => ({ userId: a.userId, upn: a.upn, kind: a.kind, severity: a.severity, status: a.status, firstSeenAt: a.firstSeenAt, lastSeenAt: a.lastSeenAt }));
  const view = await tenantView(tenant).catch(() => null);
  const caps = view?.capabilities ?? {};
  const unavailable = NEEDED.filter((c) => caps[c]?.ok !== true);
  const { items, clean } = rankSuspects({ now, users, signIns, rules, alerts, capabilities: caps });
  const shown = items.filter((s) => s.score >= minScore);
  return { generatedAt: now.toISOString(), tenant, total: shown.length, analysed: users.length, items: shown, clean, unavailable };
}
