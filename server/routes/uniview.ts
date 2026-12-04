import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { usersWith } from "../lib/notify.ts";
import { ackAlert, assignAlert, openUniviewTickets, pendingAlerts, runUniviewAutomation } from "../lib/univiewAuto.ts";
import { saveUniviewSettings, testUniview, UniviewError, univiewBackups, univiewOverview, univiewSummary, univiewReady, univiewSettings, type UniviewSettings } from "../lib/uniview.ts";

const adminView = (s: UniviewSettings) => ({ enabled: s.enabled, clientId: s.clientId, hasSecret: Boolean(s.clientSecret), ready: univiewReady(s), lastTest: s.lastTest ?? null, automation: s.automation });

/** Admin › Intégrations › Uniview (admin.integrations): the secret key is sealed and never sent back */
export const univiewAdminRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/", async (c) => c.json(adminView(await univiewSettings())))
  .put("/", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        enabled: z.boolean(),
        clientId: z.string().trim().max(200).optional(),
        /** only sent when it changes */
        clientSecret: z.string().trim().min(8).max(300).optional(),
      }),
    );
    const now = await univiewSettings();
    const clientId = p.clientId ?? now.clientId;
    const clientSecret = p.clientSecret ?? now.clientSecret;
    if (p.enabled && (!clientId || !clientSecret)) throw new HTTPException(400, { message: "uniview_incomplete" });
    await saveUniviewSettings(a.user.id, { enabled: p.enabled, clientId, clientSecret });
    await audit(a.user.id, "integration.uniview.updated", null, { enabled: p.enabled, secretChanged: Boolean(p.clientSecret) });
    return c.json(adminView(await univiewSettings()));
  })
  .put("/automation", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ enabled: z.boolean() }));
    const now = await univiewSettings();
    await saveUniviewSettings(a.user.id, { automation: { ...now.automation, enabled: p.enabled } });
    await audit(a.user.id, "integration.uniview.automation", null, { enabled: p.enabled });
    return c.json(adminView(await univiewSettings()));
  })
  .get("/recipients", async (c) => {
    const ids = await usersWith("staff", "uniview.view");
    const users = ids.length ? await db().select({ id: schema.users.id, name: schema.users.name, email: schema.users.email }).from(schema.users).where(and(inArray(schema.users.id, ids), eq(schema.users.active, true))) : [];
    return c.json({ recipients: (await univiewSettings()).automation.recipients ?? null, users });
  })
  .put("/recipients", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ userIds: z.array(z.string().uuid()).max(200).nullable() }));
    const allowed = new Set(await usersWith("staff", "uniview.view"));
    const userIds = p.userIds ? p.userIds.filter((id) => allowed.has(id)) : null;
    const now = await univiewSettings();
    await saveUniviewSettings(a.user.id, { automation: { ...now.automation, recipients: userIds } });
    await audit(a.user.id, "integration.uniview.recipients", null, { count: userIds ? userIds.length : "all" });
    return c.json({ recipients: userIds });
  })
  .post("/automation/run", async (c) => {
    const a = auth(c);
    if (!rateLimit(`uniview-auto:${a.user.id}`, 5, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const r = await runUniviewAutomation(a.user.id);
    await audit(a.user.id, "integration.uniview.automation_run", null, { opened: r.opened, closed: r.closed, ok: r.ok });
    return c.json(r);
  })
  .post("/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`uniview-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await univiewSettings();
    if (!s.clientId || !s.clientSecret) throw new HTTPException(409, { message: "uniview_incomplete" });
    const r = await testUniview(a.user.id);
    await audit(a.user.id, "integration.uniview.tested", null, { ok: r.ok, devices: r.devices ?? null });
    return c.json(r);
  });

/** The Uniview page (uniview.view) */
export const univiewRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("uniview.view"))
  .get("/status", async (c) => {
    const s = await univiewSettings();
    return c.json({ configured: Boolean(s.clientId && s.clientSecret), enabled: s.enabled, ready: univiewReady(s), lastTest: s.lastTest ?? null });
  })
  .get("/overview", async (c) => {
    const a = auth(c);
    if (!rateLimit(`uniview-ov:${a.user.id}`, 20, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    try {
      return c.json({ ...(await univiewOverview()), tickets: await openUniviewTickets() });
    } catch (e) {
      if (e instanceof UniviewError) {
        if (e.code === "uniview_not_configured") throw new HTTPException(409, { message: e.code });
        throw new HTTPException(e.code === "uniview_rate_limited" ? 429 : e.code === "uniview_unauthorized" ? 401 : 502, { message: e.code });
      }
      throw e;
    }
  })
  .get("/summary", async (c) => {
    try {
      return c.json({ ...(await univiewSummary()), tickets: (await openUniviewTickets()).length });
    } catch (e) {
      if (e instanceof UniviewError) throw new HTTPException(e.code === "uniview_not_configured" ? 409 : 502, { message: e.code });
      throw e;
    }
  })
  .get("/backups", async (c) => {
    const a = auth(c);
    if (!rateLimit(`uniview-bk:${a.user.id}`, 30, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const key = (c.req.query("key") ?? "").trim();
    if (!key || key.length > 200) throw new HTTPException(400, { message: "bad_key" });
    try {
      return c.json({ backups: await univiewBackups(key) });
    } catch (e) {
      if (e instanceof UniviewError) throw new HTTPException(e.code === "uniview_not_configured" ? 409 : 502, { message: e.code });
      throw e;
    }
  })
  .get("/alerts", async (c) => {
    const a = auth(c);
    const src = await ticketSource();
    const [alerts, techs, me] = await Promise.all([pendingAlerts(a.user.id), src.technicians().catch(() => []), src.meId(a).catch(() => null)]);
    return c.json({ alerts, technicians: techs, me });
  })
  .post("/alerts/:id/ack", async (c) => {
    const a = auth(c);
    await ackAlert(a.user.id, c.req.param("id"));
    return c.json({ ok: true });
  })
  .post("/alerts/:id/assign", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ personId: z.string().min(1).max(100).optional() }));
    const src = await ticketSource();
    const me = await src.meId(a).catch(() => null);
    const personId = p.personId ?? me;
    if (!personId) throw new HTTPException(409, { message: "no_technician" });
    if (personId !== me && !(await src.technicians()).some((t) => t.id === personId)) throw new HTTPException(400, { message: "person_invalid" });
    try {
      const r = await assignAlert(c.req.param("id"), personId, a);
      await audit(a.user.id, "uniview.alert_assigned", String(r.ticketId), { personId, self: personId === me });
      return c.json({ ok: true, ticketId: r.ticketId });
    } catch (e) {
      if (e instanceof Error && e.message === "not_found") throw new HTTPException(404, { message: "not_found" });
      throw e;
    }
  });
