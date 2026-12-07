/**
 * ITDR posture (ISPM): a 0-100 score and the checks behind it. PURE: no I/O.
 * A check whose data source is not available (permission or licence missing) is "unknown" and is left out of the score,
 * never counted as a pass.
 */
import { LEGACY_CLIENTS, PRIVILEGED_ROLES, type Capability, type CapabilityState, type CaPolicy, type DirUser, type InboxRule, type OAuthGrant, type PostureCheck, type SignIn } from "../../../shared/itdr";
import { assessGrant, assessRule } from "./detect";

const DAY = 86_400_000;
const PRIV = new Set(PRIVILEGED_ROLES.map((r) => r.toLowerCase()));
const LEGACY = new Set(LEGACY_CLIENTS.map((c) => c.toLowerCase()));
const isPriv = (u: DirUser) => u.roles.some((r) => PRIV.has(r.toLowerCase()));

export type PostureInput = {
  users: DirUser[];
  signIns: SignIn[];
  rules: InboxRule[];
  grants: OAuthGrant[];
  policies: CaPolicy[];
  capabilities: Partial<Record<Capability, CapabilityState>>;
  /** defaults to "now"; only the stale-account check reads the clock */
  now?: Date;
};

const POINTS: Record<PostureCheck["status"], number> = { pass: 1, warn: 0.5, fail: 0, unknown: 0 };

export function computePosture(i: PostureInput): { score: number | null; checks: PostureCheck[] } {
  const now = (i.now ?? new Date()).getTime();
  const has = (...caps: Capability[]) => caps.every((c) => i.capabilities[c]?.ok === true);
  const mk = (key: string, weight: number, ready: boolean, run: () => { status: Exclude<PostureCheck["status"], "unknown">; facts: Record<string, number | string> }): PostureCheck => {
    if (!ready) return { key, status: "unknown", weight, facts: {} };
    const r = run();
    return { key, status: r.status, weight, facts: r.facts };
  };

  const members = i.users.filter((u) => u.enabled && !u.isGuest);
  const admins = members.filter(isPriv);
  const stale = (u: DirUser) => {
    const last = u.lastSignInAt ? Date.parse(u.lastSignInAt) : NaN;
    if (Number.isFinite(last)) return now - last >= 90 * DAY;
    const created = Date.parse(u.createdAt);
    return Number.isFinite(created) && now - created >= 90 * DAY; // never signed in, and old
  };

  const checks: PostureCheck[] = [
    mk("mfa_admins", 20, has("users", "methods"), () => {
      const withoutMfa = admins.filter((u) => u.mfaRegistered === false).length;
      return { status: withoutMfa > 0 ? "fail" : "pass", facts: { admins: admins.length, withoutMfa } };
    }),
    mk("mfa_all", 15, has("users", "methods"), () => {
      const without = members.filter((u) => u.mfaRegistered === false).length;
      const pct = members.length ? Math.round((without / members.length) * 100) : 0;
      return { status: without === 0 ? "pass" : pct <= 10 ? "warn" : "fail", facts: { users: members.length, withoutMfa: without, withoutMfaPct: pct } };
    }),
    mk("legacy_auth_blocked", 10, has("policies"), () => {
      const enforced = i.policies.some((p) => p.state === "enabled" && p.blocksLegacy);
      const report = i.policies.some((p) => p.state === "enabledForReportingButNotEnforced" && p.blocksLegacy);
      return { status: enforced ? "pass" : report ? "warn" : "fail", facts: { policies: i.policies.filter((p) => p.blocksLegacy).length } };
    }),
    mk("legacy_signins", 10, has("signins"), () => {
      const n = i.signIns.filter((s) => s.ok && LEGACY.has(s.client.toLowerCase())).length;
      return { status: n === 0 ? "pass" : n <= 10 ? "warn" : "fail", facts: { signIns: n } };
    }),
    mk("ca_baseline", 10, has("policies"), () => {
      const all = (p: CaPolicy) => p.requiresMfa && p.appliesToAll;
      const enforced = i.policies.some((p) => p.state === "enabled" && all(p));
      const report = i.policies.some((p) => p.state === "enabledForReportingButNotEnforced" && all(p));
      return { status: enforced ? "pass" : report ? "warn" : "fail", facts: { policies: i.policies.length, enabled: i.policies.filter((p) => p.state === "enabled").length } };
    }),
    mk("global_admin_count", 10, has("users", "roles"), () => {
      const n = members.filter((u) => u.roles.some((r) => r.toLowerCase() === "global administrator")).length;
      const status = n >= 2 && n <= 4 ? "pass" : n === 1 || n === 5 || n === 6 ? "warn" : "fail";
      return { status, facts: { globalAdmins: n } };
    }),
    mk("stale_accounts", 5, has("users", "signins"), () => {
      const n = members.filter(stale).length;
      const pct = members.length ? (n / members.length) * 100 : 0;
      return { status: n === 0 ? "pass" : pct <= 10 ? "warn" : "fail", facts: { stale: n, users: members.length } };
    }),
    mk("guest_accounts", 5, has("users", "signins"), () => {
      const guests = i.users.filter((u) => u.isGuest && u.enabled);
      const old = guests.filter(stale).length;
      return { status: old === 0 ? "pass" : old <= 10 ? "warn" : "fail", facts: { guests: guests.length, staleGuests: old } };
    }),
    mk("risky_consents", 5, has("apps"), () => {
      const found = i.grants.map(assessGrant).filter((x): x is NonNullable<typeof x> => !!x);
      const bad = found.filter((x) => x.severity === "critical" || x.severity === "high").length;
      return { status: found.length === 0 ? "pass" : bad > 0 ? "fail" : "warn", facts: { risky: found.length, severe: bad } };
    }),
    mk("risky_users", 5, has("risk"), () => {
      const active = i.users.filter((u) => (u.riskLevel === "medium" || u.riskLevel === "high") && !/dismissed|remediated|confirmedsafe/i.test(u.riskState || ""));
      const high = active.filter((u) => u.riskLevel === "high").length;
      return { status: active.length === 0 ? "pass" : high > 0 ? "fail" : "warn", facts: { riskyUsers: active.length, high } };
    }),
    mk("inbox_rules", 5, has("mail_rules"), () => {
      const found = i.rules.map(assessRule).filter((x): x is NonNullable<typeof x> => !!x);
      const external = found.filter((x) => x.reason === "external_forward").length;
      return { status: found.length === 0 ? "pass" : external > 0 ? "fail" : "warn", facts: { suspicious: found.length, externalForwards: external } };
    }),
  ];

  const known = checks.filter((c) => c.status !== "unknown");
  const totalWeight = known.reduce((s, c) => s + c.weight, 0);
  const score = totalWeight > 0 ? Math.round((known.reduce((s, c) => s + c.weight * POINTS[c.status], 0) / totalWeight) * 100) : null;
  return { score, checks };
}
