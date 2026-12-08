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
