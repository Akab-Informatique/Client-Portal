import crypto from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.REQUIRE_MFA = "true";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { and, eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { devOutbox } = await import("../server/lib/mail.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

/** Minimal browser: keeps the session cookie, sends JSON + same-origin headers (as in api.test.ts). */
class Agent {
  cookie = "";
  async req(method: string, path: string, body?: unknown) {
    const res = await app.request(path, {
      method,
      headers: {
        host: "localhost",
        origin: "http://localhost",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const set of res.headers.getSetCookie()) {
      const m = set.match(/^akab_session=([^;]*)/);
      if (m) this.cookie = m[1] ? `akab_session=${m[1]}` : "";
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b: unknown = {}) => this.req("POST", p, b);
  patch = (p: string, b: unknown) => this.req("PATCH", p, b);
  del = (p: string) => this.req("DELETE", p);
}

const secrets = new Map<string, string>();
let stepOffset = 0;
function code(secret: string, offsetSteps = 0) {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  return totp.generate({ timestamp: Date.now() + offsetSteps * 30_000 });
}

async function signIn(email: string): Promise<Agent> {
  const a = new Agent();
  resetRateLimit("login:ip:unknown");
  const r = await a.post("/api/auth/login", { email, password: PASSWORD });
  expect(r.status).toBe(200);
  if (r.json.stage === "mfa-setup") {
    const s = await a.post("/api/auth/mfa/setup");
    expect(s.status).toBe(200);
    secrets.set(email, s.json.secret);
  }
  stepOffset = stepOffset === 0 ? -1 : stepOffset === -1 ? 1 : 0;
  await db().update(schema.users).set({ mfaLastStep: null }).where(eq(schema.users.email, email));
  const v = await a.post("/api/auth/mfa/verify", { code: code(secrets.get(email)!, stepOffset) });
  expect(v.status).toBe(200);
  return a;
}


beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
});

beforeEach(() => {
  for (const k of ["register", "token", "revoke"]) resetRateLimit(`oauth:${k}:unknown`);
});

const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const b64 = (b: Buffer) => b.toString("base64url");
const pkce = () => {
  const verifier = b64(crypto.randomBytes(32));
  return { verifier, challenge: b64(crypto.createHash("sha256").update(verifier).digest()) };
};

async function raw(method: string, path: string, opts: { body?: unknown; form?: Record<string, string>; headers?: Record<string, string> } = {}) {
  const res = await app.request(path, {
    method,
    headers: { host: "localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.form ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(opts.headers ?? {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : opts.form ? new URLSearchParams(opts.form).toString() : undefined,
    redirect: "manual",
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

async function register(redirect_uris = [REDIRECT], name = "Claude") {
  return raw("POST", "/oauth/register", { body: { client_name: name, redirect_uris, token_endpoint_auth_method: "none" } });
}

/** authorize → consent page API → the code (as the app would receive it) */
async function authorize(user: Agent, clientId: string, challenge: string, o: { write?: boolean; rights?: string[]; approve?: boolean; state?: string } = {}) {
  const q = { response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: o.state ?? "st1", scope: "mcp:read", resource: "http://localhost/api/mcp" };
  const ctx = await user.get(`/api/oauth/context?${new URLSearchParams(q)}`);
  const rights: string[] = o.rights ?? ctx.json?.rights ?? [];
  const r = await user.post("/api/oauth/consent", { ...q, approve: o.approve ?? true, write: o.write ?? false, rights });
  return { ctx, r, code: r.status === 200 ? (new URL(r.json.redirect).searchParams.get("code") ?? "") : "" };
}

const token = (clientId: string, code: string, verifier: string) => raw("POST", "/oauth/token", { form: { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: verifier } });
const refresh = (clientId: string, refresh_token: string) => raw("POST", "/oauth/token", { form: { grant_type: "refresh_token", client_id: clientId, refresh_token } });
async function mcp(tok: string, msg: unknown) {
  return raw("POST", "/api/mcp", { body: msg, headers: { authorization: `Bearer ${tok}`, accept: "application/json" } });
}
const toolNames = async (tok: string) => ((await mcp(tok, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);

/** A full connection: register, authorize, exchange */
async function connect(user: Agent, o: { write?: boolean; rights?: string[] } = {}) {
  const c = (await register()).json.client_id as string;
  const { verifier, challenge } = pkce();
  const { code } = await authorize(user, c, challenge, o);
  const t = await token(c, code, verifier);
  return { clientId: c, tokens: t.json, status: t.status };
}

describe("OAuth for the MCP connector", () => {
  it("publishes the discovery documents and points a 401 at them", async () => {
    const pr = await raw("GET", "/.well-known/oauth-protected-resource/api/mcp");
    expect(pr.status).toBe(200);
    expect(pr.json.resource).toBe("http://localhost/api/mcp");
    expect(pr.json.authorization_servers).toEqual(["http://localhost"]);
    expect(pr.headers.get("access-control-allow-origin")).toBe("*");
    expect((await raw("GET", "/.well-known/oauth-protected-resource")).json.resource).toBe("http://localhost/api/mcp");
    const as = await raw("GET", "/.well-known/oauth-authorization-server");
    expect(as.json).toMatchObject({ issuer: "http://localhost", authorization_endpoint: "http://localhost/oauth/authorize", token_endpoint: "http://localhost/oauth/token", registration_endpoint: "http://localhost/oauth/register", revocation_endpoint: "http://localhost/oauth/revoke", code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
    const noAuth = await mcp("", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(noAuth.status).toBe(401);
    // (an empty bearer is no key at all)
    const bare = await raw("POST", "/api/mcp", { body: { jsonrpc: "2.0", id: 1, method: "ping" } });
    expect(bare.status).toBe(401);
    expect(bare.headers.get("www-authenticate")).toContain('resource_metadata="http://localhost/.well-known/oauth-protected-resource/api/mcp"');
    const badTok = await mcp("akab_oat_nope", { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(badTok.status).toBe(401);
    expect(badTok.headers.get("www-authenticate")).toContain("resource_metadata");
    expect(badTok.json.error).toBe("invalid_api_key");
    expect((await raw("OPTIONS", "/oauth/token")).status).toBe(204);
  });

  it("registers public clients with allowed redirect addresses only", async () => {
    const ok = await register([REDIRECT, "https://claude.com/api/mcp/auth_callback", "http://localhost:53123/callback", "http://127.0.0.1:9/x"], "Claude <script>alert(1)</script>");
    expect(ok.status).toBe(201);
    expect(ok.json.client_id).toMatch(/^akab_oc_/);
    expect(ok.json.client_name).not.toContain("<");
    expect(ok.json.token_endpoint_auth_method).toBe("none");
    for (const bad of [["https://evil.example/cb"], ["http://claude.ai/api/mcp/auth_callback"], ["http://evil.example:80/cb"], ["https://claude.ai/other"], [], ["http://localhost/cb#frag"], Array.from({ length: 11 }, (_, i) => `http://localhost:${3000 + i}/cb`)]) {
      const r = await register(bad as string[]);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.json.error).toBe("invalid_redirect_uri");
    }
    expect((await raw("POST", "/oauth/register", { body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: "client_secret_basic" } })).json.error).toBe("invalid_client_metadata");
    // 10 an hour per address
    resetRateLimit("oauth:register:unknown");
    for (let i = 0; i < 10; i++) expect((await register()).status).toBe(201);
    expect((await register()).status).toBe(429);
  });

  it("authorize: a bad client or redirect shows an error page, a good one goes to the consent page", async () => {
    const c = (await register()).json.client_id as string;
    const { challenge } = pkce();
    const q = (o: Record<string, string>) => new URLSearchParams({ response_type: "code", client_id: c, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "s", ...o }).toString();
    const good = await raw("GET", `/oauth/authorize?${q({})}`);
    expect(good.status).toBe(302);
    expect(good.headers.get("location")).toMatch(/^\/oauth\/consent\?/);
    const unknown = await raw("GET", `/oauth/authorize?${q({ client_id: "nope" })}`);
    expect(unknown.status).toBe(400);
    expect(unknown.headers.get("location")).toBeNull();
    const badRedirect = await raw("GET", `/oauth/authorize?${q({ redirect_uri: "https://claude.ai/api/mcp/auth_callback/x" })}`);
    expect(badRedirect.status).toBe(400);
    expect(badRedirect.headers.get("location")).toBeNull();
    // a trusted redirect with a bad request goes back to the app with the error
    const noPkce = await raw("GET", `/oauth/authorize?${q({ code_challenge_method: "plain" })}`);
    expect(noPkce.status).toBe(302);
    expect(noPkce.headers.get("location")).toContain("error=invalid_request");
    const wrongRes = await raw("GET", `/oauth/authorize?${q({ resource: "https://other.example/api/mcp" })}`);
    expect(wrongRes.headers.get("location")).toContain("error=invalid_target");
  });

  it("the whole flow: consent, code, PKCE, and a token that acts like a key", async () => {
    const tech = await signIn("tech@akab.local");
    const techId = (await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local")))[0].id;
    // read only: the consent page offers the person's own rights, never an admin one
    const c = (await register()).json.client_id as string;
    const { verifier, challenge } = pkce();
    const a = await authorize(tech, c, challenge);
    expect(a.ctx.status).toBe(200);
    expect(a.ctx.json.client.name).toBe("Claude");
    expect(a.ctx.json.client.redirectHost).toBe("claude.ai");
    expect(a.ctx.json.rights).toContain("tickets.view");
    expect(a.ctx.json.rights.some((r: string) => /^(admin|hr)\./.test(r))).toBe(false);
    const redirect = new URL(a.r.json.redirect);
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
    expect(redirect.searchParams.get("state")).toBe("st1");
    // a wrong verifier burns the code
    const wrong = await token(c, a.code, b64(crypto.randomBytes(32)));
    expect(wrong.status).toBe(400);
    expect(wrong.json.error).toBe("invalid_grant");
    expect((await token(c, a.code, verifier)).json.error).toBe("invalid_grant");
    // a good exchange
    const a2 = await authorize(tech, c, challenge);
    const t = await token(c, a2.code, verifier);
    expect(t.status).toBe(200);
    expect(t.json.token_type).toBe("Bearer");
    expect(t.json.expires_in).toBe(3600);
    expect(t.json.access_token).toMatch(/^akab_oat_/);
    expect(t.json.refresh_token).toMatch(/^akab_ort_/);
    expect(t.headers.get("cache-control")).toBe("no-store");
    // the same code twice: refused
    expect((await token(c, a2.code, verifier)).json.error).toBe("invalid_grant");
    // read only: only read tools; and it is a key row of that person, named after the app
    const names = await toolNames(t.json.access_token);
    expect(names).toContain("search_tickets");
    expect(names).not.toContain("create_ticket");
    const [grant] = await db().select().from(schema.apiKeys).where(eq(schema.apiKeys.oauthClientId, c));
    expect(grant.userId).toBe(techId);
    expect(grant.name).toBe("Claude (OAuth)");
    expect(grant.write).toBe(false);
    // an ordinary route with the token: same rules as a key (read ok, write refused, blocked areas refused)
    const bearer = { authorization: `Bearer ${t.json.access_token}` };
    expect((await raw("GET", "/api/tickets?view=all", { headers: bearer })).status).toBe(200);
    expect((await raw("POST", "/api/tickets", { body: {}, headers: bearer })).json.error).toBe("api_key_read_only");
    expect((await raw("GET", "/api/admin/users", { headers: bearer })).json.error).toBe("api_key_forbidden_path");
    expect((await raw("POST", "/api/oauth/consent", { body: {}, headers: bearer })).status).toBe(403);
    // the audit trail carries the grant's name
    expect((await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "oauth.authorized"))).length).toBeGreaterThan(0);

    // read and write: write tools appear
    const w = await connect(tech, { write: true, rights: ["tickets.view", "tickets.edit", "crm.view"] });
    const wn = await toolNames(w.tokens.access_token);
    expect(wn).toContain("create_ticket");
    expect(wn).not.toContain("list_invoices");
    // a refused consent comes back as access_denied
    const denied = await authorize(tech, c, challenge, { approve: false });
    expect(new URL(denied.r.json.redirect).searchParams.get("error")).toBe("access_denied");
  });

  it("rights never exceed the person's own, and a client user cannot consent", async () => {
    const tech = await signIn("tech@akab.local");
    const c = (await register()).json.client_id as string;
    const { challenge } = pkce();
    const over = await authorize(tech, c, challenge, { rights: ["tickets.view", "admin.integrations"] });
    expect(over.r.status).toBe(400);
    expect(over.r.json.error).toBe("right_not_allowed");
    expect((await authorize(tech, c, challenge, { rights: [] })).r.json.error).toBe("no_rights");
    // a right the technician lacks (accounting) cannot be given even though a key may carry it
    const noAcc = await authorize(tech, c, challenge, { rights: ["accounting.manage"] });
    expect(noAcc.r.status).toBe(400);
    const client = await signIn("responsable1@client.example");
    const q = new URLSearchParams({ response_type: "code", client_id: c, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256" });
    expect((await client.get(`/api/oauth/context?${q}`)).status).toBe(403);
    expect((await client.post("/api/oauth/consent", { ...Object.fromEntries(q), approve: true, rights: ["tickets.view"] })).status).toBe(403);
    // not signed in at all
    expect((await new Agent().get(`/api/oauth/context?${q}`)).status).toBe(401);
  });

  it("a code that expired is refused, and a token's own expiry ends it", async () => {
    const tech = await signIn("tech@akab.local");
    const c = (await register()).json.client_id as string;
    const { verifier, challenge } = pkce();
    const a = await authorize(tech, c, challenge);
    await db().update(schema.oauthCodes).set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await token(c, a.code, verifier)).json.error).toBe("invalid_grant");
    const ok = await connect(tech);
    expect((await mcp(ok.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
    await db().update(schema.oauthTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.oauthTokens.kind, "access"));
    expect((await mcp(ok.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    // a refresh token is not an access token
    expect((await mcp(ok.tokens.refresh_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    // another client cannot use this client's code
    const other = (await register()).json.client_id as string;
    const a3 = await authorize(tech, c, challenge);
    expect((await token(other, a3.code, verifier)).json.error).toBe("invalid_grant");
    expect((await raw("POST", "/oauth/token", { form: { grant_type: "password", client_id: c } })).json.error).toBe("unsupported_grant_type");
  });

  it("refresh tokens rotate, and an old one used again kills the grant", async () => {
    const tech = await signIn("tech@akab.local");
    const g = await connect(tech);
    const r1 = await refresh(g.clientId, g.tokens.refresh_token);
    expect(r1.status).toBe(200);
    expect(r1.json.refresh_token).not.toBe(g.tokens.refresh_token);
    expect((await mcp(r1.json.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
    // the first refresh token again: reuse, the whole grant is revoked
    const reuse = await refresh(g.clientId, g.tokens.refresh_token);
    expect(reuse.status).toBe(400);
    expect(reuse.json.error).toBe("invalid_grant");
    expect((await mcp(r1.json.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect((await refresh(g.clientId, r1.json.refresh_token)).json.error).toBe("invalid_grant");
    // another client cannot refresh someone else's token
    const g2 = await connect(tech);
    const other = (await register()).json.client_id as string;
    expect((await refresh(other, g2.tokens.refresh_token)).json.error).toBe("invalid_grant");
  });

  it("revoking the grant (endpoint, profile, admin list) and changing the password kill the tokens", async () => {
    const tech = await signIn("tech@akab.local");
    const admin = await signIn("admin@akab.local");
    // RFC 7009 endpoint
    const a = await connect(tech);
    expect((await raw("POST", "/oauth/revoke", { form: { token: a.tokens.refresh_token } })).status).toBe(200);
    expect((await mcp(a.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect((await raw("POST", "/oauth/revoke", { form: { token: "garbage" } })).status).toBe(200);
    // the person's own list in the profile
    const b = await connect(tech);
    const mine = (await tech.get("/api/me/oauth-grants")).json as any[];
    const [bRow] = await db().select().from(schema.apiKeys).where(eq(schema.apiKeys.oauthClientId, b.clientId));
    const own = mine.find((g) => g.id === bRow.id);
    expect(own.name).toBe("Claude (OAuth)");
    // someone else's grant is not theirs to revoke
    expect((await admin.del(`/api/me/oauth-grants/${bRow.id}`)).status).toBe(404);
    expect((await tech.del(`/api/me/oauth-grants/${bRow.id}`)).status).toBe(200);
    expect((await mcp(b.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect(((await tech.get("/api/me/oauth-grants")).json as any[]).some((g) => g.id === bRow.id)).toBe(false);
    // an administrator sees grants in the keys list and can revoke them
    const c = await connect(tech);
    const list = (await admin.get("/api/admin/api-keys")).json as any[];
    const row = list.find((k) => k.oauth && !k.revokedAt);
    expect(row).toBeTruthy();
    expect((await admin.del(`/api/admin/api-keys/${row.id}`)).status).toBe(200);
    expect((await mcp(c.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    // a password change ends every grant
    const d = await connect(tech);
    expect((await mcp(d.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
    const pw = await tech.post("/api/auth/password", { current: PASSWORD, next: "another-long-password-1" });
    expect(pw.status).toBe(200);
    expect((await mcp(d.tokens.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect((await refresh(d.clientId, d.tokens.refresh_token)).json.error).toBe("invalid_grant");
  });
});
