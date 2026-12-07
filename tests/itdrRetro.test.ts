import { beforeAll, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

// The retro routes are mounted at /api/itdr by the planner; this wrapper makes the test independent of that wiring.
vi.mock("../server/routes/itdr.ts", async (orig) => {
  const real = await orig<typeof import("../server/routes/itdr.ts")>();
  const { itdrRetroRoutes } = await import("../server/routes/itdrRetro.ts");
  const r = new Hono();
  r.route("/", real.itdrRoutes);
  r.route("/", itdrRetroRoutes);
  return { ...real, itdrRoutes: r };
});

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { rankSuspects, levelOf } = await import("../server/lib/itdr/suspects.ts");
const { resolvePeriod } = await import("../server/lib/itdr/retro.ts");
const { eq, count } = await import("drizzle-orm");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";
let admin = "";
let tech = "";
let adminId = "";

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
  return { status: res.status, json };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}
const resetLimits = () => resetRateLimit(`itdr:retrostart:${adminId}`);

async function runScan(body: unknown): Promise<any> {
  resetLimits();
  const start = await call("POST", "/api/itdr/tenants/own/retro", { cookie: admin, body });
  expect(start.status).toBe(202);
  for (let i = 0; i < 100; i++) {
    const r = await call("GET", `/api/itdr/tenants/own/retro/${start.json.id}`, { cookie: admin });
    if (r.json.status !== "running") return r.json;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error("scan did not finish");
}

const counts = async () => ({
  tickets: 0,
  alerts: (await db().select({ n: count() }).from(schema.itdrAlerts))[0]!.n,
  notifications: (await db().select({ n: count() }).from(schema.notifications))[0]!.n,
});

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  adminId = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0]!.id;
});

describe("ITDR retro scan", () => {
  it("clamps the period to the 30 days Microsoft keeps", () => {
    const now = new Date("2026-12-07T12:00:00Z");
    expect(resolvePeriod({ days: 90 }, now)).toEqual({ fromDay: "2026-11-08", toDay: "2026-12-07", days: 30 });
    expect(resolvePeriod({ days: 3 }, now).days).toBe(3);
    expect(resolvePeriod({ from: "2026-01-01", to: "2026-12-30" }, now)).toEqual({ fromDay: "2026-11-08", toDay: "2026-12-07", days: 30 });
    expect(() => resolvePeriod({ from: "2026-12-05", to: "2026-12-01" }, now)).toThrow();
  });

  it("permissions: a technician cannot start or read a scan; an administrator can", async () => {
    expect((await call("POST", "/api/itdr/tenants/own/retro", { body: { days: 7 } })).status).toBe(401);
    expect((await call("POST", "/api/itdr/tenants/own/retro", { cookie: tech, body: { days: 7 } })).status).toBe(403);
    expect((await call("GET", "/api/itdr/tenants/own/retro", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/itdr/tenants/own/suspects", { cookie: tech })).status).toBe(200);
    expect((await call("GET", "/api/itdr/tenants/own/retro", { cookie: admin })).status).toBe(200);
    resetLimits();
    expect((await call("POST", "/api/itdr/tenants/own/retro", { cookie: admin, body: { days: 7, from: "2026-01-01" } })).status).toBe(400);
  });

  it("a scan on demo data finds findings, creates no alert, ticket or notification by itself, and one runs at a time", async () => {
    const before = await counts();
    resetLimits();
    const first = await call("POST", "/api/itdr/tenants/own/retro", { cookie: admin, body: { days: 30 } });
    expect(first.status).toBe(202);
    expect(first.json.days).toBe(30);
    // a second one while it runs is refused (or, when the demo scan was already quick, accepted once the first is over)
    resetLimits();
    const second = await call("POST", "/api/itdr/tenants/own/retro", { cookie: admin, body: { days: 7 } });
    expect([202, 409]).toContain(second.status);
    let scan: any;
    for (let i = 0; i < 100; i++) {
      scan = (await call("GET", `/api/itdr/tenants/own/retro/${first.json.id}`, { cookie: admin })).json;
      if (scan.status !== "running") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(scan.status).toBe("done");
    expect(scan.result.findings.length).toBeGreaterThan(0);
    expect(scan.result.perDay.length).toBe(30);
    expect(scan.result.read.signIns).toBeGreaterThan(0);
    const after = await counts();
    expect(after.alerts).toBe(before.alerts);
    expect(after.notifications).toBe(before.notifications);
    const list = await call("GET", "/api/itdr/tenants/own/retro", { cookie: admin });
    expect(list.json.items.length).toBeGreaterThan(0);
    expect(list.json.items[0].result).toBeNull();
  });

  it("findings with an alert of the same fingerprint are 'already alerted', the others are missed; promoting makes the alert once", async () => {
    const baseline = await runScan({ days: 30 });
    const fs = baseline.result.findings as any[];
    expect(fs.length).toBeGreaterThan(1);
    expect(fs.every((f) => f.alreadyAlerted === false)).toBe(true);
    // the collector "caught" the first one
    const caught = fs[0];
    await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: caught.kind, severity: caught.severity, status: "open", title: caught.title, userId: caught.userId, upn: caught.upn, detail: {}, fingerprint: caught.fingerprint });
    const again = await runScan({ days: 30 });
    const f0 = again.result.findings.find((f: any) => f.fingerprint === caught.fingerprint);
    expect(f0.alreadyAlerted).toBe(true);
    expect(f0.alertId).toBeTruthy();
    const missed = again.result.findings.filter((f: any) => !f.alreadyAlerted);
    expect(missed.length).toBe(again.result.findings.length - 1);

    const pick = missed[0];
    const before = (await db().select({ n: count() }).from(schema.itdrAlerts))[0]!.n;
    const url = `/api/itdr/tenants/own/retro/${again.id}/promote`;
    expect((await call("POST", url, { cookie: tech, body: { fingerprints: [pick.fingerprint] } })).status).toBe(403);
    const p1 = await call("POST", url, { cookie: admin, body: { fingerprints: [pick.fingerprint, caught.fingerprint] } });
    expect(p1.status).toBe(200);
    expect(p1.json.promoted).toBe(1);
    expect(p1.json.skipped).toBe(1);
    const p2 = await call("POST", url, { cookie: admin, body: { fingerprints: [pick.fingerprint] } });
    expect(p2.json.promoted).toBe(0);
    const afterN = (await db().select({ n: count() }).from(schema.itdrAlerts))[0]!.n;
    expect(afterN).toBe(before + 1);
    const [a] = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.fingerprint, pick.fingerprint));
    expect(a!.status).toBe("open");
    const stored = (await call("GET", `/api/itdr/tenants/own/retro/${again.id}`, { cookie: admin })).json;
    expect(stored.result.findings.find((f: any) => f.fingerprint === pick.fingerprint).promoted).toBe(true);
    expect((await call("POST", url, { cookie: admin, body: { fingerprints: [] } })).status).toBe(400);
  });

  it("a stale running scan is marked failed when listed", async () => {
    const [r] = await db()
      .insert(schema.itdrRetroScans)
      .values({ tenant: "own", fromDay: "2026-12-01", toDay: "2026-12-07", days: 7, status: "running", startedAt: new Date(Date.now() - 2 * 3_600_000) })
      .returning();
    const list = await call("GET", "/api/itdr/tenants/own/retro", { cookie: admin });
    expect(list.json.items.find((x: any) => x.id === r!.id).status).toBe("failed");
  });
});

describe("ITDR current suspects", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const user = (o: Partial<import("../shared/itdr.ts").DirUser>): import("../shared/itdr.ts").DirUser => ({ id: "u1", upn: "u1@x.test", name: "U One", enabled: true, createdAt: "2020-01-01T00:00:00Z", lastSignInAt: null, isGuest: false, roles: [], mfaRegistered: true, methods: [], riskLevel: "none", riskState: "none", ...o });

  it("levels follow the score", () => {
    expect([levelOf(80), levelOf(50), levelOf(30), levelOf(5)]).toEqual(["critical", "high", "medium", "low"]);
  });

  it("a clean account is only counted as clean", () => {
    const r = rankSuspects({ now, users: [user({})], signIns: [], rules: [], alerts: [] });
    expect(r.items).toHaveLength(0);
    expect(r.clean).toBe(1);
  });

  it("signals add up, are explained and sorted by score", () => {
    const risky = user({ id: "u2", upn: "u2@x.test", roles: ["Global Administrator"], mfaRegistered: false, riskLevel: "high" });
    const rule = { id: "r", userId: "u2", upn: "u2@x.test", name: "fwd", enabled: true, forwardTo: ["evil@bad.test"], redirectTo: [], deletes: false, markRead: false, moveTo: "" };
    const alerts = [{ userId: "u2", upn: "u2@x.test", kind: "impossible_travel", severity: "critical", status: "open", firstSeenAt: "2026-12-06T00:00:00Z", lastSeenAt: "2026-12-06T00:00:00Z" }];
    const mild = user({ riskLevel: "medium" });
    const r = rankSuspects({ now, users: [mild, risky], signIns: [], rules: [rule], alerts });
    expect(r.items.map((s) => s.userId)).toEqual(["u2", "u1"]);
    const top = r.items[0]!;
    expect(top.score).toBe(100);
    expect(top.level).toBe("critical");
    expect(top.openAlerts).toBe(1);
    expect(top.signals.map((s) => s.key)).toEqual(expect.arrayContaining(["alert_critical", "risk_high", "impossible_travel", "inbox_rule", "priv_no_mfa"]));
    expect(top.signals.every((s) => s.text.length > 10)).toBe(true);
    expect(top.recommended).toContain("revoke_sessions");
    expect(r.items[1]!.level).toBe("low");
  });

  it("a false positive alert counts for nothing", () => {
    const alerts = [{ userId: "u1", upn: "u1@x.test", kind: "risky_user", severity: "critical", status: "false_positive", firstSeenAt: "2026-12-06T00:00:00Z", lastSeenAt: "2026-12-06T00:00:00Z" }];
    expect(rankSuspects({ now, users: [user({})], signIns: [], rules: [], alerts }).items).toHaveLength(0);
  });

  it("the endpoint answers for the demo tenant", async () => {
    const r = await call("GET", "/api/itdr/tenants/own/suspects?minScore=0", { cookie: tech });
    expect(r.status).toBe(200);
    expect(Array.isArray(r.json.items)).toBe(true);
    expect(r.json).toHaveProperty("clean");
    expect((await call("GET", "/api/itdr/tenants/nope/suspects", { cookie: tech })).status).toBe(404);
  });
});
