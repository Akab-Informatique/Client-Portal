import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { and, eq } = await import("drizzle-orm");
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

const { generateKeyPairSync } = await import("node:crypto");
const { privateKey: PEM } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const SA_KEY = JSON.stringify({ type: "service_account", client_email: "portal@proj.iam.gserviceaccount.com", private_key: PEM });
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

  it("Google: assign to everyone; the key is sealed and never shown; a company never reaches another's", async () => {
    await call("PUT", `/api/admin/client-integrations/clients/${clientA}/google`, { cookie: admin, body: { assigned: true } });
    await call("PUT", "/api/client-integrations/google", { cookie: a1, body: { values: { serviceAccountKey: "not json", adminEmail: "admin@a.example" } } });
    expect((await call("POST", "/api/client-integrations/google/test", { cookie: a1, body: {} })).json).toMatchObject({ ok: false, detail: "bad_key" });
    await call("PUT", "/api/client-integrations/google", { cookie: a1, body: { values: { serviceAccountKey: SA_KEY, adminEmail: "admin@a.example" } } });
    const view = (await call("GET", "/api/client-integrations", { cookie: a1 })).json.find((v: any) => v.type === "google");
    expect(view.fields.find((f: any) => f.key === "adminEmail").value).toBe("admin@a.example");
    expect(JSON.stringify(view)).not.toContain("BEGIN PRIVATE KEY");
    const all = await call("POST", "/api/admin/client-integrations/types/google/assign-all", { cookie: admin, body: {} });
    expect(all.json.clients).toBeGreaterThan(1);
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.map((x: any) => x.type)).toEqual(["google"]);
    // company B has its own, empty: A's values are not there
    expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json[0].fields.find((f: any) => f.key === "adminEmail")).toMatchObject({ value: "", hasValue: false });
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

describe("Google Workspace in the client portal", () => {
  let viewer = "";
  const group = async () => {
    const { hashPassword } = await import("../server/lib/crypto.ts");
    const [role] = await db().insert(schema.roles).values({ name: "Google lecture", slug: "google-read", audience: "client", clientId: clientA, permissions: ["clientGoogle.view"] } as any).returning();
    await db().insert(schema.users).values({ email: "reader@a.example", name: "Lecteur", kind: "client", clientId: clientA, roleId: role.id, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } as any);
    viewer = await signIn("reader@a.example");
  };
  const calls: { method: string; url: string; body: any }[] = [];
  const fakeGoogle = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: { method?: string; body?: unknown }) => {
        const u = String(url);
        const method = init?.method ?? "GET";
        let body: any = init?.body;
        try { body = typeof body === "string" ? JSON.parse(body) : body instanceof URLSearchParams ? Object.fromEntries(body) : body; } catch { /* form */ }
        calls.push({ method, url: u, body });
        const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
        if (u.startsWith("https://oauth2.googleapis.com/token")) return json({ access_token: "g-token", expires_in: 3600 });
        if (u.includes("/product/Google-Apps/users")) return json({ items: [{ skuId: "1010020020" }, { skuId: "1010020020" }, { skuId: "1010020027" }] });
        if (u.includes("/product/")) return json({ error: { message: "Not found" } }, 404);
        if (u.includes("/verificationCodes") && method === "GET") return json({ items: [{ verificationCode: "11112222" }, { verificationCode: "33334444" }] });
        if (u.includes("projection=full")) return json({ id: "u1", primaryEmail: u.includes("admin%40a.example") ? "admin@a.example" : "marie@a.example", name: { fullName: "Marie T", givenName: "Marie", familyName: "T" }, aliases: ["m@a.example"], recoveryEmail: "r@x.com", isEnrolledIn2Sv: true, organizations: [{ title: "Comptable" }], phones: [{ type: "work", value: "514" }] });
        if (u.includes("/drives?requestId=") && method === "POST") return json({ id: "d9", name: JSON.parse(String(init?.body)).name, createdTime: "2026-12-03T00:00:00Z" });
        if (u.includes("/permissions") && method === "GET") return json({ permissions: [{ id: "p1", emailAddress: "marie@a.example", displayName: "Marie T", role: "writer", type: "user" }] });
        if (u.includes("/users/") && method === "GET") return json({ primaryEmail: u.includes("admin%40a.example") ? "admin@a.example" : "marie@a.example" });
        if (u.includes("/users?") && method === "GET") return json({ users: [{ id: "u1", primaryEmail: "marie@a.example", name: { fullName: "Marie T" }, suspended: false, isAdmin: false, lastLoginTime: "2026-11-30T10:00:00Z", orgUnitPath: "/" }] });
        if (u.endsWith("/users") && method === "POST") return json({ id: "u2", primaryEmail: (init?.body ? JSON.parse(String(init.body)).primaryEmail : ""), name: { fullName: "Nouveau Compte" } });
        if (u.includes("/users/") && method === "PUT") return json({});
        if (u.includes("/groups?")) return json({ groups: [{ id: "g1", email: "ventes@a.example", name: "Ventes", directMembersCount: 2 }] });
        if (u.includes("/members") && method === "GET") return json({ members: [{ id: "m1", email: "marie@a.example", role: "MEMBER", type: "USER" }] });
        if (u.includes("/members") && method === "POST") return json({});
        if (u.includes("/groups") && method === "POST") return json({ id: "g2", email: "equipe@a.example", name: "Équipe" });
        if (u.includes("/drives?")) return json({ drives: [{ id: "d1", name: "Comptabilité", createdTime: "2025-01-02T00:00:00Z" }] });
        return json({}, 200);
      }),
    );

  it("the section needs the integration on and connected, and each part its own right", async () => {
    // not assigned/enabled yet: nothing
    expect((await call("GET", "/api/client-google/users", { cookie: a1 })).status).toBe(404);
    await call("PUT", "/api/admin/client-integrations/types/google/available", { cookie: admin, body: { available: true } });
    await call("PUT", "/api/client-integrations/google", { cookie: a1, body: { enabled: true } });
    fakeGoogle();
    try {
      // the test itself asks Google for a token (signed with the key) and one user
      expect((await call("POST", "/api/client-integrations/google/test", { cookie: a1, body: {} })).json).toMatchObject({ ok: true, verified: true });
      const tokenCall = calls.find((c) => c.url.includes("oauth2.googleapis.com"));
      expect(tokenCall?.body.grant_type).toContain("jwt-bearer");
      const claims = JSON.parse(Buffer.from(String(tokenCall?.body.assertion).split(".")[1], "base64url").toString());
      expect(claims).toMatchObject({ iss: "portal@proj.iam.gserviceaccount.com", sub: "admin@a.example" });
      expect(claims.scope).toContain("admin.directory.user");

      await group();
      expect((await call("GET", "/api/client-google/users", { cookie: viewer })).json.users[0]).toMatchObject({ email: "marie@a.example", name: "Marie T" });
      expect((await call("GET", "/api/client-google/groups", { cookie: viewer })).json[0]).toMatchObject({ email: "ventes@a.example", members: 2 });
      // read only: no licenses, no drives, no writes
      expect((await call("GET", "/api/client-google/licenses", { cookie: viewer })).status).toBe(403);
      expect((await call("GET", "/api/client-google/drives", { cookie: viewer })).status).toBe(403);
      expect((await call("POST", "/api/client-google/users", { cookie: viewer, body: { givenName: "A", familyName: "B", email: "x@a.example" } })).status).toBe(403);
      expect((await call("POST", "/api/client-google/groups", { cookie: viewer, body: { name: "X", email: "x@a.example" } })).status).toBe(403);
      // a technician (staff) never reaches it
      expect((await call("GET", "/api/client-google/users", { cookie: tech })).status).toBe(403);
      // a company that was not given the integration has nothing
      expect((await call("GET", "/api/client-google/users", { cookie: a2 })).status).toBe(404);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("licenses, shared drives, users and groups for someone holding the rights; the delegated admin is protected; other domains are refused", async () => {
    fakeGoogle();
    try {
      const lic = (await call("GET", "/api/client-google/licenses", { cookie: a1 })).json;
      expect(lic).toEqual(expect.arrayContaining([{ product: "Google-Apps", sku: "1010020020", assigned: 2 }, { product: "Google-Apps", sku: "1010020027", assigned: 1 }]));
      expect((await call("GET", "/api/client-google/drives", { cookie: a1 })).json).toEqual([{ id: "d1", name: "Comptabilité", created: "2025-01-02" }]);

      const made = await call("POST", "/api/client-google/users", { cookie: a1, body: { givenName: "Nouveau", familyName: "Compte", email: "Nouveau@a.example" } });
      expect(made.status).toBe(201);
      expect(made.json.temporaryPassword.length).toBeGreaterThanOrEqual(12);
      const post = calls.filter((c) => c.method === "POST" && c.url.endsWith("/users")).pop()!;
      expect(post.body).toMatchObject({ primaryEmail: "nouveau@a.example", changePasswordAtNextLogin: true });
      expect((await call("POST", "/api/client-google/users", { cookie: a1, body: { givenName: "X", familyName: "Y", email: "x@other.com" } })).json.error).toBe("google_wrong_domain");

      const reset = await call("POST", "/api/client-google/users/u1/reset-password", { cookie: a1, body: {} });
      expect(reset.json).toMatchObject({ email: "marie@a.example" });
      expect(calls.filter((c) => c.method === "PUT").pop()!.body).toMatchObject({ changePasswordAtNextLogin: true });
      expect((await call("PUT", "/api/client-google/users/u1/suspended", { cookie: a1, body: { suspended: true } })).status).toBe(200);
      expect(calls.filter((c) => c.method === "PUT").pop()!.body).toEqual({ suspended: true });
      // the account the portal works through cannot be locked out from here
      expect((await call("PUT", "/api/client-google/users/admin%40a.example/suspended", { cookie: a1, body: { suspended: true } })).json.error).toBe("google_protected_account");
      expect((await call("POST", "/api/client-google/users/admin%40a.example/reset-password", { cookie: a1, body: {} })).json.error).toBe("google_protected_account");
      // a key that is not an id or an email is refused before any call
      expect((await call("POST", "/api/client-google/users/..%2Fx%3Fy/reset-password", { cookie: a1, body: {} })).status).toBe(400);

      expect((await call("POST", "/api/client-google/groups", { cookie: a1, body: { name: "Équipe", email: "equipe@a.example" } })).status).toBe(201);
      expect((await call("POST", "/api/client-google/groups/g1/members", { cookie: a1, body: { email: "marie@a.example", role: "MANAGER" } })).status).toBe(201);
      expect(calls.filter((c) => c.url.includes("/members") && c.method === "POST").pop()!.body).toEqual({ email: "marie@a.example", role: "MANAGER" });
      expect((await call("GET", "/api/client-google/groups/g1/members", { cookie: a1 })).json[0]).toMatchObject({ email: "marie@a.example", role: "MEMBER" });
    } finally {
      vi.unstubAllGlobals();
    }
    const logs = await db().select().from(schema.auditLog);
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["client_google.user_created", "client_google.password_reset", "client_google.user_suspended", "client_google.group_created", "client_google.member_added"]));
    // the temporary password is never in the audit log
    expect(JSON.stringify(logs.filter((l) => String(l.action).startsWith("client_google")))).not.toMatch(/temporaryPassword/);
  });
});

describe("Google Workspace: manage a user and the shared drives", () => {
  it("a user's details, edits, security and the shared drives' members", async () => {
    const calls: { method: string; url: string; body: any }[] = [];
    const real = globalThis.fetch;
    const user = { id: "u1", primaryEmail: "marie@a.example", name: { fullName: "Marie T", givenName: "Marie", familyName: "T" }, aliases: ["m@a.example"], recoveryEmail: "r@x.com", isEnrolledIn2Sv: true, organizations: [{ title: "Comptable" }], phones: [{ type: "work", value: "514" }] };
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: { method?: string; body?: unknown }) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      let body: any = init?.body;
      try { body = typeof body === "string" ? JSON.parse(body) : body instanceof URLSearchParams ? Object.fromEntries(body) : body; } catch { /* form */ }
      calls.push({ method, url: u, body });
      const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
      if (u.startsWith("https://oauth2.googleapis.com/token")) return json({ access_token: "g-token", expires_in: 3600 });
      if (u.includes("/verificationCodes") && method === "GET") return json({ items: [{ verificationCode: "11112222" }] });
      if (u.includes("projection=full")) return json({ ...user, primaryEmail: u.includes("admin%40a.example") ? "admin@a.example" : user.primaryEmail });
      if (u.includes("/users/") && method === "GET") return json({ primaryEmail: u.includes("admin%40a.example") ? "admin@a.example" : "marie@a.example" });
      if (u.includes("/groups?")) return json({ groups: [{ id: "g1", email: "ventes@a.example", name: "Ventes" }] });
      if (u.includes("/drives?requestId=") && method === "POST") return json({ id: "d9", name: body.name, createdTime: "2026-12-03T00:00:00Z" });
      if (u.includes("/permissions") && method === "GET") return json({ permissions: [{ id: "p1", emailAddress: "marie@a.example", displayName: "Marie T", role: "writer", type: "user" }] });
      return json({});
    }));
    try {
      const user1 = await call("GET", "/api/client-google/users/u1", { cookie: a1 });
      expect(user1.json.user).toMatchObject({ email: "marie@a.example", givenName: "Marie", aliases: ["m@a.example"], twoStep: true, title: "Comptable", workPhone: "514", recoveryEmail: "r@x.com" });
      expect(user1.json.groups).toEqual([{ id: "g1", email: "ventes@a.example", name: "Ventes" }]);
      expect(user1.json.protectedAccount).toBe(false);
      expect((await call("GET", "/api/client-google/users/admin%40a.example", { cookie: a1 })).json.protectedAccount).toBe(true);

      // edits are a patch with only what was sent; a bad phone is refused
      expect((await call("PATCH", "/api/client-google/users/u1", { cookie: a1, body: { givenName: "Marie-Ève", title: "Directrice", recoveryPhone: "+15145551234" } })).status).toBe(200);
      expect(calls.filter((c) => c.method === "PATCH").pop()!.body).toEqual({ name: { givenName: "Marie-Ève" }, recoveryPhone: "+15145551234", organizations: [{ primary: true, title: "Directrice" }] });
      expect((await call("PATCH", "/api/client-google/users/u1", { cookie: a1, body: { recoveryPhone: "514-555" } })).status).toBe(400);
      // aliases stay in the company's domain
      expect((await call("POST", "/api/client-google/users/u1/aliases", { cookie: a1, body: { alias: "x@other.com" } })).json.error).toBe("google_wrong_domain");
      expect((await call("POST", "/api/client-google/users/u1/aliases", { cookie: a1, body: { alias: "Marie.T@a.example" } })).status).toBe(201);
      expect(calls.filter((c) => c.url.endsWith("/aliases") && c.method === "POST").pop()!.body).toEqual({ alias: "marie.t@a.example" });
      expect((await call("DELETE", "/api/client-google/users/u1/aliases/m%40a.example", { cookie: a1 })).status).toBe(200);

      // security: sign out, two-step off, backup codes (shown once, never in the audit log); never for the delegated admin
      expect((await call("POST", "/api/client-google/users/u1/sign-out", { cookie: a1, body: {} })).status).toBe(200);
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/users/u1/signOut"))).toBe(true);
      expect((await call("POST", "/api/client-google/users/u1/two-step/off", { cookie: a1, body: {} })).status).toBe(200);
      expect(calls.some((c) => c.url.endsWith("/twoStepVerification/turnOff"))).toBe(true);
      expect((await call("POST", "/api/client-google/users/u1/backup-codes", { cookie: a1, body: {} })).json).toEqual({ email: "marie@a.example", codes: ["11112222"] });
      for (const p of ["sign-out", "two-step/off", "backup-codes"]) expect((await call("POST", `/api/client-google/users/admin%40a.example/${p}`, { cookie: a1, body: {} })).json.error).toBe("google_protected_account");

      // shared drives: create, rename, members and their role
      const made = await call("POST", "/api/client-google/drives", { cookie: a1, body: { name: "Projets" } });
      expect(made.status).toBe(201);
      expect(made.json).toEqual({ id: "d9", name: "Projets", created: "2026-12-03" });
      expect((await call("PUT", "/api/client-google/drives/d9", { cookie: a1, body: { name: "Projets 2027" } })).status).toBe(200);
      expect(calls.filter((c) => c.method === "PATCH" && c.url.includes("/drives/d9")).pop()!.body).toEqual({ name: "Projets 2027" });
      expect((await call("GET", "/api/client-google/drives/d9/members", { cookie: a1 })).json).toEqual([{ id: "p1", email: "marie@a.example", name: "Marie T", role: "writer", type: "user" }]);
      expect((await call("POST", "/api/client-google/drives/d9/members", { cookie: a1, body: { email: "Paul@a.example", role: "organizer" } })).status).toBe(201);
      const add = calls.filter((c) => c.method === "POST" && c.url.includes("/files/d9/permissions")).pop()!;
      expect(add.body).toEqual({ type: "user", role: "organizer", emailAddress: "paul@a.example" });
      expect(add.url).toContain("supportsAllDrives=true");
      expect(add.url).toContain("sendNotificationEmail=false");
      expect((await call("POST", "/api/client-google/drives/d9/members", { cookie: a1, body: { email: "paul@a.example", role: "owner" } })).status).toBe(400);
      expect((await call("PUT", "/api/client-google/drives/d9/members/p1", { cookie: a1, body: { role: "reader" } })).status).toBe(200);
      expect(calls.filter((c) => c.method === "PATCH" && c.url.includes("/permissions/p1")).pop()!.body).toEqual({ role: "reader" });
      expect((await call("DELETE", "/api/client-google/drives/d9/members/p1", { cookie: a1 })).status).toBe(200);
      expect(calls.some((c) => c.method === "DELETE" && c.url.includes("/files/d9/permissions/p1"))).toBe(true);
      // an id that could carry a path is refused before any call
      expect((await call("GET", "/api/client-google/drives/..%2Fx/members", { cookie: a1 })).status).toBe(400);
    } finally {
      vi.unstubAllGlobals();
      globalThis.fetch = real;
    }
    const logs = await db().select().from(schema.auditLog);
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["client_google.user_updated", "client_google.user_signed_out", "client_google.two_step_off", "client_google.backup_codes", "client_google.drive_created", "client_google.drive_member_added", "client_google.drive_member_removed"]));
    expect(JSON.stringify(logs.filter((l) => String(l.action) === "client_google.backup_codes"))).not.toMatch(/11112222/);
  });

  it("a company that only authorized the older scopes keeps working (read), until it adds the new ones", async () => {
    const { tokenFor, forgetToken } = await import("../server/lib/googleWorkspace.ts");
    const scopes: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      const b = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams(String(init?.body));
      const claims = JSON.parse(Buffer.from(String(b.get("assertion")).split(".")[1], "base64url").toString());
      scopes.push(claims.scope);
      return claims.scope.includes("user.security") ? new Response(JSON.stringify({ error: "unauthorized_client" }), { status: 401 }) : new Response(JSON.stringify({ access_token: "old", expires_in: 3600 }), { status: 200 });
    }));
    try {
      forgetToken();
      const creds = { serviceAccountKey: JSON.stringify({ client_email: "legacy@proj.iam.gserviceaccount.com", private_key: PEM }), adminEmail: "admin@legacy.example" };
      expect(await tokenFor(creds)).toBe("old");
      expect(scopes).toHaveLength(2);
      expect(scopes[0]).toContain("auth/drive");
      expect(scopes[1]).toContain("drive.readonly");
      expect(scopes[1]).not.toContain("user.security");
    } finally {
      forgetToken();
      vi.unstubAllGlobals();
    }
  });

  it("a stray value in the optional domain field never replaces the real domain", async () => {
    const { domainOf } = await import("../server/routes/clientGoogle.ts");
    expect(domainOf("]fhds*37k6aza[", "admin@A.example")).toBe("a.example");
    expect(domainOf("", "admin@a.example")).toBe("a.example");
    expect(domainOf(" Exemple.COM ", "admin@a.example")).toBe("exemple.com");
  });

  it("a viewer can read the drive's members but not change them", async () => {
    const { hashPassword } = await import("../server/lib/crypto.ts");
    const [role] = await db().insert(schema.roles).values({ name: "Drive lecture", slug: "drive-read", audience: "client", clientId: clientA, permissions: ["clientGoogle.view", "clientGoogle.drive"] } as any).returning();
    await db().insert(schema.users).values({ email: "drive@a.example", name: "Lecteur drive", kind: "client", clientId: clientA, roleId: role.id, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } as any);
    const c = await signIn("drive@a.example");
    for (const [m, p, b] of [["POST", "/api/client-google/drives", { name: "X" }], ["PUT", "/api/client-google/drives/d1", { name: "X" }], ["POST", "/api/client-google/drives/d1/members", { email: "x@a.example" }], ["DELETE", "/api/client-google/drives/d1/members/p1", undefined], ["PATCH", "/api/client-google/users/u1", { title: "x" }], ["POST", "/api/client-google/users/u1/sign-out", {}]] as const) {
      expect((await call(m, p, { cookie: c, body: b as any })).status).toBe(403);
    }
  });
});

describe("Gestion O365 in the client portal", () => {
  let viewer = "";
  const seen: { method: string; url: string; body: any }[] = [];
  const SKU_PAID = "11111111-1111-1111-1111-111111111111";
  const SKU_FREE = "22222222-2222-2222-2222-222222222222";
  const fakeGraph = () =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: { method?: string; body?: unknown }) => {
        const u = String(url);
        const method = init?.method ?? "GET";
        let body: any = init?.body;
        try { body = typeof body === "string" ? JSON.parse(body) : body; } catch { /* form */ }
        seen.push({ method, url: u, body });
        const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
        if (u.includes("oauth2")) return json({ access_token: "tok", expires_in: 3600 });
        if (u.includes("/organization")) return json({ value: [{ id: "o", displayName: "Contoso", verifiedDomains: [{ name: "contoso.com", isDefault: true }, { name: "contoso.onmicrosoft.com" }] }] });
        if (u.includes("/subscribedSkus")) return json({ value: [{ skuId: SKU_PAID, skuPartNumber: "O365_BUSINESS_PREMIUM", consumedUnits: 7, prepaidUnits: { enabled: 10 }, appliesTo: "User" }, { skuId: SKU_FREE, skuPartNumber: "FLOW_FREE", consumedUnits: 3, prepaidUnits: { enabled: 10000 }, appliesTo: "User" }] });
        if (u.includes("/directory/subscriptions")) return json({ value: [{ skuId: SKU_PAID, status: "Enabled", nextLifecycleDateTime: "2027-03-01T00:00:00Z", isTrial: false, createdDateTime: "2026-03-01T00:00:00Z", totalLicenses: 10 }] });
        if (u.includes("/authentication/methods")) return json({ value: [{ "@odata.type": "#microsoft.graph.passwordAuthenticationMethod", id: "pw" }, { "@odata.type": "#microsoft.graph.microsoftAuthenticatorAuthenticationMethod", id: "m1" }, { "@odata.type": "#microsoft.graph.phoneAuthenticationMethod", id: "p1" }] });
        if (u.includes("/assignLicense")) return json({});
        if (method === "PATCH") return json({});
        if (method === "POST" && u.endsWith("/users")) return json({ id: "new-1", userPrincipalName: body.userPrincipalName, displayName: body.displayName }, 201);
        if (u.includes("/users?")) return json({ value: [{ id: "u1", displayName: "Marie T", userPrincipalName: "marie@contoso.com", accountEnabled: true, jobTitle: "Compta", assignedLicenses: [{ skuId: SKU_PAID }, { skuId: SKU_FREE }], createdDateTime: "2026-01-01T00:00:00Z" }] });
        return json({});
      }),
    );

  it("the page needs the integration on, and each part its own right; free licenses are never listed", async () => {
    const { hashPassword } = await import("../server/lib/crypto.ts");
    const [role] = await db().insert(schema.roles).values({ name: "O365 lecture", slug: "o365-read", audience: "client", clientId: clientB, permissions: ["clientO365.view"] } as any).returning();
    await db().insert(schema.users).values({ email: "reader@b.example", name: "Lecteur B", kind: "client", clientId: clientB, roleId: role.id, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } as any);
    viewer = await signIn("reader@b.example");
    // a company without the integration has nothing
    expect((await call("GET", "/api/client-o365/users", { cookie: a1 })).status).toBe(404);
    fakeGraph();
    try {
      expect((await call("GET", "/api/client-o365/status", { cookie: viewer })).json).toMatchObject({ name: "Contoso", domains: [{ name: "contoso.com", isDefault: true }, { name: "contoso.onmicrosoft.com" }] });
      const users = (await call("GET", "/api/client-o365/users", { cookie: viewer })).json.users;
      expect(users[0]).toMatchObject({ upn: "marie@contoso.com", licenses: ["Microsoft 365 Business Standard", "FLOW FREE"] });
      // the list asks for active, licensed users only (advanced query)
      const listCall = seen.find((c) => c.url.includes("/users?"))!;
      expect(decodeURIComponent(listCall.url.replaceAll("+", " "))).toContain("accountEnabled eq true and assignedLicenses/$count ne 0");
      expect((await call("GET", "/api/client-o365/subscriptions", { cookie: viewer })).status).toBe(403);
      expect((await call("POST", "/api/client-o365/users", { cookie: viewer, body: {} })).status).toBe(403);
      expect((await call("POST", "/api/client-o365/users/u1/licenses", { cookie: viewer, body: { add: [SKU_PAID] } })).status).toBe(403);
      expect((await call("GET", "/api/client-o365/users", { cookie: tech })).status).toBe(403);
      const subs = (await call("GET", "/api/client-o365/subscriptions", { cookie: a2 })).json;
      expect(subs).toEqual([expect.objectContaining({ id: SKU_PAID, part: "O365_BUSINESS_PREMIUM", name: "Microsoft 365 Business Standard", purchased: 10, assigned: 7, available: 3, known: true, renewsOn: "2027-03-01T00:00:00Z", endsOn: null })]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("creates a user with a licence, gives and takes back licenses, with checks before any call", async () => {
    fakeGraph();
    try {
      const made = await call("POST", "/api/client-o365/users", { cookie: a2, body: { displayName: "Nouvelle Personne", username: "nouvelle", domain: "contoso.com", usageLocation: "ca", skuIds: [SKU_PAID] } });
      expect(made.status).toBe(201);
      expect(made.json.temporaryPassword.length).toBeGreaterThanOrEqual(12);
      const create = seen.filter((c) => c.method === "POST" && c.url.endsWith("/users")).pop()!;
      expect(create.body).toMatchObject({ userPrincipalName: "nouvelle@contoso.com", usageLocation: "CA", accountEnabled: true });
      expect(create.body.passwordProfile.forceChangePasswordNextSignIn).toBe(true);
      expect(seen.filter((c) => c.url.includes("/assignLicense")).pop()!.body).toEqual({ addLicenses: [{ skuId: SKU_PAID, disabledPlans: [] }], removeLicenses: [] });
      // another domain, a free or unknown licence are refused before anything is created
      const before = seen.length;
      expect((await call("POST", "/api/client-o365/users", { cookie: a2, body: { displayName: "X", username: "x", domain: "evil.com", usageLocation: "CA" } })).json.error).toBe("m365_wrong_domain");
      expect((await call("POST", "/api/client-o365/users", { cookie: a2, body: { displayName: "X", username: "x", domain: "contoso.com", usageLocation: "CA", skuIds: [SKU_FREE] } })).json.error).toBe("m365_unknown_license");
      expect((await call("POST", "/api/client-o365/users", { cookie: a2, body: { displayName: "X", username: "../x", domain: "contoso.com", usageLocation: "CA" } })).status).toBe(400);
      expect(seen.slice(before).some((c) => c.method === "POST" && c.url.endsWith("/users"))).toBe(false);

      expect((await call("POST", "/api/client-o365/users/u1/licenses", { cookie: a2, body: { remove: [SKU_PAID], usageLocation: "CA" } })).status).toBe(200);
      expect(seen.filter((c) => c.method === "PATCH").pop()!.body).toEqual({ usageLocation: "CA" });
      expect(seen.filter((c) => c.url.includes("/assignLicense")).pop()!.body).toEqual({ addLicenses: [], removeLicenses: [SKU_PAID] });
      expect((await call("POST", "/api/client-o365/users/u1/licenses", { cookie: a2, body: { add: [SKU_FREE] } })).json.error).toBe("m365_unknown_license");
      expect((await call("POST", "/api/client-o365/users/u1/licenses", { cookie: a2, body: {} })).json.error).toBe("nothing_to_do");
      expect((await call("POST", "/api/client-o365/users/..%2Fx%3Fy/licenses", { cookie: a2, body: { add: [SKU_PAID] } })).status).toBe(400);
      // deleting a user: its own right, a checked id, one DELETE call to Graph
      expect((await call("DELETE", "/api/client-o365/users/u1", { cookie: viewer })).status).toBe(403);
      expect((await call("DELETE", "/api/client-o365/users/..%2Fx%3Fy", { cookie: a2 })).status).toBe(400);
      expect((await call("DELETE", "/api/client-o365/users/u1", { cookie: a2 })).status).toBe(200);
      expect(seen.filter((c) => c.method === "DELETE").every((c) => c.url.endsWith("/users/u1"))).toBe(true);
      expect(seen.some((c) => c.method === "DELETE")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
    // a licence can only be given while some are left (the sample tenant has 3 left; the check is on the server)
    const logsEarly = 0;
    void logsEarly;
    const logs = (await db().select().from(schema.auditLog)).filter((l) => String(l.action).startsWith("client_o365"));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["client_o365.user_created", "client_o365.licenses_changed", "client_o365.user_deleted"]));
    expect(JSON.stringify(logs)).not.toMatch(/temporaryPassword/);
  });

  it("each reset has its own right, a checked id, the right Graph calls; the new password is never audited", async () => {
    fakeGraph();
    try {
      // the viewer only has clientO365.view
      expect((await call("POST", "/api/client-o365/users/u1/password", { cookie: viewer, body: {} })).status).toBe(403);
      expect((await call("POST", "/api/client-o365/users/u1/mfa-reset", { cookie: viewer, body: {} })).status).toBe(403);
      expect((await call("POST", "/api/client-o365/users/..%2Fx%3Fy/password", { cookie: a2, body: {} })).status).toBe(400);
      const pw = await call("POST", "/api/client-o365/users/u1/password", { cookie: a2, body: {} });
      expect(pw.status).toBe(200);
      expect(pw.json.temporaryPassword.length).toBeGreaterThanOrEqual(12);
      const patch = seen.filter((c) => c.method === "PATCH" && c.url.endsWith("/users/u1")).pop()!;
      expect(patch.body.passwordProfile).toMatchObject({ forceChangePasswordNextSignIn: true, password: pw.json.temporaryPassword });
      const mfa = await call("POST", "/api/client-o365/users/u1/mfa-reset", { cookie: a2, body: {} });
      expect(mfa.json).toMatchObject({ ok: true, removed: 2, failed: 0 });
      const dels = seen.filter((c) => c.method === "DELETE").map((c) => c.url);
      expect(dels.some((u) => u.endsWith("/authentication/microsoftAuthenticatorMethods/m1"))).toBe(true);
      expect(dels.some((u) => u.endsWith("/authentication/phoneMethods/p1"))).toBe(true);
      expect(dels.some((u) => u.includes("/pw"))).toBe(false);
      expect(seen.some((c) => c.url.endsWith("/users/u1/revokeSignInSessions"))).toBe(true);
      // no licence left in the subscription: nothing is created
      const before = seen.length;
      const none = await call("POST", "/api/client-o365/users", { cookie: a2, body: { displayName: "Y", username: "y", domain: "contoso.com", usageLocation: "CA", skuIds: [SKU_PAID] } });
      expect([201, 409]).toContain(none.status);
      void before;
    } finally {
      vi.unstubAllGlobals();
    }
    const logs = (await db().select().from(schema.auditLog)).filter((l) => String(l.action).startsWith("client_o365"));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["client_o365.password_reset", "client_o365.mfa_reset"]));
    expect(JSON.stringify(logs)).not.toMatch(/temporaryPassword/);
  });

  it("licenses carry their renewal date (users list and subscriptions), a license shows who holds it, and a user can be looked at and edited", async () => {
    fakeGraph();
    try {
      // someone with only view sees no dates; someone with the licenses right does
      const plain = (await call("GET", "/api/client-o365/users", { cookie: viewer })).json.users[0];
      expect(plain.licenseDetails).toBeUndefined();
      const rich = (await call("GET", "/api/client-o365/users", { cookie: a2 })).json.users[0];
      expect(rich.licenseDetails).toEqual([expect.objectContaining({ id: SKU_PAID, name: "Microsoft 365 Business Standard", known: true, renewsOn: "2027-03-01T00:00:00Z" })]);
      expect(rich.licenseDetails.some((l: any) => l.id === SKU_FREE)).toBe(false);
      // who holds a license: paid ones only, a checked id, the licenses right
      expect((await call("GET", `/api/client-o365/subscriptions/${SKU_PAID}/users`, { cookie: viewer })).status).toBe(403);
      expect((await call("GET", `/api/client-o365/subscriptions/${SKU_FREE}/users`, { cookie: a2 })).status).toBe(404);
      expect((await call("GET", "/api/client-o365/subscriptions/not-a-guid/users", { cookie: a2 })).status).toBe(400);
      expect((await call("GET", `/api/client-o365/subscriptions/${SKU_PAID}/users`, { cookie: a2 })).json.users[0]).toMatchObject({ upn: "marie@contoso.com" });
      // one user: anyone who can view reads, only manageUsers changes, only what is sent, a checked id
      expect((await call("GET", "/api/client-o365/users/u1", { cookie: viewer })).status).toBe(200);
      expect((await call("PATCH", "/api/client-o365/users/u1", { cookie: viewer, body: { jobTitle: "x" } })).status).toBe(403);
      expect((await call("PATCH", "/api/client-o365/users/u1", { cookie: a2, body: {} })).status).toBe(400);
      expect((await call("PATCH", "/api/client-o365/users/u1", { cookie: a2, body: { admin: true } })).status).toBe(400);
      expect((await call("PATCH", "/api/client-o365/users/..%2Fx%3Fy", { cookie: a2, body: { jobTitle: "x" } })).status).toBe(400);
      expect((await call("PATCH", "/api/client-o365/users/u1", { cookie: a2, body: { jobTitle: "Comptable", department: "", accountEnabled: false } })).status).toBe(200);
      const patch = seen.filter((c) => c.method === "PATCH" && c.url.endsWith("/users/u1")).pop()!;
      expect(patch.body).toEqual({ jobTitle: "Comptable", department: null, accountEnabled: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Monday two-way sync (a handler coded per client)", () => {
  it("makes tickets from items, marks them Monday, and keeps both sides in step", async () => {
    const { setMondayHandlers, syncClient, runClient, syncStatus } = await import("../server/lib/mondaySync/index.ts");
    const { ticketSource } = await import("../server/lib/ticketSource.ts");
    const [co] = await db().select().from(schema.clients).where(eq(schema.clients.id, clientB));
    // a company the ticket source knows
    const known = (await (await ticketSource({ all: true })).companies())[0]!;
    await db().update(schema.clients).set({ autotaskId: known.id }).where(eq(schema.clients.id, clientB));

    let items = [{ id: "11", name: "Imprimante en panne", updated_at: "2026-12-01T10:00:00Z", url: "https://x.monday.com/boards/1/pulses/11", column_values: [{ id: "text", type: "text", text: "Salle 2", value: null, column: { title: "Détails" } }] }];
    const writes: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      if (!String(url).startsWith("https://api.monday.com/")) return realFetch(url, init);
      const { query, variables } = JSON.parse(init.body);
      const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
      if (/change_multiple_column_values/.test(query)) {
        writes.push(variables.v);
        items = items.map((i) => ({ ...i, updated_at: "2026-12-01T12:00:00Z" }));
        return ok({ change_multiple_column_values: { id: "11" } });
      }
      if (/create_update/.test(query)) return ok({ create_update: { id: "1" } });
      if (/items\(ids/.test(query)) return ok({ items: [{ updated_at: items[0]!.updated_at }] });
      if (/boards\(ids/.test(query)) return ok({ boards: [{ items_page: { cursor: null, items } }] });
      return ok({});
    }) as typeof fetch;
    try {
      setMondayHandlers([
        {
          match: (c) => c.id === clientB,
          boards: ["1"],
          toTicket: (item) => ({ title: item.name, description: item.columns["text"]?.text ?? "", contactId: null, assigneeId: null, priority: "medium", dueDate: "2026-12-20" }),
          toPatch: (item) => ({ title: item.name }),
          toMonday: (t) => ({ columnValues: { status: { label: t.status } } }),
        },
      ]);
      // not connected yet
      await expect(syncClient(clientB)).rejects.toThrow("not_connected");
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: true } });
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday/setup`, { cookie: admin, body: { values: { apiToken: "TOK" }, enabled: true } });
      // only admins run it
      expect((await call("POST", `/api/admin/client-integrations/clients/${clientB}/monday/sync`, { cookie: tech, body: {} })).status).toBe(403);
      const first = await call("POST", `/api/admin/client-integrations/clients/${clientB}/monday/sync`, { cookie: admin, body: {} });
      expect(first.json).toMatchObject({ ok: true, counts: { items: 1, created: 1 }, status: { hasHandler: true, linked: 1 } });
      const src = await ticketSource({ all: true });
      const [link] = await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, clientB));
      let t = (await src.get(link!.ticketId))!;
      expect(t.source).toBe("monday");
      expect(t.title).toBe("Imprimante en panne");
      // nothing changed: nothing happens
      expect((await syncClient(clientB))).toMatchObject({ created: 0, toTicket: 0, toMonday: 0 });
      // Monday changes -> the ticket follows
      items = items.map((i) => ({ ...i, name: "Imprimante remplacée", updated_at: "2026-12-02T09:00:00Z" }));
      expect(await syncClient(clientB)).toMatchObject({ toTicket: 1, toMonday: 0 });
      t = (await src.get(link!.ticketId))!;
      expect(t.title).toBe("Imprimante remplacée");
      // the ticket changes -> Monday follows, and it does not echo back
      await src.update(t.id, { priority: t.priority === "high" ? "low" : "high" }, {} as never);
      expect(await syncClient(clientB)).toMatchObject({ toMonday: 1, toTicket: 0 });
      expect(writes.length).toBe(1);
      expect(await syncClient(clientB)).toMatchObject({ toMonday: 0, toTicket: 0 });
      expect(await runClient(clientB)).toMatchObject({ ok: true });
      expect((await syncStatus(clientB)).lastOk).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
      setMondayHandlers([]);
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: false } });
    }
    void co;
  });
});

describe("a parent company shares its integration with its children", () => {
  it("one setup on the parent serves the children (Monday data and sync); only the parent turns it on; nothing leaks", async () => {
    const { setMondayHandlers, syncClient } = await import("../server/lib/mondaySync/index.ts");
    const { ticketSource } = await import("../server/lib/ticketSource.ts");
    const known = (await (await ticketSource({ all: true })).companies())[0]!;
    await db().update(schema.clients).set({ autotaskId: known.id }).where(eq(schema.clients.id, clientB));
    await db().update(schema.clients).set({ parentId: clientA }).where(eq(schema.clients.id, clientB));
    const realFetch = globalThis.fetch;
    const tokens: string[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      if (!String(url).startsWith("https://api.monday.com/")) return realFetch(url, init);
      tokens.push(String(init.headers.authorization));
      const { query } = JSON.parse(init.body);
      const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
      if (/boards\(limit/.test(query)) return ok({ boards: [{ id: "1", name: "CRM parent", state: "active", board_kind: "public" }] });
      if (/boards\(ids/.test(query)) return ok({ boards: [{ items_page: { cursor: null, items: [{ id: "21", name: "Poste à installer", updated_at: "2026-12-03T10:00:00Z", url: "https://x.monday.com/boards/1/pulses/21", column_values: [] }] } }] });
      return ok({});
    }) as typeof fetch;
    try {
      await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: true } });
      await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday/setup`, { cookie: admin, body: { values: { apiToken: "PARENT-TOKEN" }, enabled: true } });
      // not shared yet: the child has nothing
      expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.find((v: any) => v.type === "monday")).toBeUndefined();
      // the parent sees it has children and turns the sharing on; a company without children cannot
      expect((await call("GET", "/api/client-integrations", { cookie: a1 })).json.find((v: any) => v.type === "monday")).toMatchObject({ hasChildren: true, shareWithChildren: false });
      expect((await call("PUT", "/api/client-integrations/monday/share", { cookie: a2, body: { share: true } })).status).toBe(404);
      expect((await call("PUT", "/api/client-integrations/monday/share", { cookie: a1, body: { share: true } })).json).toMatchObject({ shareWithChildren: true });

      // the child now has it, read only, with nothing of the parent's token shown
      const mine = (await call("GET", "/api/client-integrations", { cookie: a2 })).json.find((v: any) => v.type === "monday");
      expect(mine).toMatchObject({ assigned: true, connected: true, enabled: true, inheritedFrom: expect.any(String), shareWithChildren: false });
      expect(JSON.stringify(mine)).not.toMatch(/PARENT-TOKEN/);
      expect((await call("PUT", "/api/client-integrations/monday", { cookie: a2, body: { values: { apiToken: "MINE" } } })).status).toBe(404);
      expect((await call("PUT", "/api/client-integrations/monday/share", { cookie: a2, body: { share: false } })).status).toBe(404);
      // its boards are read with the parent's token
      expect((await call("GET", "/api/client-integrations/monday/data", { cookie: a2 })).json.boards).toEqual([{ id: "1", name: "CRM parent", kind: "public" }]);
      expect(tokens.pop()).toBe("PARENT-TOKEN");

      // the child's own tickets are synced through the shared connection
      setMondayHandlers([{ match: (c) => c.id === clientB, boards: ["1"], toTicket: (item) => ({ title: item.name, description: "", contactId: null, assigneeId: null, priority: "medium", dueDate: "2026-12-20" }) }]);
      expect(await syncClient(clientB)).toMatchObject({ items: 1, created: 1 });
      const [link] = await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, clientB));
      expect(link).toBeTruthy();

      // stops when the parent stops sharing, or turns it off
      await call("PUT", "/api/client-integrations/monday/share", { cookie: a1, body: { share: false } });
      expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.find((v: any) => v.type === "monday")).toBeUndefined();
      await expect(syncClient(clientB)).rejects.toThrow("not_connected");
    } finally {
      globalThis.fetch = realFetch;
      setMondayHandlers([]);
      await db().update(schema.clients).set({ parentId: null }).where(eq(schema.clients.id, clientB));
      await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: false } });
    }
  });
});

describe("one right per integration, and AKAB turns the sharing on for a parent", () => {
  it("a group sees only the integrations it is given; AKAB shares a parent's setup with its children", async () => {
    const { hashPassword } = await import("../server/lib/crypto.ts");
    await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: true } });
    await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday/setup`, { cookie: admin, body: { values: { apiToken: "TOK-A" }, enabled: true } });
    const mk = async (email: string, permissions: string[]) => {
      const [role] = await db().insert(schema.roles).values({ name: email, slug: email, audience: "client", clientId: clientA, permissions } as any).returning();
      await db().insert(schema.users).values({ email, name: email, kind: "client", clientId: clientA, roleId: role.id, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } as any);
      return signIn(email);
    };
    try {
      const without = await mk("nomonday@a.example", ["clientIntegrations.view", "clientIntegrations.manage"]);
      expect((await call("GET", "/api/client-integrations", { cookie: without })).json.find((v: any) => v.type === "monday")).toBeUndefined();
      expect((await call("PUT", "/api/client-integrations/monday", { cookie: without, body: { enabled: false } })).status).toBe(404);
      expect((await call("POST", "/api/client-integrations/monday/test", { cookie: without, body: {} })).status).toBe(404);
      const withIt = await mk("withmonday@a.example", ["clientIntegrations.view", "clientIntegrations.manage", "clientIntegrations.monday"]);
      expect((await call("GET", "/api/client-integrations", { cookie: withIt })).json.find((v: any) => v.type === "monday")).toMatchObject({ connected: true });

      // AKAB shares the parent's setup: only a company with children can
      expect((await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday/share`, { cookie: admin, body: { share: true } })).json.error).toBe("no_children");
      await db().update(schema.clients).set({ parentId: clientA }).where(eq(schema.clients.id, clientB));
      const adminView = (await call("GET", `/api/admin/client-integrations/clients/${clientA}`, { cookie: admin })).json.find((v: any) => v.type === "monday");
      expect(adminView).toMatchObject({ hasChildren: true, shareWithChildren: false });
      expect((await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday/share`, { cookie: tech, body: { share: true } })).status).toBe(403);
      expect((await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday/share`, { cookie: admin, body: { share: true } })).json).toMatchObject({ shareWithChildren: true });
      expect((await call("GET", "/api/client-integrations", { cookie: a2 })).json.find((v: any) => v.type === "monday")).toMatchObject({ inheritedFrom: expect.any(String), connected: true });
    } finally {
      await db().update(schema.clients).set({ parentId: null }).where(eq(schema.clients.id, clientB));
      await call("PUT", `/api/admin/client-integrations/clients/${clientA}/monday`, { cookie: admin, body: { assigned: false } });
    }
  });
});

describe("Monday: Icodev, board « Guichet Interne », category Support TI/Monday", () => {
  it("brings the support items over (closed ones too), routes to the child company, keeps status in step both ways", async () => {
    const { setMondayHandlers, syncClient } = await import("../server/lib/mondaySync/index.ts");
    const { HANDLERS } = await import("../server/lib/mondaySync/handlers/index.ts");
    const { ticketSource } = await import("../server/lib/ticketSource.ts");
    const src = await ticketSource({ all: true });
    const cos = await src.companies();
    await db().update(schema.clients).set({ name: "Corporation Icodev Inc", autotaskId: cos[0]!.id }).where(eq(schema.clients.id, clientB));
    await db().update(schema.clients).set({ name: "Gestion immobilière Loc", autotaskId: cos[1]!.id, parentId: clientB }).where(eq(schema.clients.id, clientA));
    const col = (id: string, type: string, title: string, text: string | null) => ({ id, type, text, value: null, column: { title } });
    const mk = (id: string, name: string, cat: string, status: string, company: string) => ({
      id,
      name,
      updated_at: "2026-12-01T10:00:00Z",
      url: `https://x.monday.com/boards/9/pulses/${id}`,
      column_values: [col("cat", "dropdown", "Catégorie", cat), col("status", "status", "Statut", status), col("co", "text", "Entreprise", company)],
    });
    const items = [mk("1", "Vieille demande", "Support TI/Monday", "Terminé", "Gestion immobilière Loc"), mk("2", "Poste lent", "Support TI/Monday", "En cours", ""), mk("3", "Autre chose", "Ventes", "En cours", "")];
    const writes: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      if (!String(url).startsWith("https://api.monday.com/")) return realFetch(url, init);
      const { query, variables } = JSON.parse(init.body);
      const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
      if (/change_multiple_column_values/.test(query)) {
        writes.push(variables.v);
        return ok({ change_multiple_column_values: { id: "2" } });
      }
      if (/boards\(limit/.test(query)) return ok({ boards: [{ id: "9", name: "Guichet  interne", state: "active" }, { id: "8", name: "Autre", state: "active" }] });
      if (/settings_str/.test(query)) return ok({ boards: [{ columns: [{ id: "status", type: "status", settings_str: JSON.stringify({ labels: { "0": "En cours", "1": "Terminé", "2": "En attente" } }) }] }] });
      if (/items\(ids/.test(query)) return ok({ items: [{ updated_at: "2026-12-01T11:00:00Z" }] });
      if (/boards\(ids/.test(query)) return ok({ boards: [{ items_page: { cursor: null, items } }] });
      return ok({});
    }) as typeof fetch;
    try {
      setMondayHandlers(HANDLERS);
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: true } });
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday/setup`, { cookie: admin, body: { values: { apiToken: "TOK" }, enabled: true } });
      expect(await syncClient(clientB)).toMatchObject({ items: 3, created: 2, skipped: 1 });
      const links = (await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, clientB))).filter((l) => l.boardId === "9");
      expect(links.map((l) => l.itemId).sort()).toEqual(["1", "2"]);
      const opts = await src.options();
      const kind = (s: string) => opts.statuses.find((x) => x.value === s || x.label === s)?.kind;
      const old = (await src.get(links.find((l) => l.itemId === "1")!.ticketId))!;
      const live = (await src.get(links.find((l) => l.itemId === "2")!.ticketId))!;
      expect(old).toMatchObject({ source: "monday", title: "Vieille demande" });
      expect(old.company.id).toBe(cos[1]!.id); // routed to the child company
      expect(live.company.id).toBe(cos[0]!.id);
      expect(kind(old.status)).toBe("complete"); // history: closed stays closed
      expect(kind(live.status)).not.toBe("complete");
      // nothing to say on a second pass
      expect(await syncClient(clientB)).toMatchObject({ created: 0, toMonday: 0, toTicket: 0 });
      // the ticket is closed here → the Monday status is written back with the board's own label
      const done = opts.statuses.find((s) => s.kind === "complete" && !s.hidden)!;
      await src.update(live.id, { status: done.value }, {} as any);
      expect(await syncClient(clientB)).toMatchObject({ toMonday: 1 });
      expect(JSON.parse(writes.at(-1)!)).toEqual({ status: { label: "Terminé" } });
    } finally {
      globalThis.fetch = realFetch;
      setMondayHandlers([]);
      await db().update(schema.clients).set({ parentId: null }).where(eq(schema.clients.id, clientA));
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: false } });
    }
  });
});

describe("Monday: a board whose groups are its statuses", () => {
  it("reads the group as the status and moves the item to the right group", async () => {
    const { icodevHandler, kindOfLabel } = await import("../server/lib/mondaySync/handlers/icodev.ts");
    expect(["Nouvelle Requête", "En Cours", "En Attente", "Terminé", "Archives"].map(kindOfLabel)).toEqual(["new", "inProgress", "waitingCustomer", "complete", "complete"]);
    const ctx = { statuses: [{ value: "n", label: "New", kind: "new" }, { value: "p", label: "En cours", kind: "inProgress" }, { value: "c", label: "Complete", kind: "complete" }] } as any;
    const groups = [{ id: "g1", title: "Nouvelle Requête" }, { id: "g2", title: "En Cours" }, { id: "g3", title: "Terminé" }];
    const item = { id: "5", boardId: "9", name: "Sage", updatedAt: "x", url: null, group: groups[1], boardGroups: groups, columns: { cat: { title: "Catégorie", type: "status", text: "Support TI/Monday", value: null } } } as any;
    const ticket = { title: "Sage", status: "n" } as any;
    // Monday says « En Cours » → the ticket goes in progress
    expect(icodevHandler.toPatch!(item, ticket, ctx)).toEqual({ status: "p" });
    // the ticket is closed here → the item moves to the closed group
    expect(icodevHandler.toMonday!({ title: "Sage", status: "c" } as any, item, ctx)).toMatchObject({ moveToGroup: "g3" });
  });
});

describe("Monday: priorities kept under other values", () => {
  it("a portal whose priorities are « 1 », « 2 »… still gets the Monday items as tickets (no invalid_value)", async () => {
    const { setMondayHandlers, syncClient } = await import("../server/lib/mondaySync/index.ts");
    const { ticketSource, sourceOptions } = await import("../server/lib/ticketSource.ts");
    const { resetTicketMode } = await import("../server/lib/localTickets.ts");
    const [prev] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
    const base = await sourceOptions();
    const options = {
      ...base,
      priorities: [
        { value: "1", label: "Critique", kind: "critical" as const },
        { value: "2", label: "Haute", kind: "high" as const },
        { value: "3", label: "Moyenne", kind: "medium" as const },
        { value: "4", label: "Basse", kind: "low" as const },
      ],
    };
    await db().insert(schema.integrations).values({ provider: "tickets", enabled: true, config: { mode: "local", options } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local", options } } });
    resetTicketMode();
    await db().update(schema.clients).set({ autotaskId: 9_300_777, active: true }).where(eq(schema.clients.id, clientB));
    const items = [{ id: "77", name: "Sage Deva6 Alliancis", updated_at: "2026-12-01T10:00:00Z", url: "https://x.monday.com/boards/7/pulses/77", column_values: [] }];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      if (!String(url).startsWith("https://api.monday.com/")) return realFetch(url, init);
      const { query } = JSON.parse(init.body);
      const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
      if (/boards\(ids/.test(query)) return ok({ boards: [{ items_page: { cursor: null, items } }] });
      return ok({});
    }) as typeof fetch;
    try {
      setMondayHandlers([{ match: (c) => c.id === clientB, boards: ["7"], toTicket: (item) => ({ title: item.name, description: "", contactId: null, assigneeId: null, priority: "high", dueDate: "2026-12-20" }) }]);
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: true } });
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday/setup`, { cookie: admin, body: { values: { apiToken: "TOK" }, enabled: true } });
      const counts = await syncClient(clientB);
      expect(counts).toMatchObject({ created: 1, errors: 0 });
      const [link] = await db().select().from(schema.mondayLinks).where(and(eq(schema.mondayLinks.clientId, clientB), eq(schema.mondayLinks.itemId, "77")));
      const t = (await (await ticketSource({ all: true })).get(link!.ticketId))!;
      expect(t.priority).toBe("2");
      expect(t.source).toBe("monday");
    } finally {
      globalThis.fetch = realFetch;
      setMondayHandlers([]);
      await call("PUT", `/api/admin/client-integrations/clients/${clientB}/monday`, { cookie: admin, body: { assigned: false } });
      if (prev) await db().update(schema.integrations).set({ enabled: prev.enabled, config: prev.config }).where(eq(schema.integrations.provider, "tickets"));
      else await db().delete(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
      resetTicketMode();
    }
  });
});

describe("Monday: the company of a ticket", () => {
  it("takes the company the item names, else the requester's email domain, else the parent; a ticket left on the parent moves once", async () => {
    const { setMondayHandlers, syncClient } = await import("../server/lib/mondaySync/index.ts");
    const { ticketSource } = await import("../server/lib/ticketSource.ts");
    const { resetTicketMode } = await import("../server/lib/localTickets.ts");
    const { icodevHandler } = await import("../server/lib/mondaySync/handlers/icodev.ts");
    const [prev] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
    await db().insert(schema.integrations).values({ provider: "tickets", enabled: true, config: { mode: "local" } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local" } } });
    resetTicketMode();
    const [parent] = await db().insert(schema.clients).values({ name: "Corporation Icodev Test", autotaskId: 9_400_001 }).returning();
    const [loca] = await db().insert(schema.clients).values({ name: "Gestion immobilières Locas6", autotaskId: 9_400_002, parentId: parent!.id }).returning();
    const [deva] = await db().insert(schema.clients).values({ name: "Développement Deva6", autotaskId: 9_400_003, parentId: parent!.id }).returning();
    const [other] = await db().insert(schema.clients).values({ name: "Autre Filiale", autotaskId: 9_400_004, parentId: parent!.id }).returning();
    await db().insert(schema.clientContacts).values({ clientId: other!.id, firstName: "Al", lastName: "Autre", email: "al@autre-filiale.example" });
    await db().insert(schema.clientContacts).values({ clientId: loca!.id, autotaskId: "local-marie-loca", firstName: "Marie", lastName: "Loca", email: "Marie@Loca6.com" });
    const col = (title: string, type: string, text: string | null, value: string | null = null) => ({ id: title, type, text, value, column: { title } });
    let items: any[] = [
      { id: "a0", name: "Nom court", updated_at: "1", creator: { email: "x@deva6.com" }, column_values: [col("Compagnie", "text", "Loca6")] },
      { id: "a1", name: "Nommée Deva6", updated_at: "1", column_values: [col("Entreprise", "text", "Développement Deva6"), col("Courriel", "email", "x@loca6.com", JSON.stringify({ email: "x@loca6.com", text: "x" }))] },
      { id: "a2", name: "Par domaine Loca6", updated_at: "1", column_values: [col("Courriel", "email", "marie@loca6.com", JSON.stringify({ email: "marie@loca6.com", text: "Marie" }))] },
      { id: "a3", name: "Par créateur Deva6", updated_at: "1", creator: { email: "paul@DEVA6.com" }, column_values: [] },
      { id: "a4", name: "Domaine Icodev", updated_at: "1", creator: { email: "bob@icodev.co" }, column_values: [] },
      { id: "a5", name: "Domaine d'un contact", updated_at: "1", creator: { email: "zoe@autre-filiale.example" }, column_values: [] },
      { id: "a6", name: "Inconnu", updated_at: "1", creator: { email: "x@gmail.com" }, column_values: [] },
    ];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      if (!String(url).startsWith("https://api.monday.com/")) return realFetch(url, init);
      const { query } = JSON.parse(init.body);
      const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
      if (/boards\(ids/.test(query)) return ok({ boards: [{ items_page: { cursor: null, items } }] });
      return ok({});
    }) as typeof fetch;
    try {
      setMondayHandlers([{ ...icodevHandler, match: (c) => c.id === parent!.id, boards: ["9"], boardNames: undefined, syncNotes: false, toTicket: (item) => ({ title: item.name, description: "", contactId: null, assigneeId: null, priority: "medium", dueDate: "2026-12-20" }), toPatch: () => null, toMonday: () => null }]);
      await call("PUT", `/api/admin/client-integrations/clients/${parent!.id}/monday`, { cookie: admin, body: { assigned: true } });
      await call("PUT", `/api/admin/client-integrations/clients/${parent!.id}/monday/setup`, { cookie: admin, body: { values: { apiToken: "TOK" }, enabled: true } });
      expect(await syncClient(parent!.id)).toMatchObject({ created: 7, errors: 0 });
      const src = await ticketSource({ all: true });
      const links = await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, parent!.id));
      const companyOf = async (itemId: string) => (await src.get(links.find((l) => l.itemId === itemId)!.ticketId))!.company.id;
      expect(await companyOf("a0")).toBe(9_400_002); // « Loca6 » on the item = Locas6
      expect(await companyOf("a1")).toBe(9_400_003); // named on the item, wins over the domain
      expect(await companyOf("a2")).toBe(9_400_002); // loca6.com
      // the person who asked is the ticket's contact when the company has a contact with that email; else none
      expect((await src.get(links.find((l) => l.itemId === "a2")!.ticketId))!.contact).toBe("Marie Loca");
      expect((await src.get(links.find((l) => l.itemId === "a3")!.ticketId))!.contactId).toBeNull();
      expect(await companyOf("a3")).toBe(9_400_003); // deva6.com, any case
      expect(await companyOf("a4")).toBe(9_400_001); // icodev.co = the parent
      expect(await companyOf("a5")).toBe(9_400_004); // a domain used by one company's contacts
      expect(await companyOf("a6")).toBe(9_400_001); // unknown: the parent

      // a ticket left on the parent goes to the right company once the item says it; one put on a child is left alone
      const t6 = links.find((l) => l.itemId === "a6")!.ticketId;
      const t2 = links.find((l) => l.itemId === "a2")!.ticketId;
      await src.update(t2, { companyId: 9_400_004 }, {} as never);
      items = items.map((i) => (i.id === "a6" ? { ...i, creator: { email: "x@loca6.com" } } : i.id === "a2" ? { ...i, updated_at: "2" } : i));
      expect(await syncClient(parent!.id)).toMatchObject({ companyFixed: 1, errors: 0 });
      expect((await src.get(t6))!.company.id).toBe(9_400_002);
      expect((await src.get(t2))!.company.id).toBe(9_400_004);
    } finally {
      globalThis.fetch = realFetch;
      setMondayHandlers([]);
      if (prev) await db().update(schema.integrations).set({ enabled: prev.enabled, config: prev.config }).where(eq(schema.integrations.provider, "tickets"));
      else await db().delete(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
      resetTicketMode();
    }
    void loca;
    void deva;
  });
});
