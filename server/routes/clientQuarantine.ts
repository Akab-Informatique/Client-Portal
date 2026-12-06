import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { ExoError, exoReady, exoSettings, fetchOne, isProtected, linkOfClient, listQuarantine, releaseMessages, resolveTenant, type ExoSettings, type QuarantineItem } from "../lib/exoQuarantine.ts";

/**
 * Client portal › Quarantaine courriel: the company reads the Microsoft 365 quarantine of ITS OWN tenant (the link AKAB made for it, with the
 * client switch on). Always the company of the session, never an id from the browser. A person sees only the mail addressed to them
 * (`clientQuarantine.view`); with `clientQuarantine.all` they see the whole company's. Spam and bulk mail can be released by whoever may
 * (`clientQuarantine.release`); phishing and malware are never released from here: they become a ticket for AKAB.
 */
const DANGER = new Set(["malware", "phish", "highconfphish", "highconfspam"]);
const dangerous = (type: string) => DANGER.has(type.replace(/\s/g, "").toLowerCase());

async function mine(c: Context<AppEnv>): Promise<{ s: ExoSettings; tenant: string; clientId: string; label: string; email: string; all: boolean; name: string; userId: string }> {
  const a = auth(c);
  if (a.user.kind !== "client" || !a.user.clientId || a.viewAs) throw new HTTPException(403, { message: "Forbidden" });
  const s = await exoSettings();
  const found = exoReady(s) ? linkOfClient(s, a.user.clientId) : undefined;
  if (!found || found[1].clientAccess !== true) throw new HTTPException(404, { message: "not_found" });
  const tenant = await resolveTenant(found[1].tenantId).catch((e) => {
    throw new HTTPException(502, { message: e instanceof ExoError ? e.code : "exo_failed" });
  });
  return { s, tenant, clientId: a.user.clientId, label: found[1].label, email: a.user.email.toLowerCase(), all: a.permissions.includes("clientQuarantine.all"), name: a.user.name, userId: a.user.id };
}
const limit = (c: Context<AppEnv>, what: string, n: number) => {
  if (!rateLimit(`client-quarantine:${what}:${auth(c).user.id}`, n, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};
const view = (m: QuarantineItem, canRelease: boolean) => ({ id: m.id, sender: m.sender, recipients: m.recipients, subject: m.subject, size: m.size, receivedAt: m.receivedAt, expiresAt: m.expiresAt, type: m.type, released: m.released, requested: m.requested, danger: dangerous(m.type), canRelease: canRelease && !m.released && !dangerous(m.type) });
/** what this person may see of a message: the company's own addresses only for `all`, else only what is addressed to them */
const seen = (m: QuarantineItem, w: { all: boolean; email: string; s: ExoSettings }) => !isProtected(m, w.s.protectedAddresses) && (w.all || m.recipients.includes(w.email));

const ids = z.array(z.string().regex(/^[0-9a-fA-F-]{36}\\[0-9a-fA-F-]{36}$/, "invalid")).min(1).max(20);

export const clientQuarantineRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("clientQuarantine.view"))
  .get("/status", async (c) => {
    const w = await mine(c);
    return c.json({ label: w.label, all: w.all, email: w.email, canRelease: auth(c).permissions.includes("clientQuarantine.release") });
  })
  .get("/messages", async (c) => {
    limit(c, "list", 30);
    const w = await mine(c);
    const days = Math.min(30, Math.max(1, Number(c.req.query("days")) || 7));
    const can = auth(c).permissions.includes("clientQuarantine.release");
    try {
      // a person asks Exchange for their own address only; the answer is checked again here
      const all = await listQuarantine(w.s, w.tenant, days, w.all ? {} : { recipient: w.email });
      return c.json({ messages: all.messages.filter((m) => seen(m, w)).map((m) => view(m, can)), more: all.more, days, all: w.all });
    } catch (e) {
      throw new HTTPException(502, { message: e instanceof ExoError ? e.code : "exo_failed" });
    }
  })
  /** Release what is safe to release; what is dangerous becomes a ticket for AKAB (one ticket for the whole call) */
  .post("/release", requirePermission("clientQuarantine.release"), async (c) => {
    limit(c, "release", 10);
    const w = await mine(c);
    const p = await body(c, z.object({ ids }));
    const done: { id: string; status: "released" | "requested" | "refused"; error?: string }[] = [];
    const toRequest: QuarantineItem[] = [];
    const toRelease: QuarantineItem[] = [];
    for (const id of p.ids) {
      const m = await fetchOne(w.s, w.tenant, id);
      if (!m || !seen(m, w) || m.released) {
        done.push({ id, status: "refused" });
        continue;
      }
      (dangerous(m.type) ? toRequest : toRelease).push(m);
    }
    for (const m of toRelease) {
      // a person releases to themselves only; with the company-wide right it goes to the message's own recipients
      const r = (await releaseMessages(w.s, w.tenant, [m.id], { reportFalsePositive: false, ...(w.all ? {} : { to: w.email }) }))[0]!;
      done.push({ id: m.id, status: r.ok ? "released" : "refused", error: r.ok ? undefined : r.error?.slice(0, 160) });
      await audit(w.userId, "client_quarantine.released", null, { client: w.label, message: m.id, ok: r.ok });
    }
    let ticket: string | null = null;
    if (toRequest.length > 0) {
      ticket = await requestTicket(w, toRequest);
      for (const m of toRequest) {
        done.push(ticket ? { id: m.id, status: "requested" } : { id: m.id, status: "refused", error: "ticket_failed" });
        if (ticket) await audit(w.userId, "client_quarantine.release_requested", null, { client: w.label, message: m.id, type: m.type, ticket });
      }
    }
    return c.json({ results: done, released: done.filter((x) => x.status === "released").length, requested: done.filter((x) => x.status === "requested").length, refused: done.filter((x) => x.status === "refused").length, ticket });
  });

/** A ticket for AKAB: who asks, which messages, and how to find them. Nothing is released. */
async function requestTicket(w: { clientId: string; label: string; email: string; name: string }, list: QuarantineItem[]): Promise<string | null> {
  const [cl] = await db().select({ companyId: schema.clients.autotaskId }).from(schema.clients).where(eq(schema.clients.id, w.clientId));
  if (cl?.companyId == null) return null;
  try {
    const src = await ticketSource({ all: true });
    const o = await src.options();
    const priority = (o.priorities.find((x) => x.kind === "high") ?? o.priorities.find((x) => x.kind === "medium") ?? o.priorities[0])?.value ?? "";
    const contact = await src.contactByEmail(w.email).catch(() => null);
    const due = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
    const lines = list.map((m) => `- ${m.subject || "(sans objet)"} | de ${m.sender} | à ${m.recipients.join(", ")} | ${m.type} | reçu ${m.receivedAt}\n  Identité Microsoft : ${m.id}`);
    const made = await src.createSystem({
      title: `Demande de libération de quarantaine (${list.length}) — ${w.label}`.slice(0, 250),
      description: `${w.name} <${w.email}> demande la libération de ${list.length} message(s) mis en quarantaine par Microsoft 365 comme dangereux (hameçonnage ou logiciel malveillant). Rien n'a été libéré : à vérifier avant de décider (page INKY › Quarantaine › Quarantaine Microsoft 365).\n\n${lines.join("\n")}`.slice(0, 7800),
      companyId: cl.companyId,
      contactId: contact?.contactId ?? null,
      priority,
      queue: "",
      assigneeId: null,
      dueDate: due,
      source: "email",
    });
    return made.number;
  } catch {
    return null;
  }
}
