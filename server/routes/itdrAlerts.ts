import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";
import { isGuid } from "../lib/m365Tenant.ts";
import { tenantView } from "../lib/itdr/tenants.ts";
import { actionFor, ackAlert, assignAlert, getSettings, popupFor, saveSettings, takeAlert } from "../lib/itdr/alerting.ts";
import { DETECTION_KINDS, OWN_TENANT, RESPONSE_ACTIONS, SEVERITIES } from "../../shared/itdr.ts";

/** ITDR alert pop-up (seen / assign / take charge) and the per-tenant alerting settings. Staff only; each route has its own right. */

const limit = (c: Context<AppEnv>, what: string, n: number, windowMs = 3_600_000) => {
  if (!rateLimit(`itdr:${what}:${auth(c).user.id}`, n, windowMs).ok) throw new HTTPException(429, { message: "rate_limited" });
};

async function tenantId(c: Context<AppEnv>): Promise<string> {
  const id = c.req.param("t") ?? "";
  if (id !== OWN_TENANT && !isGuid(id)) throw new HTTPException(404, { message: "not_found" });
  const t = await tenantView(id).catch(() => null);
  if (!t) throw new HTTPException(404, { message: "not_found" });
  return t.id;
}

const sev = z.enum(SEVERITIES as [string, ...string[]]);
const settingsBody = z.object({
  alerting: z
    .object({
      enabled: z.boolean().optional(),
      ticketMinSeverity: sev.optional(),
      popupMinSeverity: sev.optional(),
      teamsMinSeverity: sev.optional(),
      previewMode: z.boolean().optional(),
      channels: z.object({ email: z.boolean().optional(), sms: z.boolean().optional(), teams: z.boolean().optional() }).optional(),
      recipients: z.array(z.string().uuid()).max(100).optional(),
    })
    .optional(),
  playbooks: z
    .object({
      enabled: z.boolean().optional(),
      mode: z.enum(["watch", "act"]).optional(),
      minSeverity: sev.optional(),
      maxPerHour: z.number().int().min(1).max(100).optional(),
      includePrivileged: z.boolean().optional(),
      rules: z.partialRecord(z.enum(DETECTION_KINDS as unknown as [string, ...string[]]), z.array(z.enum(RESPONSE_ACTIONS as unknown as [string, ...string[]])).max(5)).optional(),
    })
    .optional(),
  purgeEnabled: z.boolean().optional(),
});

export const itdrAlertRoutes = new Hono<AppEnv>()
  .get("/popup", requirePermission("itdr.view"), async (c) => {
    limit(c, "popup", 600, 3_600_000);
    return c.json(await popupFor(auth(c).user.id));
  })
  .get("/action/:alertId", requirePermission("itdr.view"), async (c) => {
    limit(c, "action", 300);
    return c.json(await actionFor(auth(c).user.id, c.req.param("alertId")));
  })
  .post("/popup/:id/ack", requirePermission("itdr.view"), async (c) => {
    limit(c, "popupwrite", 120);
    await ackAlert(auth(c).user.id, c.req.param("id"));
    return c.json({ ok: true });
  })
  .post("/popup/:id/assign", requirePermission("itdr.respond"), async (c) => {
    limit(c, "popupwrite", 120);
    const p = await body(c, z.object({ personId: z.string().uuid() }));
    await assignAlert(auth(c), c.req.param("id"), p.personId);
    return c.json({ ok: true });
  })
  .post("/popup/:id/take", requirePermission("itdr.view"), async (c) => {
    limit(c, "popupwrite", 120);
    const r = await takeAlert(auth(c), c.req.param("id"));
    return c.json({ ok: true, ticketId: r.ticketId });
  })
  .get("/tenants/:t/settings", requirePermission("itdr.respond"), async (c) => {
    limit(c, "settings", 300);
    return c.json(await getSettings(await tenantId(c)));
  })
  .put("/tenants/:t/settings", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantId(c);
    limit(c, "settingswrite", 60);
    const p = await body(c, settingsBody);
    return c.json(await saveSettings(auth(c).user.id, t, p as Parameters<typeof saveSettings>[2]));
  });
