import { and, asc, eq, isNull, lte } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { audit } from "./audit.ts";
import { createItems } from "./checklist.ts";
import { contractsOfCompany, setTicketContract } from "./contracts.ts";
import { ticketsLocal } from "./localTickets.ts";
import { notify } from "./notify.ts";
import { ticketSource } from "./ticketSource.ts";
import { todayQc } from "./timesheets.ts";

export type PlannedRow = typeof schema.plannedTickets.$inferSelect;

/**
 * Makes the real ticket of a planned one, once. The row is claimed first (pending → released), so two passes (the daily tick and a
 * "create now" click) never make two tickets; when the ticket cannot be made the row goes back to pending with the reason, and the
 * daily tick leaves it alone until a person looks at it.
 */
export async function releasePlanned(id: string, by: string | null): Promise<{ id: number; number: string } | null> {
  const claimed = await db()
    .update(schema.plannedTickets)
    .set({ status: "released", releasedAt: new Date(), error: null, updatedAt: new Date() })
    .where(and(eq(schema.plannedTickets.id, id), eq(schema.plannedTickets.status, "pending")))
    .returning();
  const p = claimed[0];
  if (!p) return null;
  try {
    const src = await ticketSource({ all: true });
    const made = await src.createSystem({
      title: p.title,
      description: p.description,
      companyId: p.companyId,
      contactId: p.contactId,
      priority: p.priority,
      queue: p.queue,
      assigneeId: p.assigneeId,
      dueDate: p.dueOn,
      contractId: p.contractId,
      source: p.source,
    });
    // a ticket our staff plan is ours: it stays in their view even when its company is self-managed
    if (await ticketsLocal()) await db().update(schema.tickets).set({ akabTakenAt: new Date() }).where(eq(schema.tickets.id, made.id));
    await createItems(made.id, p.checklist, p.createdBy);
    if (p.term === "long") {
      await db()
        .insert(schema.ticketMeta)
        .values({ ticketId: made.id, term: "long", updatedBy: p.createdBy })
        .onConflictDoUpdate({ target: schema.ticketMeta.ticketId, set: { term: "long", updatedAt: new Date() } });
    }
    const list = await contractsOfCompany(p.companyId);
    const mine = (p.contractId ? list.find((k) => k.sourceId === p.contractId) : undefined) ?? list.find((k) => k.isDefault);
    if (mine) await setTicketContract(made.id, mine.id, p.createdBy);
    await db().update(schema.plannedTickets).set({ ticketId: made.id, ticketNumber: made.number, updatedAt: new Date() }).where(eq(schema.plannedTickets.id, id));
    await audit(by, "planned_ticket.released", id, { ticketId: made.id, number: made.number, by: by ? "person" : "daily run" });
    // who is told: the technician it is for, else whoever planned it
    const who = [p.assigneeId ?? p.createdBy].filter((x): x is string => Boolean(x));
    await notify(who, { type: "ticket.planned", data: { number: made.number, title: p.title.slice(0, 200), company: p.companyName }, link: `/tickets?t=${made.id}` });
    return made;
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    await db().update(schema.plannedTickets).set({ status: "pending", releasedAt: null, error: why, updatedAt: new Date() }).where(eq(schema.plannedTickets.id, id));
    await audit(by, "planned_ticket.release_failed", id, { why });
    throw e;
  }
}

/** Every minute: the planned tickets whose day has come become real tickets (Québec day; a failed one waits for a person). */
export async function plannedTick(today = todayQc()): Promise<number> {
  const due = await db()
    .select({ id: schema.plannedTickets.id })
    .from(schema.plannedTickets)
    .where(and(eq(schema.plannedTickets.status, "pending"), lte(schema.plannedTickets.showOn, today), isNull(schema.plannedTickets.error)))
    .orderBy(asc(schema.plannedTickets.showOn), asc(schema.plannedTickets.createdAt));
  let made = 0;
  for (const r of due) {
    try {
      if (await releasePlanned(r.id, null)) made++;
    } catch (e) {
      console.warn("[planned tickets] could not make", r.id, e instanceof Error ? e.message : e);
    }
  }
  return made;
}
