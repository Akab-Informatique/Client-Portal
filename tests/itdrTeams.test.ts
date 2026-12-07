import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.PUBLIC_URL = "https://portal.test";
delete process.env.REQUIRE_MFA;

vi.mock("../server/routes/itdr.ts", async (orig) => {
  const real = await orig<typeof import("../server/routes/itdr.ts")>();
  const { itdrAlertRoutes } = await import("../server/routes/itdrAlerts.ts");
  const r = new Hono();
  r.route("/", real.itdrRoutes);
  r.route("/", itdrAlertRoutes);
  return { ...real, itdrRoutes: r };
});

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { hashPassword } = await import("../server/lib/crypto.ts");
const { saveTeamsSettings, buildCard } = await import("../server/lib/teams.ts");
const { handleNewAlert } = await import("../server/lib/itdr/alerting.ts");
const { eq, and, isNull } = await import("drizzle-orm");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";
let admin = "";
let tech = "";
let adminId = "";
let techId = "";
let tech2Id = "";
const posts: any[] = [];
const realFetch = globalThis.fetch;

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

let n = 0;
async function makeAlert(severity: string): Promise<string> {
  n++;
  const [a] = await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "risky_user", severity, title: `Alerte Teams ${n}`, userId: "aaaaaaaa-0000-4000-8000-000000000001", upn: "alice@akab.test", detail: { ips: ["1.2.3.4"], country: "RU" }, fingerprint: `tfp-${n}-${Math.random()}` }).returning();
  return a.id;
}
const cardOf = (i: number) => posts[i].attachments[0].content;

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  const [techRole] = await db().select().from(schema.roles).where(and(eq(schema.roles.slug, "technician"), isNull(schema.roles.clientId)));
  await db().insert(schema.users).values({ email: "tech2@akab.local", name: "Sam Second", kind: "staff", roleId: techRole!.id, passwordHash: await hashPassword(PASSWORD), title: "Technicien" });
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  const id = async (email: string) => (await db().select().from(schema.users).where(eq(schema.users.email, email)))[0]!.id;
  adminId = await id("admin@akab.local");
  techId = await id("tech@akab.local");
  tech2Id = await id("tech2@akab.local");
  // preview mode is ON by default (nothing leaves the portal); these tests are about the real behaviour
  await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { previewMode: false } } });
  await saveTeamsSettings(adminId, { enabled: true, webhookUrl: "https://prod-1.logic.azure.com/workflows/abc" });
  vi.spyOn(globalThis, "fetch").mockImplementation((async (u: any, init: any) => {
    if (String(u).includes("logic.azure.com")) {
      posts.push(JSON.parse(init.body));
      return new Response("ok", { status: 202 });
    }
    return realFetch(u, init);
  }) as any);
});
afterEach(() => {
  posts.length = 0;
});

describe("buildCard", () => {
  it("builds an Adaptive Card 1.4 with a severity band, facts, a bold action line and only http(s) buttons", () => {
    const c: any = buildCard({ title: "T", severity: "critical", lines: ["a", ""], facts: [{ title: "k", value: "v" }], highlight: "Quoi faire : x", actions: [{ title: "Ok", url: "https://x.test/a", style: "positive" }, { title: "Bad", url: "javascript:alert(1)" }] });
    expect(c.version).toBe("1.4");
    expect(c.body[0]).toMatchObject({ type: "Container", style: "attention" });
    expect(c.body.some((b: any) => b.type === "FactSet")).toBe(true);
    expect(JSON.stringify(c.body)).toContain("Quoi faire : x");
    expect(c.actions).toEqual([{ type: "Action.OpenUrl", title: "Ok", url: "https://x.test/a", style: "positive" }]);
    expect((buildCard({ title: "plain" }) as any).actions).toBeUndefined();
  });
});

describe("ITDR in Teams: one card per alert, no noise", () => {
  it("settings: teamsMinSeverity is accepted (default critical), validated, administrators only", async () => {
    const g = await call("GET", "/api/itdr/tenants/own/settings", { cookie: admin });
    expect(g.json.alerting.teamsMinSeverity).toBe("critical");
    expect((await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { teamsMinSeverity: "nope" } } })).status).toBe(400);
    expect((await call("PUT", "/api/itdr/tenants/own/settings", { cookie: tech, body: { alerting: { teamsMinSeverity: "high" } } })).status).toBe(403);
    const put = await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { teamsMinSeverity: "high" } } });
    expect(put.json.alerting.teamsMinSeverity).toBe("high");
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { teamsMinSeverity: "critical" } } });
  });

  it("a critical alert posts ONE card with the four buttons; a high one (below the minimum) posts none; recipients never get a Teams post each", async () => {
    const id = await makeAlert("critical");
    await handleNewAlert(id);
    expect(posts).toHaveLength(1);
    const c = cardOf(0);
    const text = JSON.stringify(c);
    expect(text).toContain("CRITIQUE");
    expect(text).toContain("Quoi faire");
    expect(text).toContain("alice@akab.test");
    expect(c.actions.map((a: any) => a.title)).toEqual(["Pris connaissance", "Je m'en occupe", "Assigner…", "Ouvrir le billet"]);
    expect(c.actions[1].url).toBe(`https://portal.test/alert-action?alert=${id}&do=take`);
    expect(JSON.stringify(c)).not.toMatch(/token|secret|sig=/i);
    await handleNewAlert(id); // again: no second card
    expect(posts).toHaveLength(1);

    posts.length = 0;
    await handleNewAlert(await makeAlert("high"));
    expect(posts).toHaveLength(0);
    // lowering the minimum lets it through
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { teamsMinSeverity: "high" } } });
    await handleNewAlert(await makeAlert("high"));
    expect(posts).toHaveLength(1);
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { teamsMinSeverity: "critical" } } });
  });

  it("no card when the Teams channel switch is off", async () => {
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { channels: { teams: false } } } });
    await handleNewAlert(await makeAlert("critical"));
    expect(posts).toHaveLength(0);
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { channels: { teams: true } } } });
  });

  it("taking charge and assigning post ONE short line each; assigning also notifies the technician at once (bell)", async () => {
    const id = await makeAlert("critical");
    await handleNewAlert(id);
    posts.length = 0;

    const assign = await call("POST", `/api/itdr/popup/${id}/assign`, { cookie: admin, body: { personId: tech2Id } });
    expect(assign.status).toBe(200);
    expect(posts).toHaveLength(1);
    expect(JSON.stringify(cardOf(0))).toContain("assignée à Sam Second");
    expect(cardOf(0).actions).toBeUndefined();
    const bells = await db().select().from(schema.notifications).where(eq(schema.notifications.userId, tech2Id));
    expect(bells.some((b) => JSON.stringify(b).includes("Urgence"))).toBe(true);

    posts.length = 0;
    const take = await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech, body: {} });
    expect(take.status).toBe(403); // assigned to somebody else
    expect(posts).toHaveLength(0);
    const idB = await makeAlert("critical");
    await handleNewAlert(idB);
    posts.length = 0;
    expect((await call("POST", `/api/itdr/popup/${idB}/take`, { cookie: tech, body: {} })).status).toBe(200);
    expect(posts).toHaveLength(1);
    expect(JSON.stringify(cardOf(0))).toContain("prise en charge par");
    expect(techId).toBeTruthy();
  });

  it("GET /action/:alertId: staff with itdr.view only, 404 unknown, status and canAssign", async () => {
    const id = await makeAlert("critical");
    expect((await call("GET", `/api/itdr/action/${id}`)).status).toBe(401);
    const t = await call("GET", `/api/itdr/action/${id}`, { cookie: tech });
    expect(t.status).toBe(200);
    expect(t.json).toMatchObject({ status: "open", canAssign: false, me: techId, technicians: [] });
    expect(t.json.alert).toMatchObject({ id, severity: "critical", upn: "alice@akab.test" });
    const a = await call("GET", `/api/itdr/action/${id}`, { cookie: admin });
    expect(a.json.canAssign).toBe(true);
    expect(a.json.technicians.length).toBeGreaterThan(0);
    expect((await call("GET", "/api/itdr/action/not-a-guid", { cookie: admin })).status).toBe(404);
    expect((await call("GET", "/api/itdr/action/aaaaaaaa-0000-4000-8000-0000000000ff", { cookie: admin })).status).toBe(404);
    await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech, body: {} });
    expect((await call("GET", `/api/itdr/action/${id}`, { cookie: admin })).json.status).toBe("taken");
  });
});

describe("Admin › Billets: Teams warnings routes", () => {
  it("permissions, validation, defaults and the test post", async () => {
    expect((await call("GET", "/api/admin/ticket-setup/teams-warnings")).status).toBe(401);
    expect((await call("GET", "/api/admin/ticket-setup/teams-warnings", { cookie: tech })).status).toBe(403);
    expect((await call("PUT", "/api/admin/ticket-setup/teams-warnings", { cookie: tech, body: { hours: 4 } })).status).toBe(403);
    expect((await call("POST", "/api/admin/ticket-setup/teams-warnings/test", { cookie: tech, body: {} })).status).toBe(403);

    const g = await call("GET", "/api/admin/ticket-setup/teams-warnings", { cookie: admin });
    expect(g.status).toBe(200);
    expect(g.json).toMatchObject({ settings: { enabled: true, hours: 3, businessHoursOnly: true, repeatEveryHours: 0, includeItdr: true }, teamsReady: true, publicUrl: true });
    expect(typeof g.json.pendingNow).toBe("number");
    expect(g.json.settings.lastPostAt).toBeUndefined();

    expect((await call("PUT", "/api/admin/ticket-setup/teams-warnings", { cookie: admin, body: { hours: 0 } })).status).toBe(400);
    expect((await call("PUT", "/api/admin/ticket-setup/teams-warnings", { cookie: admin, body: { hours: 49 } })).status).toBe(400);
    expect((await call("PUT", "/api/admin/ticket-setup/teams-warnings", { cookie: admin, body: { repeatEveryHours: 100 } })).status).toBe(400);
    const put = await call("PUT", "/api/admin/ticket-setup/teams-warnings", { cookie: admin, body: { hours: 5, repeatEveryHours: 24, includeItdr: false } });
    expect(put.status).toBe(200);
    expect(put.json.settings).toMatchObject({ hours: 5, repeatEveryHours: 24, includeItdr: false, enabled: true });
    expect((await call("GET", "/api/admin/ticket-setup/teams-warnings", { cookie: admin })).json.settings.hours).toBe(5);
    await call("PUT", "/api/admin/ticket-setup/teams-warnings", { cookie: admin, body: { hours: 3, repeatEveryHours: 0, includeItdr: true } });

    posts.length = 0;
    const t = await call("POST", "/api/admin/ticket-setup/teams-warnings/test", { cookie: admin, body: {} });
    expect(t.status).toBe(200);
    expect(posts).toHaveLength(1);
    expect(JSON.stringify(cardOf(0))).toContain("TEST");
    const audit = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "teams.stale_test"));
    expect(audit.length).toBe(1);
    // rate limited: 3 a minute
    await call("POST", "/api/admin/ticket-setup/teams-warnings/test", { cookie: admin, body: {} });
    await call("POST", "/api/admin/ticket-setup/teams-warnings/test", { cookie: admin, body: {} });
    expect((await call("POST", "/api/admin/ticket-setup/teams-warnings/test", { cookie: admin, body: {} })).status).toBe(429);
  });
});
