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

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

describe("Uniview (Datto Backup portal, read only)", () => {
  it("is for staff with the right, the secret is sealed, a token is asked once, and backup health follows the rules", async () => {
    expect((await call("GET", "/api/uniview/status", { cookie: client })).status).toBe(403);
    expect((await call("GET", "/api/admin/uniview", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/uniview/status", { cookie: tech })).json).toMatchObject({ ready: false });
    expect((await call("GET", "/api/uniview/overview", { cookie: tech })).status).toBe(409);

    const saved = await call("PUT", "/api/admin/uniview", { cookie: admin, body: { enabled: true, clientId: "CLIENT-ID-1", clientSecret: "SECRET-DATTO-VALUE" } });
    expect(saved.json).toMatchObject({ enabled: true, clientId: "CLIENT-ID-1", hasSecret: true, ready: true });
    expect(saved.text).not.toContain("SECRET-DATTO-VALUE");

    const seen: string[] = [];
    let tokenCalls = 0;
    const realFetch = globalThis.fetch;
    const basic = `Basic ${Buffer.from("CLIENT-ID-1:SECRET-DATTO-VALUE").toString("base64")}`;
    globalThis.fetch = (async (url: any, init: any) => {
      const u = String(url);
      const json = (b: unknown, pages = 1) => new Response(JSON.stringify(b), { status: 200, headers: { "paging-total-pages": String(pages) } });
      if (u === "https://login.backup.net/connect/token") {
        tokenCalls++;
        if (init.headers.authorization !== basic || init.body !== "grant_type=client_credentials") return new Response("invalid_client", { status: 400 });
        return json({ access_token: "TOK", expires_in: 3600 });
      }
      if (!u.startsWith("https://public-api.backup.net/")) return realFetch(url, init);
      seen.push(`${init.method} ${init.headers.authorization}`);
      if (u.includes("/v1/customers")) return json([{ id: "c1", name: "Icodev" }]);
      if (u.includes("/v1/appliances")) return json([{ customer_id: "c1", asset_tag: "A1", name: "Recovery-Series", is_online: true, total_mb_size: 1000, total_mb_free: 80, version: "10.1" }, { customer_id: "c1", asset_tag: "A2", name: "Hors ligne", is_online: false, total_mb_size: 1000, total_mb_free: 900 }]);
      if (u.includes("/api/epb/v1/assets")) return json([{ id: "e1", name: "PORTABLE-1", customerId: "c1", customerName: "Icodev", licenseType: "Workstation", status: "Active", os: "Windows 11", backupEnabled: true, lastSuccessfulBackupTimestamp: ago(30) }, { id: "e2", name: "PORTABLE-2", customerId: "c1", status: "Active", backupEnabled: true, lastSuccessfulBackupTimestamp: ago(300) }, { id: "e3", name: "VIEUX", customerId: "c1", backupEnabled: false }]);
      if (u.includes("/v1/entra/domains")) return json([{ msId: "m1", internalId: "i1", name: "icodev.com", mappedCustomerName: "Icodev", backupStatusForLast7Days: "Successful", last30Backups: [{ backupStatus: "Successful", backupTimestamp: ago(60) }, { backupStatus: "Successful", backupTimestamp: ago(4) }] }]);
      if (u.includes("/v1/assets")) {
        return json([
          { asset_tag: "A1", name: "SRV-OK", type: "Windows", key: "k1", last_backup: { complete_time: ago(3), status: "Successful" } },
          { asset_tag: "A1", name: "SRV-LATE", type: "Windows", key: "k2", last_backup: { complete_time: ago(30), status: "Successful" } },
          { asset_tag: "A1", name: "SRV-FAIL", type: "Windows", key: "k3", last_backup: { complete_time: ago(2), status: "Failed" } },
          { asset_tag: "A1", name: "SRV-NONE", type: "Windows", key: "k4" },
          { asset_tag: "CLOUD", customer_id: "c1", name: "PC-1", type: "Endpoint", key: "k5", last_backup: { complete_time: ago(80), status: "Successful" } },
        ]);
      }
      if (u.includes("/v1/backupiq/alerts")) return json([{ type: "job", appliance_name: "Recovery-Series", asset_tag: "A1", severity: "warning", message: "Job slow", created_time: ago(1) }]);
      if (u.includes("/v2/spanning/domains")) return json([{ id: "d1", customerId: "c1", name: "icodev.onmicrosoft.com", lastBackup: { status: "Failed", timestamp: ago(5) } }]);
      return new Response("", { status: 404 });
    }) as typeof fetch;
    try {
      const test = await call("POST", "/api/admin/uniview/test", { cookie: admin, body: {} });
      expect(test.json).toMatchObject({ ok: true, devices: 2 });
      const ov = (await call("GET", "/api/uniview/overview", { cookie: tech })).json;
      const a1 = ov.devices.find((d: any) => d.id === "A1");
      expect(a1.assets.map((a: any) => [a.name, a.health])).toEqual([["SRV-OK", "ok"], ["SRV-LATE", "warning"], ["SRV-FAIL", "critical"], ["SRV-NONE", "critical"]]);
      expect(a1).toMatchObject({ client: "Icodev", health: "critical", freePct: 8, reasons: expect.arrayContaining(["space_low", "alerts"]) });
      expect(ov.devices.find((d: any) => d.id === "A2")).toMatchObject({ health: "critical", reasons: ["device_offline"] });
      expect(ov.devices.find((d: any) => d.id === "CLOUD")).toMatchObject({ kind: "assets", health: "critical" });
      expect(ov.devices.find((d: any) => d.id === "d1")).toMatchObject({ kind: "saas", health: "critical" });
      // endpoints: 30 h is fine for a laptop, 300 h is not; a disabled one is paused; one line per customer
      const epb = ov.devices.find((d: any) => d.id === "epb:c1");
      expect(epb).toMatchObject({ kind: "endpoint", client: "Icodev", health: "critical" });
      expect(epb.assets.map((x: any) => [x.name, x.health])).toEqual([["PORTABLE-1", "ok"], ["PORTABLE-2", "critical"], ["VIEUX", "paused"]]);
      // 365 backup domain: the latest of the last 30 runs decides
      expect(ov.devices.find((d: any) => d.id === "i1")).toMatchObject({ kind: "saas", health: "ok" });
      // one token for the test and one for the page (calls made together share it), only GETs, always the bearer
      expect(tokenCalls).toBe(2);
      expect(seen.every((s) => s === "GET Bearer TOK")).toBe(true);
      // refused credentials show what Datto said
      await call("PUT", "/api/admin/uniview", { cookie: admin, body: { enabled: true, clientSecret: "ANOTHER-WRONG-ONE" } });
      const bad = await call("POST", "/api/admin/uniview/test", { cookie: admin, body: {} });
      expect(bad.json).toMatchObject({ ok: false, error: "uniview_unauthorized", detail: expect.stringContaining("HTTP 400") });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("Uniview alert tickets (automation)", () => {
  it("opens one ticket after two bad checks with the report in its description, never replies to the client, and notes the recovery", async () => {
    const { runUniviewAutomation } = await import("../server/lib/univiewAuto.ts");
    const { ticketSource } = await import("../server/lib/ticketSource.ts");
    const [cl] = await db().insert(schema.clients).values({ name: "Zz Sauvegarde inc.", autotaskId: 300, active: true }).returning();
    await db().delete(schema.clientContracts).where(eq(schema.clientContracts.clientId, cl!.id));
    await db().update(schema.clients).set({ active: true }).where(eq(schema.clients.id, cl!.id));
    await call("PUT", "/api/admin/uniview", { cookie: admin, body: { enabled: true, clientId: "CLIENT-ID-1", clientSecret: "SECRET-DATTO-VALUE" } });
    // off by default: nothing happens
    expect(await runUniviewAutomation(null)).toMatchObject({ ok: false, error: "off" });
    expect((await call("PUT", "/api/admin/uniview/automation", { cookie: tech, body: { enabled: true } })).status).toBe(403);
    expect((await call("PUT", "/api/admin/uniview/automation", { cookie: admin, body: { enabled: true } })).json.automation.enabled).toBe(true);

    let status = "Failed";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      const u = String(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "paging-total-pages": "1" } });
      if (u.includes("login.backup.net")) return json({ access_token: "TOK", expires_in: 3600 });
      if (!u.startsWith("https://public-api.backup.net/")) return realFetch(url, init);
      if (u.includes("/v1/customers")) return json([{ id: "c1", name: cl!.name }]);
      if (u.includes("/v1/appliances")) return json([{ customer_id: "c1", asset_tag: "A1", name: "Recovery", is_online: true, total_mb_size: 1000, total_mb_free: 500 }]);
      if (u.includes("/api/epb/")) return json([]);
      if (u.includes("/v1/assets")) return json([{ asset_tag: "A1", name: "SRV-X", type: "Windows", key: "kx", last_backup: { complete_time: new Date().toISOString(), status } }]);
      if (u.includes("/v1/backups")) return json([{ start_time: new Date().toISOString(), status, type: "Full", size: 10 }]);
      return json([]);
    }) as typeof fetch;
    try {
      const first = await runUniviewAutomation(null);
      expect(first).toMatchObject({ ok: true, opened: 0 });
      const second = await runUniviewAutomation(null);
      expect(second.error).toBeUndefined();
      expect(second).toMatchObject({ ok: true, opened: 1 });
      const [row] = await db().select().from(schema.univiewTickets).where(eq(schema.univiewTickets.state, "open"));
      expect(row).toMatchObject({ includedSupport: false });
      const src = await ticketSource({ all: true });
      const tk = await src.get(row!.ticketId!);
      expect(tk?.title).toContain("SRV-X");
      const o = await src.options();
      expect(o.statuses.find((s) => s.value === tk?.status)?.kind).not.toBe("waitingCustomer");
      expect(tk?.description).toContain("Constat");
      expect(tk?.description).toContain("autorisation");
      expect(o.priorities.find((p) => p.value === tk?.priority)?.kind).toBe("critical");
      expect(tk?.dueAt.slice(0, 10)).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date()));
      // the popup: the technician sees it, can say OK (only for them), a client cannot see it
      expect((await call("GET", "/api/uniview/alerts", { cookie: client })).status).toBe(403);
      const pend = (await call("GET", "/api/uniview/alerts", { cookie: tech })).json;
      expect(pend.alerts).toHaveLength(1);
      const aid = pend.alerts[0].id;
      expect((await call("POST", `/api/uniview/alerts/${aid}/ack`, { cookie: tech, body: {} })).status).toBe(200);
      expect((await call("GET", "/api/uniview/alerts", { cookie: tech })).json.alerts).toHaveLength(0);
      expect((await call("GET", "/api/uniview/alerts", { cookie: admin })).json.alerts).toHaveLength(1);
      // the admin chooses who receives them
      const rec = (await call("GET", "/api/admin/uniview/recipients", { cookie: admin })).json;
      expect(rec.recipients).toBeNull();
      const adminId = rec.users.find((u: any) => u.email === "admin@akab.local").id;
      expect((await call("PUT", "/api/admin/uniview/recipients", { cookie: admin, body: { userIds: [adminId] } })).status).toBe(200);
      expect((await call("GET", "/api/admin/uniview/recipients", { cookie: tech })).status).toBe(403);
      // taking charge / assigning closes it for everybody
      const person = pend.technicians[0].id;
      expect((await call("POST", `/api/uniview/alerts/${aid}/assign`, { cookie: admin, body: { personId: "nobody-here" } })).status).toBe(400);
      expect((await call("POST", `/api/uniview/alerts/${aid}/assign`, { cookie: admin, body: { personId: person } })).status).toBe(200);
      expect((await call("GET", "/api/uniview/alerts", { cookie: admin })).json.alerts).toHaveLength(0);
      // not opened twice
      expect(await runUniviewAutomation(null)).toMatchObject({ opened: 0 });
      // the page and the widget know about it
      expect((await call("GET", "/api/uniview/summary", { cookie: tech })).json).toMatchObject({ critical: 1, tickets: 1 });
      expect((await call("GET", "/api/uniview/backups?key=kx", { cookie: tech })).json.backups).toHaveLength(1);
      // healthy twice in a row: noted, client told, closed
      status = "Successful";
      (await import("../server/lib/uniview.ts")).forgetUniviewCache();
      expect(await runUniviewAutomation(null)).toMatchObject({ closed: 0 });
      expect(await runUniviewAutomation(null)).toMatchObject({ closed: 1 });
      const done = await src.get(row!.ticketId!);
      expect(o.statuses.find((s) => s.value === done?.status)?.kind).not.toBe("complete");
      expect(done?.notes.some((n) => n.text.includes("bon état") && n.internal)).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
