import crypto from "node:crypto";
import type { Context } from "hono";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { accountUsable } from "./auth.ts";
import { audit } from "./audit.ts";

/**
 * OAuth 2.1 for the MCP connector (claude.ai, Claude Desktop, mobile): public clients register themselves (RFC 7591),
 * a staff member signs in to the portal and allows, an authorization code (PKCE S256) is exchanged for an access token
 * and a rotating refresh token. Every grant is an `api_keys` row (oauth_client_id set): it behaves exactly like an
 * API key of that person (rights capped by what they hold today, blocked areas, rate limit, audit with the key's name).
 */
export const ACCESS_PREFIX = "akab_oat_";
export const REFRESH_PREFIX = "akab_ort_";
export const ACCESS_TTL_S = 3600;
export const REFRESH_TTL_MS = 60 * 86400_000;
export const CODE_TTL_MS = 60_000;
export const SCOPES = ["mcp:read", "mcp:write"];

/** The portal's public address: PUBLIC_URL; outside production the request's own address (tests, dev) */
export function baseUrl(c: Context): string | null {
  if (config.publicUrl) return config.publicUrl;
  if (config.production) return null;
  const u = new URL(c.req.url);
  return `${u.protocol}//${c.req.header("host") || u.host}`;
}
export const resourceOf = (base: string) => `${base}/api/mcp`;
export const resourceMetadataUrl = (base: string) => `${base}/.well-known/oauth-protected-resource/api/mcp`;

const ALLOWED_REDIRECTS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

/** claude.ai / claude.com callbacks, or a loopback address on any port (desktop apps and the CLI) */
export function redirectAllowed(uri: string): boolean {
  if (ALLOWED_REDIRECTS.includes(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" || u.username || u.password || u.hash) return false;
  return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}

/** An app's name is untrusted text: no control characters, 100 at most */
const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);

export class OAuthError extends Error {
  constructor(
    public code: string,
    public description: string,
    public status = 400,
  ) {
    super(code);
  }
}

export async function registerClient(input: { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown }) {
  const uris = input.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || uris.some((u) => typeof u !== "string" || u.length > 500 || !redirectAllowed(u))) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be 1-10 allowed addresses");
  }
  if (input.token_endpoint_auth_method !== undefined && input.token_endpoint_auth_method !== "none") throw new OAuthError("invalid_client_metadata", "only public clients (token_endpoint_auth_method none)");
  const name = typeof input.client_name === "string" ? cleanName(input.client_name) : "";
  const id = "akab_oc_" + randomToken(18);
  // clients nobody has used for 90 days are forgotten
  const cutoff = new Date(Date.now() - 90 * 86400_000);
  await db().delete(schema.oauthClients).where(and(lt(schema.oauthClients.createdAt, cutoff), sql`coalesce(${schema.oauthClients.lastUsedAt}, ${schema.oauthClients.createdAt}) < ${cutoff}`));
  await db().insert(schema.oauthClients).values({ id, name: name || "Application", redirectUris: [...new Set(uris as string[])] });
  return { client_id: id, client_name: name || "Application", redirect_uris: [...new Set(uris as string[])], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], client_id_issued_at: Math.floor(Date.now() / 1000) };
}

export type AuthzParams = { client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; state: string; scope: string; resource: string; response_type: string };
export const AUTHZ_KEYS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export function pickAuthz(get: (k: string) => string | undefined): AuthzParams {
  const o: Record<string, string> = {};
  for (const k of AUTHZ_KEYS) o[k] = String(get(k) ?? "").slice(0, 2000);
  return o as unknown as AuthzParams;
}

/**
 * Checks an authorization request. `fatal` = the client or the redirect address is wrong: show an error, never redirect.
 * `redirectError` = the redirect is trusted but the request is not valid: the app is sent back the OAuth error.
 */
export async function validateAuthz(p: AuthzParams, base: string) {
  const [client] = p.client_id ? await db().select().from(schema.oauthClients).where(eq(schema.oauthClients.id, p.client_id)) : [];
  if (!client) return { fatal: "unknown_client" as const };
  if (!client.redirectUris.includes(p.redirect_uri)) return { fatal: "bad_redirect" as const };
  const redirectError = (error: string, description: string) => ({ client, redirectError: { error, description } });
  if (p.response_type !== "code") return redirectError("unsupported_response_type", "response_type must be code");
  if (p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return redirectError("invalid_request", "PKCE S256 code_challenge required");
  if (p.resource && p.resource.replace(/\/+$/, "") !== resourceOf(base)) return redirectError("invalid_target", "unknown resource");
  return { client };
}

/** A single-use code for the person who clicked Allow */
export async function issueCode(a: { clientId: string; userId: string; redirectUri: string; codeChallenge: string; permissions: string[]; write: boolean }) {
  const code = randomToken(32);
  await db().insert(schema.oauthCodes).values({ hash: sha256(code), clientId: a.clientId, userId: a.userId, redirectUri: a.redirectUri, codeChallenge: a.codeChallenge, permissions: a.permissions, write: a.write, expiresAt: new Date(Date.now() + CODE_TTL_MS) });
  await db().update(schema.oauthClients).set({ lastUsedAt: new Date() }).where(eq(schema.oauthClients.id, a.clientId));
  return code;
}

async function mint(keyId: string, family?: { replacedFrom?: string }) {
  const access = ACCESS_PREFIX + randomToken(32);
  const refresh = REFRESH_PREFIX + randomToken(32);
  const now = Date.now();
  await db().insert(schema.oauthTokens).values({ keyId, kind: "access", hash: sha256(access), expiresAt: new Date(now + ACCESS_TTL_S * 1000) });
  const [r] = await db().insert(schema.oauthTokens).values({ keyId, kind: "refresh", hash: sha256(refresh), expiresAt: new Date(now + REFRESH_TTL_MS) }).returning({ id: schema.oauthTokens.id });
  if (family?.replacedFrom) await db().update(schema.oauthTokens).set({ replacedBy: r.id }).where(eq(schema.oauthTokens.id, family.replacedFrom));
  return { access, refresh };
}

const response = (t: { access: string; refresh: string }, write: boolean) => ({ access_token: t.access, token_type: "Bearer", expires_in: ACCESS_TTL_S, refresh_token: t.refresh, scope: write ? "mcp:read mcp:write" : "mcp:read" });

async function revokeGrant(keyId: string, reason: string) {
  const now = new Date();
  await db().update(schema.apiKeys).set({ revokedAt: now }).where(and(eq(schema.apiKeys.id, keyId), isNull(schema.apiKeys.revokedAt)));
  await db().update(schema.oauthTokens).set({ revokedAt: now }).where(and(eq(schema.oauthTokens.keyId, keyId), isNull(schema.oauthTokens.revokedAt)));
  const [k] = await db().select({ name: schema.apiKeys.name, userId: schema.apiKeys.userId }).from(schema.apiKeys).where(eq(schema.apiKeys.id, keyId));
  if (k) await audit(k.userId, "oauth.revoked", keyId, { name: k.name, reason });
}

export async function exchangeCode(a: { code: string; clientId: string; redirectUri: string; verifier: string }) {
  if (!a.code || !a.clientId) throw new OAuthError("invalid_request", "code and client_id required");
  const [client] = await db().select().from(schema.oauthClients).where(eq(schema.oauthClients.id, a.clientId));
  if (!client) throw new OAuthError("invalid_client", "unknown client", 401);
  // claimed first: a second try, right or wrong, finds nothing
  const [row] = await db()
    .update(schema.oauthCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(schema.oauthCodes.hash, sha256(a.code)), isNull(schema.oauthCodes.usedAt), sql`${schema.oauthCodes.expiresAt} > now()`))
    .returning();
  const bad = () => new OAuthError("invalid_grant", "invalid, used or expired code");
  if (!row || row.clientId !== client.id || row.redirectUri !== a.redirectUri) throw bad();
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(a.verifier)) throw bad();
  const expected = crypto.createHash("sha256").update(a.verifier).digest("base64url");
  const ok = expected.length === row.codeChallenge.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(row.codeChallenge));
  if (!ok) throw bad();
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, row.userId));
  if (!user || user.kind !== "staff" || !(await accountUsable(user))) throw bad();
  // a new connection of the same app by the same person replaces the old grant
  const old = await db().select({ id: schema.apiKeys.id }).from(schema.apiKeys).where(and(eq(schema.apiKeys.userId, user.id), eq(schema.apiKeys.oauthClientId, client.id), isNull(schema.apiKeys.revokedAt)));
  for (const o of old) await revokeGrant(o.id, "replaced");
  const [key] = await db()
    .insert(schema.apiKeys)
    .values({ name: `${client.name} (OAuth)`.slice(0, 80), prefix: "oauth", keyHash: sha256("oauth-grant:" + randomToken(32)), userId: user.id, createdBy: user.id, permissions: row.permissions, write: row.write, oauthClientId: client.id })
    .returning();
  await audit(user.id, "oauth.granted", key.id, { name: key.name, write: key.write, rights: key.permissions.length, client: client.name });
  return response(await mint(key.id), key.write);
}

export async function refreshTokens(a: { refreshToken: string; clientId: string }) {
  if (!a.refreshToken.startsWith(REFRESH_PREFIX)) throw new OAuthError("invalid_grant", "invalid refresh token");
  const [tok] = await db().select().from(schema.oauthTokens).where(and(eq(schema.oauthTokens.hash, sha256(a.refreshToken)), eq(schema.oauthTokens.kind, "refresh")));
  if (!tok) throw new OAuthError("invalid_grant", "invalid refresh token");
  const [key] = await db().select().from(schema.apiKeys).where(eq(schema.apiKeys.id, tok.keyId));
  if (!key || key.oauthClientId !== a.clientId) throw new OAuthError("invalid_grant", "invalid refresh token");
  if (key.revokedAt) throw new OAuthError("invalid_grant", "grant revoked");
  // already used once: someone kept an old token — the whole grant dies
  if (tok.revokedAt) {
    await revokeGrant(key.id, "refresh_reuse");
    throw new OAuthError("invalid_grant", "refresh token reuse: grant revoked");
  }
  if (tok.expiresAt.getTime() < Date.now()) throw new OAuthError("invalid_grant", "refresh token expired");
  const [claimed] = await db().update(schema.oauthTokens).set({ revokedAt: new Date() }).where(and(eq(schema.oauthTokens.id, tok.id), isNull(schema.oauthTokens.revokedAt))).returning({ id: schema.oauthTokens.id });
  if (!claimed) {
    await revokeGrant(key.id, "refresh_reuse");
    throw new OAuthError("invalid_grant", "refresh token reuse: grant revoked");
  }
  const [user] = await db().select().from(schema.users).where(eq(schema.users.id, key.userId));
  if (!user || user.kind !== "staff" || !(await accountUsable(user))) throw new OAuthError("invalid_grant", "account unavailable");
  return response(await mint(key.id, { replacedFrom: tok.id }), key.write);
}

/** RFC 7009: revoking either token of a grant ends the whole grant. An unknown token is fine (answered 200 anyway). */
export async function revokeByToken(token: string) {
  if (!token.startsWith(ACCESS_PREFIX) && !token.startsWith(REFRESH_PREFIX)) return;
  const [tok] = await db().select({ keyId: schema.oauthTokens.keyId }).from(schema.oauthTokens).where(eq(schema.oauthTokens.hash, sha256(token)));
  if (tok) await revokeGrant(tok.keyId, "token_revoked");
}

/** A person's own OAuth grants, or all of them with `userId` null (admin) */
export async function revokeGrantById(keyId: string, reason: string) {
  await revokeGrant(keyId, reason);
}

/** The api_keys row (with its owner) an access token belongs to, or null when unknown, expired or revoked */
export async function keyOfAccessToken(token: string) {
  const [t] = await db()
    .select({ keyId: schema.oauthTokens.keyId })
    .from(schema.oauthTokens)
    .where(and(eq(schema.oauthTokens.hash, sha256(token)), eq(schema.oauthTokens.kind, "access"), isNull(schema.oauthTokens.revokedAt), sql`${schema.oauthTokens.expiresAt} > now()`));
  if (!t) return null;
  const [row] = await db()
    .select({ key: schema.apiKeys, user: schema.users })
    .from(schema.apiKeys)
    .innerJoin(schema.users, eq(schema.users.id, schema.apiKeys.userId))
    .where(and(eq(schema.apiKeys.id, t.keyId), isNull(schema.apiKeys.revokedAt)));
  return row ?? null;
}

/** Old, spent tokens and codes are dropped (called now and then) */
export async function purgeOAuth() {
  const cut = new Date(Date.now() - 7 * 86400_000);
  await db().delete(schema.oauthCodes).where(lt(schema.oauthCodes.expiresAt, cut));
  await db().delete(schema.oauthTokens).where(lt(schema.oauthTokens.expiresAt, cut));
}
