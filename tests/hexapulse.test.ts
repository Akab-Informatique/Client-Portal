import { beforeAll, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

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

let admin = "";
let tech = "";
let client = "";

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  client = await signIn("responsable1@client.example");
});


describe("HexaPulse (fleet: Datto and the agent side by side)", () => {
  it("is for staff with the right, and a client cannot reach it", async () => {
    expect((await call("GET", "/api/hexapulse/overview")).status).toBe(401);
    expect((await call("GET", "/api/hexapulse/overview", { cookie: client })).status).toBe(403);
    expect((await call("GET", "/api/hexapulse/overview", { cookie: tech })).status).toBe(200);
  });

  it("merges a Datto device and an agent of the same client and host name, marks the source of each", async () => {
    const d = db();
    const [c1] = await d.insert(schema.clients).values({ name: "HP Client Un", code: "HPC1" }).returning();
    const [c2] = await d.insert(schema.clients).values({ name: "HP Client Deux", code: "HPC2" }).returning();
    await d.insert(schema.rmmSites).values({ uid: "site-hp1", name: "Site 1", clientId: c1.id });
    await d.insert(schema.rmmDevices).values([
      { uid: "dev-a", siteUid: "site-hp1", hostname: "PC-COMPTA", os: "Windows 11", online: true, lastSeen: new Date() },
      { uid: "dev-b", siteUid: "site-hp1", hostname: "PC-ONLY-DATTO", os: "Windows 10", online: false },
    ]);
    await d.insert(schema.hexapulseAgents).values([
      // same client + same host name (case and domain ignored): tied to dev-a
      { clientId: c1.id, hostname: "pc-compta.local", os: "Windows", agentVersion: "0.1.0", lastSeen: new Date(), diskTotalGb: 500, diskFreeGb: 20 },
      // an agent Datto does not know
      { clientId: c2.id, hostname: "MAC-DESIGN", os: "macOS", platform: "macOS", agentVersion: "0.1.0", lastSeen: new Date(Date.now() - 60 * 60_000) },
    ]);
    const all = (await call("GET", "/api/hexapulse/overview", { cookie: admin })).json;
    const by = (h: string) => all.devices.find((x: any) => x.hostname.toLowerCase().startsWith(h));
    expect(by("pc-compta").source).toBe("both");
    expect(by("pc-compta").agent.version).toBe("0.1.0");
    expect(by("pc-only").source).toBe("datto");
    expect(by("pc-only").agent).toBeNull();
    expect(by("mac-design").source).toBe("hexapulse");
    expect(by("mac-design").online).toBe(false); // last report an hour ago
    expect(all.agents).toBe(2);
    expect(all.sources).toMatchObject({ datto: 1, hexapulse: 1, both: 1 });
    // the client drop-down: only the clients that have computers
    expect(all.clients.map((c: any) => c.name)).toEqual(expect.arrayContaining(["HP Client Un", "HP Client Deux"]));
    // one client at a time
    const one = (await call("GET", `/api/hexapulse/overview?clientId=${c2.id}`, { cookie: admin })).json;
    expect(one.devices.map((x: any) => x.hostname)).toEqual(["MAC-DESIGN"]);
  });
});

describe("HexaPulse: add a device", () => {
  it("needs the manage right, makes a waiting agent with a one-time code, and removes it", async () => {
    const [cl] = await db().insert(schema.clients).values({ name: "HP Client Trois", code: "HPC3" }).returning();
    // a technician sees the fleet but cannot add
    expect((await call("POST", "/api/hexapulse/agents", { cookie: tech, body: { clientId: cl.id } })).status).toBe(403);
    expect((await call("GET", "/api/hexapulse/clients", { cookie: tech })).status).toBe(403);
    expect((await call("POST", "/api/hexapulse/agents", { cookie: admin, body: { clientId: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
    const made = await call("POST", "/api/hexapulse/agents", { cookie: admin, body: { clientId: cl.id, hostname: "PC-NEUF", platform: "Windows" } });
    expect(made.status).toBe(201);
    expect(made.json.code).toMatch(/^hp_/);
    // only the hash of the code is kept
    const [row] = await db().select().from(schema.hexapulseAgents).where(eq(schema.hexapulseAgents.id, made.json.id));
    expect(row.tokenHash).not.toContain(made.json.code);
    expect(row.tokenHash).toHaveLength(64);
    const ov = (await call("GET", `/api/hexapulse/overview?clientId=${cl.id}`, { cookie: admin })).json;
    expect(ov.devices).toHaveLength(1);
    expect(ov.devices[0]).toMatchObject({ hostname: "PC-NEUF", source: "hexapulse", online: false });
    expect(ov.devices[0].pending.expiresAt).toBeTruthy();
    expect((await call("DELETE", `/api/hexapulse/agents/${made.json.id}`, { cookie: tech })).status).toBe(403);
    expect((await call("DELETE", `/api/hexapulse/agents/${made.json.id}`, { cookie: admin })).status).toBe(200);
    expect((await call("DELETE", `/api/hexapulse/agents/${made.json.id}`, { cookie: admin })).status).toBe(404);
  });
});

describe("HexaPulse: deployment keys, enrolment, reports, moving a device", () => {
  const enrolBody = (code: string, hostname: string) => ({ code, hostname, os: "Windows", osVersion: "11", arch: "x64", platform: "Windows", agentVersion: "0.1.0" });

  it("a per-computer code enrols once and gives the computer its own token", async () => {
    const [cl] = await db().insert(schema.clients).values({ name: "HP Enrol Un", code: "HPE1" }).returning();
    const made = (await call("POST", "/api/hexapulse/agents", { cookie: admin, body: { clientId: cl.id, hostname: "PC-A" } })).json;
    const bad = await call("POST", "/api/agent/enroll", { body: enrolBody("hp_not-a-real-code-at-all", "X") });
    expect(bad.status).toBe(401);
    const ok = await call("POST", "/api/agent/enroll", { body: enrolBody(made.code, "PC-A") });
    expect(ok.status).toBe(200);
    expect(ok.json.token).toMatch(/^hpd_/);
    expect(ok.json.agentId).toBe(made.id);
    // the same code cannot be used a second time
    expect((await call("POST", "/api/agent/enroll", { body: enrolBody(made.code, "PC-A") })).status).toBe(401);
    // the device token reports; a wrong one is refused
    const rep = await call("POST", "/api/agent/report", { body: { diskFreeGb: 10, diskTotalGb: 100, ip: "10.1.1.5" } });
    expect(rep.status).toBe(401);
    const res = await app.request("/api/agent/report", { method: "POST", headers: { host: "localhost", "content-type": "application/json", authorization: `Bearer ${ok.json.token}` }, body: JSON.stringify({ diskFreeGb: 10, diskTotalGb: 100, ip: "10.1.1.5", rebootRequired: true }) });
    expect(res.status).toBe(200);
    const ov = (await call("GET", `/api/hexapulse/overview?clientId=${cl.id}`, { cookie: admin })).json;
    expect(ov.devices[0]).toMatchObject({ hostname: "PC-A", online: true, pending: null, ip: "10.1.1.5" });
    expect(ov.devices[0].agent).toMatchObject({ diskFreeGb: 10, rebootRequired: true });
    // a device token is not an enrolment code
    expect((await call("POST", "/api/agent/enroll", { body: enrolBody(ok.json.token, "PC-A") })).status).toBe(401);
  });

  it("a client's deployment key enrols many computers (each its own), up to its limit, and can be revoked", async () => {
    const [cl] = await db().insert(schema.clients).values({ name: "HP Enrol Deux", code: "HPE2" }).returning();
    expect((await call("POST", "/api/hexapulse/keys", { cookie: tech, body: { clientId: cl.id } })).status).toBe(403);
    const k = (await call("POST", "/api/hexapulse/keys", { cookie: admin, body: { clientId: cl.id, name: "Déploiement GPO", maxUses: 2, expiresInDays: 7 } })).json;
    expect(k.key).toMatch(/^hpk_/);
    const t1 = (await call("POST", "/api/agent/enroll", { body: enrolBody(k.key, "PC-1") })).json;
    const t2 = (await call("POST", "/api/agent/enroll", { body: enrolBody(k.key, "PC-2") })).json;
    expect(t1.token).not.toBe(t2.token);
    expect(t1.agentId).not.toBe(t2.agentId);
    // the limit is two
    expect((await call("POST", "/api/agent/enroll", { body: enrolBody(k.key, "PC-3") })).status).toBe(401);
    const list = (await call("GET", `/api/hexapulse/keys?clientId=${cl.id}`, { cookie: admin })).json.keys;
    expect(list[0]).toMatchObject({ name: "Déploiement GPO", uses: 2, maxUses: 2, state: "full" });
    expect(JSON.stringify(list)).not.toContain(k.key);
    // the computers landed on that client only
    const ov = (await call("GET", `/api/hexapulse/overview?clientId=${cl.id}`, { cookie: admin })).json;
    expect(ov.devices.map((d: any) => d.hostname).sort()).toEqual(["PC-1", "PC-2"]);
    // revoked keys stop at once; computers already enrolled keep reporting
    const k2 = (await call("POST", "/api/hexapulse/keys", { cookie: admin, body: { clientId: cl.id, expiresInDays: null } })).json;
    expect((await call("DELETE", `/api/hexapulse/keys/${k2.id}`, { cookie: admin })).status).toBe(200);
    expect((await call("POST", "/api/agent/enroll", { body: enrolBody(k2.key, "PC-9") })).status).toBe(401);
    const res = await app.request("/api/agent/report", { method: "POST", headers: { host: "localhost", "content-type": "application/json", authorization: `Bearer ${t1.token}` }, body: JSON.stringify({ ip: "10.9.9.9" }) });
    expect(res.status).toBe(200);
    // an expired key
    const k3 = (await call("POST", "/api/hexapulse/keys", { cookie: admin, body: { clientId: cl.id } })).json;
    await db().update(schema.hexapulseDeployKeys).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.hexapulseDeployKeys.id, k3.id));
    expect((await call("POST", "/api/agent/enroll", { body: enrolBody(k3.key, "PC-8") })).status).toBe(401);
  });

  it("moves a computer to another client, and a Datto-linked one stays one row", async () => {
    const d = db();
    const [a] = await d.insert(schema.clients).values({ name: "HP Move A", code: "HPMA" }).returning();
    const [b] = await d.insert(schema.clients).values({ name: "HP Move B", code: "HPMB" }).returning();
    await d.insert(schema.rmmSites).values({ uid: "site-move", name: "Move", clientId: a.id });
    await d.insert(schema.rmmDevices).values({ uid: "dev-move", siteUid: "site-move", hostname: "PC-MOVE", online: true });
    const [ag] = await d.insert(schema.hexapulseAgents).values({ clientId: a.id, hostname: "pc-move", lastSeen: new Date() }).returning();
    expect((await call("PATCH", `/api/hexapulse/agents/${ag.id}`, { cookie: tech, body: { clientId: b.id } })).status).toBe(403);
    expect((await call("PATCH", `/api/hexapulse/agents/${ag.id}`, { cookie: admin, body: { clientId: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
    expect((await call("PATCH", `/api/hexapulse/agents/${ag.id}`, { cookie: admin, body: { clientId: b.id } })).status).toBe(200);
    const inB = (await call("GET", `/api/hexapulse/overview?clientId=${b.id}`, { cookie: admin })).json;
    expect(inB.devices).toHaveLength(1);
    expect(inB.devices[0]).toMatchObject({ source: "both", clientName: "HP Move B" });
    const inA = (await call("GET", `/api/hexapulse/overview?clientId=${a.id}`, { cookie: admin })).json;
    expect(inA.devices).toHaveLength(0); // not shown twice
  });
});
