import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { clientTemplateAllowed, emailSettingsOf, resolveTemplate } from "../lib/clientEmail.ts";
import { templateRoutes, type TemplateStore } from "./emailTemplateRoutes.ts";

/**
 * A client company's emails (CRM › client › Info › Courriels aux contacts): its own copies of the templates written to
 * its contacts (inherited by its children), and the new-ticket acknowledgement on / off. Staff only; reading needs
 * crm.view, any change crm.edit. The id is always checked against the clients table.
 */
const zSettings = z
  .object({
    templates: z.enum(["inherit", "custom", "general"]).optional(),
    ticketReply: z.enum(["inherit", "on", "off"]).optional(),
  })
  .strict();

async function clientOr404(id: string) {
  if (!z.string().uuid().safeParse(id).success) throw new HTTPException(404, { message: "not_found" });
  const [c] = await db().select({ id: schema.clients.id, name: schema.clients.name, emailTemplates: schema.clients.emailTemplates }).from(schema.clients).where(eq(schema.clients.id, id));
  if (!c) throw new HTTPException(404, { message: "not_found" });
  return c;
}

/** One company's copies, as the template editor sees them */
async function clientStore(c: Context<AppEnv>): Promise<TemplateStore> {
  const client = await clientOr404(c.req.param("id") ?? "");
  const t = schema.clientEmailTemplates;
  return {
    current: async (key, l) => (await resolveTemplate(client.id, key, l)).text,
    baseline: async (key, l) => (await resolveTemplate(client.id, key, l, true)).text,
    edited: () => db().select({ key: t.key, locale: t.locale }).from(t).where(eq(t.clientId, client.id)),
    async save(key, locale, p, userId) {
      // its own copies only count while its templates are « custom »
      if (client.emailTemplates !== "custom") throw new HTTPException(409, { message: "custom_off" });
      const values = { subject: p.subject, body: p.body, action: p.action, updatedBy: userId, updatedAt: new Date() };
      await db().insert(t).values({ clientId: client.id, key, locale, ...values }).onConflictDoUpdate({ target: [t.clientId, t.key, t.locale], set: values });
    },
    async remove(key, locale) {
      await db().delete(t).where(and(eq(t.clientId, client.id), eq(t.key, key), eq(t.locale, locale)));
    },
    audit: { prefix: "crm.client_template", target: () => client.id },
  };
}

export const clientEmailRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("crm.view"))
  // every change (including the preview and test of an unsaved text) needs crm.edit
  .use("*", async (c, next) => {
    if (c.req.method !== "GET" && !auth(c).permissions.includes("crm.edit")) throw new HTTPException(403, { message: "forbidden" });
    await next();
  })

  .get("/:id/settings", async (c) => {
    const client = await clientOr404(c.req.param("id"));
    return c.json(await emailSettingsOf(client.id));
  })

  .put("/:id/settings", async (c) => {
    const a = auth(c);
    const client = await clientOr404(c.req.param("id"));
    const p = await body(c, zSettings);
    const set: { emailTemplates?: "custom" | "general" | null; ticketReply?: "on" | "off" | null } = {};
    if (p.templates) set.emailTemplates = p.templates === "inherit" ? null : p.templates;
    if (p.ticketReply) set.ticketReply = p.ticketReply === "inherit" ? null : p.ticketReply;
    if (Object.keys(set).length) await db().update(schema.clients).set(set).where(eq(schema.clients.id, client.id));
    await audit(a.user.id, "crm.client_email_settings", client.id, p);
    return c.json(await emailSettingsOf(client.id));
  })

  // the usual template editor routes, on this company's own copies
  .route("/:id", templateRoutes(clientTemplateAllowed, undefined, clientStore));
