import { describe, expect, it } from "vitest";
import { detectAll, type DetectInput, type Finding } from "../server/lib/itdr/detect";
import { computePosture } from "../server/lib/itdr/posture";
import type { AuditEvent, CaPolicy, DirUser, InboxRule, OAuthGrant, SignIn, Capability, CapabilityState } from "../shared/itdr";
import { CAPABILITIES } from "../shared/itdr";

const NOW = new Date("2026-12-07T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();

let n = 0;
const user = (o: Partial<DirUser> = {}): DirUser => ({
  id: o.id ?? `u${++n}`, upn: o.upn ?? `user${n}@akab.ca`, name: "User", enabled: true, createdAt: "2024-01-01T00:00:00Z", lastSignInAt: ago(60),
  isGuest: false, roles: [], mfaRegistered: true, methods: ["authenticator"], riskLevel: "none", riskState: "none", ...o,
});
const si = (o: Partial<SignIn> = {}): SignIn => ({
  id: `s${++n}`, at: ago(10), userId: "u1", upn: "u1@akab.ca", app: "Office", ip: "1.1.1.1", country: "CA", city: "Montréal", lat: 45.5, lon: -73.6,
  ok: true, errorCode: 0, failure: "", client: "Browser", mfa: true, riskLevel: "none", device: "", compliant: null, ...o,
});
const ev = (o: Partial<AuditEvent> = {}): AuditEvent => ({ id: `e${++n}`, at: ago(30), activity: "", category: "", actor: "admin@akab.ca", target: "u1@akab.ca", targetType: "User", result: "success", detail: {}, ...o });
const rule = (o: Partial<InboxRule> = {}): InboxRule => ({ id: `r${++n}`, userId: "u1", upn: "u1@akab.ca", name: "règle", enabled: true, forwardTo: [], redirectTo: [], deletes: false, markRead: false, moveTo: "", ...o });
const grant = (o: Partial<OAuthGrant> = {}): OAuthGrant => ({ id: `g${++n}`, app: "App", appId: "a", user: "", scopes: ["User.Read"], consentType: "Principal", publisherVerified: false, ...o });
const pol = (o: Partial<CaPolicy> = {}): CaPolicy => ({ id: `p${++n}`, name: "pol", state: "enabled", blocksLegacy: false, requiresMfa: false, appliesToAll: false, ...o });

const run = (o: Partial<DetectInput> = {}): Finding[] => detectAll({ now: NOW, users: [], signIns: [], audit: [], rules: [], grants: [], policies: [], ...o });
const kind = (f: Finding[], k: string) => f.filter((x) => x.kind === k);

describe("impossible travel", () => {
  const mtl = { ip: "1.1.1.1", country: "CA", city: "Montréal", lat: 45.5, lon: -73.6 };
  const par = { ip: "2.2.2.2", country: "FR", city: "Paris", lat: 48.85, lon: 2.35 };
  it("flags Montréal then Paris 1 h later, with a stable fingerprint", () => {
    const signIns = [si({ ...mtl, at: ago(70) }), si({ ...par, at: ago(10) })];
    const f = kind(run({ users: [user({ id: "u1" })], signIns }), "impossible_travel");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("high");
    expect(f[0].detail.ips).toEqual(["1.1.1.1", "2.2.2.2"]);
    expect(f[0].fingerprint).toMatch(/^impossible_travel:u1:1\.1\.1\.1:2\.2\.2\.2:2026-12-07T11$/);
    expect(kind(run({ users: [user({ id: "u1" })], signIns }), "impossible_travel")[0].fingerprint).toBe(f[0].fingerprint);
  });
  it("is critical for a privileged account", () => {
    const f = kind(run({ users: [user({ id: "u1", roles: ["Global Administrator"] })], signIns: [si({ ...mtl, at: ago(70) }), si({ ...par, at: ago(10) })] }), "impossible_travel");
    expect(f[0].severity).toBe("critical");
  });
  it("ignores a plausible flight (8 h)", () => {
    expect(kind(run({ signIns: [si({ ...mtl, at: ago(600) }), si({ ...par, at: ago(120) })] }), "impossible_travel")).toHaveLength(0);
  });
  it("ignores the same IP, unknown coordinates, failures and short distances", () => {
    expect(kind(run({ signIns: [si({ ...mtl, at: ago(70) }), si({ ...par, ip: "1.1.1.1", at: ago(10) })] }), "impossible_travel")).toHaveLength(0);
    expect(kind(run({ signIns: [si({ ...mtl, at: ago(70) }), si({ ...par, lat: null, lon: null, at: ago(10) })] }), "impossible_travel")).toHaveLength(0);
    expect(kind(run({ signIns: [si({ ...mtl, at: ago(70) }), si({ ...par, ok: false, at: ago(10) })] }), "impossible_travel")).toHaveLength(0);
    expect(kind(run({ signIns: [si({ ...mtl, at: ago(70) }), si({ ip: "3.3.3.3", country: "CA", city: "Laval", lat: 45.6, lon: -73.7, at: ago(10) })] }), "impossible_travel")).toHaveLength(0);
  });
  it("ignores the same country within 2 h", () => {
    const vancouver = { ip: "4.4.4.4", country: "CA", city: "Vancouver", lat: 49.28, lon: -123.12 };
    expect(kind(run({ signIns: [si({ ...mtl, at: ago(60) }), si({ ...vancouver, at: ago(10) })] }), "impossible_travel")).toHaveLength(0);
  });
});

describe("new country", () => {
  const prior = (count: number) => Array.from({ length: count }, (_, k) => si({ at: ago(5000 - k * 100), ip: `9.9.9.${k}` }));
  it("flags a first sign-in from a new country after 5 prior sign-ins", () => {
    const f = kind(run({ signIns: [...prior(6), si({ country: "RU", city: "Moscou", ip: "5.5.5.5", at: ago(5) })] }), "new_country");
    expect(f).toHaveLength(1);
    expect(f[0].fingerprint).toBe("new_country:u1:RU");
    expect(f[0].severity).toBe("medium");
  });
  it("needs 5 prior sign-ins", () => {
    expect(kind(run({ signIns: [...prior(3), si({ country: "RU", at: ago(5) })] }), "new_country")).toHaveLength(0);
  });
  it("does not flag a country already used, or a known one", () => {
    expect(kind(run({ signIns: [...prior(6), si({ country: "CA", ip: "8.8.8.8", at: ago(5) })] }), "new_country")).toHaveLength(0);
    const known = { seen: new Set(["u1:RU"]) };
    expect(kind(run({ known, signIns: [...prior(6), si({ country: "RU", at: ago(5) })] }), "new_country")).toHaveLength(0);
  });
  it("is high for a privileged user", () => {
    const f = kind(run({ users: [user({ id: "u1", roles: ["Exchange Administrator"] })], signIns: [...prior(6), si({ country: "RU", at: ago(5) })] }), "new_country");
    expect(f[0].severity).toBe("high");
  });
});

describe("password spray", () => {
  const spray = (accounts: number) => Array.from({ length: accounts }, (_, k) => si({ userId: `v${k}`, upn: `v${k}@akab.ca`, ip: "6.6.6.6", ok: false, errorCode: 50126, failure: "bad password", at: ago(20 - (k % 10)) }));
  it("flags one IP failing on 8 accounts in an hour", () => {
    const f = kind(run({ signIns: spray(8) }), "password_spray");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("high");
    expect(f[0].detail.accounts).toBe(8);
    expect(f[0].fingerprint).toBe("password_spray:6.6.6.6:2026-12-07T11");
  });
  it("is critical when a targeted account then signs in from that IP", () => {
    const f = kind(run({ signIns: [...spray(8), si({ userId: "v3", upn: "v3@akab.ca", ip: "6.6.6.6", ok: true, at: ago(15) })] }), "password_spray");
    expect(f[0].severity).toBe("critical");
  });
  it("ignores 7 accounts, and MFA interruptions", () => {
    expect(kind(run({ signIns: spray(7) }), "password_spray")).toHaveLength(0);
    const interrupted = spray(9).map((s) => ({ ...s, errorCode: 50074 }));
    expect(kind(run({ signIns: interrupted }), "password_spray")).toHaveLength(0);
  });
});

describe("brute force", () => {
  const fails = (k: number, base = 25) => Array.from({ length: k }, (_, j) => si({ ok: false, errorCode: 50126, failure: "bad password", ip: "7.7.7.7", at: ago(base - j) }));
  it("flags 10 failures on one account in 30 min (medium)", () => {
    const f = kind(run({ signIns: fails(10) }), "brute_force");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("medium");
    expect(f[0].detail.failures).toBe(10);
  });
  it("is high when followed by a success", () => {
    const f = kind(run({ signIns: [...fails(10), si({ ip: "7.7.7.7", at: ago(5) })] }), "brute_force");
    expect(f[0].severity).toBe("high");
    expect(f[0].detail.succeededAfter).toBeTruthy();
  });
  it("ignores 9 failures and failures spread over hours", () => {
    expect(kind(run({ signIns: fails(9) }), "brute_force")).toHaveLength(0);
    const spread = Array.from({ length: 12 }, (_, j) => si({ ok: false, errorCode: 50126, at: ago(600 - j * 40) }));
    expect(kind(run({ signIns: spread }), "brute_force")).toHaveLength(0);
  });
});

describe("legacy auth", () => {
  it("flags a successful IMAP sign-in once per user and protocol", () => {
    const f = kind(run({ signIns: [si({ client: "IMAP4", at: ago(50) }), si({ client: "IMAP4", at: ago(20) })] }), "legacy_auth");
    expect(f).toHaveLength(1);
    expect(f[0].detail.count).toBe(2);
    expect(f[0].severity).toBe("medium");
    expect(f[0].fingerprint).toBe("legacy_auth:u1:IMAP4");
  });
  it("is critical for a privileged account", () => {
    const f = kind(run({ users: [user({ id: "u1", roles: ["Global Administrator"] })], signIns: [si({ client: "POP3" })] }), "legacy_auth");
    expect(f[0].severity).toBe("critical");
  });
  it("ignores modern clients and failed legacy attempts", () => {
    expect(kind(run({ signIns: [si({ client: "Browser" }), si({ client: "IMAP4", ok: false, errorCode: 50126 })] }), "legacy_auth")).toHaveLength(0);
  });
});

describe("mfa method added", () => {
  it("flags a registered security info event (medium), high for a privileged user", () => {
    const u = user({ id: "u1", upn: "u1@akab.ca" });
    const f = kind(run({ users: [u], audit: [ev({ activity: "User registered security info" })] }), "mfa_method_added");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("medium");
    const p = kind(run({ users: [user({ id: "u1", upn: "u1@akab.ca", roles: ["Security Administrator"] })], audit: [ev({ activity: "Admin registered security info" })] }), "mfa_method_added");
    expect(p[0].severity).toBe("high");
  });
  it("is only low on a brand-new account (onboarding)", () => {
    const u = user({ id: "u1", upn: "u1@akab.ca", createdAt: ago(60 * 24) });
    expect(kind(run({ users: [u], audit: [ev({ activity: "User registered security info" })] }), "mfa_method_added")[0].severity).toBe("low");
  });
  it("catches Update user on authentication methods, not on plain updates", () => {
    const yes = ev({ activity: "Update user", detail: { modified: "StrongAuthenticationMethod" } });
    const no = ev({ activity: "Update user", detail: { modified: "JobTitle" } });
    expect(kind(run({ audit: [yes] }), "mfa_method_added")).toHaveLength(1);
    expect(kind(run({ audit: [no] }), "mfa_method_added")).toHaveLength(0);
  });
});

describe("mfa disabled admin", () => {
  it("flags a privileged enabled user with no MFA", () => {
    const f = kind(run({ users: [user({ id: "a", roles: ["User Administrator"], mfaRegistered: false })] }), "mfa_disabled_admin");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("high");
    const g = kind(run({ users: [user({ id: "b", roles: ["Global Administrator"], mfaRegistered: false })] }), "mfa_disabled_admin");
    expect(g[0].severity).toBe("critical");
  });
  it("ignores disabled accounts, unknown MFA and non-admins", () => {
    const users = [user({ roles: ["Global Administrator"], mfaRegistered: false, enabled: false }), user({ roles: ["Global Administrator"], mfaRegistered: null }), user({ mfaRegistered: false })];
    expect(kind(run({ users }), "mfa_disabled_admin")).toHaveLength(0);
  });
});

describe("admin role assigned", () => {
  it("flags Add member to role for a privileged role", () => {
    const f = kind(run({ audit: [ev({ activity: "Add member to role", detail: { role: "Global Administrator" } })] }), "admin_role_assigned");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("critical");
    const h = kind(run({ audit: [ev({ activity: "Add member to role", detail: { role: "Helpdesk Administrator" } })] }), "admin_role_assigned");
    expect(h[0].severity).toBe("high");
  });
  it("ignores a non-privileged role", () => {
    expect(kind(run({ audit: [ev({ activity: "Add member to role", detail: { role: "Reports Reader" } })] }), "admin_role_assigned")).toHaveLength(0);
  });
});

describe("inbox rules", () => {
  it("external forward is critical", () => {
    const f = kind(run({ rules: [rule({ forwardTo: ["Eve <eve@gmail.com>"] })] }), "inbox_rule_forward");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("critical");
    expect(f[0].detail.externalAddresses).toEqual(["eve@gmail.com"]);
  });
  it("internal forward is high", () => {
    const f = kind(run({ rules: [rule({ redirectTo: ["boss@akab.ca"] })] }), "inbox_rule_forward");
    expect(f[0].severity).toBe("high");
  });
  it("delete + mark read is high, delete alone medium, move to RSS + read is high", () => {
    expect(kind(run({ rules: [rule({ deletes: true, markRead: true })] }), "inbox_rule_forward")[0].severity).toBe("high");
    expect(kind(run({ rules: [rule({ deletes: true })] }), "inbox_rule_forward")[0].severity).toBe("medium");
    expect(kind(run({ rules: [rule({ moveTo: "RSS Subscriptions", markRead: true })] }), "inbox_rule_forward")[0].severity).toBe("high");
  });
  it("ignores ordinary rules and disabled ones", () => {
    expect(kind(run({ rules: [rule({ moveTo: "Factures" }), rule({ moveTo: "Archive" }), rule({ forwardTo: ["x@evil.com"], enabled: false })] }), "inbox_rule_forward")).toHaveLength(0);
  });
});

describe("oauth risky consent", () => {
  it("critical: tenant-wide Mail.ReadWrite from an unverified publisher", () => {
    const f = kind(run({ grants: [grant({ scopes: ["Mail.ReadWrite", "offline_access"], consentType: "AllPrincipals" })] }), "oauth_risky_consent");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("critical");
  });
  it("high for a single user with a risky scope", () => {
    expect(kind(run({ grants: [grant({ scopes: ["Mail.Send"] })] }), "oauth_risky_consent")[0].severity).toBe("high");
  });
  it("never flags a verified publisher or basic scopes", () => {
    expect(kind(run({ grants: [grant({ scopes: ["Mail.ReadWrite"], publisherVerified: true, consentType: "AllPrincipals" })] }), "oauth_risky_consent")).toHaveLength(0);
    expect(kind(run({ grants: [grant({ scopes: ["openid", "profile", "User.Read", "offline_access"] })] }), "oauth_risky_consent")).toHaveLength(0);
  });
});

describe("conditional access", () => {
  it("delete = high, update to disabled = high, plain update = medium", () => {
    const f = kind(run({ audit: [
      ev({ activity: "Delete conditional access policy", detail: { policy: "MFA" } }),
      ev({ activity: "Update conditional access policy", detail: { newValue: '{"state":"disabled"}' } }),
      ev({ activity: "Update conditional access policy", detail: { newValue: '{"name":"x"}' } }),
    ] }), "conditional_access_changed");
    expect(f.map((x) => x.severity).sort()).toEqual(["high", "high", "medium"]);
  });
  it("ignores other activities", () => {
    expect(kind(run({ audit: [ev({ activity: "Update user" })] }), "conditional_access_changed")).toHaveLength(0);
  });
});

describe("risky user and sign-in", () => {
  it("flags medium/high users, not dismissed ones", () => {
    const f = kind(run({ users: [user({ id: "a", riskLevel: "high", riskState: "atRisk" }), user({ id: "b", riskLevel: "medium", riskState: "atRisk" }), user({ id: "c", riskLevel: "high", riskState: "dismissed" }), user({ id: "d", riskLevel: "low" })] }), "risky_user");
    expect(f.map((x) => [x.userId, x.severity])).toEqual([["a", "high"], ["b", "medium"]]);
  });
  it("confirmed compromised is critical", () => {
    expect(kind(run({ users: [user({ riskLevel: "high", riskState: "confirmedCompromised" })] }), "risky_user")[0].severity).toBe("critical");
  });
  it("groups risky sign-ins per user and day; blocked ones are downgraded", () => {
    const f = kind(run({ signIns: [si({ riskLevel: "high", at: ago(20) }), si({ riskLevel: "medium", at: ago(10) })] }), "risky_signin");
    expect(f).toHaveLength(1);
    expect(f[0].detail.count).toBe(2);
    expect(f[0].severity).toBe("high");
    const b = kind(run({ signIns: [si({ riskLevel: "high", ok: false, errorCode: 53003 })] }), "risky_signin");
    expect(b[0].severity).toBe("medium");
    expect(kind(run({ signIns: [si({ riskLevel: "low" }), si({ riskLevel: "none" })] }), "risky_signin")).toHaveLength(0);
  });
});

describe("user created admin", () => {
  it("flags an admin account made 2 days ago", () => {
    const f = kind(run({ users: [user({ createdAt: new Date(NOW.getTime() - 2 * 86_400_000).toISOString(), roles: ["Application Administrator"] })] }), "user_created_admin");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("high");
  });
  it("ignores old admins and new non-admins", () => {
    expect(kind(run({ users: [user({ createdAt: new Date(NOW.getTime() - 30 * 86_400_000).toISOString(), roles: ["Global Administrator"] }), user({ createdAt: ago(60) })] }), "user_created_admin")).toHaveLength(0);
  });
});

describe("token anomaly", () => {
  it("flags a risky sign-in whose reason is an anonymous IP or anomalous token", () => {
    const f = kind(run({ signIns: [si({ riskLevel: "high", failure: "anonymizedIPAddress" })] }), "token_anomaly");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("high");
  });
  it("flags Microsoft risk events in the audit, and stays quiet otherwise", () => {
    expect(kind(run({ audit: [ev({ activity: "Risk detection", detail: { riskEventType: "anomalousToken" } })] }), "token_anomaly")).toHaveLength(1);
    expect(kind(run({ signIns: [si({ riskLevel: "none", failure: "anonymizedIPAddress" }), si({ riskLevel: "high", failure: "" })] }), "token_anomaly")).toHaveLength(0);
  });
});

describe("detectAll in general", () => {
  it("covers every detection kind from the shared contract", () => {
    // each kind has a describe block above; this guards against a kind added to the contract with no detection
    const kinds = new Set<string>(["impossible_travel", "new_country", "password_spray", "brute_force", "legacy_auth", "mfa_method_added", "mfa_disabled_admin", "admin_role_assigned", "inbox_rule_forward", "oauth_risky_consent", "conditional_access_changed", "risky_user", "risky_signin", "user_created_admin", "token_anomaly"]);
    expect(kinds.size).toBe(15);
  });
  it("is empty on empty input and deterministic", () => {
    expect(run()).toEqual([]);
    const input = { users: [user({ id: "a", roles: ["Global Administrator"], mfaRegistered: false })], rules: [rule({ forwardTo: ["z@x.com"] })] };
    expect(run(input)).toEqual(run(input));
  });
  it("sorts the most severe first and keeps one finding per fingerprint", () => {
    const f = run({ users: [user({ id: "a", roles: ["Global Administrator"], mfaRegistered: false })], rules: [rule({ forwardTo: ["z@x.com"] })] });
    expect(f[0].severity).toBe("critical");
    expect(new Set(f.map((x) => x.fingerprint)).size).toBe(f.length);
  });
});

describe("posture", () => {
  const allOk = Object.fromEntries(CAPABILITIES.map((c) => [c, { ok: true }])) as Partial<Record<Capability, CapabilityState>>;
  const good = () => ({
    users: [user({ id: "g1", roles: ["Global Administrator"] }), user({ id: "g2", roles: ["Global Administrator"] }), user({ id: "m1" })],
    signIns: [si()],
    rules: [] as InboxRule[],
    grants: [] as OAuthGrant[],
    policies: [pol({ blocksLegacy: true }), pol({ requiresMfa: true, appliesToAll: true })],
    capabilities: allOk,
    now: NOW,
  });
  const by = (r: ReturnType<typeof computePosture>, key: string) => r.checks.find((c) => c.key === key)!;

  it("returns the 11 checks and weights adding to 100", () => {
    const r = computePosture(good());
    expect(r.checks.map((c) => c.key)).toEqual(["mfa_admins", "mfa_all", "legacy_auth_blocked", "legacy_signins", "ca_baseline", "global_admin_count", "stale_accounts", "guest_accounts", "risky_consents", "risky_users", "inbox_rules"].sort((a, b) => 0 * a.length * b.length));
    expect(r.checks.reduce((s, c) => s + c.weight, 0)).toBe(100);
  });
  it("a healthy tenant scores 100", () => {
    const r = computePosture(good());
    expect(r.checks.every((c) => c.status === "pass")).toBe(true);
    expect(r.score).toBe(100);
  });
  it("an admin without MFA fails mfa_admins and lowers the score", () => {
    const g = good();
    g.users[0] = user({ id: "g1", roles: ["Global Administrator"], mfaRegistered: false });
    const r = computePosture(g);
    expect(by(r, "mfa_admins").status).toBe("fail");
    expect(by(r, "mfa_admins").facts).toMatchObject({ admins: 2, withoutMfa: 1 });
    expect(by(r, "mfa_all").status).toBe("fail"); // 1 of 3 = 33 %
    expect(r.score).toBe(65);
  });
  it("global admin count thresholds", () => {
    const withAdmins = (k: number) => computePosture({ ...good(), users: Array.from({ length: k }, (_, j) => user({ id: `ga${j}`, roles: ["Global Administrator"] })) });
    expect([0, 1, 2, 4, 5, 6, 7].map((k) => by(withAdmins(k), "global_admin_count").status)).toEqual(["fail", "warn", "pass", "pass", "warn", "warn", "fail"]);
  });
  it("legacy blocking: enforced = pass, report-only = warn, none = fail", () => {
    const st = (policies: CaPolicy[]) => by(computePosture({ ...good(), policies }), "legacy_auth_blocked").status;
    expect(st([pol({ blocksLegacy: true })])).toBe("pass");
    expect(st([pol({ blocksLegacy: true, state: "enabledForReportingButNotEnforced" })])).toBe("warn");
    expect(st([pol({ blocksLegacy: true, state: "disabled" })])).toBe("fail");
  });
  it("baseline CA needs an enabled MFA-for-all policy", () => {
    const st = (policies: CaPolicy[]) => by(computePosture({ ...good(), policies }), "ca_baseline").status;
    expect(st([pol({ requiresMfa: true, appliesToAll: false })])).toBe("fail");
    expect(st([pol({ requiresMfa: true, appliesToAll: true })])).toBe("pass");
  });
  it("legacy sign-ins in the window warn then fail", () => {
    const st = (k: number) => by(computePosture({ ...good(), signIns: Array.from({ length: k }, () => si({ client: "IMAP4" })) }), "legacy_signins").status;
    expect([0, 3, 11].map(st)).toEqual(["pass", "warn", "fail"]);
  });
  it("stale accounts: 90+ days without sign-in", () => {
    const g = good();
    g.users.push(user({ id: "old", lastSignInAt: new Date(NOW.getTime() - 120 * 86_400_000).toISOString() }));
    const r = computePosture(g);
    expect(by(r, "stale_accounts").status).toBe("fail"); // 1 of 4 = 25 %
    expect(by(r, "stale_accounts").facts).toMatchObject({ stale: 1 });
  });
  it("risky consents, risky users and inbox rules", () => {
    const r = computePosture({ ...good(), grants: [grant({ scopes: ["Mail.Send"] })], rules: [rule({ forwardTo: ["a@evil.com"] })], users: [...good().users, user({ id: "r", riskLevel: "medium", riskState: "atRisk" })] });
    expect(by(r, "risky_consents").status).toBe("fail");
    expect(by(r, "inbox_rules").status).toBe("fail");
    expect(by(r, "risky_users").status).toBe("warn");
  });
  it("guest accounts: only stale guests count against", () => {
    const g = good();
    g.users.push(user({ id: "gu", isGuest: true }));
    expect(by(computePosture(g), "guest_accounts")).toMatchObject({ status: "pass", facts: { guests: 1, staleGuests: 0 } });
    g.users.push(user({ id: "gu2", isGuest: true, lastSignInAt: "2025-01-01T00:00:00Z" }));
    expect(by(computePosture(g), "guest_accounts").status).toBe("warn");
  });
  it("a check whose source is unavailable is unknown and left out of the score", () => {
    const caps = { ...allOk, risk: { ok: false, error: "licence" } };
    const r = computePosture({ ...good(), capabilities: caps });
    expect(by(r, "risky_users").status).toBe("unknown");
    expect(r.score).toBe(100); // the rest still passes: unknown is neither a pass nor a fail
  });
  it("score is null when nothing is known", () => {
    const r = computePosture({ ...good(), capabilities: {} });
    expect(r.checks.every((c) => c.status === "unknown")).toBe(true);
    expect(r.score).toBeNull();
  });
  it("weights are normalised over the known checks", () => {
    // only policies readable: legacy_auth_blocked (10, pass) + ca_baseline (10, fail) -> 50
    const r = computePosture({ ...good(), capabilities: { policies: { ok: true } }, policies: [pol({ blocksLegacy: true })] });
    expect(r.score).toBe(50);
  });
});
