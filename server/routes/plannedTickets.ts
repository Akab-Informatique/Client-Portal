import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { releasePlanned, type PlannedRow } from "../lib/plannedTickets.ts";
import { SourceError, ticketSource } from "../lib/ticketSource.ts";
import { todayQc } from "../lib/timesheets.ts";
import { body, zUuid } from "../lib/validate.ts";

const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const zPlanned = z.object({
  /** The day the ticket appears (a day after today) */
  showOn: zDate,
  title: z.string().trim().min(1).max(250),
  description: z.string().trim().max(8000).default(""),
  companyId: z.number().int(),
  contactId: z.string().max(60).nullable().optional(),
  priority: z.string().min(1).max(40),
  queue: z.string().max(120).default(""),
  source: z.string().trim().max(40).optional(),
  assigneeId: z.string().max(60).nullable(),
  contractId: z.string().max(60).nullable().optional(),
  term: z.enum(["short", "long"]).default("short"),
  /** The ticket's due day once it exists (not before `showOn`) */
  dueOn: zDate,
  checklist: z
    .array(z.object({ text: z.string().trim().min(1).max(300), dependsOn: z.number().int().min(0).nullable().optional() }))
    .max(50)
    .default([])
    .refine((l) => l.every((x, i) => x.dependsOn == null || x.dependsOn < i), { message: "checklist_dependency" }),
});

const view = (r: PlannedRow) => ({
  id: r.id,
  showOn: r.showOn,
  status: r.status,
  title: r.title,
  description: r.description,
  companyId: r.companyId,
  companyName: r.companyName,
  contactId: r.contactId,
  contactName: r.contactName,
  priority: r.priority,
  queue: r.queue,
  source: r.source,
  assigneeId: r.assigneeId,
  assigneeName: r.assigneeName,
  contractId: r.contractId,
  term: r.term,
  dueOn: r.dueOn,
  checklist: r.checklist,
  ticketId: r.ticketId,
  ticketNumber: r.ticketNumber,
  releasedAt: r.releasedAt?.toISOString() ?? null,
  error: r.error,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

/** What the form says, checked against the ticket source (company, contact, technician, priority, queue, contract) and kept as names. */
async function checked(p: z.infer<typeof zPlanned>) {
  if (p.showOn <= todayQc()) throw new HTTPException(400, { message: "planned_not_future" });
  if (p.dueOn < p.showOn) throw new HTTPException(400, { message: "planned_due_before" });
  const src = await ticketSource({ all: true });
  try {
    const [o, companies, techs] = await Promise.all([src.options(), src.companies(), src.technicians()]);
    if (!o.priorities.some((x) => x.value === p.priority)) throw new HTTPException(400, { message: "Validation failed" });
    if (p.queue && !o.queues.some((x) => x.value === p.queue)) throw new HTTPException(400, { message: "Validation failed" });
    if (p.source) {
      const [known] = await db().select({ key: schema.ticketSources.key }).from(schema.ticketSources).where(eq(schema.ticketSources.key, p.source));
      if (!known) throw new HTTPException(400, { message: "Validation failed" });
    }
    const company = companies.find((c) => c.id === p.companyId);
    if (!company) throw new HTTPException(400, { message: "invalid_company" });
    const contact = p.contactId ? (await src.contacts(company.id)).find((c) => c.id === p.contactId) : null;
    if (p.contactId && !contact) throw new HTTPException(400, { message: "invalid_contact" });
    const person = p.assigneeId ? techs.find((s) => s.id === p.assigneeId) : null;
    if (p.assigneeId && !person) throw new HTTPException(400, { message: "invalid_assignee" });
    if (p.contractId && !(await src.contracts(company.id)).some((x) => x.id === p.contractId)) throw new HTTPException(400, { message: "invalid_contract" });
    return { companyName: company.name, contactName: contact?.name ?? "", assigneeName: person?.name ?? null };
  } catch (e) {
    if (e instanceof SourceError) throw new HTTPException(400, { message: e.code });
    throw e;
  }
}

async function pendingRow(id: string): Promise<PlannedRow> {
  const [row] = await db().select().from(schema.plannedTickets).where(eq(schema.plannedTickets.id, id));
  if (!row) throw new HTTPException(404, { message: "not_found" });
  if (row.status !== "pending") throw new HTTPException(409, { message: "planned_not_pending" });
  return row;
}

/** Planned tickets: tickets written now that only appear (as real tickets) on their day. Seen in Opérations › Planifiés. */
export const plannedTicketRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .get("/", requirePermission("tickets.view"), async (c) => {
    const status = z.enum(["pending", "released", "canceled", "all"]).catch("pending").parse(c.req.query("status"));
    const rows = await db()
      .select()
      .from(schema.plannedTickets)
      .where(status === "all" ? undefined : eq(schema.plannedTickets.status, status))
      .orderBy(status === "pending" ? asc(schema.plannedTickets.showOn) : desc(schema.plannedTickets.updatedAt), asc(schema.plannedTickets.createdAt))
      .limit(500);
    const counts = await db().select({ status: schema.plannedTickets.status, n: sql<number>`count(*)::int` }).from(schema.plannedTickets).groupBy(schema.plannedTickets.status);
    const n = (s: string) => counts.find((x) => x.status === s)?.n ?? 0;
    return c.json({ items: rows.map(view), counts: { pending: n("pending"), released: n("released"), canceled: n("canceled") } });
  })
  /** Just the number waiting (the tab's badge) */
  .get("/count", requirePermission("tickets.view"), async (c) => {
    const [r] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.plannedTickets).where(eq(schema.plannedTickets.status, "pending"));
    return c.json({ pending: r?.n ?? 0 });
  })
  .post("/", requirePermission("tickets.edit"), async (c) => {
    const a = auth(c);
    const p = await body(c, zPlanned);
    const names = await checked(p);
    const [row] = await db()
      .insert(schema.plannedTickets)
      .values({
        showOn: p.showOn,
        title: p.title,
        description: p.description,
        companyId: p.companyId,
        companyName: names.companyName,
        contactId: p.contactId ?? null,
        contactName: names.contactName,
        priority: p.priority,
        queue: p.queue,
        source: p.source ?? "phone",
        assigneeId: p.assigneeId,
        assigneeName: names.assigneeName,
        contractId: p.contractId ?? null,
        term: p.term,
        dueOn: p.dueOn,
        checklist: p.checklist,
        createdBy: a.user.id,
      })
      .returning();
    await audit(a.user.id, "planned_ticket.created", row!.id, { showOn: p.showOn, companyId: p.companyId });
    return c.json(view(row!), 201);
  })
  .put("/:id", requirePermission("tickets.edit"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    await pendingRow(id);
    const p = await body(c, zPlanned);
    const names = await checked(p);
    const [row] = await db()
      .update(schema.plannedTickets)
      .set({
        showOn: p.showOn,
        title: p.title,
        description: p.description,
        companyId: p.companyId,
        companyName: names.companyName,
        contactId: p.contactId ?? null,
        contactName: names.contactName,
        priority: p.priority,
        queue: p.queue,
        source: p.source ?? "phone",
        assigneeId: p.assigneeId,
        assigneeName: names.assigneeName,
        contractId: p.contractId ?? null,
        term: p.term,
        dueOn: p.dueOn,
        checklist: p.checklist,
        // changed by a person: a failed release is tried again by the daily run
        error: null,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.plannedTickets.id, id), eq(schema.plannedTickets.status, "pending")))
      .returning();
    if (!row) throw new HTTPException(409, { message: "planned_not_pending" });
    await audit(a.user.id, "planned_ticket.updated", id, { showOn: p.showOn });
    return c.json(view(row));
  })
  /** Cancel: it will never become a ticket (the line stays, under "Annulés") */
  .delete("/:id", requirePermission("tickets.edit"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    await pendingRow(id);
    const [row] = await db()
      .update(schema.plannedTickets)
      .set({ status: "canceled", updatedAt: new Date() })
      .where(and(eq(schema.plannedTickets.id, id), eq(schema.plannedTickets.status, "pending")))
      .returning();
    if (!row) throw new HTTPException(409, { message: "planned_not_pending" });
    await audit(a.user.id, "planned_ticket.canceled", id);
    return c.json(view(row));
  })
  /** Bring a canceled one back to the list */
  .post("/:id/restore", requirePermission("tickets.edit"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const [cur] = await db().select().from(schema.plannedTickets).where(eq(schema.plannedTickets.id, id));
    if (!cur) throw new HTTPException(404, { message: "not_found" });
    if (cur.status !== "canceled") throw new HTTPException(409, { message: "planned_not_canceled" });
    // a day already gone is moved to tomorrow (the ticket would otherwise appear at once)
    const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
    const showOn = cur.showOn > todayQc() ? cur.showOn : tomorrow;
    const [row] = await db()
      .update(schema.plannedTickets)
      .set({ status: "pending", showOn, dueOn: cur.dueOn < showOn ? showOn : cur.dueOn, error: null, updatedAt: new Date() })
      .where(and(eq(schema.plannedTickets.id, id), eq(schema.plannedTickets.status, "canceled")))
      .returning();
    if (!row) throw new HTTPException(409, { message: "planned_not_canceled" });
    await audit(a.user.id, "planned_ticket.restored", id, { showOn });
    return c.json(view(row));
  })
  /** Make the ticket now, without waiting for its day (also the way to retry one that failed) */
  .post("/:id/release", requirePermission("tickets.edit"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    await pendingRow(id);
    try {
      const made = await releasePlanned(id, a.user.id);
      if (!made) throw new HTTPException(409, { message: "planned_not_pending" });
      return c.json({ id: made.id, number: made.number });
    } catch (e) {
      if (e instanceof HTTPException) throw e;
      if (e instanceof SourceError) throw new HTTPException(400, { message: e.code });
      throw new HTTPException(502, { message: "planned_release_failed" });
    }
  });
