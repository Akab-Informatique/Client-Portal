import { beforeAll, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

// The alert routes are mounted at /api/itdr by server/app.ts; this wrapper makes the test independent of that wiring
// (mounting the same router twice is harmless once app.ts does it).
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
const { ticketSource } = await import("../server/lib/ticketSource.ts");
const { handleNewAlert } = await import("../server/lib/itdr/alerting.ts");
const { eq, and, isNull } = await import("drizzle-orm");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";
let admin = "";
let tech = "";
let tech2 = "";
let techId = "";
let tech2Id = "";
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
  return { status: res.status, text, json };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}

let n = 0;
async function makeAlert(severity: string, title = "Alerte de test"): Promise<string> {
  n++;
  const [a] = await db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "risky_user", severity, title: `${title} ${n}`, userId: "aaaaaaaa-0000-4000-8000-000000000001", upn: "alice@akab.test", detail: { ips: ["1.2.3.4"] }, fingerprint: `fp-${n}-${Math.random()}` }).returning();
  return a.id;
}
const row = async (id: string) => (await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.id, id)))[0]!;
const popup = async (cookie: string) => (await call("GET", "/api/itdr/popup", { cookie })).json;

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  const [techRole] = await db().select().from(schema.roles).where(and(eq(schema.roles.slug, "technician"), isNull(schema.roles.clientId)));
  await db().insert(schema.users).values({ email: "tech2@akab.local", name: "Sam Second", kind: "staff", roleId: techRole!.id, passwordHash: await hashPassword(PASSWORD), title: "Technicien" });
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  tech2 = await signIn("tech2@akab.local");
  const id = async (email: string) => (await db().select().from(schema.users).where(eq(schema.users.email, email)))[0]!.id;
  adminId = await id("admin@akab.local");
  techId = await id("tech@akab.local");
  tech2Id = await id("tech2@akab.local");
  // preview mode is ON by default (nothing leaves the portal); these tests are about the real behaviour
  await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { previewMode: false } } });
});

describe("ITDR alerting: tickets, pop-up, assign and take charge", () => {
  it("permissions: a technician reads the pop-up and acknowledges, cannot assign or touch the settings; an administrator can", async () => {
    expect((await call("GET", "/api/itdr/popup")).status).toBe(401);
    expect((await call("GET", "/api/itdr/popup", { cookie: tech })).status).toBe(200);
    const id = await makeAlert("critical");
    const ack = await call("POST", `/api/itdr/popup/${id}/ack`, { cookie: tech, body: {} });
    expect(ack.status).toBe(200);
    expect((await call("POST", `/api/itdr/popup/${id}/assign`, { cookie: tech, body: { personId: tech2Id } })).status).toBe(403);
    expect((await call("GET", "/api/itdr/tenants/own/settings", { cookie: tech })).status).toBe(403);
    expect((await call("PUT", "/api/itdr/tenants/own/settings", { cookie: tech, body: { purgeEnabled: true } })).status).toBe(403);

    const s = await call("GET", "/api/itdr/tenants/own/settings", { cookie: admin });
    expect(s.status).toBe(200);
    expect(s.json).toMatchObject({ alerting: { enabled: true, ticketMinSeverity: "high", popupMinSeverity: "critical" }, playbooks: { enabled: false, mode: "watch" }, purgeEnabled: false });
    expect((await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { ticketMinSeverity: "nope" } } })).status).toBe(400);
    const put = await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { popupMinSeverity: "high", recipients: [techId] }, purgeEnabled: true } });
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({ alerting: { popupMinSeverity: "high", recipients: [techId] }, purgeEnabled: true });
    // the screen sends only some detection kinds in the playbook rules (a full record was required by mistake)
    const partial = await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { playbooks: { rules: { impossible_travel: ["revoke_sessions"] } } } });
    expect(partial.status).toBe(200);
    expect((partial.json as any).playbooks.rules.impossible_travel).toEqual(["revoke_sessions"]);
    expect((await call("GET", "/api/itdr/tenants/unknown/settings", { cookie: admin })).status).toBe(404);
    // back to the defaults for the rest
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { popupMinSeverity: "critical", recipients: [] }, purgeEnabled: false } });
  });

  it("preview mode (the default): an alert is only recorded, no ticket, no pop-up, no playbook", async () => {
    expect(((await call("GET", "/api/itdr/tenants/own/settings", { cookie: admin })).json as any).alerting.previewMode).toBe(false);
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { previewMode: true } } });
    const id = await makeAlert("critical");
    await handleNewAlert(id);
    expect((await row(id)).ticketId).toBeNull();
    expect(((await popup(tech)) as any).alerts.find((x: any) => x.id === id)).toBeUndefined();
    await call("PUT", "/api/itdr/tenants/own/settings", { cookie: admin, body: { alerting: { previewMode: false } } });
    await handleNewAlert(id); // switched off: the same alert now gets its ticket
    expect((await row(id)).ticketId).toBeTruthy();
  });

  it("makes one ticket per alert in the alerts queue; a low alert makes none", async () => {
    const src = await ticketSource({ all: true });
    const opts = await src.options();
    const alertsQueue = opts.queues.find((q) => q.kind === "alerts")?.value;

    const id = await makeAlert("critical");
    await handleNewAlert(id);
    const a = await row(id);
    expect(a.ticketId).toBeTruthy();
    expect(a.ticketNumber).toBeTruthy();
    const ticket = await src.get(a.ticketId!);
    expect(ticket?.title).toContain("[ITDR]");
    if (alertsQueue) expect(ticket?.queue).toBe(alertsQueue);

    await handleNewAlert(id); // again: never a second ticket
    await handleNewAlert(id);
    expect((await row(id)).ticketId).toBe(a.ticketId);

    const low = await makeAlert("low");
    await handleNewAlert(low);
    expect((await row(low)).ticketId).toBeNull();
    const medium = await makeAlert("medium");
    await handleNewAlert(medium);
    expect((await row(medium)).ticketId).toBeNull();
    const high = await makeAlert("high");
    await handleNewAlert(high);
    expect((await row(high)).ticketId).toBeTruthy();
  });

  it("the pop-up shows critical alerts, 'seen' removes it from that person's screen only, and says who knows", async () => {
    const id = await makeAlert("critical", "Popup");
    const high = await makeAlert("high", "Pas de popup");
    const p = await popup(tech);
    expect(p.alerts.some((x: any) => x.id === id)).toBe(true);
    expect(p.alerts.some((x: any) => x.id === high)).toBe(false); // under popupMinSeverity
    expect(p.canAssign).toBe(false);
    expect(p.technicians).toEqual([]);
    expect(p.me).toBe(techId);

    await call("POST", `/api/itdr/popup/${id}/ack`, { cookie: tech, body: {} });
    expect((await popup(tech)).alerts.some((x: any) => x.id === id)).toBe(false);
    const other = (await popup(tech2)).alerts.find((x: any) => x.id === id);
    expect(other).toBeTruthy();
    expect(other.acknowledgedBy.map((x: any) => x.id)).toContain(techId);
    expect(other.assignedToMe).toBe(false);
    const detail = await call("GET", `/api/itdr/tenants/own/alerts/${id}`, { cookie: admin });
    expect(detail.json.alert.acknowledgedBy).toContain(techId);

    const adm = await popup(admin);
    expect(adm.canAssign).toBe(true);
    expect(adm.technicians.length).toBeGreaterThan(0);
  });

  it("the RH switch off means an empty pop-up (only an administrator sets it)", async () => {
    const id = await makeAlert("critical", "RH");
    expect((await popup(tech2)).alerts.some((x: any) => x.id === id)).toBe(true);
    expect((await call("PUT", `/api/hr/${tech2Id}/profile`, { cookie: tech, body: { alertPopup: false } })).status).toBe(403);
    const off = await call("PUT", `/api/hr/${tech2Id}/profile`, { cookie: admin, body: { alertPopup: false } });
    expect(off.status).toBe(200);
    expect(off.json.alertPopup).toBe(false);
    expect(await popup(tech2)).toMatchObject({ alerts: [], technicians: [], canAssign: false });
    // the technician never reads HR data
    expect((await call("GET", `/api/hr/${tech2Id}`, { cookie: tech2 })).status).toBe(403);
    await call("PUT", `/api/hr/${tech2Id}/profile`, { cookie: admin, body: { alertPopup: true } });
    expect((await popup(tech2)).alerts.some((x: any) => x.id === id)).toBe(true);
  });

  it("assign then take: the emergency pop-up, the ticket's technician, and the others are told", async () => {
    const id = await makeAlert("critical", "Assign");
    await handleNewAlert(id);
    const ticketId = (await row(id)).ticketId!;
    // the technician had already said "seen": the assignment still reaches them
    await call("POST", `/api/itdr/popup/${id}/ack`, { cookie: tech2, body: {} });
    expect((await popup(tech2)).alerts.some((x: any) => x.id === id)).toBe(false);

    expect((await call("POST", `/api/itdr/popup/${id}/assign`, { cookie: admin, body: { personId: "not-a-uuid" } })).status).toBe(400);
    expect((await call("POST", `/api/itdr/popup/${id}/assign`, { cookie: admin, body: { personId: tech2Id } })).status).toBe(200);
    expect(await row(id)).toMatchObject({ assignedTo: tech2Id, assignedBy: adminId });

    const mine = (await popup(tech2)).alerts.find((x: any) => x.id === id);
    expect(mine).toMatchObject({ assignedToMe: true, assignedByName: expect.any(String) });
    // the assigned person cannot dismiss it with a plain "seen"
    expect((await call("POST", `/api/itdr/popup/${id}/ack`, { cookie: tech2, body: {} })).status).toBe(409);
    // somebody else cannot take what is assigned to another
    expect((await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech, body: {} })).status).toBe(403);
    // the other technician sees it as information
    const info = (await popup(admin)).alerts.find((x: any) => x.id === id);
    expect(info?.assignedToMe).toBe(false);

    const take = await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech2, body: {} });
    expect(take.status).toBe(200);
    expect(take.json).toMatchObject({ ok: true, ticketId });
    const a = await row(id);
    expect(a.takenBy).toBe(tech2Id);
    expect(a.takenAt).toBeTruthy();
    const ticket = await (await ticketSource({ all: true })).get(ticketId);
    expect(ticket?.assignee?.id).toBe(tech2Id);
    // taken: handled, the pop-up closes for everybody
    expect((await popup(tech2)).alerts.some((x: any) => x.id === id)).toBe(false);
    expect((await popup(admin)).alerts.some((x: any) => x.id === id)).toBe(false);
    // a second person cannot take it again; the same person can repeat
    expect((await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech, body: {} })).status).toBe(409);
    expect((await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech2, body: {} })).status).toBe(200);
    expect((await call("POST", `/api/itdr/popup/${id}/assign`, { cookie: admin, body: { personId: techId } })).status).toBe(409);
  });

  it("any technician may take an unassigned alert", async () => {
    const id = await makeAlert("critical", "Libre");
    await handleNewAlert(id);
    const take = await call("POST", `/api/itdr/popup/${id}/take`, { cookie: tech, body: {} });
    expect(take.status).toBe(200);
    expect((await row(id)).takenBy).toBe(techId);
    const ticket = await (await ticketSource({ all: true })).get((await row(id)).ticketId!);
    expect(ticket?.assignee?.id).toBe(techId);
    expect((await call("POST", `/api/itdr/popup/00000000-0000-4000-8000-00000000dead/take`, { cookie: tech, body: {} })).status).toBe(404);
  });
});
