import { beforeAll, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq } = await import("drizzle-orm");
const { keyAllowed } = await import("../server/lib/apiKeys.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

async function call(method: string, path: string, opts: { cookie?: string; body?: unknown; bearer?: string } = {}) {
  const res = await app.request(path, {
    method,
    headers: { host: "localhost", origin: "http://localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}) },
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



describe("Flotte: access", () => {
  it("master admin reads /api/fleet/status; technician, client and anonymous do not", async () => {
    expect((await call("GET", "/api/fleet/status", { cookie: admin })).json).toEqual({ ok: true });
    expect((await call("GET", "/api/fleet/status", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/fleet/status", { cookie: client })).status).toBe(403);
    expect((await call("GET", "/api/fleet/status")).status).toBe(401);
  });

  it("a global admin gets 403", async () => {
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "global-admin"));
    const [row] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    const [techRole] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "technician"));
    await db().update(schema.users).set({ roleId: role!.id }).where(eq(schema.users.id, row!.id));
    try {
      const global = await signIn("tech@akab.local");
      expect((await call("GET", "/api/fleet/status", { cookie: global })).status).toBe(403);
    } finally {
      await db().update(schema.users).set({ roleId: techRole!.id }).where(eq(schema.users.id, row!.id));
    }
  });

  it("lockMasterRights strips fleet.* from a custom role", async () => {
    const { lockMasterRights } = await import("../server/db/seed.ts");
    const [r] = await db().insert(schema.roles).values({ slug: "fleet-lock-test", audience: "staff", name: "Fleet lock", permissions: ["tickets.view", "fleet.view", "fleet.manage"] }).returning();
    await lockMasterRights();
    expect((await db().select().from(schema.roles).where(eq(schema.roles.id, r!.id)))[0]!.permissions).toEqual(["tickets.view"]);
    await db().delete(schema.roles).where(eq(schema.roles.id, r!.id));
  });

  it("an API key cannot carry fleet rights and cannot reach /api/fleet", async () => {
    expect(keyAllowed("fleet.view")).toBe(false);
    expect(keyAllowed("fleet.manage")).toBe(false);
    expect((await call("POST", "/api/admin/api-keys", { cookie: admin, body: { name: "x", permissions: ["fleet.view"] } })).json.error).toBe("right_not_allowed");
    const made = await call("POST", "/api/admin/api-keys", { cookie: admin, body: { name: "fleet-probe", permissions: ["tickets.view"] } });
    expect(made.status).toBe(201);
    const res = await call("GET", "/api/fleet/status", { bearer: made.json.key });
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("api_key_forbidden_path");
  });
});
