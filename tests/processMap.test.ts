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



describe("process map: access and read", () => {
  it("technician and global admin are refused, master admin reads", async () => {
    const { ensureProcessRoot } = await import("../server/lib/processMap.ts");
    expect((await call("GET", "/api/process-map", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/process-map", { cookie: client })).status).toBe(403);
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "global-admin"));
    const [row] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    const [techRole] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "technician"));
    await db().update(schema.users).set({ roleId: role!.id }).where(eq(schema.users.id, row!.id));
    try {
      const global = await signIn("tech@akab.local");
      expect((await call("GET", "/api/process-map", { cookie: global })).status).toBe(403);
    } finally {
      await db().update(schema.users).set({ roleId: techRole!.id }).where(eq(schema.users.id, row!.id));
    }
    const res = await call("GET", "/api/process-map", { cookie: admin });
    expect(res.status).toBe(200);
    const roots = res.json.nodes.filter((n: any) => n.kind === "root");
    expect(roots.length).toBe(1);
    expect(roots[0].title).toBe("AKAB");
    const branches = res.json.nodes.filter((n: any) => n.kind === "branch");
    expect(branches.map((b: any) => b.title).sort()).toEqual(["Administration", "Finance", "Marketing", "RH", "Service", "Vente"]);
    expect(branches.every((b: any) => b.parentId === roots[0].id)).toBe(true);
    await ensureProcessRoot();
    await ensureProcessRoot();
    expect((await db().select().from(schema.processNodes).where(eq(schema.processNodes.kind, "root"))).length).toBe(1);
  });

  it("stats: manual and auto processes under Service give 50 %", async () => {
    const res = await call("GET", "/api/process-map", { cookie: admin });
    const service = res.json.nodes.find((n: any) => n.title === "Service");
    await db().insert(schema.processNodes).values([
      { kind: "process", title: "P1", parentId: service.id, automation: "manual" },
      { kind: "process", title: "P2", parentId: service.id, automation: "auto" },
      { kind: "process", title: "P3", parentId: service.id },
    ]);
    const again = await call("GET", "/api/process-map", { cookie: admin });
    expect(again.json.stats[service.id]).toEqual({ pct: 50, evaluated: 2, unevaluated: 1 });
  });

  it("an API key with processMap.view reads; lockMasterRights strips the rights from other roles", async () => {
    expect(keyAllowed("processMap.view")).toBe(true);
    const made = await call("POST", "/api/admin/api-keys", { cookie: admin, body: { name: "map-probe", permissions: ["processMap.view"] } });
    expect(made.status).toBe(201);
    expect((await call("GET", "/api/process-map", { bearer: made.json.key })).status).toBe(200);
    const { lockMasterRights } = await import("../server/db/seed.ts");
    const [r] = await db().insert(schema.roles).values({ slug: "map-lock-test", audience: "staff", name: "Map lock", permissions: ["tickets.view", "processMap.view", "processMap.edit"] }).returning();
    await lockMasterRights();
    expect((await db().select().from(schema.roles).where(eq(schema.roles.id, r!.id)))[0]!.permissions).toEqual(["tickets.view"]);
    await db().delete(schema.roles).where(eq(schema.roles.id, r!.id));
  });

  it("branches deleted by hand are not made again", async () => {
    await db().delete(schema.processNodes).where(eq(schema.processNodes.kind, "process"));
    await db().delete(schema.processNodes).where(eq(schema.processNodes.kind, "branch"));
    const res = await call("GET", "/api/process-map", { cookie: admin });
    expect(res.json.nodes.filter((n: any) => n.kind === "branch").length).toBe(0);
  });
});
