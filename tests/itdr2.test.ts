import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const LINKED = "11111111-1111-4111-8111-111111111111";
const U = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const SECRET = "TOP-SECRET-VALUE-123";

const view = (id: string) => ({ id, name: id === "own" ? "AKAB" : "Client X", kind: id === "own" ? "own" : "linked", clientId: null, clientName: null, tenantId: "t", domain: null, enabled: true, ready: true, capabilities: { signins: { ok: true }, methods: { ok: false } }, lastCollectAt: null, lastError: null, openAlerts: 0, criticalAlerts: 0, score: null });

vi.mock("../server/lib/itdr/tenants.ts", () => ({
  listTenants: async () => [view("own"), view(LINKED)],
  tenantView: async (id: string) => (id === "own" || id === LINKED ? view(id) : null),
  credsOf: async () => ({ tenantId: "t", clientId: "c", clientSecret: SECRET }),
  addTenant: async () => view(LINKED),
  updateTenant: async (_a: string, id: string) => view(id),
  removeTenant: async () => undefined,
  probeTenant: async () => ({}),
}));
vi.mock("../server/lib/itdr/graph.ts", () => ({ gAction: async () => ({}), gUserMethods: async () => [] }));
vi.mock("../server/lib/itdr/collect.ts", () => ({ collectTenant: async () => undefined, collectOnce: async () => true, itdrTick: async () => undefined }));

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { classify, companyIps, inCidr } = await import("../server/lib/itdr2/ip.ts");
const { failedTactic, statusOf, fixOf } = await import("../server/lib/itdr2/incidents.ts");
const { gradeOf } = await import("../shared/itdr2.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";
let admin = "";
let tech = "";

async function call(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const res = await app.request(path, {
    method,
    headers: { host: "localhost", origin: "http://localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, text, json };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  const now = Date.now();
  const at = (minAgo: number) => new Date(now - minAgo * 60_000);
  const mk = (i: number, upn: string, extra: Record<string, unknown> = {}) => ({ id: U(i), upn, name: upn.split("@")[0], enabled: true, createdAt: new Date(now - 400 * 86_400_000).toISOString(), lastSignInAt: null, isGuest: false, roles: [] as string[], mfaRegistered: true, methods: [] as string[], riskLevel: "none", riskState: "none", ...extra });
  const users = [mk(1, "alice@akab.test", { roles: ["Global Administrator"], riskLevel: "high", riskState: "atRisk" }), mk(2, "bob@akab.test"), mk(3, "carl@akab.test"), mk(4, "dina@akab.test"), mk(5, "eve@akab.test")];
  const rules = [{ id: "rule1", userId: U(1), upn: "alice@akab.test", name: "fwd", enabled: true, forwardTo: ["x@evil.test"], redirectTo: [], deletes: false, markRead: false, moveTo: "" }];
  const checks = [
    { key: "mfa_admins", status: "pass", weight: 20, facts: {} },
    { key: "legacy_auth_blocked", status: "fail", weight: 10, facts: { policies: 0 } },
    { key: "mfa_all", status: "warn", weight: 15, facts: {} },
  ];
  await db().insert(schema.itdrSnapshots).values({ tenant: "own", users, rules, grants: [], policies: [], checks, score: 85 });

  const si = (id: string, user: number, ip: string, ok: boolean, minAgo: number, data: Record<string, unknown>, country = "CA") => ({ tenant: "own", id, at: at(minAgo), userId: U(user), upn: users[user - 1].upn, ip, ok, country, data: { app: "Outlook", client: "Browser", riskLevel: "none", city: "", ...data } });
  const rows = [
    si("n1", 1, "5.5.5.5", true, 600, {}),
    si("n2", 2, "5.5.5.5", true, 590, {}),
    si("n3", 3, "5.5.5.5", true, 580, {}),
    si("n4", 4, "5.5.5.5", true, 570, {}),
    si("a1", 1, "159.65.1.1", true, 90, { city: "Moscow" }, "RU"),
    si("m1", 5, "7.7.7.7", false, 80, { errorCode: 50074 }, "US"),
    si("l1", 3, "7.7.7.8", false, 70, { client: "IMAP4", errorCode: 50126 }, "US"),
  ];
  for (let i = 1; i <= 6; i++) rows.push(si(`sp${i}`, ((i - 1) % 5) + 1, "9.9.9.9", false, 60 + i, { errorCode: 50126 }, "NG"));
  await db().insert(schema.itdrSignins).values(rows);

  const [a1] = await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "inbox_rule_forward", severity: "high", title: "Règle", userId: U(1), upn: "alice@akab.test", detail: { ruleId: "rule1", rule: "fwd", externalAddresses: ["x@evil.test"] }, fingerprint: "f1", firstSeenAt: at(85), lastSeenAt: at(30) }).returning();
  await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "new_country", severity: "medium", title: "Pays", userId: U(1), upn: "alice@akab.test", detail: { ip: "159.65.1.1", ips: ["159.65.1.1"], country: "RU", at: at(90).toISOString() }, fingerprint: "f2", firstSeenAt: at(90), lastSeenAt: at(90) });
  await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "legacy_auth", severity: "low", title: "Hérité", userId: U(2), upn: "bob@akab.test", detail: { client: "IMAP4", ips: ["5.5.5.5"] }, fingerprint: "f3", firstSeenAt: at(100), lastSeenAt: at(100) });
  await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "new_country", severity: "medium", title: "Vieux", userId: U(3), upn: "carl@akab.test", detail: {}, fingerprint: "f4", status: "resolved", firstSeenAt: new Date(now - 4 * 86_400_000), lastSeenAt: new Date(now - 3 * 86_400_000) });
  await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "new_country", severity: "low", title: "Faux", userId: U(4), upn: "dina@akab.test", detail: {}, fingerprint: "f5", status: "false_positive", firstSeenAt: at(50), lastSeenAt: at(50) });
  await db().insert(schema.itdrActionLog).values({ tenant: "own", alertId: a1.id, userId: U(1), upn: "alice@akab.test", action: "revoke_sessions", mode: "manual", ok: true, at: at(20) });
});

describe("IP classifier", () => {
  it("tags Microsoft and hosting ranges, v4 and v6, and says nothing otherwise", () => {
    expect(classify("20.1.2.3")).toEqual({ tag: "microsoft", isp: "Microsoft" });
    expect(classify("2603:1000::1")).toEqual({ tag: "microsoft", isp: "Microsoft" });
    expect(classify("159.65.200.1")).toEqual({ tag: "datacenter", isp: "DigitalOcean" });
    expect(classify("8.8.8.8")).toEqual({ tag: null, isp: "" });
    expect(classify("")).toEqual({ tag: null, isp: "" });
    expect(classify("nonsense")).toEqual({ tag: null, isp: "" });
    expect(classify("8.8.8.8", { proxy: new Set(["8.8.8.8"]) }).tag).toBe("proxy");
    expect(inCidr("40.75.0.1", "40.74.0.0/15")).toBe(true);
    expect(inCidr("40.76.0.1", "40.74.0.0/15")).toBe(false);
  });
  it("company = an address used by at least 40 % of the users (and enough users)", () => {
    const rows = [1, 2, 3, 4, 5]
      .map((u) => ({ ip: "1.1.1.1", userId: `u${u}`, ok: true }))
      .concat([{ ip: "2.2.2.2", userId: "u1", ok: true }, { ip: "3.3.3.3", userId: "u2", ok: false }]);
    const set = companyIps(rows);
    expect(set.has("1.1.1.1")).toBe(true);
    expect(set.has("2.2.2.2")).toBe(false);
    expect(set.has("3.3.3.3")).toBe(false);
    expect(companyIps(rows.slice(0, 2)).size).toBe(0); // two users only: nothing is "company"
    expect(classify("1.1.1.1", { company: set }).tag).toBe("company");
  });
  it("status and grade helpers", () => {
    expect(statusOf([{ status: "false_positive" }])).toBe("benign");
    expect(statusOf([{ status: "resolved" }, { status: "false_positive" }])).toBe("remediated");
    expect(statusOf([{ status: "resolved" }, { status: "ack" }])).toBe("open");
    expect([100, 93, 80, 65, 40, 10, null].map(gradeOf)).toEqual(["A", "A", "B", "C", "D", "F", null]);
    expect(failedTactic({ code: 50074, client: "", ip: "", ipUsers: 9, userFails: 99, extras: {} })).toBe("mfa_blocked");
    expect(fixOf([], null).grade).toBeNull();
  });
});

describe("ITDR V2 API", () => {
  it("needs the right: anonymous 401, technicians read, only itdr.respond classifies", async () => {
    expect((await call("GET", "/api/itdr/v2/home")).status).toBe(401);
    expect((await call("GET", "/api/itdr/v2/home", { cookie: tech })).status).toBe(200);
    expect((await call("PATCH", `/api/itdr/v2/tenants/own/incidents/${U(2)}`, { cookie: tech, body: { status: "benign" } })).status).toBe(403);
  });

  it("a tenant the person cannot see is 404 like V1", async () => {
    for (const p of ["incidents", "incidents/x", "reporting", "fix"]) {
      expect((await call("GET", `/api/itdr/v2/tenants/22222222-2222-4222-8222-222222222222/${p}`, { cookie: tech })).status).toBe(404);
      expect((await call("GET", `/api/itdr/v2/tenants/nope/${p}`, { cookie: tech })).status).toBe(404);
    }
    expect((await call("GET", `/api/itdr/v2/tenants/${LINKED}/incidents`, { cookie: tech })).json).toEqual({ items: [] });
    expect((await call("GET", "/api/itdr/v2/tenants/own/incidents?status=bogus", { cookie: tech })).status).toBe(400);
  });

  it("groups alerts by account with status, type, tags and confirmed", async () => {
    const open = (await call("GET", "/api/itdr/v2/tenants/own/incidents", { cookie: tech })).json.items;
    expect(open.map((i: any) => i.key).sort()).toEqual([U(1), U(2)].sort());
    const alice = open.find((i: any) => i.key === U(1));
    expect(alice).toMatchObject({ status: "open", type: "live", severity: "high", alertCount: 2, confirmed: true, upn: "alice@akab.test", name: "alice" });
    expect(alice.kinds.sort()).toEqual(["inbox_rule_forward", "new_country"]);
    expect(alice.tags).toEqual(expect.arrayContaining(["inbox_rule", "external_forward", "foreign_login", "datacenter_ip", "phishing"]));
    const bob = open.find((i: any) => i.key === U(2));
    expect(bob).toMatchObject({ confirmed: false, severity: "low", tags: ["legacy_auth"] });
    const closed = (await call("GET", "/api/itdr/v2/tenants/own/incidents?status=closed", { cookie: tech })).json.items;
    expect(closed.map((i: any) => [i.key, i.status, i.type]).sort()).toEqual([[U(3), "remediated", "autopsy"], [U(4), "benign", "live"]].sort());
    expect((await call("GET", "/api/itdr/v2/tenants/own/incidents?status=all", { cookie: tech })).json.items).toHaveLength(4);
  });

  it("detail: bullets, oldest-first timeline with the attacker, steps, persistence, impact", async () => {
    const d = (await call("GET", `/api/itdr/v2/tenants/own/incidents/${U(1)}`, { cookie: tech })).json;
    expect(d.bullets.length).toBeGreaterThanOrEqual(2);
    expect(d.bullets.length).toBeLessThanOrEqual(5);
    const times = d.timeline.map((r: any) => r.at);
    expect([...times].sort()).toEqual(times); // oldest first
    const login = d.timeline.find((r: any) => r.id === "login:a1");
    expect(login).toMatchObject({ source: "login", action: "Connexion réussie", tone: "red", attacker: true, ipTag: "datacenter", isp: "DigitalOcean", country: "RU", city: "Moscow" });
    expect(d.timeline.find((r: any) => r.id === "login:n1")).toMatchObject({ attacker: false, tone: "green" });
    expect(d.timeline.find((r: any) => r.source === "rule")).toMatchObject({ action: "Règle de boîte créée", target: "fwd" });
    expect(d.timeline.find((r: any) => r.source === "petra")).toMatchObject({ action: "AKAB : sessions révoquées", tone: "green" });
    expect(d.steps.map((s: any) => [s.key, s.done])).toEqual([["lockout", true], ["phish", false], ["persistence", false], ["password", false], ["reenable", false], ["classify", false]]);
    expect(d.persistence).toEqual([expect.objectContaining({ kind: "inbox_rule", id: "rule1", forwardTo: ["x@evil.test"] })]);
    expect(d.impact.sent).toEqual({ emails: null, documents: null });
    expect(d.impact.unavailable).toEqual(expect.arrayContaining(["mail_forensics", "audit_unified"]));
    expect(d.impact.containedAt).toBeTruthy();
    expect(d.impact.accessMinutes).toBeGreaterThan(0);
    expect(d.signIns.find((s: any) => s.id === "a1")).toMatchObject({ ipTag: "datacenter" });
    expect(d.user).toMatchObject({ upn: "alice@akab.test", roles: ["Global Administrator"] });
    expect(d.alerts).toHaveLength(2);
    expect((await call("GET", "/api/itdr/v2/tenants/own/incidents/unknown-key", { cookie: tech })).status).toBe(404);
  });

  it("PATCH classifies every alert of the incident and returns the detail", async () => {
    const r = await call("PATCH", `/api/itdr/v2/tenants/own/incidents/${U(2)}`, { cookie: admin, body: { status: "benign" } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ status: "benign" });
    expect(r.json.alerts[0]).toMatchObject({ status: "false_positive" });
    expect(r.json.alerts[0].handledBy).toBeTruthy();
    expect(r.json.steps.find((s: any) => s.key === "classify").done).toBe(true);
    expect(JSON.stringify(await db().select().from(schema.auditLog))).toContain("itdr.alert_updated");
    const back = await call("PATCH", `/api/itdr/v2/tenants/own/incidents/${U(2)}`, { cookie: admin, body: { status: "open" } });
    expect(back.json.status).toBe("open");
    const rem = await call("PATCH", `/api/itdr/v2/tenants/own/incidents/${U(2)}`, { cookie: admin, body: { status: "remediated" } });
    expect(rem.json.status).toBe("remediated");
    expect((await call("PATCH", `/api/itdr/v2/tenants/own/incidents/${U(2)}`, { cookie: admin, body: { status: "weird" } })).status).toBe(400);
    expect((await call("PATCH", "/api/itdr/v2/tenants/own/incidents/nope", { cookie: admin, body: { status: "benign" } })).status).toBe(404);
  });

  it("reporting: tactics, countries, daily, targets, uncommon and risks", async () => {
    const r = (await call("GET", "/api/itdr/v2/tenants/own/reporting?days=30", { cookie: tech })).json;
    expect(r.failed.total).toBe(8);
    const t = Object.fromEntries(r.failed.tactics.map((x: any) => [x.key, x.count]));
    expect(t).toMatchObject({ mfa_blocked: 1, legacy_auth: 1, password_spray: 6, brute_force: 0 });
    expect(r.failed.byCountry[0]).toEqual({ country: "NG", count: 6 });
    expect(r.failed.daily).toHaveLength(30);
    expect(r.failed.topTargets[0].count).toBeGreaterThanOrEqual(1);
    expect(r.uncommon.map((u: any) => u.kind)).toEqual(expect.arrayContaining(["new_country", "legacy_auth", "datacenter_ip"]));
    expect(r.risks.find((x: any) => x.upn === "alice@akab.test" && x.source === "user")).toMatchObject({ level: "high" });
  });

  it("fix: V1 checks with group, severity, quick win and a grade", async () => {
    const f = (await call("GET", "/api/itdr/v2/tenants/own/fix", { cookie: tech })).json;
    expect(f).toMatchObject({ score: 85, grade: "B", secure: 1, open: 2 });
    expect(f.rows.find((x: any) => x.key === "legacy_auth_blocked")).toMatchObject({ group: "access", severity: "high", status: "fail", quickWin: true });
    expect(f.rows.find((x: any) => x.key === "mfa_admins")).toMatchObject({ quickWin: false });
  });

  it("home: stats, sources, response and tenants", async () => {
    const h = (await call("GET", "/api/itdr/v2/home", { cookie: tech })).json;
    expect(h.stats.signIns30d).toBe(13);
    expect(h.stats.failedAttacks30d).toBe(8);
    expect(h.stats.openIncidents).toBe(1); // bob is remediated by now, alice is open
    expect(h.tenants).toHaveLength(2);
    expect(h.tenants.find((t: any) => t.id === "own")).toMatchObject({ users: 5, openIncidents: 1, status: "partial", playbooksOn: false });
    expect(h.sources.find((s: any) => s.key === "entra")).toMatchObject({ live: true });
    expect(h.response).toMatchObject({ tenants: 2, tenantsWithPlaybooks: 0 });
    expect(JSON.stringify(h)).not.toContain(SECRET);
  });
});
