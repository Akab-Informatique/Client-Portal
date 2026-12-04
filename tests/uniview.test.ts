import { beforeAll, describe, expect, it, vi } from "vitest";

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

const hoursAgo = (h: number) => Math.floor((Date.now() - h * 3_600_000) / 1000);

describe("Uniview (Datto backups, read only)", () => {
  it("is for staff with the right, the secret is sealed, and backup health follows the rules", async () => {
    expect((await call("GET", "/api/uniview/status", { cookie: client })).status).toBe(403);
    expect((await call("GET", "/api/admin/uniview", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/uniview/status", { cookie: tech })).json).toMatchObject({ ready: false });
    expect((await call("GET", "/api/uniview/overview", { cookie: tech })).status).toBe(409);

    const saved = await call("PUT", "/api/admin/uniview", { cookie: admin, body: { enabled: true, publicKey: "PUBKEY", secretKey: "SECRET-DATTO-KEY" } });
    expect(saved.json).toMatchObject({ enabled: true, publicKey: "PUBKEY", hasSecret: true, ready: true });
    expect(saved.text).not.toContain("SECRET-DATTO-KEY");

    const seen: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      const u = String(url);
      if (!u.startsWith("https://api.datto.com/")) return realFetch(url, init);
      seen.push(`${init.method} ${u} ${init.headers.authorization}`);
      const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (u.includes("/asset")) {
        return ok({
          pagination: { totalPages: 1 },
          items: [
            { name: "SRV-OK", type: "agent", lastSnapshot: hoursAgo(3), lastScreenshotAttemptStatus: "success" },
            { name: "SRV-LATE", type: "agent", lastSnapshot: hoursAgo(30) },
            { name: "SRV-OLD", type: "agent", lastSnapshot: hoursAgo(80) },
            { name: "SRV-PAUSED", type: "agent", lastSnapshot: hoursAgo(500), isPaused: true },
            { name: "SRV-SHOT", type: "agent", lastSnapshot: hoursAgo(2), lastScreenshotAttemptStatus: "failed" },
          ],
        });
      }
      return ok({ pagination: { totalPages: 1, count: 2 }, items: [{ serialNumber: "D1", name: "Siris Icodev", clientCompanyName: "Icodev", lastSeenDate: hoursAgo(0.2), alertCount: 0 }, { serialNumber: "D2", name: "Alto Vieux", lastSeenDate: hoursAgo(90) }] });
    }) as typeof fetch;
    try {
      const test = await call("POST", "/api/admin/uniview/test", { cookie: admin, body: {} });
      expect(test.json).toMatchObject({ ok: true, devices: 2 });
      const ov = (await call("GET", "/api/uniview/overview", { cookie: tech })).json;
      const d1 = ov.devices.find((d: any) => d.serial === "D1");
      expect(d1.assets.map((a: any) => [a.name, a.health])).toEqual([["SRV-OK", "ok"], ["SRV-LATE", "warning"], ["SRV-OLD", "critical"], ["SRV-PAUSED", "paused"], ["SRV-SHOT", "warning"]]);
      expect(d1.health).toBe("critical");
      expect(ov.devices.find((d: any) => d.serial === "D2")).toMatchObject({ health: "critical", reasons: expect.arrayContaining(["device_offline"]) });
      // only GET calls, with the Basic keys
      expect(seen.every((s) => s.startsWith("GET ") && s.includes(`Basic ${Buffer.from("PUBKEY:SECRET-DATTO-KEY").toString("base64")}`))).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
