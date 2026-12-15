import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { sendMail, type Mail } from "../lib/mail.ts";
import { emailLogoForPreview, render, TEMPLATES, templateDef, templateText, type Locale, type TemplateDef, type TemplateKey, type TemplateText } from "../lib/emailTemplates.ts";
import type { Context } from "hono";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";

const zLocale = z.enum(["fr", "en"]);
const zTemplateText = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(10_000),
  action: z.string().trim().max(80).default(""),
});

/** Where the texts live: the general templates, or one client company's own copies */
export type TemplateStore = {
  /** The text in use */
  current(key: TemplateKey, locale: Locale): Promise<TemplateText>;
  /** What « restore » goes back to */
  baseline(key: TemplateKey, locale: Locale): Promise<TemplateText>;
  /** The (key, locale) pairs that have their own text here */
  edited(): Promise<{ key: string; locale: string }[]>;
  save(key: TemplateKey, locale: Locale, text: TemplateText, userId: string): Promise<void>;
  remove(key: TemplateKey, locale: Locale): Promise<void>;
  /** Audit target and action prefix */
  audit: { prefix: string; target: (key: string) => string };
};

/** The general templates (Admin › Courriels) */
export const generalStore: TemplateStore = {
  current: (key, l) => templateText(key, l),
  baseline: async (key, l) => templateDef(key)!.defaults[l],
  edited: () => db().select({ key: schema.emailTemplates.key, locale: schema.emailTemplates.locale }).from(schema.emailTemplates),
  async save(key, locale, p, userId) {
    const values = { subject: p.subject, body: p.body, action: p.action, updatedBy: userId, updatedAt: new Date() };
    await db()
      .insert(schema.emailTemplates)
      .values({ key, locale, ...values })
      .onConflictDoUpdate({ target: [schema.emailTemplates.key, schema.emailTemplates.locale], set: values });
  },
  async remove(key, locale) {
    await db().delete(schema.emailTemplates).where(and(eq(schema.emailTemplates.key, key), eq(schema.emailTemplates.locale, locale)));
  },
  audit: { prefix: "email.template", target: (key) => key },
};

/**
 * The email template routes (list, read, save, restore, preview, test). Admin › Email gets them all; Admin › Facturation
 * gets only the invoicing ones (`allowed`), under its own right.
 */
export function templateRoutes(allowed: (key: string) => boolean = () => true, sender?: () => Promise<Partial<Mail>>, storeOf: (c: Context<AppEnv>) => Promise<TemplateStore> = async () => generalStore) {
  const getDef = (key: string): TemplateDef => {
    const def = templateDef(key);
    if (!def || !allowed(def.key)) throw new HTTPException(404, { message: "not_found" });
    return def;
  };
  const list = TEMPLATES.filter((t) => allowed(t.key));
  return new Hono<AppEnv>()
  .get("/templates", async (c) => {
    const edited = await (await storeOf(c)).edited();
    return c.json(
      list.map((t) => ({
        key: t.key,
        variables: t.variables,
        edited: { fr: edited.some((e) => e.key === t.key && e.locale === "fr"), en: edited.some((e) => e.key === t.key && e.locale === "en") },
      })),
    );
  })

  .get("/templates/:key", async (c) => {
    const def = getDef(c.req.param("key"));
    const store = await storeOf(c);
    const edited = (await store.edited()).filter((e) => e.key === def.key);
    const out = {} as Record<Locale, { current: { subject: string; body: string; action: string }; default: typeof def.defaults.fr; edited: boolean }>;
    for (const l of ["fr", "en"] as const) {
      out[l] = { current: await store.current(def.key, l), default: await store.baseline(def.key, l), edited: edited.some((e) => e.locale === l) };
    }
    return c.json({ key: def.key, variables: def.variables, hasButton: Boolean(def.linkVar), locales: out });
  })

  .put("/templates/:key/:locale", async (c) => {
    const a = auth(c);
    const def = getDef(c.req.param("key"));
    const locale = zLocale.parse(c.req.param("locale"));
    const p = await body(c, zTemplateText);
    const store = await storeOf(c);
    await store.save(def.key, locale, p, a.user.id);
    await audit(a.user.id, `${store.audit.prefix}.updated`, store.audit.target(def.key), { key: def.key, locale });
    return c.json({ ok: true });
  })

  /** Restore the default text. */
  .delete("/templates/:key/:locale", async (c) => {
    const def = getDef(c.req.param("key"));
    const locale = zLocale.parse(c.req.param("locale"));
    const store = await storeOf(c);
    await store.remove(def.key, locale);
    await audit(auth(c).user.id, `${store.audit.prefix}.reset`, store.audit.target(def.key), { key: def.key, locale });
    return c.json({ ok: true });
  })

  /** Render the (unsaved) text with sample values. */
  .post("/templates/:key/:locale/preview", async (c) => {
    const def = getDef(c.req.param("key"));
    const locale = zLocale.parse(c.req.param("locale"));
    const p = await body(c, zTemplateText);
    const r = render(def, locale, p, def.sample[locale]);
    return c.json({ subject: r.subject, html: emailLogoForPreview(r.html) });
  })

  /** Send the (unsaved) text, with sample values, to the signed-in admin. */
  .post("/templates/:key/:locale/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`smtp-test:${a.user.id}`, 10, 15 * 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const def = getDef(c.req.param("key"));
    const locale = zLocale.parse(c.req.param("locale"));
    const p = await body(c, zTemplateText);
    const r = render(def, locale, p, def.sample[locale]);
    const ok = await sendMail({ to: a.user.email, subject: `[TEST] ${r.subject}`, text: r.text, html: r.html, ...(sender ? await sender() : {}) });
    return c.json(ok ? { ok: true, to: a.user.email } : { ok: false, error: "send" });
  });
}
