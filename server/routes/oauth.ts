import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, isFullySignedIn, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { clientIp, rateLimit } from "../lib/http.ts";
import { body, zUuid } from "../lib/validate.ts";
import { keyAllowed } from "../lib/apiKeys.ts";
import { AUTHZ_KEYS, baseUrl, exchangeCode, issueCode, OAuthError, pickAuthz, refreshTokens, registerClient, resourceMetadataUrl, resourceOf, revokeByToken, revokeGrantById, SCOPES, validateAuthz, type AuthzParams } from "../lib/oauth.ts";

/** Discovery documents, registration, authorization, token and revocation endpoints: public, outside /api (no session, no same-origin rule) */
const cors: MiddlewareHandler = async (c, next) => {
  if (c.req.method === "OPTIONS") {
    return c.body(null, 204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, authorization, mcp-protocol-version", "Access-Control-Max-Age": "600" });
  }
  await next();
  c.header("Access-Control-Allow-Origin", "*");
};

const noStore = (c: Context) => {
  c.header("Cache-Control", "no-store");
  c.header("Pragma", "no-cache");
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Answers 503 when the portal's public address is not known (production without PUBLIC_URL) */
function needBase(c: Context): string {
  const b = baseUrl(c);
  if (!b) throw new HTTPException(503, { message: "public_url_required" });
  return b;
}

const oauthJsonError = (c: Context, e: unknown) => {
  noStore(c);
  if (e instanceof OAuthError) return c.json({ error: e.code, error_description: e.description }, e.status as 400 | 401);
  if (e instanceof HTTPException) return c.json({ error: e.message === "public_url_required" ? "server_error" : e.message }, e.status);
  console.error("[oauth]", e);
  return c.json({ error: "server_error" }, 500);
};

export const oauthPublicRoutes = new Hono<AppEnv>();

oauthPublicRoutes.use("/.well-known/*", cors);
oauthPublicRoutes.use("/oauth/register", cors);
oauthPublicRoutes.use("/oauth/token", cors);
oauthPublicRoutes.use("/oauth/revoke", cors);
oauthPublicRoutes.use("/oauth/*", bodyLimit({ maxSize: 32 * 1024 }));

const protectedResource = (c: Context) => {
  const base = needBase(c);
  return c.json({ resource: resourceOf(base), authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported: SCOPES });
};
oauthPublicRoutes.get("/.well-known/oauth-protected-resource", protectedResource);
oauthPublicRoutes.get("/.well-known/oauth-protected-resource/api/mcp", protectedResource);

oauthPublicRoutes.get("/.well-known/oauth-authorization-server", (c) => {
  const base = needBase(c);
  return c.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: SCOPES,
  });
});

oauthPublicRoutes.post("/oauth/register", async (c) => {
  try {
    needBase(c);
    const rl = rateLimit(`oauth:register:${clientIp(c)}`, 10, 3600_000);
    if (!rl.ok) {
      noStore(c);
      return c.json({ error: "rate_limited" }, 429);
    }
    let raw: any;
    try {
      raw = await c.req.json();
    } catch {
      throw new OAuthError("invalid_client_metadata", "JSON body required");
    }
    if (!raw || typeof raw !== "object") throw new OAuthError("invalid_client_metadata", "JSON body required");
    const out = await registerClient(raw);
    noStore(c);
    return c.json(out, 201);
  } catch (e) {
    return oauthJsonError(c, e);
  }
});

/** The error page of an authorization request whose client or redirect address cannot be trusted: never a redirect */
const errorPage = (c: Context, text: string) =>
  c.html(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Portail AKAB</title></head><body style="font-family:system-ui,sans-serif;background:#0a0a0b;color:#f4f4f1;display:grid;place-items:center;min-height:100vh;margin:0"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.25rem">Connexion impossible</h1><p>${escapeHtml(text)}</p></main></body></html>`, 400);

oauthPublicRoutes.get("/oauth/authorize", async (c) => {
  const base = baseUrl(c);
  if (!base) return errorPage(c, "Le portail n'est pas configuré (PUBLIC_URL).");
  const p = pickAuthz((k) => c.req.query(k));
  const v = await validateAuthz(p, base);
  if ("fatal" in v) return errorPage(c, v.fatal === "unknown_client" ? "Application inconnue. Reprenez la connexion depuis l'application." : "L'adresse de retour de l'application n'est pas autorisée.");
  if ("redirectError" in v && v.redirectError) {
    const u = new URL(p.redirect_uri);
    u.searchParams.set("error", v.redirectError.error);
    u.searchParams.set("error_description", v.redirectError.description);
    if (p.state) u.searchParams.set("state", p.state);
    return c.redirect(u.toString(), 302);
  }
  const q = new URLSearchParams();
  for (const k of AUTHZ_KEYS) if (p[k]) q.set(k, p[k]);
  c.header("Cache-Control", "no-store");
  return c.redirect(`/oauth/consent?${q.toString()}`, 302);
});

oauthPublicRoutes.post("/oauth/token", async (c) => {
  try {
    needBase(c);
    const rl = rateLimit(`oauth:token:${clientIp(c)}`, 60, 60_000);
    if (!rl.ok) {
      noStore(c);
      return c.json({ error: "rate_limited" }, 429);
    }
    const ct = (c.req.header("content-type") || "").toLowerCase();
    let f: Record<string, unknown> = {};
    try {
      f = ct.startsWith("application/json") ? ((await c.req.json()) as Record<string, unknown>) : ((await c.req.parseBody()) as Record<string, unknown>);
    } catch {
      throw new OAuthError("invalid_request", "unreadable body");
    }
    const s = (k: string) => (typeof f?.[k] === "string" ? (f[k] as string) : "");
    const base = baseUrl(c)!;
    if (s("resource") && s("resource").replace(/\/+$/, "") !== resourceOf(base)) throw new OAuthError("invalid_target", "unknown resource");
    const grant = s("grant_type");
    let out;
    if (grant === "authorization_code") out = await exchangeCode({ code: s("code"), clientId: s("client_id"), redirectUri: s("redirect_uri"), verifier: s("code_verifier") });
    else if (grant === "refresh_token") out = await refreshTokens({ refreshToken: s("refresh_token"), clientId: s("client_id") });
    else throw new OAuthError("unsupported_grant_type", "authorization_code or refresh_token");
    noStore(c);
    return c.json(out);
  } catch (e) {
    return oauthJsonError(c, e);
  }
});

oauthPublicRoutes.post("/oauth/revoke", async (c) => {
  try {
    needBase(c);
    const rl = rateLimit(`oauth:revoke:${clientIp(c)}`, 60, 60_000);
    if (!rl.ok) return c.json({ error: "rate_limited" }, 429);
    const ct = (c.req.header("content-type") || "").toLowerCase();
    let f: Record<string, unknown> = {};
    try {
      f = ct.startsWith("application/json") ? ((await c.req.json()) as Record<string, unknown>) : ((await c.req.parseBody()) as Record<string, unknown>);
    } catch {
      throw new OAuthError("invalid_request", "unreadable body");
    }
    if (typeof f?.token === "string") await revokeByToken(f.token);
    noStore(c);
    return c.body(null, 200);
  } catch (e) {
    return oauthJsonError(c, e);
  }
});

// ── The consent page's API (a signed-in session, same-origin JSON) ───────────────────────────────────────────

/** Only a fully signed-in staff session: never an API key or OAuth token, never "view as client" */
function consenter(c: Context<AppEnv>) {
  const a = c.var.auth;
  if (!isFullySignedIn(a)) throw new HTTPException(401, { message: "Authentication required" });
  if (a.apiKey) throw new HTTPException(403, { message: "session_required" });
  if (a.viewAs || a.user.kind !== "staff" || a.realUser.kind !== "staff") throw new HTTPException(403, { message: "staff_only" });
  return a;
}

const redirectHost = (uri: string) => {
  try {
    return new URL(uri).host;
  } catch {
    return "";
  }
};

export const oauthApiRoutes = new Hono<AppEnv>()
  /** What the consent page shows: the app, who is signed in, the rights that can be given */
  .get("/context", async (c) => {
    const a = consenter(c);
    const base = needBase(c);
    const p = pickAuthz((k) => c.req.query(k));
    const v = await validateAuthz(p, base);
    if ("fatal" in v) throw new HTTPException(400, { message: v.fatal });
    if ("redirectError" in v && v.redirectError) throw new HTTPException(400, { message: v.redirectError.error });
    return c.json({ client: { name: v.client.name, redirectHost: redirectHost(p.redirect_uri) }, user: { name: a.user.name, email: a.user.email }, rights: a.permissions.filter(keyAllowed), scopeWrite: p.scope.split(/\s+/).includes("mcp:write") });
  })

  .post("/consent", async (c) => {
    const a = consenter(c);
    const base = needBase(c);
    const b = await body(
      c,
      z.object({
        client_id: z.string().max(100),
        redirect_uri: z.string().max(500),
        code_challenge: z.string().max(200),
        code_challenge_method: z.string().max(20),
        state: z.string().max(2000).optional().default(""),
        scope: z.string().max(200).optional().default(""),
        resource: z.string().max(500).optional().default(""),
        response_type: z.string().max(20).optional().default("code"),
        approve: z.boolean(),
        rights: z.array(z.string()).max(400).default([]),
        write: z.boolean().default(false),
      }),
    );
    const p: AuthzParams = { client_id: b.client_id, redirect_uri: b.redirect_uri, code_challenge: b.code_challenge, code_challenge_method: b.code_challenge_method, state: b.state, scope: b.scope, resource: b.resource, response_type: b.response_type };
    const v = await validateAuthz(p, base);
    if ("fatal" in v) throw new HTTPException(400, { message: v.fatal });
    const back = (params: Record<string, string>) => {
      const u = new URL(p.redirect_uri);
      for (const [k, val] of Object.entries(params)) u.searchParams.set(k, val);
      if (p.state) u.searchParams.set("state", p.state);
      return u.toString();
    };
    if ("redirectError" in v && v.redirectError) return c.json({ redirect: back({ error: v.redirectError.error, error_description: v.redirectError.description }) });
    if (!b.approve) {
      await audit(a.user.id, "oauth.denied", v.client.id, { client: v.client.name });
      return c.json({ redirect: back({ error: "access_denied" }) });
    }
    // never more than the person holds today, and never what a key can not carry
    const held = new Set<string>(a.permissions);
    const rights = [...new Set(b.rights)];
    if (!rights.length) throw new HTTPException(400, { message: "no_rights" });
    if (rights.some((r) => !keyAllowed(r) || !held.has(r))) throw new HTTPException(400, { message: "right_not_allowed" });
    const code = await issueCode({ clientId: v.client.id, userId: a.user.id, redirectUri: p.redirect_uri, codeChallenge: p.code_challenge, permissions: rights, write: b.write });
    await audit(a.user.id, "oauth.authorized", v.client.id, { client: v.client.name, write: b.write, rights: rights.length });
    return c.json({ redirect: back({ code }) });
  });

/** My profile › Applications connectées: the person's own OAuth grants */
export const oauthMeRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .get("/", async (c) => {
    const rows = await db()
      .select()
      .from(schema.apiKeys)
      .where(and(eq(schema.apiKeys.userId, auth(c).user.id), isNull(schema.apiKeys.revokedAt)))
      .orderBy(desc(schema.apiKeys.createdAt));
    return c.json(rows.filter((r) => r.oauthClientId).map((r) => ({ id: r.id, name: r.name, write: r.write, rights: r.permissions.length, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt })));
  })
  .delete("/:id", async (c) => {
    const a = auth(c);
    if (a.apiKey) throw new HTTPException(403, { message: "session_required" });
    const id = zUuid.parse(c.req.param("id"));
    const [row] = await db().select().from(schema.apiKeys).where(and(eq(schema.apiKeys.id, id), eq(schema.apiKeys.userId, a.user.id), isNull(schema.apiKeys.revokedAt)));
    if (!row || !row.oauthClientId) throw new HTTPException(404, { message: "not_found" });
    await revokeGrantById(id, "revoked_by_owner");
    return c.json({ ok: true });
  });

export { resourceMetadataUrl };
