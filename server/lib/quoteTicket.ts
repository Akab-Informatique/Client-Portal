import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db, schema } from "../db/index.ts";
import { audit } from "./audit.ts";
import { ticketSource } from "./ticketSource.ts";
import { setTicketContract } from "./contracts.ts";
import { sellHourBank } from "./hourBanks.ts";
import { depositOfProject } from "./projectLinks.ts";
import { getQuote } from "./quotes.ts";
import { syncBillablesNow } from "./billables.ts";
import { projectSaleOf, recurrenceOf } from "../../shared/quotes.ts";

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const tomorrowQc = () => new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const money = (cents: number) => (cents / 100).toLocaleString("fr-CA", { style: "currency", currency: "CAD" });

/**
 * An accepted quote becomes ONE long-term ticket (projects are tickets now): the lines and notes in its description, a checklist with
 * one item per one-time line, the hours sold as a prepaid hours bank tied to the ticket (billed once, less the deposit taken on the
 * hours) and the products as billable charges. A bank the quote already made at acceptance (BANQUE-HEURES line) is tied to the ticket
 * instead of making another, and is not billed again.
 */
export async function quoteToTicket(quoteId: string, actorId: string) {
  const d = db();
  const q = await getQuote(quoteId);
  if (!q) throw new HTTPException(404, { message: "not_found" });
  if (q.status !== "accepted") throw new HTTPException(409, { message: "quote_not_accepted" });
  if (!q.clientId) throw new HTTPException(409, { message: "ticket_needs_client" });
  const [raw] = await d.select({ ticketId: schema.quotes.ticketId, preparedBy: schema.quotes.preparedBy, createdBy: schema.quotes.createdBy }).from(schema.quotes).where(eq(schema.quotes.id, quoteId));
  if (raw?.ticketId) throw new HTTPException(409, { message: "quote_has_ticket" });
  const [client] = await d.select().from(schema.clients).where(eq(schema.clients.id, q.clientId));
  if (!client || client.autotaskId == null) throw new HTTPException(409, { message: "ticket_needs_client" });

  const lines = (q.lines ?? []) as Array<any>;
  const sale = projectSaleOf(lines);
  const once = lines.filter((l) => !l.optional && recurrenceOf(l) === "once");
  const preparer = raw?.preparedBy ?? raw?.createdBy ?? null;
  const [lead] = preparer ? await d.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, preparer), eq(schema.users.kind, "staff"), eq(schema.users.active, true))) : [];
  const leadId = lead?.id ?? actorId;
  const [contact] = q.contactEmail ? await d.select().from(schema.clientContacts).where(and(eq(schema.clientContacts.clientId, client.id), sql`lower(${schema.clientContacts.email}) = ${q.contactEmail.toLowerCase()}`)) : [];

  const src = await ticketSource({ all: true });
  const opts = await src.options();
  const priority = (opts.priorities.find((x) => x.kind === "medium") ?? opts.priorities[0])?.value ?? "";
  const description = [
    `Soumission ${q.number}${q.title ? ` — ${q.title}` : ""}`,
    "",
    ...lines.filter((l) => !l.optional).map((l) => `• ${l.description}${l.details ? ` — ${l.details}` : ""} (× ${l.quantityX100 / 100})`),
    q.notes ? `\n${q.notes}` : "",
    sale.hours ? `\nHeures vendues : ${sale.hours} h` : "",
  ].join("\n").slice(0, 8000);
  const input = { title: `${q.number} — ${q.title || "Projet"}`.slice(0, 250), description, companyId: client.autotaskId, contactId: contact?.autotaskId ?? null, priority, queue: "", assigneeId: leadId, dueDate: tomorrowQc(), contractId: null as string | null, source: "phone" };
  let made: { id: number; number: string };
  try {
    made = await src.createSystem(input);
  } catch (e) {
    if (input.contactId && e instanceof Error && /invalid_contact/.test(e.message)) made = await src.createSystem({ ...input, contactId: null });
    else throw e;
  }
  const now = new Date();
  const [who] = await d.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, leadId));
  await d.update(schema.tickets).set({ akabTakenAt: now, updatedAt: now }).where(eq(schema.tickets.id, made.id));
  await d
    .insert(schema.ticketMeta)
    .values({ ticketId: made.id, term: "long", source: "phone", updatedBy: actorId })
    .onConflictDoUpdate({ target: schema.ticketMeta.ticketId, set: { term: "long", updatedAt: now } });
  if (once.length) {
    await d.insert(schema.ticketChecklist).values(once.map((l, n) => ({ ticketId: made.id, text: String(l.description).slice(0, 600), position: n, createdBy: actorId })));
  }

  // the hours bank
  let bankContractId: string | null = null;
  const madeAtAcceptance = lines.filter((l) => l.bankContractId).map((l) => l.bankContractId as string);
  if (madeAtAcceptance.length) {
    bankContractId = madeAtAcceptance[0]!;
    await d.update(schema.clientContracts).set({ scopeTicketId: made.id, scopeProjId: null, updatedAt: now }).where(eq(schema.clientContracts.id, bankContractId));
    await setTicketContract(made.id, bankContractId, actorId);
  } else if (sale.hours && sale.hours > 0 && sale.priceCents > 0) {
    const { contract } = await sellHourBank(actorId, { clientId: client.id, hours: sale.hours, rateCents: Math.round(sale.priceCents / sale.hours), amountCents: sale.priceCents, ticketId: made.id, invoice: true, approved: false, quoteId, ticketScope: { all: true } });
    bankContractId = contract.id;
    // less the deposit taken on the hours (one negative line per tax treatment)
    const dep = await depositOfProject({ quoteId });
    if (dep?.lines.length) {
      await d.insert(schema.billingItems).values(
        dep.lines.map((l, i) => ({
          clientId: client.id,
          kind: "charge",
          source: "portal",
          sourceId: `hourbank:${contract.id}:deposit:${i}`,
          date: todayQc(),
          description: `Moins le dépôt déjà facturé sur ces heures (facture ${dep.number}, soumission ${dep.quoteNumber})${dep.lines.length > 1 && !l.taxable ? " — non taxable" : ""}`,
          ticketNumber: made.number,
          quantityX100: 100,
          unitPriceCents: -l.amountCents,
          amountCents: -l.amountCents,
          taxable: l.taxable,
          status: "pending",
          edited: true,
          syncedAt: now,
        })),
      );
    }
  }

  // the products sold become billable charges of the ticket (no stock taken)
  const equipment = sale.charges as Array<any>;
  if (equipment.length) {
    await d.insert(schema.ticketCharges).values(
      equipment.map((l) => ({
        ticketId: made.id,
        name: String(l.description).slice(0, 100),
        description: String(l.details ?? "").slice(0, 2000),
        quantityX100: l.quantityX100,
        unitPriceCents: l.unitPriceCents,
        rebateBps: l.discountX100 ?? 0,
        unitCostCents: l.unitCostCents ?? null,
        billable: true,
        productId: null,
        date: todayQc(),
        author: who?.name ?? null,
      })),
    );
  }
  await d.update(schema.quotes).set({ ticketId: made.id, ticketNumber: made.number, projectAt: now, updatedAt: now }).where(eq(schema.quotes.id, quoteId));
  if (bankContractId || equipment.length) await syncBillablesNow().catch(() => undefined);
  await audit(actorId, "quote.to_ticket", quoteId, { quote: q.number, ticket: made.number, bank: bankContractId, charges: equipment.length, hours: sale.hours ?? 0, priceText: money(sale.priceCents) });
  return { ticketId: made.id, ticketNumber: made.number, bankContractId, charges: equipment.length };
}
