import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";
import { db, schema } from "../db/index.ts";
import { isGuid } from "../lib/m365Tenant.ts";
import { isDemoOwn, tenantView } from "../lib/itdr/tenants.ts";
import { asHttp } from "../lib/itdr/actions.ts";
import { purgeSent, sentMail, PURGE_MAX_MESSAGES } from "../lib/itdr/mail.ts";
import { getSettings } from "../lib/itdr/alerting.ts";
import { OWN_TENANT, type ActionLogRow, type TenantView } from "../../shared/itdr.ts";

/** ITDR response routes: what a user sent, retrieving it from internal mailboxes, and the log of what was done. Mounted at /api/itdr. */

const limit = (c: Context<AppEnv>, what: string, perHour: number) => {
  if (!rateLimit(`itdr:${what}:${auth(c).user.id}`, perHour, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};

async function tenantOf(c: Context<AppEnv>): Promise<TenantView> {
  const id = c.req.param("t") ?? "";
  if (id !== OWN_TENANT && !isGuid(id)) throw new HTTPException(404, { message: "not_found" });
  const t = await tenantView(id).catch(() => null);
  if (!t) throw new HTTPException(404, { message: "not_found" });
  return t;
}

const demoOwn = async (t: TenantView) => t.id === OWN_TENANT && (await isDemoOwn().catch(() => false));

export const itdrResponseRoutes = new Hono<AppEnv>()
  .get("/tenants/:t/users/:id/sent", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantOf(c);
    limit(c, "sent", 120);
    const id = c.req.param("id") ?? "";
    if (!isGuid(id)) throw new HTTPException(400, { message: "invalid_user" });
    const raw = Number.parseInt(c.req.query("hours") ?? "24", 10);
    const hours = Math.min(168, Math.max(1, Number.isFinite(raw) ? raw : 24));
    const demo = await demoOwn(t);
    const capable = demo || (t.ready && t.capabilities.mail_forensics?.ok === true);
    if (!capable) return c.json({ items: [], capable: false });
    try {
      return c.json({ items: await sentMail(t.id, id, hours), capable: true });
    } catch (e) {
      return asHttp(e);
    }
  })

  .post("/tenants/:t/users/:id/purge", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantOf(c);
    const a = auth(c);
    limit(c, "purge", 30);
    const id = c.req.param("id") ?? "";
    if (!isGuid(id)) throw new HTTPException(400, { message: "invalid_user" });
    const p = await body(c, z.object({ confirm: z.boolean().optional(), internetMessageIds: z.array(z.string().trim().min(3).max(400)).min(1).max(500), hard: z.boolean().optional() }));
    if (p.confirm !== true) throw new HTTPException(400, { message: "confirm_required" });
    const settings = await getSettings(t.id);
    if (!settings.purgeEnabled) throw new HTTPException(409, { message: "purge_disabled" });
    if (p.internetMessageIds.length > PURGE_MAX_MESSAGES) throw new HTTPException(400, { message: "too_many_messages" });
    const demo = await demoOwn(t);
    if (!demo && !(t.ready && t.capabilities.mail_purge?.ok === true)) throw new HTTPException(409, { message: "mail_purge_unavailable" });
    try {
      return c.json(await purgeSent({ actorId: a.user.id, tenant: t.id, userId: id, internetMessageIds: p.internetMessageIds, hard: p.hard }));
    } catch (e) {
      return asHttp(e);
    }
  })

  .get("/tenants/:t/actions", requirePermission("itdr.view"), async (c) => {
    const t = await tenantOf(c);
    limit(c, "actions", 600);
    const n = Math.min(Math.max(Number.parseInt(c.req.query("limit") ?? "", 10) || 50, 1), 200);
    const rows = await db()
      .select({ r: schema.itdrActionLog, actor: schema.users.name })
      .from(schema.itdrActionLog)
      .leftJoin(schema.users, eq(schema.users.id, schema.itdrActionLog.actorId))
      .where(eq(schema.itdrActionLog.tenant, t.id))
      .orderBy(desc(schema.itdrActionLog.at))
      .limit(n);
    const items: ActionLogRow[] = rows.map(({ r, actor }) => ({
      id: r.id,
      at: r.at.toISOString(),
      action: r.action,
      mode: r.mode === "act" || r.mode === "watch" ? r.mode : "manual",
      ok: r.ok,
      error: r.error,
      upn: r.upn,
      alertId: r.alertId,
      actor: actor ?? null,
      detail: (r.detail ?? {}) as Record<string, unknown>,
    }));
    return c.json({ items });
  });
