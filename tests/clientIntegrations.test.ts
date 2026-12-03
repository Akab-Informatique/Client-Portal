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
let a1 = "";
let a2 = "";
let clientA = "";
let clientB = "";

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  const one = (await db().select().from(schema.users).where(eq(schema.users.email, "responsable1@client.example")))[0];
  const two = (await db().select().from(schema.users).where(eq(schema.users.email, "responsable2@client.example")))[0];
  clientA = one.clientId!;
  clientB = two.clientId!;
  a1 = await signIn("responsable1@client.example");
  a2 = await signIn("responsable2@client.example");
});

describe("client integrations", () => {
  it("AKAB makes an integration available per client; the company sets it up with its own credentials, sealed and never shown again; nothing is shared", async () => {
    // only admins with the clients right
    expect((await call("GET", "/api/admin/client-integrations/types", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/admin/client-integrations/types", { cookie: admin })).json.map((t: any) => t.type).sort()).toEqual(["cloudflare", "godaddy", "google", "microsoft365", "monday", "namecheap"]);

    // nothing is offered until AKAB assigns it
    expect((await call("GET", "/api/client-integrations", { cookie: a1 })).json).toEqual([]);
    expect((await call("PUT", "/api/client-integrations/monday", { cookie: a1, body: { values: { apiToken: "x" } } })).status).toBe(404);

    expect((await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: true } })).json).toMatchObject({ assigned: true, enabled: false, connected: false });
    const list = (await call("GET", "/api/client-integrations", { cookie: a1 })).json;
    expect(list.map((x: any) => x.type)).toEqual(["monday"]);
    // the other client sees nothing
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json).toEqual([]);
    expect((await call("PUT", "/api/client-integrations/monday", { cookie: a2, body: { values: { apiToken: "x" } } })).status).toBe(404);

    // the company enters its own token: sealed, never returned
    const saved = await call("PUT", "/api/client-integrations/monday", { cookie: a1, body: { values: { apiToken: "SECRET-TOKEN-1234" }, enabled: true } });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ enabled: true, connected: true });
    expect(saved.text).not.toContain("SECRET-TOKEN-1234");
    expect(saved.json.fields[0]).toMatchObject({ key: "apiToken", secret: true, hasValue: true, value: null });
    const row = (await db().select().from(schema.clientIntegrations).where(eq(schema.clientIntegrations.clientId, clientA)))[0];
    expect(row.secret).toBeTruthy();
    expect(row.secret).not.toContain("SECRET-TOKEN-1234");
    expect(JSON.stringify(row.config)).not.toContain("SECRET-TOKEN-1234");
    // AKAB's own view never carries it either
    const adminView = await call("GET", `/api/admin/client-integrations/clients/${clientA}`, { cookie: admin });
    expect(adminView.text).not.toContain("SECRET-TOKEN-1234");
    expect(adminView.json.find((v: any) => v.type === "monday")).toMatchObject({ connected: true, enabled: true });
    // an unknown field is refused
    expect((await call("PUT", "/api/client-integrations/monday", { cookie: a1, body: { values: { nope: "x" } } })).status).toBe(400);
  });

  it("tests and shows the company's own Monday boards, and disconnecting clears everything; taking it away switches it off", async () => {
    const urls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
        urls.push({ url: String(url), auth: init?.headers?.authorization ?? null });
        const q = String(init?.body ?? "");
        if (q.includes("boards")) return new Response(JSON.stringify({ data: { boards: [{ id: 1, name: "CRM", state: "active", board_kind: "public" }, { id: 2, name: "Vieux", state: "archived", board_kind: "public" }] } }), { status: 200 });
        return new Response(JSON.stringify({ data: { me: { name: "Marie", account: { name: "Boulangerie" } } } }), { status: 200 });
      }),
    );
    try {
      const t = await call("POST", "/api/client-integrations/monday/test", { cookie: a1, body: {} });
      expect(t.json).toMatchObject({ ok: true, verified: true });
      expect(urls[0]).toMatchObject({ url: "https://api.monday.com/v2", auth: "SECRET-TOKEN-1234" });
      expect(t.json.view.lastTest).toMatchObject({ ok: true });
      const data = await call("GET", "/api/client-integrations/monday/data", { cookie: a1 });
      expect(data.json).toEqual({ boards: [{ id: "1", name: "CRM", kind: "public" }] });
      // another company cannot read it
      expect((await call("GET", "/api/client-integrations/monday/data", { cookie: a2 })).status).toBe(404);
    } finally {
      vi.unstubAllGlobals();
    }
    // taking it away switches it off and hides it; what was entered is kept
    await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: false } });
    expect((await call("GET", "/api/client-integrations", { cookie: a1 })).json).toEqual([]);
    expect((await call("GET", "/api/client-integrations/monday/data", { cookie: a1 })).status).toBe(404);
    await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: true } });
    expect((await call("GET", "/api/client-integrations", { cookie: a1 })).json[0]).toMatchObject({ enabled: false, connected: true });
    // disconnecting clears the credentials
    expect((await call("DELETE", "/api/client-integrations/monday", { cookie: a1 })).json).toMatchObject({ enabled: false, connected: false });
    expect((await db().select().from(schema.clientIntegrations).where(eq(schema.clientIntegrations.clientId, clientA)))[0].secret).toBeNull();
  });

  it("AKAB can set an integration up on a client's behalf, with the same sealing", async () => {
    await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: true } });
    const base = `/api/admin/client-integrations/clients/${clientB}/monday/setup`;
    expect((await call("PUT", base, { cookie: tech, body: { values: { apiToken: "x" } } })).status).toBe(403);
    expect((await call("PUT", base, { cookie: a2, body: { values: { apiToken: "x" } } })).status).toBe(403);
    const saved = await call("PUT", base, { cookie: admin, body: { values: { apiToken: "ADMIN-ENTERED-TOKEN" }, enabled: true } });
    expect(saved.json).toMatchObject({ connected: true, enabled: true });
    expect(saved.text).not.toContain("ADMIN-ENTERED-TOKEN");
    // the client sees it connected, and still cannot read the token
    const mine = (await call("GET", "/api/client-integrations", { cookie: a2 })).json.find((v: any) => v.type === "monday");
    expect(mine).toMatchObject({ connected: true, enabled: true });
    expect(JSON.stringify(mine)).not.toContain("ADMIN-ENTERED-TOKEN");
    // a client that was not offered it cannot be set up
    expect((await call("PUT", `/api/admin/client-integrations/clients/${clientA}/google/setup`, { cookie: admin, body: { values: { clientId: "x" } } })).status).toBe(404);
    expect((await call("DELETE", base, { cookie: admin })).json).toMatchObject({ connected: false, enabled: false });
    await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: false } });
  });

  it("Google only checks the shape for now; assign to everyone; a company never reaches another's", async () => {
    await call("PUT", `/api/admin/client-integrations/clients/${clientA}/google`, { cookie: admin, body: { assigned: true } });
    await call("PUT", "/api/client-integrations/google", { cookie: a1, body: { values: { clientId: "bad", clientSecret: "short" } } });
    expect((await call("POST", "/api/client-integrations/google/test", { cookie: a1, body: {} })).json).toMatchObject({ ok: false, verified: false, detail: "bad_client_id" });
    await call("PUT", "/api/client-integrations/google", { cookie: a1, body: { values: { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "GOCSPX-longenoughsecret" } } });
    const ok = await call("POST", "/api/client-integrations/google/test", { cookie: a1, body: {} });
    expect(ok.json).toMatchObject({ ok: true, verified: false });
    // the client id (not secret) comes back, the secret does not
    const view = (await call("GET", "/api/client-integrations", { cookie: a1 })).json.find((v: any) => v.type === "google");
    expect(view.fields.find((f: any) => f.key === "clientId").value).toBe("123-abc.apps.googleusercontent.com");
    expect(JSON.stringify(view)).not.toContain("longenoughsecret");

    const all = await call("POST", "/api/admin/client-integrations/types/google/assign-all", { cookie: admin, body: {} });
    expect(all.json.clients).toBeGreaterThan(1);
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.map((x: any) => x.type)).toEqual(["google"]);
    // company B has its own, empty: A's values are not there
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json[0].fields.find((f: any) => f.key === "clientId")).toMatchObject({ value: "", hasValue: false });
    expect(clientB).not.toBe(clientA);
    // staff routes are not for clients, the client routes not for staff without a company
    expect((await call("GET", "/api/admin/client-integrations/types", { cookie: a1 })).status).toBe(403);
    expect((await call("GET", "/api/client-integrations", { cookie: admin })).status).toBe(403);
  });
});

describe("a company's own people", () => {
  it("someone with the right adds users with the default group only, never gets a password back, and cannot touch another company", async () => {
    const add = await call("POST", "/api/portal/users", { cookie: a1, body: { email: "newbie@a.example", name: "Nouvelle Personne", sendWelcome: false } });
    expect(add.status).toBe(201);
    expect(add.text).not.toMatch(/temporaryPassword/i);
    const [row] = await db().select().from(schema.users).where(eq(schema.users.email, "newbie@a.example"));
    expect(row).toMatchObject({ kind: "client", clientId: clientA, roleId: null, active: true });
    expect((await call("POST", "/api/portal/users", { cookie: a1, body: { email: "newbie@a.example", name: "Doublon" } })).status).toBe(409);
    // a technician (not a client user) and a client without the right are refused
    expect((await call("POST", "/api/portal/users", { cookie: tech, body: { email: "x@a.example", name: "X" } })).status).toBe(403);
    // turn off and on again; another company's user is not found
    expect((await call("PATCH", `/api/portal/users/${row.id}`, { cookie: a1, body: { active: false } })).status).toBe(200);
    expect((await db().select().from(schema.users).where(eq(schema.users.id, row.id)))[0].active).toBe(false);
    expect((await call("PATCH", `/api/portal/users/${row.id}`, { cookie: a2, body: { active: true } })).status).toBe(404);
    expect((await call("PATCH", `/api/portal/users/${row.id}`, { cookie: a1, body: { active: true, name: "Nouvelle P." } })).status).toBe(200);
    const list = (await call("GET", "/api/portal/users", { cookie: a1 })).json.map((u: any) => u.email);
    expect(list).toContain("newbie@a.example");
  });
});

describe("domain and DNS integrations, and the availability switch", () => {
  const set = async (type: string, values: Record<string, string>) => {
    // new types start unavailable to clients until AKAB switches them on
    expect((await call("GET", "/api/admin/client-integrations/types", { cookie: admin })).json.find((x: any) => x.type === type).available).toBe(false);
    await call("PUT", `/api/admin/client-integrations/types/${type}/available`, { cookie: admin, body: { available: true } });
    const base = `/api/admin/client-integrations/clients/${clientB}/${type}`;
    await call("PUT", base, { cookie: admin, body: { assigned: true } });
    expect((await call("PUT", `/api/client-integrations/${type}`, { cookie: a2, body: { values, enabled: true } })).status).toBe(200);
  };
  it("Cloudflare, GoDaddy and Namecheap are tested and listed with the company's own credentials", async () => {
    await set("cloudflare", { apiToken: "CF-TOKEN-1" });
    await set("godaddy", { apiKey: "GD-KEY", apiSecret: "GD-SECRET" });
    await set("namecheap", { apiUser: "nc", apiKey: "NC-KEY-123", clientIp: "203.0.113.10" });
    const seen: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: { headers?: Record<string, string> }) => {
        const u = String(url);
        seen.push({ url: u, auth: init?.headers?.authorization ?? null });
        if (u.includes("cloudflare") && u.includes("verify")) return new Response(JSON.stringify({ success: true, result: { status: "active" } }), { status: 200 });
        if (u.includes("cloudflare")) return new Response(JSON.stringify({ result: [{ id: "z1", name: "exemple.com", status: "active" }] }), { status: 200 });
        if (u.includes("godaddy")) return new Response(JSON.stringify([{ domain: "exemple.ca", expires: "2027-03-04T00:00:00Z" }]), { status: 200 });
        return new Response(`<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="1" Name="exemple.org" Expires="05/06/2027"/></DomainGetListResult></CommandResponse></ApiResponse>`, { status: 200 });
      }),
    );
    try {
      for (const t of ["cloudflare", "godaddy", "namecheap"]) expect((await call("POST", `/api/client-integrations/${t}/test`, { cookie: a2, body: {} })).json).toMatchObject({ ok: true, verified: true });
      expect(seen.find((s) => s.url.includes("godaddy"))?.auth).toBe("sso-key GD-KEY:GD-SECRET");
      expect(seen.find((s) => s.url.includes("verify"))?.auth).toBe("Bearer CF-TOKEN-1");
      expect((await call("GET", "/api/client-integrations/cloudflare/data", { cookie: a2 })).json).toEqual({ kind: "zones", items: [{ id: "z1", name: "exemple.com", detail: "active" }] });
      expect((await call("GET", "/api/client-integrations/godaddy/data", { cookie: a2 })).json.items).toEqual([{ id: "exemple.ca", name: "exemple.ca", detail: "2027-03-04" }]);
      expect((await call("GET", "/api/client-integrations/namecheap/data", { cookie: a2 })).json.items[0]).toMatchObject({ name: "exemple.org" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the switch hides an integration from every client without losing what they entered, and brings it back", async () => {
    const off = await call("PUT", "/api/admin/client-integrations/types/cloudflare/available", { cookie: admin, body: { available: false } });
    expect(off.json).toEqual({ type: "cloudflare", available: false });
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.map((v: any) => v.type)).not.toContain("cloudflare");
    expect((await call("GET", "/api/client-integrations/cloudflare/data", { cookie: a2 })).status).toBe(404);
    expect((await call("GET", "/api/admin/client-integrations/types", { cookie: admin })).json.find((t: any) => t.type === "cloudflare").available).toBe(false);
    expect((await call("PUT", "/api/admin/client-integrations/types/cloudflare/available", { cookie: tech, body: { available: true } })).status).toBe(403);
    await call("PUT", "/api/admin/client-integrations/types/cloudflare/available", { cookie: admin, body: { available: true } });
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.find((v: any) => v.type === "cloudflare")).toMatchObject({ connected: true });
  });
});

describe("AKAB's own account of a service, and Microsoft 365 for a client", () => {
  it("AKAB stores its own Cloudflare token sealed, tests it, and it is separate from any client's", async () => {
    expect((await call("GET", "/api/admin/own-integrations/cloudflare", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/admin/own-integrations/monday", { cookie: admin })).status).toBe(404);
    const saved = await call("PUT", "/api/admin/own-integrations/cloudflare", { cookie: admin, body: { values: { apiToken: "AKAB-OWN-TOKEN" }, enabled: true } });
    expect(saved.json).toMatchObject({ connected: true, enabled: true });
    expect(saved.text).not.toContain("AKAB-OWN-TOKEN");
    const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "own.cloudflare"));
    expect(row.secret).not.toContain("AKAB-OWN-TOKEN");
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { headers?: Record<string, string> }) => new Response(JSON.stringify({ success: init?.headers?.authorization === "Bearer AKAB-OWN-TOKEN", result: { status: "active" } }), { status: 200 })));
    try {
      expect((await call("POST", "/api/admin/own-integrations/cloudflare/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: true, verified: true });
    } finally {
      vi.unstubAllGlobals();
    }
    // the client's own Cloudflare entry is another row
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).text).not.toContain("AKAB-OWN-TOKEN");
    expect((await call("DELETE", "/api/admin/own-integrations/cloudflare", { cookie: admin })).json).toMatchObject({ connected: false });
  });

  it("a client's Microsoft 365 is tested with its own tenant, and shows its organization", async () => {
    await call("PUT", "/api/admin/client-integrations/types/microsoft365/available", { cookie: admin, body: { available: true } });
    await call("PUT", `/api/admin/client-integrations/clients/${clientB}/microsoft365`, { cookie: admin, body: { assigned: true } });
    expect((await call("PUT", "/api/client-integrations/microsoft365", { cookie: a2, body: { values: { tenantId: "../evil", clientId: "app", clientSecret: "s3cret-value" }, enabled: true } })).status).toBe(200);
    expect((await call("POST", "/api/client-integrations/microsoft365/test", { cookie: a2, body: {} })).json).toMatchObject({ ok: false, detail: "bad_tenant" });
    await call("PUT", "/api/client-integrations/microsoft365", { cookie: a2, body: { values: { tenantId: "contoso.onmicrosoft.com" } } });
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        seen.push(String(url));
        if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
        return new Response(JSON.stringify({ value: [{ id: "o1", displayName: "Contoso", verifiedDomains: [{ name: "contoso.com", isDefault: true }] }] }), { status: 200 });
      }),
    );
    try {
      expect((await call("POST", "/api/client-integrations/microsoft365/test", { cookie: a2, body: {} })).json).toMatchObject({ ok: true });
      expect(seen[0]).toContain("login.microsoftonline.com/contoso.onmicrosoft.com/");
      expect((await call("GET", "/api/client-integrations/microsoft365/data", { cookie: a2 })).json.items).toEqual([{ id: "o1", name: "Contoso", detail: "contoso.com" }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
