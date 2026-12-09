import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { o365Settings } from "../lib/o365.ts";
import { ticketScopeOf } from "../lib/selfManaged.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { checkTeam, InkyError, inkyReady, inkySettings } from "../lib/inky.ts";
import {
  CLIENT_KEY,
  deleteMessages,
  ExoError,
  fetchOne,
  isProtected,
  exoReady,
  exoSettings,
  inspectCertificate,
  listQuarantine,
  makeCertificate,
  releaseMessages,
  resolveTenant,
  saveExoSettings,
  testTenant,
  validIdentity,
  validTenant,
  type ActionResult,
  type ExoSettings,
} from "../lib/exoQuarantine.ts";

const TEAM = /^(\$?[A-Za-z0-9._-]{1,120}|client:[0-9a-f-]{36})$/;

function fail(e: unknown): HTTPException | never {
  if (e instanceof ExoError) return new HTTPException(e.status as 400 | 404 | 409 | 502, { message: e.code });
  if (e instanceof InkyError) return new HTTPException(e.status as 401 | 403 | 404 | 409 | 422 | 429 | 502, { message: e.code });
  throw e;
}

const adminView = (s: ExoSettings) => ({
  enabled: s.enabled,
  ready: exoReady(s),
  clientId: s.clientId,
  hasKey: Boolean(s.keyPem),
  protectedAddresses: s.protectedAddresses,
  /** the public part only: it is what Entra asks for */
  certPem: s.certPem,
  thumbprint: s.thumbprint,
  expiresAt: s.expiresAt,
  tenants: Object.entries(s.tenants).map(([teamId, t]) => ({ teamId, tenantId: t.tenantId, label: t.label, clientId: t.clientId ?? null, clientAccess: t.clientAccess === true, inky: !teamId.startsWith("client:"), lastTest: t.lastTest ?? null })),
});

/** Admin › Intégrations › INKY › Quarantaine Microsoft 365 (admin.integrations): the app, its certificate, and the tenant of each client */
export const inkyQuarantineAdminRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/", async (c) => c.json(adminView(await exoSettings())))
  .put("/", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ enabled: z.boolean(), clientId: z.string().trim().toLowerCase().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "exo_client_invalid") }));
    const now = await exoSettings();
    if (p.enabled && !(now.certPem && now.keyPem)) throw new HTTPException(400, { message: "exo_incomplete" });
    await saveExoSettings(a.user.id, { enabled: p.enabled, clientId: p.clientId });
    await audit(a.user.id, "integration.inky_quarantine.updated", null, { enabled: p.enabled });
    return c.json(adminView(await exoSettings()));
  })
  /** Makes the certificate here: the public part is shown (to upload in Entra), the key is sealed and never shown */
  .post("/certificate", async (c) => {
    const a = auth(c);
    if (!rateLimit(`exo-cert:${a.user.id}`, 5, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const made = makeCertificate();
    const info = inspectCertificate(made.certPem, made.keyPem);
    await saveExoSettings(a.user.id, { certPem: made.certPem, keyPem: made.keyPem, thumbprint: info.thumbprint, expiresAt: info.expiresAt, enabled: false });
    await audit(a.user.id, "integration.inky_quarantine.certificate_made", null, { thumbprint: info.thumbprint });
    return c.json(adminView(await exoSettings()));
  })
  /** Addresses whose quarantined mail is hidden from everyone without inky.quarantineAll (the owners, say) */
  .put("/protected", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ addresses: z.array(z.string().trim().toLowerCase().email().max(254)).max(100) }));
    const list = [...new Set(p.addresses)];
    await saveExoSettings(a.user.id, { protectedAddresses: list });
    await audit(a.user.id, "integration.inky_quarantine.protected_set", null, { count: list.length });
    return c.json(adminView(await exoSettings()));
  })
  /** A certificate and key made elsewhere (openssl, a vault) */
  .put("/certificate", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ certPem: z.string().trim().min(100).max(8000), keyPem: z.string().trim().min(100).max(8000) }));
    let info;
    try {
      info = inspectCertificate(p.certPem, p.keyPem);
    } catch (e) {
      throw fail(e);
    }
    await saveExoSettings(a.user.id, { certPem: p.certPem, keyPem: p.keyPem, thumbprint: info.thumbprint, expiresAt: info.expiresAt, enabled: false });
    await audit(a.user.id, "integration.inky_quarantine.certificate_set", null, { thumbprint: info.thumbprint });
    return c.json(adminView(await exoSettings()));
  })
  /** The tenant (id or domain) of an INKY team; the team must be one of the key's teams */
  .put("/tenants/:team", async (c) => {
    const a = auth(c);
    const teamId = c.req.param("team");
    if (!TEAM.test(teamId)) throw new HTTPException(400, { message: "inky_invalid" });
    const p = await body(c, z.object({ tenant: z.string().trim().toLowerCase().max(253), label: z.string().trim().max(120).default("") }));
    if (!validTenant(p.tenant)) throw new HTTPException(400, { message: "exo_tenant_invalid" });
    const now = await exoSettings();
    let id: string;
    let label: string;
    let clientId: string | undefined;
    if (CLIENT_KEY.test(teamId)) {
      // a client that does not use INKY: tied straight to the portal client
      const [cl] = await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, teamId.slice(7)));
      if (!cl) throw new HTTPException(404, { message: "not_found" });
      id = teamId;
      label = cl.name;
      clientId = cl.id;
    } else {
      const inky = await inkySettings();
      if (!inkyReady(inky)) throw new HTTPException(409, { message: "inky_not_configured" });
      const team = await checkTeam(inky, teamId).catch((e) => {
        throw fail(e);
      });
      id = team.id;
      label = team.label;
    }
    if (Object.entries(now.tenants).some(([k, t]) => k !== id && t.tenantId === p.tenant)) throw new HTTPException(409, { message: "exo_tenant_taken" });
    const was = now.tenants[id];
    await saveExoSettings(a.user.id, { tenants: { ...now.tenants, [id]: { ...was, tenantId: p.tenant, label: p.label || label, clientId: clientId ?? was?.clientId, clientAccess: was?.clientAccess } } });
    await audit(a.user.id, "integration.inky_quarantine.tenant_set", null, { team: id, tenant: p.tenant });
    return c.json(adminView(await exoSettings()));
  })
  /** The portal client behind a link, and whether its own people have the page in the client portal (off by default) */
  .put("/tenants/:team/client", async (c) => {
    const a = auth(c);
    const teamId = c.req.param("team");
    const p = await body(c, z.object({ clientId: z.string().uuid().nullable(), clientAccess: z.boolean().default(false) }));
    const now = await exoSettings();
    const link = TEAM.test(teamId) ? now.tenants[teamId] : undefined;
    if (!link) throw new HTTPException(404, { message: "not_found" });
    if (CLIENT_KEY.test(teamId) && p.clientId !== teamId.slice(7)) throw new HTTPException(400, { message: "inky_invalid" });
    if (p.clientId) {
      const [cl] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, p.clientId));
      if (!cl) throw new HTTPException(404, { message: "not_found" });
      if (Object.entries(now.tenants).some(([k, t]) => k !== teamId && t.clientId === p.clientId)) throw new HTTPException(409, { message: "exo_client_taken" });
    }
    await saveExoSettings(a.user.id, { tenants: { ...now.tenants, [teamId]: { ...link, clientId: p.clientId ?? undefined, clientAccess: p.clientId ? p.clientAccess : false } } });
    await audit(a.user.id, "integration.inky_quarantine.client_set", null, { team: teamId, client: p.clientId, access: p.clientId ? p.clientAccess : false });
    return c.json(adminView(await exoSettings()));
  })
  /** Active portal clients, to pick one that has no INKY */
  .get("/clients", async (c) => c.json((await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.active, true)).orderBy(schema.clients.name)).map((x) => ({ id: x.id, name: x.name }))))
  .delete("/tenants/:team", async (c) => {
    const a = auth(c);
    const teamId = c.req.param("team");
    const now = await exoSettings();
    const { [teamId]: gone, ...rest } = now.tenants;
    if (!gone) throw new HTTPException(404, { message: "not_found" });
    await saveExoSettings(a.user.id, { tenants: rest });
    await audit(a.user.id, "integration.inky_quarantine.tenant_removed", null, { team: teamId });
    return c.json(adminView(await exoSettings()));
  })
  .post("/tenants/:team/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`exo-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await exoSettings();
    if (!s.clientId || !s.certPem || !s.keyPem) throw new HTTPException(409, { message: "exo_incomplete" });
    const teamId = c.req.param("team");
    if (!s.tenants[teamId]) throw new HTTPException(404, { message: "not_found" });
    const r = await testTenant(s, teamId);
    await audit(a.user.id, "integration.inky_quarantine.tested", null, { team: teamId, ok: r.ok, error: r.error ?? null });
    return c.json(r);
  });

/** The quarantine of a client (inky.view reads; inky.release releases; inky.purge deletes) */
async function ready(c: Context<AppEnv>, limit = 60) {
  const a = auth(c);
  if (!rateLimit(`inky-ms:${a.user.id}`, limit, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
  const s = await exoSettings();
  if (!exoReady(s)) throw new HTTPException(409, { message: "exo_not_configured" });
  const id = c.req.param("team") ?? "";
  if (!TEAM.test(id)) throw new HTTPException(400, { message: "inky_invalid" });
  const link = s.tenants[id];
  if (!link) throw new HTTPException(409, { message: "exo_tenant_missing" });
  const tenant = await resolveTenant(link.tenantId).catch((e) => {
    throw fail(e);
  });
  return { a, s, tenant, teamId: id, label: link.label };
}

/**
 * AKAB's own Microsoft 365: the INKY team picked as AKAB's in Admin › Intégrations › INKY, or the tenant of the
 * organisation's Microsoft 365 access. Releasing there takes inky.releaseAkab on top of the right of the action:
 * technicians release for every client, not for AKAB itself.
 */
export async function isAkabTenant(teamId: string, tenant: string | null): Promise<boolean> {
  const inky = await inkySettings().catch(() => null);
  if (inky?.ownTeamId && inky.ownTeamId === teamId) return true;
  if (!tenant) return false;
  const org = (await o365Settings().catch(() => null))?.tenantId?.trim();
  if (!org) return false;
  const orgTenant = await resolveTenant(org).catch(() => null);
  return orgTenant !== null && orgTenant === tenant.toLowerCase();
}

/** A release or a delete in AKAB's own quarantine without inky.releaseAkab: refused (403 inky_akab_forbidden) */
async function guardAkab(c: Context<AppEnv>, teamId: string, tenant: string): Promise<void> {
  if (auth(c).permissions.includes("inky.releaseAkab")) return;
  if (await isAkabTenant(teamId, tenant)) {
    await audit(auth(c).user.id, "inky.quarantine_akab_refused", null, { team: teamId });
    throw new HTTPException(403, { message: "inky_akab_forbidden" });
  }
}

/** a ticket number, T20261012.0001: the note goes on that ticket */
const ticket = z.string().trim().toUpperCase().regex(/^T\d{8}\.\d{4}$/, "inky_invalid").optional();
/** the right to see every message, protected addresses included */
const seesAll = (c: Context<AppEnv>) => auth(c).permissions.includes("inky.quarantineAll");

/** A message of a protected address cannot be released by someone who may not see it (looked up again, never trusted from the list) */
async function guard(c: Context<AppEnv>, s: ExoSettings, tenant: string, list: string[]): Promise<void> {
  if (seesAll(c) || s.protectedAddresses.length === 0) return;
  for (const id of list) {
    const m = await fetchOne(s, tenant, id);
    if (!m || isProtected(m, s.protectedAddresses)) throw new HTTPException(403, { message: "forbidden" });
  }
}

const ids = z.array(z.string().regex(/^[0-9a-fA-F-]{36}\\[0-9a-fA-F-]{36}$/, "inky_invalid")).min(1).max(50);

/** A short audit line per message, and an internal note on a ticket when one is named */
async function trace(c: Context<AppEnv>, action: string, teamId: string, label: string, results: ActionResult[], ticket: string | undefined, text: string) {
  const a = auth(c);
  for (const r of results) await audit(a.user.id, action, null, { team: teamId, client: label, message: r.id, ok: r.ok, error: r.ok ? null : r.error?.slice(0, 120) });
  if (!ticket) return false;
  try {
    const src = await ticketSource(ticketScopeOf(c));
    const found = (await src.list()).find((x) => x.number === ticket);
    if (!found) return false;
    await src.addNote(found.id, { text, internal: true }, a);
    return true;
  } catch {
    return false;
  }
}

export const inkyQuarantineRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("inky.view"))
  /** Clients linked without INKY, for the picker of the page */
  .get("/linked", async (c) => {
    const s = await exoSettings();
    return c.json({ ready: exoReady(s), clients: Object.entries(s.tenants).filter(([k]) => CLIENT_KEY.test(k)).map(([key, t]) => ({ key, label: t.label })) });
  })
  /** Whether the page can show the Microsoft quarantine of this client, and what the person may do */
  .get("/:team/status", async (c) => {
    const s = await exoSettings();
    const teamId = c.req.param("team");
    const link = TEAM.test(teamId) ? s.tenants[teamId] : undefined;
    // AKAB's own tenant: the page hides release / delete from whoever lacks inky.releaseAkab (the server refuses them anyway)
    const tenant = link ? await resolveTenant(link.tenantId).catch(() => null) : null;
    const akab = link ? await isAkabTenant(teamId, tenant) : false;
    return c.json({ ready: exoReady(s), linked: Boolean(link), label: link?.label ?? null, lastTest: link?.lastTest ?? null, akab, canAct: !akab || auth(c).permissions.includes("inky.releaseAkab") });
  })
  .get("/:team/messages", async (c) => {
    const { s, tenant } = await ready(c, 30);
    const days = Math.min(30, Math.max(1, Number(c.req.query("days")) || 7));
    const q = z.object({ type: z.string().max(40).regex(/^[A-Za-z]*$/).optional(), recipient: z.string().max(254).email().optional(), sender: z.string().max(254).email().optional() }).safeParse({ type: c.req.query("type") || undefined, recipient: c.req.query("recipient")?.trim() || undefined, sender: c.req.query("sender")?.trim() || undefined });
    if (!q.success) throw new HTTPException(400, { message: "inky_invalid" });
    try {
      const all = await listQuarantine(s, tenant, days, q.data);
      if (seesAll(c)) return c.json({ ...all, hidden: 0 });
      const shown = all.messages.filter((m) => !isProtected(m, s.protectedAddresses));
      return c.json({ ...all, messages: shown, hidden: all.messages.length - shown.length });
    } catch (e) {
      throw fail(e);
    }
  })
  .post("/:team/release", requirePermission("inky.release"), async (c) => {
    const { s, tenant, teamId, label } = await ready(c, 20);
    await guardAkab(c, teamId, tenant);
    const p = await body(c, z.object({ ids, reportFalsePositive: z.boolean().default(false), ticket }));
    if (!p.ids.every(validIdentity)) throw new HTTPException(400, { message: "inky_invalid" });
    await guard(c, s, tenant, p.ids);
    let results: ActionResult[];
    try {
      results = await releaseMessages(s, tenant, p.ids, { reportFalsePositive: p.reportFalsePositive });
    } catch (e) {
      throw fail(e);
    }
    const ok = results.filter((r) => r.ok).length;
    const noted = await trace(c, "inky.quarantine_released", teamId, label, results, p.ticket, `Quarantaine Microsoft 365 (${label}) : ${ok} message(s) libéré(s) par ${auth(c).user.name}${p.reportFalsePositive ? ", signalé(s) comme faux positif à Microsoft" : ""}.`);
    return c.json({ results, released: ok, failed: results.length - ok, noted });
  })
  .post("/:team/delete", requirePermission("inky.purge"), async (c) => {
    const { s, tenant, teamId, label } = await ready(c, 10);
    await guardAkab(c, teamId, tenant);
    const p = await body(c, z.object({ ids, ticket }));
    let results: ActionResult[];
    try {
      results = await deleteMessages(s, tenant, p.ids);
    } catch (e) {
      throw fail(e);
    }
    const ok = results.filter((r) => r.ok).length;
    const noted = await trace(c, "inky.quarantine_deleted", teamId, label, results, p.ticket, `Quarantaine Microsoft 365 (${label}) : ${ok} message(s) supprimé(s) par ${auth(c).user.name}.`);
    return c.json({ results, deleted: ok, failed: results.length - ok, noted });
  });
