import crypto from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq, like } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { makeCertificate, inspectCertificate, validIdentity } = await import("../server/lib/exoQuarantine.ts");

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

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const TENANT = "11111111-2222-3333-4444-555555555555";
const ID1 = "aaaaaaaa-0000-0000-0000-000000000001\\bbbbbbbb-0000-0000-0000-000000000001";
const ID2 = "aaaaaaaa-0000-0000-0000-000000000002\\bbbbbbbb-0000-0000-0000-000000000002";

describe("Microsoft 365 quarantine from the INKY page", () => {
  it("makes a real certificate, signs in with it, lists, releases and deletes, and logs every action", async () => {
    const made = makeCertificate();
    expect(inspectCertificate(made.certPem, made.keyPem).thumbprint).toMatch(/^[0-9A-F]{40}$/);
    expect(() => inspectCertificate(made.certPem, makeCertificate().keyPem)).toThrow();
    expect(validIdentity(ID1)).toBe(true);
    expect(validIdentity("../../x")).toBe(false);

    let tokenMode: "ok" | "consent" = "ok";
    let invokeMode: "ok" | "forbidden" = "ok";
    const invoked: { tenant: string; cmdlet: string; params: any; anchor: string | null }[] = [];
    const assertions: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init: RequestInit = {}) => {
        const u = String(url);
        if (u.includes("/v1/me")) return json({ team_id: "$akab-msp", scope_type: "org", key_type: "custom", permissions: {}, status: "active" });
        if (u.includes("/v1/teams")) return json({ teams: [{ team_id: "$akab-msp", kind: "org", parent_team_id: null, team_label: "AKAB MSP", disabled: false, domains: [] }, { team_id: "akab", kind: "team", parent_team_id: "$akab-msp", team_label: "akab", disabled: false, domains: ["akab.ca"] }], pagination: { next_cursor: null, limit: 100 } });
        if (u.includes("/.well-known/openid-configuration")) return json({ issuer: `https://login.microsoftonline.com/${TENANT}/v2.0` });
        if (u.includes("/oauth2/v2.0/token")) {
          if (tokenMode === "consent") return json({ error: "unauthorized_client", error_description: "AADSTS700016: Application not found in the directory." }, 400);
          const form = new URLSearchParams(String(init.body));
          assertions.push(form.get("client_assertion") ?? "");
          expect(form.get("scope")).toBe("https://outlook.office365.com/.default");
          expect(form.get("grant_type")).toBe("client_credentials");
          return json({ access_token: "exo-token", expires_in: 3600 });
        }
        if (u.includes("/adminapi/beta/") && u.endsWith("/InvokeCommand")) {
          const b = JSON.parse(String(init.body)).CmdletInput;
          invoked.push({ tenant: u.split("/adminapi/beta/")[1]!.split("/")[0]!, cmdlet: b.CmdletName, params: b.Parameters, anchor: (init.headers as Record<string, string>)["x-anchormailbox"] ?? null });
          expect((init.headers as Record<string, string>).authorization).toBe("Bearer exo-token");
          if (invokeMode === "forbidden") return json({ error: { code: "Forbidden", message: "The role assigned to application isn't supported in this scenario" } }, 403);
          if (b.CmdletName === "Get-QuarantineMessage")
            return json({ value: ([{ Identity: ID1, MessageId: "<a>", SenderAddress: "X@Bad.example", RecipientAddress: ["u@akab.ca"], Subject: "Facture", Size: 1200, ReceivedTime: "2026-12-04T10:00:00Z", Expires: "2027-01-03T10:00:00Z", Type: "Phish", PolicyName: "DefaultFullAccessPolicy", ReleaseStatus: "NOTRELEASED", Direction: "Inbound" }, { Identity: ID2, MessageId: "<b>", SenderAddress: "n@news.example", RecipientAddress: ["u@akab.ca", "v@akab.ca"], Subject: "Promo", Size: 50, ReceivedTime: "2026-12-05T10:00:00Z", Type: "Bulk", ReleaseStatus: "REQUESTED" }, { Identity: "garbage", Subject: "no" }] as any[]).filter((r) => !b.Parameters.Identity || r.Identity === b.Parameters.Identity) });
          if (b.CmdletName === "Release-QuarantineMessage" && b.Parameters.Identity === ID2) return json({ error: { code: "x", message: "Message already released" } }, 400);
          return json({ value: [] });
        }
        return json({}, 404);
      }),
    );
    try {
      // who may set it up
      expect((await call("GET", "/api/admin/inky-ms", { cookie: tech })).status).toBe(403);
      expect((await call("POST", "/api/admin/inky-ms/certificate", { cookie: client, body: {} })).status).toBe(403);
      expect((await call("GET", `/api/inky/ms/akab/status`, { cookie: client })).status).toBe(403);
      expect((await call("GET", `/api/inky/ms/akab/messages`, { cookie: tech })).status).toBe(409);

      // the certificate is made here, only its public part comes back
      const cert = await call("POST", "/api/admin/inky-ms/certificate", { cookie: admin, body: {} });
      expect(cert.status).toBe(200);
      expect(cert.json).toMatchObject({ hasKey: true, enabled: false });
      expect(cert.json.thumbprint).toMatch(/^[0-9A-F]{40}$/);
      expect(cert.text).not.toContain("PRIVATE KEY");
      expect(new crypto.X509Certificate(cert.json.certPem).subject).toContain("AKAB Quarantine");
      const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "inky.quarantine"));
      expect(row.secret).toBeTruthy();
      expect(row.secret).not.toContain("PRIVATE KEY");
      expect(JSON.stringify(row.config)).not.toContain("PRIVATE KEY");

      // the app, then INKY, then the tenant of a team
      expect((await call("PUT", "/api/admin/inky-ms", { cookie: admin, body: { enabled: true, clientId: "not-a-guid" } })).status).toBe(400);
      const app1 = await call("PUT", "/api/admin/inky-ms", { cookie: admin, body: { enabled: true, clientId: "99999999-8888-7777-6666-555555555555" } });
      expect(app1.json).toMatchObject({ enabled: true, ready: true });
      expect((await call("PUT", "/api/admin/inky-ms/tenants/akab", { cookie: admin, body: { tenant: TENANT } })).status).toBe(409); // INKY is not connected yet
      expect((await call("PUT", "/api/admin/inky", { cookie: admin, body: { enabled: true, region: "us", apiKey: "inky_ext_SECRET1" } })).status).toBe(200);
      expect((await call("PUT", "/api/admin/inky-ms/tenants/akab", { cookie: admin, body: { tenant: "../etc" } })).status).toBe(400);
      expect((await call("PUT", "/api/admin/inky-ms/tenants/nope", { cookie: admin, body: { tenant: TENANT } })).status).toBe(404);
      const linked = await call("PUT", "/api/admin/inky-ms/tenants/akab", { cookie: admin, body: { tenant: "akab.onmicrosoft.com" } });
      expect(linked.json.tenants[0]).toMatchObject({ teamId: "akab", tenantId: "akab.onmicrosoft.com", label: "akab" });

      // the test signs in with the certificate (a JWT whose signature the certificate checks) and reads the quarantine
      const t1 = await call("POST", "/api/admin/inky-ms/tenants/akab/test", { cookie: admin, body: {} });
      expect(t1.json).toMatchObject({ ok: true });
      const [h, p, s] = assertions[0]!.split(".");
      const header = JSON.parse(Buffer.from(h!, "base64url").toString());
      const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
      const x509 = new crypto.X509Certificate(cert.json.certPem);
      expect(header).toMatchObject({ alg: "RS256", typ: "JWT", x5t: crypto.createHash("sha1").update(x509.raw).digest("base64url") });
      expect(claims).toMatchObject({ iss: "99999999-8888-7777-6666-555555555555", sub: "99999999-8888-7777-6666-555555555555", aud: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token` });
      expect(crypto.verify("sha256", Buffer.from(`${h}.${p}`), x509.publicKey, Buffer.from(s!, "base64url"))).toBe(true);
      expect(invoked[0]).toMatchObject({ tenant: TENANT, cmdlet: "Get-QuarantineMessage", anchor: `APP:SystemMailbox{bb558c35-97f1-4cb9-8ff7-d53741dc928c}@${TENANT}` });

      // what a technician sees
      expect((await call("GET", "/api/inky/ms/akab/status", { cookie: tech })).json).toMatchObject({ ready: true, linked: true, label: "akab" });
      expect((await call("GET", "/api/inky/ms/other/status", { cookie: tech })).json).toMatchObject({ linked: false });
      expect((await call("GET", "/api/inky/ms/other/messages", { cookie: tech })).status).toBe(409);
      expect((await call("GET", "/api/inky/ms/..%2Fx/messages", { cookie: tech })).status).toBe(400);
      expect((await call("GET", "/api/inky/ms/akab/messages?sender=nope", { cookie: tech })).status).toBe(400);
      const list = await call("GET", "/api/inky/ms/akab/messages?days=7&type=Phish", { cookie: tech });
      expect(list.status).toBe(200);
      expect(list.json.messages.map((m: any) => m.subject)).toEqual(["Promo", "Facture"]); // newest first, the unreadable identity dropped
      expect(list.json.messages[1]).toMatchObject({ sender: "x@bad.example", type: "Phish", requested: false, id: ID1 });
      expect(list.json.messages[0]).toMatchObject({ requested: true, recipients: ["u@akab.ca", "v@akab.ca"] });
      const get = invoked.filter((i) => i.cmdlet === "Get-QuarantineMessage").pop()!;
      expect(get.params).toMatchObject({ PageSize: 100, Page: 1, Type: "Phish" });

      // protected addresses: a technician neither sees nor releases them, an administrator does
      expect((await call("PUT", "/api/admin/inky-ms/protected", { cookie: tech, body: { addresses: ["v@akab.ca"] } })).status).toBe(403);
      expect((await call("PUT", "/api/admin/inky-ms/protected", { cookie: admin, body: { addresses: ["not-an-email"] } })).status).toBe(400);
      expect((await call("PUT", "/api/admin/inky-ms/protected", { cookie: admin, body: { addresses: ["V@akab.ca"] } })).json.protectedAddresses).toEqual(["v@akab.ca"]);
      const hiddenList = await call("GET", "/api/inky/ms/akab/messages?days=7", { cookie: tech });
      expect(hiddenList.json.messages.map((m: any) => m.subject)).toEqual(["Facture"]);
      expect(hiddenList.json.hidden).toBe(1);
      expect((await call("GET", "/api/inky/ms/akab/messages?days=7", { cookie: admin })).json).toMatchObject({ hidden: 0 });
      expect((await call("GET", "/api/inky/ms/akab/messages?days=7", { cookie: admin })).json.messages).toHaveLength(2);
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [ID2] } })).status).toBe(403);
      await call("PUT", "/api/admin/inky-ms/protected", { cookie: admin, body: { addresses: [] } });

      // release: a technician may, one refusal does not stop the others, each is logged
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: client, body: { ids: [ID1] } })).status).toBe(403);
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [] } })).status).toBe(400);
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: ["x\\y"] } })).status).toBe(400);
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [ID1], ticket: "abc" } })).status).toBe(400);
      const rel = await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [ID1, ID2], reportFalsePositive: true, ticket: "T20260101.0001" } });
      expect(rel.status).toBe(200);
      expect(rel.json).toMatchObject({ released: 1, failed: 1, noted: false });
      expect(rel.json.results).toEqual([{ id: ID1, ok: true }, { id: ID2, ok: false, error: "Message already released" }]);
      expect(invoked.filter((i) => i.cmdlet === "Release-QuarantineMessage").map((i) => i.params)).toEqual([
        { Identity: ID1, ReleaseToAll: true, ReportFalsePositive: true },
        { Identity: ID2, ReleaseToAll: true, ReportFalsePositive: true },
      ]);
      const logged = await db().select().from(schema.auditLog).where(like(schema.auditLog.action, "inky.quarantine_%"));
      expect(logged.map((l) => (l.details as any).message).sort()).toEqual([ID1, ID2].sort());
      expect(logged.every((l) => (l.details as any).client === "akab")).toBe(true);

      // delete is for administrators only
      expect((await call("POST", "/api/inky/ms/akab/delete", { cookie: tech, body: { ids: [ID1] } })).status).toBe(403);
      const del = await call("POST", "/api/inky/ms/akab/delete", { cookie: admin, body: { ids: [ID1] } });
      expect(del.json).toMatchObject({ deleted: 1, failed: 0 });
      expect(invoked.some((i) => i.cmdlet === "Delete-QuarantineMessage" && i.params.Identity === ID1)).toBe(true);
      expect((await call("POST", "/api/inky/ms/akab/delete", { cookie: admin, body: { ids: Array.from({ length: 51 }, () => ID1) } })).status).toBe(400);

      // AKAB's own tenant: technicians release for every client, not for AKAB (inky.releaseAkab, administrators only)
      const { saveO365Settings } = await import("../server/lib/o365.ts");
      const [adminRow] = await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local"));
      expect((await call("GET", "/api/inky/ms/akab/status", { cookie: tech })).json).toMatchObject({ akab: false, canAct: true });
      // a. the organisation's Microsoft 365 tenant is this client's tenant
      await saveO365Settings(adminRow.id, { tenantId: TENANT });
      expect((await call("GET", "/api/inky/ms/akab/status", { cookie: tech })).json).toMatchObject({ akab: true, canAct: false });
      expect((await call("GET", "/api/inky/ms/akab/status", { cookie: admin })).json).toMatchObject({ akab: true, canAct: true });
      const before = invoked.filter((i) => i.cmdlet === "Release-QuarantineMessage").length;
      const refused = await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [ID1] } });
      expect(refused.status).toBe(403);
      expect(refused.text).toContain("inky_akab_forbidden");
      expect(invoked.filter((i) => i.cmdlet === "Release-QuarantineMessage").length).toBe(before); // nothing reached Microsoft
      expect((await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "inky.quarantine_akab_refused"))).length).toBe(1);
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: admin, body: { ids: [ID1] } })).json).toMatchObject({ released: 1 });
      await saveO365Settings(adminRow.id, { tenantId: "" });
      expect((await call("GET", "/api/inky/ms/akab/status", { cookie: tech })).json).toMatchObject({ akab: false });
      // b. the INKY team picked as AKAB's own
      expect((await call("PUT", "/api/admin/inky", { cookie: admin, body: { enabled: true, region: "us", ownTeamId: "akab" } })).status).toBe(200);
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [ID1] } })).status).toBe(403);
      // the right given to the technician role: allowed again
      const [techRole] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "technician"));
      expect(techRole.permissions).toContain("inky.release");
      expect(techRole.permissions).not.toContain("inky.releaseAkab");
      await db().update(schema.roles).set({ permissions: [...techRole.permissions, "inky.releaseAkab"] }).where(eq(schema.roles.id, techRole.id));
      expect((await call("POST", "/api/inky/ms/akab/release", { cookie: tech, body: { ids: [ID1] } })).status).toBe(200);
      await db().update(schema.roles).set({ permissions: techRole.permissions }).where(eq(schema.roles.id, techRole.id));
      expect((await call("PUT", "/api/admin/inky", { cookie: admin, body: { enabled: true, region: "us", ownTeamId: null } })).status).toBe(200);

      // the reasons it fails are named: no consent yet, no role
      tokenMode = "consent";
      await call("POST", "/api/admin/inky-ms/certificate", { cookie: admin, body: {} }); // a new certificate also drops cached tokens
      expect((await call("POST", "/api/admin/inky-ms/tenants/akab/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: false, error: "exo_consent_needed", detail: "AADSTS700016" });
      tokenMode = "ok";
      invokeMode = "forbidden";
      expect((await call("POST", "/api/admin/inky-ms/tenants/akab/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: false, error: "exo_no_role" });
      const view = await call("GET", "/api/admin/inky-ms", { cookie: admin });
      expect(view.json.tenants[0].lastTest).toMatchObject({ ok: false, error: "exo_no_role" });
      expect(view.text).not.toContain("PRIVATE KEY");

      // a tenant belongs to one client, and can be unlinked
      expect((await call("DELETE", "/api/admin/inky-ms/tenants/akab", { cookie: admin })).json.tenants).toEqual([]);
      expect((await call("GET", "/api/inky/ms/akab/messages", { cookie: tech })).status).toBe(409);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Microsoft 365 quarantine in the client portal, for a client without INKY", () => {
  it("is linked by portal client, off until switched on, shows a person only their own mail, releases the safe, and turns the dangerous into a ticket", async () => {
    const { hashPassword } = await import("../server/lib/crypto.ts");
    const one = (await db().select().from(schema.users).where(eq(schema.users.email, "responsable1@client.example")))[0]!;
    const clientId = one.clientId!;
    const KEY = `client:${clientId}`;
    const ID3 = "aaaaaaaa-0000-0000-0000-000000000003\\bbbbbbbb-0000-0000-0000-000000000003";
    const mk = async (email: string, slug: string, permissions: string[]) => {
      const [role] = await db().insert(schema.roles).values({ name: slug, slug, audience: "client", clientId, permissions } as any).returning();
      await db().insert(schema.users).values({ email, name: slug, kind: "client", clientId, roleId: role!.id, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false } as any);
      return signIn(email);
    };
    const user = await mk("u1@qa.example", "qa-user", ["clientQuarantine.view", "clientQuarantine.release"]);
    const viewer = await mk("viewer@qa.example", "qa-view", ["clientQuarantine.view"]);
    const boss = await mk("boss@qa.example", "qa-boss", ["clientQuarantine.view", "clientQuarantine.all", "clientQuarantine.release"]);
    const items = [
      { Identity: ID1, SenderAddress: "x@bad.example", RecipientAddress: ["u1@qa.example"], Subject: "Facture", ReceivedTime: "2026-12-04T10:00:00Z", Type: "Phish", ReleaseStatus: "NOTRELEASED" },
      { Identity: ID2, SenderAddress: "n@news.example", RecipientAddress: ["u1@qa.example"], Subject: "Promo", ReceivedTime: "2026-12-05T10:00:00Z", Type: "Spam", ReleaseStatus: "NOTRELEASED" },
      { Identity: ID3, SenderAddress: "n@news.example", RecipientAddress: ["other@qa.example"], Subject: "Autre", ReceivedTime: "2026-12-05T11:00:00Z", Type: "Bulk", ReleaseStatus: "NOTRELEASED" },
    ];
    const released: any[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init: RequestInit = {}) => {
        const u = String(url);
        if (u.includes("/oauth2/v2.0/token")) return json({ access_token: "exo-token", expires_in: 3600 });
        if (u.includes("/InvokeCommand")) {
          const b = JSON.parse(String(init.body)).CmdletInput;
          if (b.CmdletName === "Get-QuarantineMessage") return json({ value: items.filter((r) => !b.Parameters.Identity || r.Identity === b.Parameters.Identity) });
          if (b.CmdletName === "Release-QuarantineMessage") released.push(b.Parameters);
          return json({ value: [] });
        }
        return json({}, 404);
      }),
    );
    try {
      // the link is by portal client (no INKY team); the certificate is made here
      expect((await call("POST", "/api/admin/inky-ms/certificate", { cookie: admin, body: {} })).status).toBe(200);
      await call("PUT", "/api/admin/inky-ms", { cookie: admin, body: { enabled: true, clientId: "99999999-8888-7777-6666-555555555555" } });
      expect((await call("PUT", "/api/admin/inky-ms/tenants/client:00000000-0000-0000-0000-000000000000", { cookie: admin, body: { tenant: TENANT } })).status).toBe(404);
      const linked = await call("PUT", `/api/admin/inky-ms/tenants/${KEY}`, { cookie: admin, body: { tenant: TENANT } });
      expect(linked.status).toBe(200);
      expect(linked.json.tenants.find((t: any) => t.teamId === KEY)).toMatchObject({ clientId, clientAccess: false, inky: false });
      expect((await call("GET", "/api/admin/inky-ms/clients", { cookie: admin })).json.some((c: any) => c.id === clientId)).toBe(true);
      expect((await call("GET", "/api/inky/ms/linked", { cookie: tech })).json.clients[0]).toMatchObject({ key: KEY });
      expect((await call("GET", `/api/inky/ms/${KEY}/messages?days=7`, { cookie: tech })).status).toBe(200);

      // off until AKAB switches it on, and only an administrator does
      expect((await call("GET", "/api/client-quarantine/status", { cookie: user })).status).toBe(404);
      expect((await call("PUT", `/api/admin/inky-ms/tenants/${KEY}/client`, { cookie: tech, body: { clientId, clientAccess: true } })).status).toBe(403);
      expect((await call("PUT", `/api/admin/inky-ms/tenants/${KEY}/client`, { cookie: admin, body: { clientId: "11111111-1111-1111-1111-111111111111", clientAccess: true } })).status).toBe(400);
      expect((await call("PUT", `/api/admin/inky-ms/tenants/${KEY}/client`, { cookie: admin, body: { clientId, clientAccess: true } })).status).toBe(200);

      // staff and people with no right stay out
      expect((await call("GET", "/api/client-quarantine/status", { cookie: tech })).status).toBe(403);
      expect((await call("GET", "/api/client-quarantine/status", { cookie: client })).status).toBe(200); // a client administrator holds every client right

      // a person sees their own mail; the company-wide right sees all
      const mine = await call("GET", "/api/client-quarantine/messages?days=7", { cookie: user });
      expect(mine.json.messages.map((m: any) => m.subject)).toEqual(["Promo", "Facture"]);
      expect(mine.json.messages[1]).toMatchObject({ danger: true, canRelease: false });
      expect(mine.json.messages[0]).toMatchObject({ danger: false, canRelease: true });
      expect(mine.json.all).toBe(false);
      expect((await call("GET", "/api/client-quarantine/messages?days=7", { cookie: boss })).json.messages).toHaveLength(3);
      expect((await call("GET", "/api/client-quarantine/messages?days=7", { cookie: viewer })).json.messages).toEqual([]); // nothing is addressed to them
      expect((await call("GET", "/api/client-quarantine/status", { cookie: viewer })).json).toMatchObject({ canRelease: false, all: false });

      // the right to release
      expect((await call("POST", "/api/client-quarantine/release", { cookie: viewer, body: { ids: [ID2] } })).status).toBe(403);
      const other = await call("POST", "/api/client-quarantine/release", { cookie: user, body: { ids: [ID3] } });
      expect(other.json).toMatchObject({ released: 0, refused: 1 });
      expect(released).toHaveLength(0);
      const spam = await call("POST", "/api/client-quarantine/release", { cookie: user, body: { ids: [ID2] } });
      expect(spam.json).toMatchObject({ released: 1, requested: 0 });
      expect(released[0]).toEqual({ Identity: ID2, User: "u1@qa.example" });
      const phish = await call("POST", "/api/client-quarantine/release", { cookie: user, body: { ids: [ID1] } });
      expect(released).toHaveLength(1); // phishing is never released from here
      expect(phish.json.released).toBe(0);
      expect(phish.json.results[0].status).toMatch(/requested|refused/);
      if (phish.json.results[0].status === "requested") expect(phish.json.ticket).toMatch(/^T/);
      await call("POST", "/api/client-quarantine/release", { cookie: boss, body: { ids: [ID3] } });
      expect(released[1]).toEqual({ Identity: ID3, ReleaseToAll: true });

      // protected addresses stay hidden from clients too
      await call("PUT", "/api/admin/inky-ms/protected", { cookie: admin, body: { addresses: ["u1@qa.example"] } });
      expect((await call("GET", "/api/client-quarantine/messages?days=7", { cookie: user })).json.messages).toEqual([]);
      await call("PUT", "/api/admin/inky-ms/protected", { cookie: admin, body: { addresses: [] } });

      // switching the client off closes the page at once
      await call("PUT", `/api/admin/inky-ms/tenants/${KEY}/client`, { cookie: admin, body: { clientId, clientAccess: false } });
      expect((await call("GET", "/api/client-quarantine/messages", { cookie: user })).status).toBe(404);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
