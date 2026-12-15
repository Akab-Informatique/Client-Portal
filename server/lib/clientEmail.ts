import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { render, templateDef, templateText, type Locale, type Rendered, type TemplateKey, type TemplateText } from "./emailTemplates.ts";

/**
 * Emails written to a client company's contacts can use the company's own templates.
 *
 * Each company says how its emails are written (`clients.email_templates`):
 *  - null    = as its parent company (and, at the top, the general templates of Admin › Courriels);
 *  - custom  = its own copies (`client_email_templates`); a template it has no copy of comes from its parent, then the general one;
 *  - general = the general templates, whatever its parent does.
 * A child company whose own setting is empty therefore follows its parent's custom copies.
 *
 * The new-ticket acknowledgement (workflow) follows the same chain (`clients.ticket_reply`: null = as the parent, else on).
 */

/** The templates a company may have its own copy of (the ones written to a client's contacts) */
export const CLIENT_TEMPLATE_KEYS: TemplateKey[] = ["ticketReceived"];
export const clientTemplateAllowed = (key: string) => (CLIENT_TEMPLATE_KEYS as string[]).includes(key);

type Link = { id: string; name: string; parentId: string | null; emailTemplates: "custom" | "general" | null; ticketReply: "on" | "off" | null };
const MAX_DEPTH = 6;

/** The company, then its parent, grand-parent… (6 at most, never twice) */
export async function chainOf(clientId: string): Promise<Link[]> {
  const out: Link[] = [];
  let id: string | null = clientId;
  while (id && out.length < MAX_DEPTH && !out.some((x) => x.id === id)) {
    const [c] = await db()
      .select({ id: schema.clients.id, name: schema.clients.name, parentId: schema.clients.parentId, emailTemplates: schema.clients.emailTemplates, ticketReply: schema.clients.ticketReply })
      .from(schema.clients)
      .where(eq(schema.clients.id, id));
    if (!c) break;
    out.push(c);
    id = c.parentId;
  }
  return out;
}

async function ownCopy(clientId: string, key: TemplateKey, locale: Locale): Promise<TemplateText | null> {
  const t = schema.clientEmailTemplates;
  const [row] = await db().select().from(t).where(and(eq(t.clientId, clientId), eq(t.key, key), eq(t.locale, locale)));
  return row ? { subject: row.subject, body: row.body, action: row.action } : null;
}

export type TemplateSource = { kind: "own" | "parent" | "general"; clientId: string | null; name: string | null };

/**
 * The text a company's email uses, and where it comes from. `skipSelf` reads what the company would get without its own
 * copy (what « restore » goes back to in its editor).
 */
export async function resolveTemplate(clientId: string, key: TemplateKey, locale: Locale, skipSelf = false): Promise<{ text: TemplateText; source: TemplateSource }> {
  const chain = await chainOf(clientId);
  for (const [i, c] of chain.entries()) {
    if (c.emailTemplates === "general") break;
    if (c.emailTemplates !== "custom" || (skipSelf && i === 0)) continue;
    const copy = await ownCopy(c.id, key, locale);
    if (copy) return { text: copy, source: { kind: i === 0 ? "own" : "parent", clientId: c.id, name: c.name } };
  }
  return { text: await templateText(key, locale), source: { kind: "general", clientId: null, name: null } };
}

/** A template rendered for a company's contact (its own copy, its parent's, or the general one) */
export async function renderForClient(clientId: string | null, key: TemplateKey, locale: Locale, vars: Record<string, string>): Promise<Rendered> {
  const def = templateDef(key)!;
  const text = clientId && clientTemplateAllowed(key) ? (await resolveTemplate(clientId, key, locale)).text : await templateText(key, locale);
  return render(def, locale, text, vars);
}

/** Does the new-ticket acknowledgement go to this company's contacts? (its own setting, else its parent's…, else yes) */
export async function ticketReplyOf(clientId: string): Promise<{ on: boolean; from: { clientId: string; name: string } | null }> {
  for (const c of await chainOf(clientId)) if (c.ticketReply) return { on: c.ticketReply === "on", from: { clientId: c.id, name: c.name } };
  return { on: true, from: null };
}

/** How a company's emails are written: its own setting and what it comes to (for the screen) */
export async function emailSettingsOf(clientId: string) {
  const chain = await chainOf(clientId);
  const self = chain[0];
  if (!self) return null;
  // the company whose setting decides: the first one that says something
  const decider = chain.find((c) => c.emailTemplates != null) ?? null;
  const reply = await ticketReplyOf(clientId);
  return {
    templates: self.emailTemplates ?? "inherit",
    ticketReply: self.ticketReply ?? "inherit",
    hasParent: chain.length > 1,
    parentName: chain[1]?.name ?? null,
    effective: {
      templates: decider?.emailTemplates ?? "general",
      templatesFrom: decider && decider.id !== self.id ? decider.name : null,
      ticketReply: reply.on,
      ticketReplyFrom: reply.from && reply.from.clientId !== self.id ? reply.from.name : null,
    },
  };
}

/** The client of a ticket's company (the ticket source's company id) */
export async function clientOfCompany(companyId: number): Promise<string | null> {
  const [c] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.autotaskId, companyId));
  return c?.id ?? null;
}
