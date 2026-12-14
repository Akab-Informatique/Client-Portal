import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, type AppEnv, type AuthContext } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body, zUuid } from "../lib/validate.ts";
import { runClient, setSyncSettings, syncMapOf, syncStatus } from "../lib/mondaySync/index.ts";
import { CLIENT_INTEGRATIONS, clearValues, defOf, effectiveRow, offTypes, rowOf, runTest, saveValues, setTypeAvailable, valuesOf, viewOf } from "../lib/clientIntegrations.ts";

/** One right per integration: a person sees and uses the cards of the integrations their group names (on top of the view / manage rights) */
const typeAllowed = (a: AuthContext, type: string) => a.permissions.includes(`clientIntegrations.${type}` as never);

/** Turns the sharing with child companies on or off (the company itself, or AKAB for it) */
async function setShare(clientId: string, def: NonNullable<ReturnType<typeof defOf>>, share: boolean, actorId: string, by: "company" | "admin") {
  const cur = await rowOf(clientId, def.key);
  if (!cur?.assigned) throw new HTTPException(404, { message: "not_found" });
  if (!(await hasChildren(clientId))) throw new HTTPException(409, { message: "no_children" });
  const config = { ...(cur.config ?? {}) };
  if (share) config.shareWithChildren = "1";
  else delete config.shareWithChildren;
  const [row] = await db()
    .update(schema.clientIntegrations)
    .set({ config, updatedBy: actorId, updatedAt: new Date() })
    .where(and(eq(schema.clientIntegrations.clientId, clientId), eq(schema.clientIntegrations.type, def.key)))
    .returning();
  await audit(actorId, "client_integration.share_children", clientId, { type: def.key, share, by });
  return { ...viewOf(def, row), hasChildren: true };
}

/** Companies whose parent is this one */
async function hasChildren(clientId: string): Promise<boolean> {
  const [x] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.parentId, clientId)).limit(1);
  return Boolean(x);
}

const companyOf = (a: AuthContext) => {
  if (a.user.kind !== "client" || !a.user.clientId) throw new HTTPException(403, { message: "Forbidden" });
  return a.user.clientId;
};
const valuesInput = z.record(z.string().max(100), z.string().max(4000)).optional();

/**
 * The client portal's integrations: always the signed-in person's own company (auth.user.clientId). Only the ones AKAB made available to
 * the company are listed, set up or called; credentials are the company's own, sealed, and never sent back to a browser.
 */
export const clientIntegrationRoutes = new Hono<AppEnv>()
  .get("/", requirePermission("clientIntegrations.view"), async (c) => {
    const clientId = companyOf(auth(c));
    const rows = await db().select().from(schema.clientIntegrations).where(and(eq(schema.clientIntegrations.clientId, clientId), eq(schema.clientIntegrations.assigned, true)));
    const off = new Set(await offTypes());
    const kids = await hasChildren(clientId);
    const out = [];
    for (const d of CLIENT_INTEGRATIONS) {
      if (off.has(d.key) || !typeAllowed(auth(c), d.key)) continue;
      const mine = rows.find((r) => r.type === d.key);
      // the company's own, or (when it has none connected) the one its parent shares with its children
      const eff = await effectiveRow(clientId, d.key);
      if (eff.from) out.push({ ...viewOf(d, eff.row, eff.from), hasChildren: kids });
      else if (mine) out.push({ ...viewOf(d, mine), hasChildren: kids });
    }
    return c.json(out);
  })
  /** The parent company shares (or stops sharing) its setup with its children: they use it without a token of their own */
  .put("/:type/share", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    const clientId = companyOf(a);
    const def = defOf(c.req.param("type"));
    if (!def || !typeAllowed(a, def.key)) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ share: z.boolean() }));
    return c.json(await setShare(clientId, def, p.share, a.user.id, "company"));
  })
  .put("/:type", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    const clientId = companyOf(a);
    const def = defOf(c.req.param("type"));
    const cur = def ? await rowOf(clientId, def.key) : undefined;
    if (!def || !cur?.assigned || !typeAllowed(a, def.key)) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ values: valuesInput, enabled: z.boolean().optional() }));
    if (p.values) for (const k of Object.keys(p.values)) if (!def.fields.some((f) => f.key === k)) throw new HTTPException(400, { message: "unknown_field" });
    const row = await saveValues(clientId, def, a.user.id, p);
    await audit(a.user.id, "client_integration.updated", clientId, { type: def.key, fields: p.values ? Object.keys(p.values) : undefined, enabled: p.enabled });
    return c.json(viewOf(def, row));
  })
  .post("/:type/test", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    const clientId = companyOf(a);
    if (!rateLimit(`client-integration-test:${clientId}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const def = defOf(c.req.param("type"));
    const cur = def ? await rowOf(clientId, def.key) : undefined;
    if (!def || !cur?.assigned || !typeAllowed(a, def.key)) throw new HTTPException(404, { message: "not_found" });
    const result = await runTest(clientId, def);
    await audit(a.user.id, "client_integration.tested", clientId, { type: def.key, ok: result.ok });
    return c.json({ ...result, view: viewOf(def, await rowOf(clientId, def.key)) });
  })
  .delete("/:type", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    const clientId = companyOf(a);
    const def = defOf(c.req.param("type"));
    const cur = def ? await rowOf(clientId, def.key) : undefined;
    if (!def || !cur?.assigned || !typeAllowed(a, def.key)) throw new HTTPException(404, { message: "not_found" });
    await clearValues(clientId, def.key, a.user.id);
    await audit(a.user.id, "client_integration.disconnected", clientId, { type: def.key });
    return c.json(viewOf(def, await rowOf(clientId, def.key)));
  })
  /** What the integration shows in the company's portal (read only), only while it is on and connected */
  /** The company's own Monday ↔ tickets sync: what it did last, and run it now */
  .get("/monday/sync", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    if (!typeAllowed(a, "monday")) throw new HTTPException(404, { message: "not_found" });
    return c.json(await syncStatus(companyOf(a)));
  })
  .get("/monday/sync-map", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    if (!typeAllowed(a, "monday")) throw new HTTPException(404, { message: "not_found" });
    return c.json(await syncMapOf(companyOf(a)));
  })
  .post("/monday/sync", requirePermission("clientIntegrations.manage"), async (c) => {
    const a = auth(c);
    if (!typeAllowed(a, "monday")) throw new HTTPException(404, { message: "not_found" });
    if (!rateLimit(`monday-sync:${a.user.id}`, 6, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const clientId = companyOf(a);
    const r = await runClient(clientId, a.user.id);
    return c.json({ ...r, status: await syncStatus(clientId) });
  })
  .get("/:type/data", requirePermission("clientIntegrations.view"), async (c) => {
    const clientId = companyOf(auth(c));
    if (!rateLimit(`client-integration-data:${clientId}`, 30, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const def = defOf(c.req.param("type"));
    if (def && !typeAllowed(auth(c), def.key)) throw new HTTPException(404, { message: "not_found" });
    const row = def ? (await effectiveRow(clientId, def.key)).row : undefined;
    if (!def?.data || !row?.assigned || !row.enabled || (await offTypes()).includes(def.key)) throw new HTTPException(404, { message: "not_found" });
    const view = viewOf(def, row);
    if (!view.connected) throw new HTTPException(409, { message: "not_connected" });
    try {
      return c.json(await def.data(valuesOf(row)));
    } catch (e) {
      throw new HTTPException(502, { message: (e as Error).message === "unauthorized" ? "integration_unauthorized" : "integration_unreachable" });
    }
  });

/**
 * AKAB's side (Admin › Intégrations › Intégrations clients, right admin.clients): which integrations are available to which client, and where each
 * one stands. AKAB never reads a company's credentials: only whether they are filled in and how the last test went.
 */
export const adminClientIntegrationRoutes = new Hono<AppEnv>()
  .get("/types", requirePermission("admin.clients"), async (c) => {
    const rows = await db().select().from(schema.clientIntegrations).where(eq(schema.clientIntegrations.assigned, true));
    const off = new Set(await offTypes());
    return c.json(
      CLIENT_INTEGRATIONS.map((d) => {
        const mine = rows.filter((r) => r.type === d.key);
        return { type: d.key, name: d.name, description: d.description, available: !off.has(d.key), assigned: mine.length, enabled: mine.filter((r) => r.enabled).length, connected: mine.filter((r) => viewOf(d, r).connected).length };
      }),
    );
  })
  .get("/clients/:clientId", requirePermission("admin.clients"), async (c) => {
    const clientId = zUuid.parse(c.req.param("clientId"));
    const rows = await db().select().from(schema.clientIntegrations).where(eq(schema.clientIntegrations.clientId, clientId));
    const kids = await hasChildren(clientId);
    return c.json(CLIENT_INTEGRATIONS.map((d) => ({ ...viewOf(d, rows.find((r) => r.type === d.key)), hasChildren: kids })));
  })
  /** AKAB turns the sharing with the child companies on or off for a client */
  .put("/clients/:clientId/:type/share", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    const def = defOf(c.req.param("type"));
    if (!def) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ share: z.boolean() }));
    return c.json(await setShare(clientId, def, p.share, a.user.id, "admin"));
  })
  .put("/clients/:clientId/:type", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    const def = defOf(c.req.param("type"));
    if (!def) throw new HTTPException(404, { message: "not_found" });
    const { assigned } = await body(c, z.object({ assigned: z.boolean() }));
    const [client] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, clientId));
    if (!client) throw new HTTPException(404, { message: "not_found" });
    await setAssigned([clientId], def.key, assigned, a.user.id);
    await audit(a.user.id, assigned ? "client_integration.assigned" : "client_integration.unassigned", clientId, { type: def.key });
    return c.json(viewOf(def, await rowOf(clientId, def.key)));
  })
  /** AKAB sets an integration up on a client's behalf (the same values the client could enter; still never read back) */
  .put("/clients/:clientId/:type/setup", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    const def = defOf(c.req.param("type"));
    const cur = def ? await rowOf(clientId, def.key) : undefined;
    if (!def || !cur?.assigned) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ values: valuesInput, enabled: z.boolean().optional() }));
    if (p.values) for (const k of Object.keys(p.values)) if (!def.fields.some((f) => f.key === k)) throw new HTTPException(400, { message: "unknown_field" });
    const row = await saveValues(clientId, def, a.user.id, p);
    await audit(a.user.id, "client_integration.admin_updated", clientId, { type: def.key, fields: p.values ? Object.keys(p.values) : undefined, enabled: p.enabled });
    return c.json(viewOf(def, row));
  })
  .post("/clients/:clientId/:type/setup/test", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    if (!rateLimit(`client-integration-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const def = defOf(c.req.param("type"));
    const cur = def ? await rowOf(clientId, def.key) : undefined;
    if (!def || !cur?.assigned) throw new HTTPException(404, { message: "not_found" });
    const result = await runTest(clientId, def);
    await audit(a.user.id, "client_integration.tested", clientId, { type: def.key, ok: result.ok, byAdmin: true });
    return c.json({ ...result, view: viewOf(def, await rowOf(clientId, def.key)) });
  })
  // Monday, two ways: what it does is coded per client (server/lib/mondaySync/handlers)
  .get("/clients/:clientId/monday/sync", requirePermission("admin.clients"), async (c) => c.json(await syncStatus(zUuid.parse(c.req.param("clientId")))))
  .post("/clients/:clientId/monday/sync", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    if (!rateLimit(`monday-sync:${a.user.id}`, 6, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const r = await runClient(clientId, a.user.id);
    return c.json({ ...r, status: await syncStatus(clientId) });
  })
  .get("/clients/:clientId/monday/sync-map", requirePermission("admin.clients"), async (c) => c.json(await syncMapOf(zUuid.parse(c.req.param("clientId")))))
  /** When the two-way sync starts (YYYY-MM-DD) and whether portal tickets go to Monday: decided by AKAB (admin.clients) */
  .put("/clients/:clientId/monday/sync-settings", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    const p = await body(c, z.object({ syncFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), pushPortal: z.boolean() }));
    if (p.pushPortal && !p.syncFrom) throw new HTTPException(400, { message: "sync_from_required" });
    await setSyncSettings(clientId, p);
    await audit(a.user.id, "client_integration.monday_sync_settings", clientId, p);
    return c.json(await syncStatus(clientId));
  })
  .delete("/clients/:clientId/:type/setup", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const clientId = zUuid.parse(c.req.param("clientId"));
    const def = defOf(c.req.param("type"));
    const cur = def ? await rowOf(clientId, def.key) : undefined;
    if (!def || !cur?.assigned) throw new HTTPException(404, { message: "not_found" });
    await clearValues(clientId, def.key, a.user.id);
    await audit(a.user.id, "client_integration.disconnected", clientId, { type: def.key, byAdmin: true });
    return c.json(viewOf(def, await rowOf(clientId, def.key)));
  })
  /** One switch per integration: available to clients at all, or hidden from every one of them without losing what they entered */
  .put("/types/:type/available", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const def = defOf(c.req.param("type"));
    if (!def) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ available: z.boolean() }));
    await setTypeAvailable(def.key, p.available, a.user.id);
    await audit(a.user.id, "client_integration.type_available", null, { type: def.key, available: p.available });
    return c.json({ type: def.key, available: p.available });
  })
  /** Makes one integration available to every active client (the ones that already have it stay as they are) */
  .post("/types/:type/assign-all", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const def = defOf(c.req.param("type"));
    if (!def) throw new HTTPException(404, { message: "not_found" });
    const ids = (await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.active, true))).map((r) => r.id);
    await setAssigned(ids, def.key, true, a.user.id);
    await audit(a.user.id, "client_integration.assigned_all", null, { type: def.key, clients: ids.length });
    return c.json({ clients: ids.length });
  });

async function setAssigned(clientIds: string[], type: string, assigned: boolean, actorId: string) {
  if (!clientIds.length) return;
  const d = db();
  const have = new Set((await d.select({ id: schema.clientIntegrations.clientId }).from(schema.clientIntegrations).where(and(inArray(schema.clientIntegrations.clientId, clientIds), eq(schema.clientIntegrations.type, type)))).map((r) => r.id));
  const missing = clientIds.filter((id) => !have.has(id));
  if (missing.length) await d.insert(schema.clientIntegrations).values(missing.map((clientId) => ({ clientId, type, assigned, assignedBy: actorId })));
  // an integration taken away is switched off (what the company entered is kept for if it comes back)
  await d
    .update(schema.clientIntegrations)
    .set(assigned ? { assigned: true, assignedBy: actorId, updatedAt: new Date() } : { assigned: false, enabled: false, updatedAt: new Date() })
    .where(and(inArray(schema.clientIntegrations.clientId, clientIds), eq(schema.clientIntegrations.type, type)));
}
