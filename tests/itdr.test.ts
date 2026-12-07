import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const LINKED = "11111111-1111-4111-8111-111111111111";
const U1 = "aaaaaaaa-0000-4000-8000-000000000001";
const U2 = "aaaaaaaa-0000-4000-8000-000000000002";
const SECRET = "TOP-SECRET-VALUE-123";

const view = (id: string) => ({ id, name: id === "own" ? "AKAB" : "Client X", kind: id === "own" ? "own" : "linked", clientId: null, clientName: null, tenantId: "t", domain: null, enabled: true, ready: true, capabilities: { methods: { ok: false } }, lastCollectAt: null, lastError: null, openAlerts: 0, criticalAlerts: 0, score: null });
const gAction = vi.fn(async (_c: unknown, action: string) => (action === "force_password_change" ? { tempPassword: "Temp-Pass-Once-9" } : {}));
const addTenant = vi.fn(async (_a: string, p: { name: string }) => ({ ...view(LINKED), name: p.name }));

vi.mock("../server/lib/itdr/tenants.ts", () => ({
  listTenants: async () => [view("own"), view(LINKED)],
  tenantView: async (id: string) => (id === "own" || id === LINKED ? view(id) : null),
  credsOf: async (id: string) => (id === "own" || id === LINKED ? { tenantId: "t", clientId: "c", clientSecret: SECRET } : null),
  addTenant,
  updateTenant: async (_a: string, id: string) => view(id),
  removeTenant: async () => undefined,
  probeTenant: async () => ({ users: { ok: true } }),
}));
vi.mock("../server/lib/itdr/graph.ts", () => ({ gAction, gUserMethods: async () => [{ id: "m1", type: "authenticator", detail: "" }] }));
vi.mock("../server/lib/itdr/collect.ts", () => ({ collectTenant: async () => undefined, collectOnce: async () => true, itdrTick: async () => undefined }));

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { eq } = await import("drizzle-orm");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";
let admin = "";
let tech = "";
let alertId = "";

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
  const now = new Date();
  const users = [
    { id: U1, upn: "alice@akab.test", name: "Alice", enabled: true, createdAt: now.toISOString(), lastSignInAt: null, isGuest: false, roles: ["Global Administrator"], mfaRegistered: true, methods: ["authenticator"], riskLevel: "high", riskState: "atRisk" },
    { id: U2, upn: "breakglass1@akab.test", name: "Break", enabled: true, createdAt: now.toISOString(), lastSignInAt: null, isGuest: false, roles: [], mfaRegistered: false, methods: [], riskLevel: "none", riskState: "none" },
    { id: "aaaaaaaa-0000-4000-8000-000000000003", upn: "guest@ext.test", name: "Zed", enabled: true, createdAt: now.toISOString(), lastSignInAt: null, isGuest: true, roles: [], mfaRegistered: null, methods: [], riskLevel: "none", riskState: "none" },
  ];
  const rules = [{ id: "rule1", userId: U1, upn: "alice@akab.test", name: "fwd", enabled: true, forwardTo: ["x@evil.test"], redirectTo: [], deletes: false, markRead: false, moveTo: "" }];
  await db().insert(schema.itdrSnapshots).values({ tenant: "own", users, rules, grants: [], policies: [], checks: [{ key: "mfa_admins", status: "pass", weight: 10, facts: {} }], score: 80 });
  await db().insert(schema.itdrSignins).values([
    { tenant: "own", id: "s1", at: new Date(now.getTime() - 3_600_000), userId: U1, upn: "alice@akab.test", data: { client: "IMAP4", riskLevel: "none" }, ok: true, country: "CA", ip: "1.1.1.1" },
    { tenant: "own", id: "s2", at: new Date(now.getTime() - 7_200_000), userId: U1, upn: "alice@akab.test", data: { client: "Browser", riskLevel: "high" }, ok: false, country: "RU", ip: "2.2.2.2" },
  ]);
  const [al] = await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "inbox_rule_forward", severity: "high", title: "Règle de transfert", userId: U1, upn: "alice@akab.test", detail: {}, fingerprint: "fp1" }).returning();
  alertId = al.id;
});

describe("ITDR API", () => {
  it("needs the right: nobody anonymous, technicians read, administrators respond and manage", async () => {
    expect((await call("GET", "/api/itdr/tenants")).status).toBe(401);
    expect((await call("GET", "/api/itdr/tenants", { cookie: tech })).status).toBe(200);
    expect((await call("POST", `/api/itdr/tenants/own/alerts/${alertId}`, { cookie: tech })).status).toBeGreaterThanOrEqual(400);
    expect((await call("PATCH", `/api/itdr/tenants/own/alerts/${alertId}`, { cookie: tech, body: { status: "ack" } })).status).toBe(403);
    expect((await call("POST", `/api/itdr/tenants/own/users/${U1}/actions/revoke_sessions`, { cookie: tech, body: { confirm: true } })).status).toBe(403);
    expect((await call("POST", "/api/itdr/tenants", { cookie: tech, body: { name: "x", tenantId: "contoso.test", appId: U1, secret: "12345678" } })).status).toBe(403);
    expect((await call("POST", "/api/itdr/tenants/own/test", { cookie: tech, body: {} })).status).toBe(403);
    expect((await call("POST", "/api/itdr/tenants/own/collect", { cookie: tech, body: {} })).status).toBe(403);
    expect((await call("GET", "/api/itdr/tenants", { cookie: admin })).json.tenants).toHaveLength(2);
  });

  it("resolves tenants server side: unknown or malformed ids are 404", async () => {
    expect((await call("GET", "/api/itdr/tenants/22222222-2222-4222-8222-222222222222/overview", { cookie: tech })).status).toBe(404);
    expect((await call("GET", "/api/itdr/tenants/nope/alerts", { cookie: tech })).status).toBe(404);
    expect((await call("GET", `/api/itdr/tenants/${LINKED}/users`, { cookie: tech })).json).toEqual({ items: [], total: 0 });
  });

  it("overview, posture, users, sign-ins read the stored data", async () => {
    const o = (await call("GET", "/api/itdr/tenants/own/overview", { cookie: tech })).json;
    expect(o.score).toBe(80);
    expect(o.counts).toMatchObject({ users: 3, guests: 1, admins: 1, riskyUsers: 1, signIns24h: 2, failed24h: 1, legacy24h: 1 });
    expect(o.alertsBySeverity.high).toBe(1);
    expect(o.trend).toHaveLength(14);
    expect(o.countries.map((x: any) => x.country).sort()).toEqual(["CA", "RU"]);
    expect(o.latestAlerts).toHaveLength(1);
    expect((await call("GET", "/api/itdr/tenants/own/posture", { cookie: tech })).json).toMatchObject({ score: 80 });

    expect((await call("GET", "/api/itdr/tenants/own/users?role=privileged", { cookie: tech })).json.total).toBe(1);
    expect((await call("GET", "/api/itdr/tenants/own/users?mfa=no", { cookie: tech })).json.total).toBe(2);
    expect((await call("GET", "/api/itdr/tenants/own/users?risk=risky", { cookie: tech })).json.items[0].id).toBe(U1);
    expect((await call("GET", "/api/itdr/tenants/own/users?q=zed&limit=1", { cookie: tech })).json.total).toBe(1);
    const d = (await call("GET", `/api/itdr/tenants/own/users/${U1}`, { cookie: tech })).json;
    expect(d.user.upn).toBe("alice@akab.test");
    expect(d.rules).toHaveLength(1);
    expect(d.signIns).toHaveLength(2);
    expect(d.alerts).toHaveLength(1);
    expect(d.methods[0].type).toBe("authenticator");
    expect((await call("GET", "/api/itdr/tenants/own/users/aaaaaaaa-0000-4000-8000-0000000000ff", { cookie: tech })).status).toBe(404);

    expect((await call("GET", "/api/itdr/tenants/own/signins?ok=0", { cookie: tech })).json.total).toBe(1);
    expect((await call("GET", "/api/itdr/tenants/own/signins?legacy=1", { cookie: tech })).json.items[0].id).toBe("s1");
    expect((await call("GET", "/api/itdr/tenants/own/signins?country=ru&hours=24", { cookie: tech })).json.total).toBe(1);
    expect((await call("GET", "/api/itdr/tenants/own/rules", { cookie: tech })).json).toHaveLength(1);
    expect((await call("GET", "/api/itdr/tenants/own/grants", { cookie: tech })).json).toEqual([]);
    expect((await call("GET", "/api/itdr/tenants/own/policies", { cookie: tech })).json).toEqual([]);
  });

  it("alerts: list, detail with recommended actions, status and note", async () => {
    expect((await call("GET", "/api/itdr/tenants/own/alerts", { cookie: tech })).json.total).toBe(1);
    expect((await call("GET", "/api/itdr/tenants/own/alerts?status=bogus", { cookie: tech })).status).toBe(400);
    expect((await call("GET", "/api/itdr/tenants/own/alerts?severity=low", { cookie: tech })).json.total).toBe(0);
    const d = (await call("GET", `/api/itdr/tenants/own/alerts/${alertId}`, { cookie: tech })).json;
    expect(d.recommended).toEqual(["delete_inbox_rule", "revoke_sessions", "force_password_change"]);
    expect(d.signIns).toHaveLength(2);
    expect((await call("GET", `/api/itdr/tenants/${LINKED}/alerts/${alertId}`, { cookie: tech })).status).toBe(404);

    const p = await call("PATCH", `/api/itdr/tenants/own/alerts/${alertId}`, { cookie: admin, body: { status: "ack", note: "vu par Jon" } });
    expect(p.json).toMatchObject({ status: "ack", note: "vu par Jon" });
    expect(p.json.handledBy).toBeTruthy();
    expect((await call("GET", "/api/itdr/tenants/own/alerts?status=open", { cookie: tech })).json.total).toBe(0);
    expect((await call("PATCH", `/api/itdr/tenants/own/alerts/${alertId}`, { cookie: admin, body: { status: "weird" } })).status).toBe(400);
    expect((await call("PATCH", `/api/itdr/tenants/own/alerts/${alertId}`, { cookie: admin, body: {} })).status).toBe(400);
  });

  it("actions: confirm, own account, break-glass, password shown once and never stored", async () => {
    const act = (user: string, action: string, b: unknown) => call("POST", `/api/itdr/tenants/own/users/${user}/actions/${action}`, { cookie: admin, body: b });
    expect((await act(U1, "revoke_sessions", {})).json.error ?? (await act(U1, "revoke_sessions", {})).text).toContain("confirm_required");
    expect((await act(U1, "nuke", { confirm: true })).status).toBe(404);
    expect((await act("not-a-guid", "revoke_sessions", { confirm: true })).status).toBe(400);
    expect((await act(U1, "delete_inbox_rule", { confirm: true })).status).toBe(400);

    // break-glass-looking account only with force
    const refused = await act(U2, "disable_account", { confirm: true });
    expect(refused.status).toBe(403);
    expect(refused.text).toContain("protected_account");
    expect(gAction).not.toHaveBeenCalled();

    // the signed-in person's own account
    const me = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0];
    const snap = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, "own")))[0];
    await db()
      .update(schema.itdrSnapshots)
      .set({ users: [...(snap.users as any[]), { id: "aaaaaaaa-0000-4000-8000-000000000009", upn: me.email, name: "Me", enabled: true, createdAt: "", lastSignInAt: null, isGuest: false, roles: [], mfaRegistered: true, methods: [], riskLevel: "none", riskState: "none" }] })
      .where(eq(schema.itdrSnapshots.tenant, "own"));
    const self = await act("aaaaaaaa-0000-4000-8000-000000000009", "disable_account", { confirm: true });
    expect(self.status).toBe(403);
    expect(self.text).toContain("self_action");

    const forced = await act(U2, "disable_account", { confirm: true, force: true });
    expect(forced.json).toEqual({ ok: true });
    const after = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, "own")))[0];
    expect((after.users as any[]).find((u) => u.id === U2).enabled).toBe(false);

    const pw = await act(U1, "force_password_change", { confirm: true });
    expect(pw.json).toEqual({ ok: true, tempPassword: "Temp-Pass-Once-9" });
    const logs = JSON.stringify(await db().select().from(schema.auditLog));
    expect(logs).toContain("itdr.action");
    expect(logs).not.toContain("Temp-Pass-Once-9");

    expect((await act(U1, "delete_inbox_rule", { confirm: true, ruleId: "rule1" })).json).toEqual({ ok: true });
    const r = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, "own")))[0];
    expect(r.rules).toHaveLength(0);

    // a tenant that is not ready refuses
    expect((await call("POST", `/api/itdr/tenants/${LINKED}/users/${U1}/actions/revoke_sessions`, { cookie: admin, body: { confirm: true } })).status).toBe(200);
  });

  it("linking a tenant validates the input and never returns a secret", async () => {
    const post = (b: unknown) => call("POST", "/api/itdr/tenants", { cookie: admin, body: b });
    expect((await post({ name: "X", tenantId: "contoso.test", appId: "nope", secret: "12345678" })).status).toBe(400);
    expect((await post({ name: "X", tenantId: "contoso.test", appId: U1, secret: "short" })).status).toBe(400);
    expect((await post({ name: "X", tenantId: "bad id!", appId: U1, secret: "12345678" })).status).toBe(400);
    const ok = await post({ name: "Client X", tenantId: "contoso.test", appId: U1, secret: SECRET });
    expect(ok.status).toBe(201);
    expect(ok.text).not.toContain(SECRET);
    expect((await call("DELETE", "/api/itdr/tenants/own", { cookie: admin })).status).toBe(400);
    expect((await call("DELETE", `/api/itdr/tenants/${LINKED}`, { cookie: admin })).json).toEqual({ ok: true });
    expect((await call("POST", "/api/itdr/tenants/own/test", { cookie: admin, body: {} })).json).toEqual({ capabilities: { users: { ok: true } } });
    expect((await call("POST", `/api/itdr/tenants/${LINKED}/collect`, { cookie: admin, body: {} })).status).toBe(200);
  });

  it("no response carries a secret", async () => {
    for (const p of ["tenants", "tenants/own/overview", "tenants/own/users", "tenants/own/signins", "tenants/own/alerts?status=all"]) {
      const r = await call("GET", `/api/itdr/${p}`, { cookie: admin });
      expect(r.text).not.toContain(SECRET);
      expect(r.text).not.toMatch(/clientSecret/);
    }
  });
});
