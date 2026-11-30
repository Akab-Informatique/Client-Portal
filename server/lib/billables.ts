import { applyCreditsToInvoice, creditOf } from "./qbCredits.ts";
import { and, asc, eq, gte, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { alignNumbering, autoTaxCodes, pushInvoice, qbItemsForBillingItems, qbNumberTaken, voidInvoiceInQb } from "./quickbooks.ts";
import { dueAfterSent } from "../../shared/invoiceDue.ts";
import { taxesOfLines } from "../../shared/invoiceTax.ts";
import { defaultSupport, hourlyRateOf, NO_CONTRACT_HOURLY_CENTS, payerOf } from "./contracts.ts";
import { billingSettings, formatInvoiceNumber, quickbooksSettings, saveBillingSettings, type BillingSettings } from "./billing.ts";
import { ensureCrm } from "./crm.ts";
import { stripePayReady } from "./payLink.ts";
import { ticketSource, type BillableKind } from "./ticketSource.ts";

/**
 * Work to bill (Accounting › Approbation): the portal's own work (ticket time and charges, expenses…),
 * approved by hand or by rules (per client: kinds; per contract: everything
 * under it), then invoiced: a client, the kinds or lines to bill, dates,
 * terms, notes; or every client at once.
 */
export const BILLABLE_KINDS: BillableKind[] = ["labour", "charge", "expense", "contract", "milestone", "project"];
const STATE_KEY = "autotask.billables";
export type BillablesState = { at: string | null; counts: Partial<Record<BillableKind, number>>; errors: Partial<Record<BillableKind, string>>; skipped: number };
type Item = typeof schema.billingItems.$inferSelect;
type Client = typeof schema.clients.$inferSelect;

export async function billablesState(): Promise<BillablesState> {
  const [row] = await db().select().from(schema.syncState).where(eq(schema.syncState.key, STATE_KEY));
  return (row?.data as BillablesState | undefined) ?? { at: null, counts: {}, errors: {}, skipped: 0 };
}

const amountOf = (quantityX100: number, unitPriceCents: number) => Math.round((quantityX100 * unitPriceCents) / 100);

/**
 * Approved by a rule: the client approves this kind, or the contract approves everything under it.
 * Time under no contract at all (none of its own, and the client has no default one) is never approved by a rule:
 * someone approves it by hand.
 */
export const ruled = (item: { kind: string; contractId: string | null }, client: { invoice: Client["invoice"] | null }, autoContracts: Set<string>, underContract = true) =>
  !(item.kind === "labour" && !item.contractId && !underContract) &&
  Boolean(client.invoice?.autoApprove?.includes(item.kind)) || Boolean(item.contractId && autoContracts.has(item.contractId));

/** A price this high is a placeholder ("to enter each month"): such a line waits for its real amount */
export const PLACEHOLDER_CENTS = 9_999_900;

/** The contract lines (`contract_services` ids) of a service whose amount is typed every month */
export async function variableLineIds() {
  const rows = await db()
    .select({ id: schema.contractServices.id })
    .from(schema.contractServices)
    .innerJoin(schema.services, eq(schema.services.id, schema.contractServices.serviceId))
    .where(eq(schema.services.variableAmount, true));
  return new Set(rows.map((r) => r.id));
}

/** Does this line still wait for its amount? A placeholder price always does; a variable service's line until it is edited */
export function amountRequired(i: { sourceId: string | null; unitPriceCents: number; amountSetAt: Date | null; status?: string }, vars: Set<string>) {
  if (i.status === "posted") return false;
  if (i.unitPriceCents >= PLACEHOLDER_CENTS) return true;
  if (i.amountSetAt) return false;
  const m = /^contract:[^:]+:([^:]+):/.exec(i.sourceId ?? "");
  return Boolean(m && vars.has(m[1]));
}

/** The clients that have a default support contract (the one picked, the source's, or their only active one) */
async function clientsWithDefaultContract() {
  const rows = await db().select().from(schema.clientContracts);
  const clients = await db().select({ id: schema.clients.id, parentId: schema.clients.parentId, supportContractId: schema.clients.supportContractId }).from(schema.clients);
  return new Set(clients.filter((c) => defaultSupport(c, rows)).map((c) => c.id));
}

async function autoContracts() {
  return new Set((await db().select({ id: schema.clientContracts.id }).from(schema.clientContracts).where(eq(schema.clientContracts.autoApprove, true))).map((r) => r.id));
}

/** Apply the rules to the items waiting (after a rule is set). Returns how many were approved. */
export async function applyAutoApprove(clientId?: string) {
  const d = db();
  const contracts = await autoContracts();
  const clients = new Map((await d.select({ id: schema.clients.id, invoice: schema.clients.invoice }).from(schema.clients)).map((c) => [c.id, c]));
  const pending = await d
    .select()
    .from(schema.billingItems)
    .where(and(eq(schema.billingItems.status, "pending"), clientId ? eq(schema.billingItems.clientId, clientId) : undefined));
  const withDefault = await clientsWithDefaultContract();
  const vars = await variableLineIds();
  const ids = pending.filter((i) => !amountRequired(i, vars) && ruled(i, clients.get(i.clientId) ?? { invoice: null }, contracts, withDefault.has(i.clientId))).map((i) => i.id);
  if (ids.length) await d.update(schema.billingItems).set({ status: "approved", approvedAt: new Date(), approvedBy: null, updatedAt: new Date() }).where(inArray(schema.billingItems.id, ids));
  if (ids.length) await contractAutopay(null);
  return ids.length;
}

/** Approved lines of a contract paid by card are invoiced and charged at once (never fails the caller) */
async function contractAutopay(actorId: string | null) {
  await (await import("./cardAutopay.ts")).runContractAutopay(actorId).catch((e) => console.warn("[autopay]", e instanceof Error ? e.message : e));
}

let running: Promise<BillablesState> | null = null;

/** Copy the work to bill from the source. Items changed or decided in the portal are left as they are. */
export function syncBillables(): Promise<BillablesState> {
  running ??= (async () => {
    await ensureCrm();
    const s = await billingSettings();
    const src = await ticketSource({ all: true });
    const data = await src.billables(s.autotask.itemsSince);
    // the portal's own work only is read (no source of billable work besides the portal): what was copied before is never taken for "gone"
    const alone = await (await import("./localTickets.ts")).ticketsLocal();
    const d = db();
    const now = new Date();
    const clients = new Map(
      (await d.select({ id: schema.clients.id, at: schema.clients.autotaskId, invoice: schema.clients.invoice, parentId: schema.clients.parentId, supportContractId: schema.clients.supportContractId }).from(schema.clients)).filter((c) => c.at != null).map((c) => [c.at!, c]),
    );
    const parentOf = new Map([...clients.values()].map((c) => [c.id, c.parentId]));
    const contractRows = await d.select().from(schema.clientContracts).where(isNotNull(schema.clientContracts.autotaskId));
    const contractIds = new Map(contractRows.map((k) => [k.autotaskId!, k.id]));
    const contractsById = new Map(contractRows.map((k) => [k.id, k]));
    const autoK = await autoContracts();
    const vars = await variableLineIds();
    const existing = new Map((await d.select().from(schema.billingItems).where(eq(schema.billingItems.source, "autotask"))).map((x) => [x.sourceId!, x]));
    const counts: BillablesState["counts"] = {};
    let skipped = 0;
    const seen = new Set<string>();
    for (const it of data.items) {
      const client = clients.get(it.companyId);
      if (!client) {
        skipped++;
        continue;
      }
      seen.add(it.id);
      counts[it.kind] = (counts[it.kind] ?? 0) + 1;
      // the contract the work is under: an hourly rate typed on it wins, then the source's rate, then the client's, then the usual one;
      // under a monthly / per ticket / included contract the hours are not billed (left out, never billed by the hour)
      const named = it.contractSourceId ? contractsById.get(contractIds.get(it.contractSourceId) ?? "") : undefined;
      // under no contract of its own, the work takes the client's default support contract (if it has one)
      // project time (Projets) is hours like labour: same contract, same rate rules
      const hours = it.kind === "labour" || it.id.startsWith("projtime:") || it.id.startsWith("prtime:");
      const contract = named ?? (hours ? (defaultSupport(client, contractRows) ?? undefined) : undefined);
      // a parent company's shared contract, or a child's contract its parent pays: the parent is invoiced, the child's name stays on the line
      const payerClientId = payerOf(client.id, contract, (id) => parentOf.get(id));
      // the contract's own rate bills the hours (above 0); a rate of 0 means they are included, never billed
      const contractRate = contract ? hourlyRateOf(contract, s.rates.hourly) : null;
      const overage = it.overageRateCents != null;
      // a project's own price for the hour (typed rate, contract rate) is never replaced by the client's default contract
      const explicit = (it.id.startsWith("projtime:") || it.id.startsWith("prtime:")) && it.unitPriceCents != null;
      const notBilled = !overage && !explicit && hours && contract != null && contractRate == null;
      const rate = overage
        ? it.overageRateCents!
        : explicit
          ? it.unitPriceCents!
          : notBilled
          ? 0
          : hours && contractRate != null
          ? contractRate
          : (it.unitPriceCents ?? (hours ? (client.invoice?.hourlyRate != null ? Math.round(client.invoice.hourlyRate * 100) : NO_CONTRACT_HOURLY_CENTS) : 0));
      const quantityX100 = Math.round(it.quantity * 100);
      const values = {
        clientId: client.id,
        kind: it.kind,
        date: it.date,
        dateEnd: it.dateEnd ?? null,
        description: it.description,
        ticketNumber: it.ticketNumber ?? null,
        contractName: it.contractName ?? null,
        contractId: it.contractSourceId ? (contractIds.get(it.contractSourceId) ?? null) : null,
        payerClientId,
        resourceName: it.resourceName ?? null,
        quantityX100,
        unitPriceCents: rate,
        amountCents: amountOf(quantityX100, rate),
        taxable: it.taxable,
        syncedAt: now,
      };
      const hit = existing.get(it.id);
      if (!hit) {
        // new: approved right away when a rule says so
        const auto = !notBilled && !amountRequired({ sourceId: it.id, unitPriceCents: rate, amountSetAt: null }, vars) && ruled(values, client, autoK, Boolean(contract));
        await d.insert(schema.billingItems).values({ ...values, source: "autotask", sourceId: it.id, status: notBilled ? "excluded" : auto ? "approved" : "pending", approvedAt: auto ? now : null });
      } else if ((hit.status === "pending" || (notBilled && hit.status === "excluded")) && !hit.edited)
        await d.update(schema.billingItems).set({ ...values, ...(notBilled ? { status: "excluded" } : {}), updatedAt: now }).where(eq(schema.billingItems.id, hit.id));
    }
    // gone from the source: untouched ones go too — only for kinds read without error. On its own the portal drops the lines
    // of its own tickets and contracts that are no longer due, and the unapproved contract lines imported long ago (not made by the portal)
    const gone = [...existing.values()]
      .filter((x) => !seen.has(x.sourceId!) && (!alone || /^(p(r?time|charge|travel):|prtime:|projtime:|contract:)/.test(x.sourceId!) || (x.kind === "contract" && !x.sourceId!.startsWith("contract:"))) && (x.status === "pending" || (x.status === "approved" && !x.approvedBy)) && !x.edited && !data.errors[x.kind as BillableKind])
      .map((x) => x.id);
    if (gone.length) await d.delete(schema.billingItems).where(inArray(schema.billingItems.id, gone));
    await contractAutopay(null);
    const state: BillablesState = { at: now.toISOString(), counts, errors: data.errors, skipped };
    await d
      .insert(schema.syncState)
      .values({ key: STATE_KEY, data: state })
      .onConflictDoUpdate({ target: schema.syncState.key, set: { data: state, updatedAt: now } });
    return state;
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Copy the work to bill now, for something that was just added or removed (a ticket charge): waits for a copy already running
 * (it may have started before the change) and runs a fresh one. Never fails the caller.
 */
export async function syncBillablesNow(): Promise<void> {
  try {
    // only the portal's own tickets feed the work to bill; sample data (development) is copied on its own schedule
    if (!(await (await import("./localTickets.ts")).ticketsLocal())) return;
    await running?.catch(() => undefined);
    await syncBillables();
  } catch (e) {
    console.warn("[billing] work to bill not copied:", e instanceof Error ? e.message : e);
  }
}

/** A time frame (YYYY-MM-DD, both days included): only the work of those days is listed, counted and invoiced. */
export type Period = { from?: string | null; to?: string | null };
const inPeriod = (p?: Period) =>
  and(p?.from ? gte(schema.billingItems.date, p.from) : undefined, p?.to ? lte(schema.billingItems.date, p.to) : undefined);

/** The items of a kind (and status), with their client. */
export async function listBillables(kind: BillableKind | null, status: string | null, clientId?: string | null, period?: Period) {
  const rows = await db()
    .select({ b: schema.billingItems, client: schema.clients.name, invoice: schema.clientInvoices.number, auto: schema.clientContracts.autoApprove, clientInvoice: schema.clients.invoice })
    .from(schema.billingItems)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.billingItems.clientId))
    .leftJoin(schema.clientInvoices, eq(schema.clientInvoices.id, schema.billingItems.invoiceId))
    .leftJoin(schema.clientContracts, eq(schema.clientContracts.id, schema.billingItems.contractId))
    .where(
      and(
        kind ? eq(schema.billingItems.kind, kind) : undefined,
        status ? eq(schema.billingItems.status, status) : undefined,
        clientId ? eq(schema.billingItems.clientId, clientId) : undefined,
        inPeriod(period),
      ),
    )
    .orderBy(asc(schema.clients.name), asc(schema.billingItems.date));
  const payerIds = [...new Set(rows.map((r) => r.b.payerClientId).filter((x): x is string => Boolean(x)))];
  const payers = new Map((payerIds.length ? await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(inArray(schema.clients.id, payerIds)) : []).map((p) => [p.id, p.name]));
  const projNums = [...new Set(rows.filter((r) => r.b.kind === "project" && r.b.ticketNumber).map((r) => r.b.ticketNumber as string))];
  const projStatus = new Map((projNums.length ? await db().select({ number: schema.projProjects.number, status: schema.projProjects.status }).from(schema.projProjects) : []).map((p) => [p.number, p.status]));
  const vars = await variableLineIds();
  return rows.map(({ b, client, invoice, clientInvoice }) => ({ ...b, amountRequired: amountRequired(b, vars), billingTiming: (clientInvoice?.billingTiming === "end" ? "end" : "start") as "start" | "end", projectStatus: b.kind === "project" && b.ticketNumber ? (projStatus.get(b.ticketNumber) ?? null) : null, clientName: client, payerName: b.payerClientId ? (payers.get(b.payerClientId) ?? null) : null, invoiceNumber: invoice, autoApproved: b.status !== "pending" && b.approvedAt != null && !b.approvedBy && b.status !== "excluded" }));
}

/**
 * Put the right hourly rate on the labour lines of a time frame (not invoiced yet): the rate of the contract of the time
 * entry; none: the client's default support contract; none: the client's own hourly rate, else the usual one of Admin ›
 * Facturation. A contract with a rate of 0 includes the hours: the line becomes 0 $ and is set aside (excluded, "included");
 * a line set aside that way comes back to approve when its rate is above 0 again. Lines edited by hand are left alone.
 */
export async function refreshLabourRates(period?: Period) {
  const d = db();
  const s = await billingSettings();
  const b = schema.billingItems;
  const items = await d
    .select()
    .from(b)
    .where(and(eq(b.kind, "labour"), or(inArray(b.status, ["pending", "approved"]), and(eq(b.status, "excluded"), eq(b.excludedReason, "included"))), inPeriod(period)));
  const clients = new Map((await d.select({ id: schema.clients.id, invoice: schema.clients.invoice, parentId: schema.clients.parentId, supportContractId: schema.clients.supportContractId }).from(schema.clients)).map((c) => [c.id, c]));
  const contracts = await d.select().from(schema.clientContracts);
  const byId = new Map(contracts.map((k) => [k.id, k]));
  // each client's default support contract: a shared parent contract it points to, the one picked, else the source's, else its only active one
  const defaults = new Map<string, (typeof contracts)[number]>();
  for (const [clientId, c] of clients) {
    const pick = defaultSupport(c, contracts);
    if (pick) defaults.set(clientId, pick);
  }
  const out = { updated: 0, unchanged: 0, skipped: 0, included: 0, billedAgain: 0 };
  // hours past an hours bank billed at their own rate are never repriced by the contract
  const overage = new Set((await d.select({ id: schema.ticketTimeEntries.id }).from(schema.ticketTimeEntries).where(inArray(schema.ticketTimeEntries.bankOverMode, ["bill", "extra"]))).map((r) => `ptime:${r.id}`));
  for (const it of items) {
    if (it.edited || (it.sourceId && overage.has(it.sourceId))) {
      out.skipped++;
      continue;
    }
    const own = it.contractId ? byId.get(it.contractId) : undefined;
    const contract = own ?? defaults.get(it.clientId) ?? null;
    const clientRate = clients.get(it.clientId)?.invoice?.hourlyRate;
    const rate = contract ? hourlyRateOf(contract, s.rates.hourly) : clientRate != null ? Math.round(clientRate * 100) : NO_CONTRACT_HOURLY_CENTS;
    const included = rate == null;
    const unit = rate ?? 0;
    const wasIncluded = it.status === "excluded";
    const next: { unitPriceCents: number; amountCents: number; contractId?: string; contractName?: string; status?: string; excludedReason?: string | null; approvedBy?: null; approvedAt?: null } = {
      unitPriceCents: unit,
      amountCents: amountOf(it.quantityX100, unit),
      ...(contract && !own ? { contractId: contract.id, contractName: contract.name, payerClientId: payerOf(it.clientId, contract, (id) => clients.get(id)?.parentId) } : {}),
      ...(included ? { status: "excluded", excludedReason: "included", approvedBy: null, approvedAt: null } : wasIncluded ? { status: "pending", excludedReason: null } : {}),
    };
    const same = it.unitPriceCents === next.unitPriceCents && it.amountCents === next.amountCents && (next.status ?? it.status) === it.status && (!("contractId" in next) || next.contractId === it.contractId);
    if (same) {
      out.unchanged++;
      continue;
    }
    await d.update(b).set({ ...next, updatedAt: new Date() }).where(eq(b.id, it.id));
    out.updated++;
    if (included && !wasIncluded) out.included++;
    if (!included && wasIncluded) out.billedAgain++;
  }
  // what comes back to approve follows the client / contract rules
  if (out.billedAgain) await applyAutoApprove();
  return out;
}

/** How many items wait, by kind and status (for the tab counts). */
export async function billableCounts(period?: Period) {
  const rows = await db()
    .select({ kind: schema.billingItems.kind, status: schema.billingItems.status, n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${schema.billingItems.amountCents}), 0)::bigint` })
    .from(schema.billingItems)
    .where(inPeriod(period))
    .groupBy(schema.billingItems.kind, schema.billingItems.status);
  return rows.map((r) => ({ ...r, cents: Number(r.cents) }));
}

/** Approve, send back, exclude or bring back items (never posted ones). */
/** How many lines the last approval skipped for want of an amount (read right after the call) */
export let lastSkipped = 0;
export async function setBillableStatus(actorId: string, ids: string[], status: "pending" | "approved" | "excluded", reason: "billed" | null = null) {
  lastSkipped = 0;
  if (!ids.length) return 0;
  if (status === "approved") {
    // a line still waiting for its amount cannot be approved
    const vars = await variableLineIds();
    const cur = await db().select({ id: schema.billingItems.id, sourceId: schema.billingItems.sourceId, unitPriceCents: schema.billingItems.unitPriceCents, amountSetAt: schema.billingItems.amountSetAt }).from(schema.billingItems).where(inArray(schema.billingItems.id, ids));
    const blocked = new Set(cur.filter((i) => amountRequired(i, vars)).map((i) => i.id));
    if (blocked.size) {
      lastSkipped = blocked.size;
      ids = ids.filter((x) => !blocked.has(x));
      if (!ids.length) return 0;
    }
  }
  const rows = await db()
    .update(schema.billingItems)
    .set({ status, excludedReason: status === "excluded" ? reason : null, approvedBy: status === "approved" ? actorId : null, approvedAt: status === "approved" ? new Date() : null, updatedAt: new Date() })
    .where(and(inArray(schema.billingItems.id, ids), sql`${schema.billingItems.status} <> 'posted'`))
    .returning({ id: schema.billingItems.id });
  if (status === "approved" && rows.length) await contractAutopay(actorId);
  return rows.length;
}

/** Change an item before it is posted (the next syncs keep the change). */
export async function editBillable(id: string, p: { amountCents?: number; quantity?: number; unitPriceCents?: number; description?: string; taxable?: boolean; qbItemId?: string | null; qbTaxCodeId?: string | null }) {
  const [cur] = await db().select().from(schema.billingItems).where(eq(schema.billingItems.id, id));
  if (!cur || cur.status === "posted") return null;
  let quantityX100 = p.quantity !== undefined ? Math.round(p.quantity * 100) : cur.quantityX100;
  let unitPriceCents = p.unitPriceCents ?? cur.unitPriceCents;
  let note = p.description ?? cur.description;
  if (p.amountCents !== undefined) {
    // bill exactly this amount: keep the quantity when it divides to the cent, else 1 x the amount (Qty x UnitPrice = Amount)
    const q = quantityX100;
    const unit = q > 0 ? (p.amountCents * 100) / q : NaN;
    if (Number.isInteger(unit)) unitPriceCents = unit;
    else {
      if (q !== 100 && q > 0 && !/\([\d\s.,]+ h\)\s*$/.test(note)) note = `${note} (${(q / 100).toLocaleString("fr-CA")} h)`.slice(0, 2000);
      quantityX100 = 100;
      unitPriceCents = p.amountCents;
    }
  }
  const [row] = await db()
    .update(schema.billingItems)
    .set({ quantityX100, unitPriceCents, amountCents: p.amountCents !== undefined ? p.amountCents : amountOf(quantityX100, unitPriceCents), description: note, taxable: p.taxable ?? cur.taxable,
      ...(p.qbItemId !== undefined ? { qbItemId: p.qbItemId || null } : {}),
      ...(p.qbTaxCodeId !== undefined ? { qbTaxCodeId: p.qbTaxCodeId || null } : {}),
      // choosing the QuickBooks codes alone is not a change of the work itself
      ...(p.amountCents !== undefined || p.quantity !== undefined || p.unitPriceCents !== undefined || p.description !== undefined || p.taxable !== undefined ? { edited: true } : {}),
      ...(p.amountCents !== undefined || p.unitPriceCents !== undefined ? { amountSetAt: new Date() } : {}),
      updatedAt: new Date() })
    .where(eq(schema.billingItems.id, id))
    .returning();
  return row;
}

// ── invoicing: approved items → an invoice ──
const ACCOUNT_OF: Record<string, keyof BillingSettings["accounts"]> = { discount: "labour", labour: "labour", charge: "charges", expense: "charges", contract: "contracts", milestone: "contracts", project: "labour" };

/** The taxes of an invoice, line by line (the way QuickBooks rounds them) */
function taxesOf(s: BillingSettings, taxableLinesCents: number[], exempt: boolean) {
  if (exempt) return { gst: 0, qst: 0 };
  return taxesOfLines(taxableLinesCents, s.taxes.gstRate, s.taxes.qstRate);
}

/** Per client: the approved items of the time frame, by kind (what can be invoiced). */
export async function invoiceableClients(period?: Period) {
  // the company invoiced: the one that pays (a parent company for its children's work), else the client itself
  const payer = sql<string>`coalesce(${schema.billingItems.payerClientId}, ${schema.billingItems.clientId})`;
  const rows = await db()
    .select({ clientId: payer, name: schema.clients.name, kind: schema.billingItems.kind, n: sql<number>`count(*)::int`, cents: sql<number>`sum(${schema.billingItems.amountCents})::bigint` })
    .from(schema.billingItems)
    .innerJoin(schema.clients, eq(schema.clients.id, payer))
    .where(and(eq(schema.billingItems.status, "approved"), inPeriod(period)))
    .groupBy(payer, schema.clients.name, schema.billingItems.kind);
  const vars = await variableLineIds();
  const waiting = new Map<string, number>();
  for (const r of await db().select({ clientId: payer, sourceId: schema.billingItems.sourceId, unitPriceCents: schema.billingItems.unitPriceCents, amountSetAt: schema.billingItems.amountSetAt }).from(schema.billingItems).where(and(eq(schema.billingItems.status, "approved"), inPeriod(period))))
    if (amountRequired(r, vars)) waiting.set(r.clientId, (waiting.get(r.clientId) ?? 0) + 1);
  const m = new Map<string, { client: { id: string; name: string }; kinds: { kind: string; count: number; cents: number }[]; cents: number; amountRequired: number }>();
  for (const r of rows) {
    const g = m.get(r.clientId) ?? { client: { id: r.clientId, name: r.name }, kinds: [], cents: 0, amountRequired: waiting.get(r.clientId) ?? 0 };
    g.kinds.push({ kind: r.kind, count: r.n, cents: Number(r.cents) });
    g.cents += Number(r.cents);
    m.set(r.clientId, g);
  }
  return [...m.values()].sort((x, y) => x.client.name.localeCompare(y.client.name));
}

export type InvoiceDraft = {
  clientId: string;
  /** The items to bill (approved, of this client); none: every approved item of the kinds given */
  itemIds?: string[];
  kinds?: BillableKind[];
  issuedOn?: string;
  /** Terms in days, or an exact due date */
  termsDays?: number;
  dueOn?: string;
  notes?: string | null;
  poNumber?: string | null;
  /** The QuickBooks item and tax code sent on every line (none: the defaults) */
  qbItemId?: string | null;
  qbTaxCodeId?: string | null;
  /** "Pay online" (Stripe) in this invoice's emails; none: the client's choice, else the template's */
  payOnline?: boolean | null;
  /** Take what the client has on account (QuickBooks credit) off this invoice: on unless false */
  applyCredit?: boolean;
  /** Only the work of these days (an item outside makes the draft invalid) */
  from?: string | null;
  to?: string | null;
  /** A discount to correct an error: dollars or a percent of what it applies to, with the reason shown on the invoice; `projectId` = inside that project's section, none = the whole invoice */
  discount?: { amount?: number | null; percent?: number | null; reason: string; projectId?: string | null } | null;
};

export class DraftError extends Error {}

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });

/** What the taxes of an invoice made by the portal come to line by line (the way QuickBooks rounds them); 0 for a tax-exempt one. */
export async function taxesByLine(invoiceId: string): Promise<number> {
  const [inv] = await db().select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, invoiceId));
  if (!inv || inv.taxCents === 0) return 0;
  const lines = await db().select({ a: schema.invoiceLines.amountCents, t: schema.invoiceLines.taxable }).from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoiceId));
  if (!lines.length) return inv.taxCents;
  const s = await billingSettings();
  const t = taxesOfLines(lines.filter((l) => l.t).map((l) => l.a), s.taxes.gstRate, s.taxes.qstRate);
  return t.gst + t.qst;
}

/**
 * Put an invoice made by the portal on the line-by-line taxes (when it was made the taxes were rounded on the total and
 * were a cent out of QuickBooks). Refused once money was received or for a voided / copied invoice.
 */
export async function recalcInvoiceTaxes(invoiceId: string): Promise<{ before: { taxCents: number; totalCents: number }; after: { taxCents: number; totalCents: number } }> {
  const [inv] = await db().select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, invoiceId));
  if (!inv) throw new DraftError("not_found");
  if (inv.source !== "portal") throw new DraftError("invoice_not_portal");
  if (inv.voided) throw new DraftError("invoice_voided");
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.invoicePayments).where(eq(schema.invoicePayments.invoiceId, invoiceId));
  if (n > 0) throw new DraftError("invoice_has_payments");
  const taxCents = await taxesByLine(invoiceId);
  const totalCents = inv.totalCents - inv.taxCents + taxCents;
  await db().update(schema.clientInvoices).set({ taxCents, totalCents, updatedAt: new Date() }).where(eq(schema.clientInvoices.id, invoiceId));
  return { before: { taxCents: inv.taxCents, totalCents: inv.totalCents }, after: { taxCents, totalCents } };
}

/**
 * The new-format project each item belongs to, by what it is: the sale line `project:<id>`, its deposit lines
 * `project:<id>:deposit:<n>` and the charges `pcharge:<id>` put on the project. Only the project's sold hours, never the hours worked.
 * `order`: 0 the sale line, 1 a charge, 2 the deposit taken off.
 */
async function projectSectionsOf(items: Item[], lang: string) {
  const en = lang === "en";
  const out = new Map<string, { projectId: string; number: string; heading: string; note: string | null; order: number }>();
  const d = db();
  const found: { itemId: string; projectId: string; order: number }[] = [];
  const chargeItems = new Map<string, string>();
  for (const i of items) {
    const m = /^project:([0-9a-f-]{36})(:deposit:(?:\d+|ext))?$/.exec(i.sourceId ?? "");
    if (m) found.push({ itemId: i.id, projectId: m[1], order: m[2] ? 2 : 0 });
    else if (i.sourceId?.startsWith("pcharge:")) chargeItems.set(i.sourceId.slice("pcharge:".length), i.id);
  }
  if (chargeItems.size) {
    const rows = await d.select({ id: schema.ticketCharges.id, projId: schema.ticketCharges.projId }).from(schema.ticketCharges).where(inArray(schema.ticketCharges.id, [...chargeItems.keys()]));
    for (const r of rows) if (r.projId) found.push({ itemId: chargeItems.get(r.id)!, projectId: r.projId, order: 1 });
  }
  if (!found.length) return out;
  const projects = await d
    .select({ id: schema.projProjects.id, number: schema.projProjects.number, name: schema.projProjects.name, description: schema.projProjects.description, quote: schema.quotes.number })
    .from(schema.projProjects)
    .leftJoin(schema.quotes, eq(schema.quotes.id, schema.projProjects.quoteId))
    .where(inArray(schema.projProjects.id, [...new Set(found.map((f) => f.projectId))]));
  const by = new Map(projects.map((p) => [p.id, p]));
  for (const f of found) {
    const p = by.get(f.projectId);
    if (!p) continue; // an archive project: no section
    const desc = p.description.trim().replace(/\s+/g, " ");
    out.set(f.itemId, {
      projectId: p.id,
      number: p.number,
      heading: `${en ? "Project" : "Projet"} ${p.number} — ${p.name}`,
      note: p.quote ? `${en ? "Quote" : "Soumission"} ${p.quote}` : desc && desc.length <= 120 ? desc : null,
      order: f.order,
    });
  }
  return out;
}

/** The invoice the draft would make (nothing saved): its lines, taxes, dates, the number it would get. */
export async function draftInvoice(p: InvoiceDraft) {
  const s = await billingSettings();
  const d = db();
  const [client] = await d.select().from(schema.clients).where(eq(schema.clients.id, p.clientId));
  if (!client) throw new DraftError("not_found");
  const approved = await d
    .select()
    .from(schema.billingItems)
    .where(and(or(eq(schema.billingItems.clientId, client.id), eq(schema.billingItems.payerClientId, client.id)), eq(schema.billingItems.status, "approved"), inPeriod(p)))
    .orderBy(asc(schema.billingItems.kind), asc(schema.billingItems.date));
  let items: Item[];
  if (p.itemIds) {
    const wanted = new Set(p.itemIds);
    items = approved.filter((i) => wanted.has(i.id));
    // only this client's approved items
    if (items.length !== wanted.size) throw new DraftError("billing_items_invalid");
  } else items = approved.filter((i) => !p.kinds || p.kinds.includes(i.kind as BillableKind));
  if (!items.length) throw new DraftError("billing_nothing");
  // a line still waiting for its amount (a variable service, a placeholder price) cannot be invoiced
  const vars = await variableLineIds();
  if (items.some((i) => amountRequired(i, vars))) throw new DraftError("amount_required");
  // the card fee of an invoice paid by card always comes last
  const isFee = (i: Item) => Boolean(i.sourceId?.startsWith("cardfee:"));
  items = [...items.filter((i) => !isFee(i)), ...items.filter(isFee)];
  // a parent company and its children on one invoice: the parent's own charges on top, then each child's, one section each
  const companyIds = [...new Set(items.map((i) => i.clientId))];
  const names = new Map((await d.select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(inArray(schema.clients.id, companyIds))).map((c) => [c.id, c.name]));
  const grouped = items.some((i) => i.clientId !== client.id);
  // the work of a new-format project (its sale line, its deposit lines, its charges) is one section of the invoice, inside its company's block
  const projs = await projectSectionsOf(items, s.template.language);
  if (grouped || projs.size) {
    const rank = (i: Item) => (grouped && i.clientId !== client.id ? (names.get(i.clientId) ?? "").toLowerCase() : "");
    const proj = (i: Item) => projs.get(i.id);
    items = items
      .map((i, n) => ({ i, n }))
      .sort((x, y) => {
        const rx = rank(x.i);
        const ry = rank(y.i);
        if (rx !== ry) return rx < ry ? -1 : 1;
        const px = proj(x.i);
        const py = proj(y.i);
        // the company's own lines first, then each project by number; in a project: the sale line, the charges, the deposit taken off
        if (!px !== !py) return px ? 1 : -1;
        if (px && py) {
          if (px.number !== py.number) return px.number < py.number ? -1 : 1;
          if (px.order !== py.order) return px.order - py.order;
        }
        return x.n - y.n;
      })
      .map(({ i }) => i);
  }
  const issuedOn = p.issuedOn ?? todayQc();
  const termsDays = p.termsDays ?? client.invoice?.termsDays ?? s.template.termsDays;
  let dueOn = p.dueOn;
  // counted from the day it is sent (an invoice goes out when it is made), not from the date written on it
  if (!dueOn) dueOn = dueAfterSent(todayQc(), termsDays);
  // the discount (a correction): one negative line, split taxable / non-taxable in proportion to what it discounts so the taxes stay right
  const discountLines: { afterItemId: string | null; sectionName: string | null; sectionNote: string | null; description: string; amountCents: number; taxable: boolean }[] = [];
  if (p.discount) {
    const dc = p.discount;
    const reason = dc.reason.trim();
    if (!reason) throw new DraftError("discount_reason_required");
    const scope = items.filter((i) => !isFee(i) && (!dc.projectId || projs.get(i.id)?.projectId === dc.projectId));
    if (!scope.length) throw new DraftError("discount_target_invalid");
    const base = scope.reduce((x, i) => x + i.amountCents, 0);
    const taxableBase = scope.filter((i) => i.taxable).reduce((x, i) => x + i.amountCents, 0);
    const pct = dc.percent ?? null;
    const amountCents = pct != null ? Math.round((base * pct) / 100) : Math.round((dc.amount ?? 0) * 100);
    if (!(amountCents > 0)) throw new DraftError("discount_invalid");
    if (amountCents > base) throw new DraftError("discount_too_big");
    const taxablePart = base > 0 ? Math.round((amountCents * taxableBase) / base) : 0;
    const head = pct != null ? `Rabais — ${reason} (${pct} %)` : `Rabais — ${reason}`;
    const last = scope[scope.length - 1];
    const sec = dc.projectId ? projs.get(last.id) : undefined;
    const base0 = { afterItemId: last.id, sectionName: sec?.heading ?? null, sectionNote: sec?.note ?? null, description: head };
    if (taxablePart > 0) discountLines.push({ ...base0, amountCents: taxablePart, taxable: true });
    if (amountCents - taxablePart > 0) discountLines.push({ ...base0, amountCents: amountCents - taxablePart, taxable: false });
  }
  const discountTotal = discountLines.reduce((x, l) => x + l.amountCents, 0);
  const subtotal = items.reduce((x, i) => x + i.amountCents, 0) - discountTotal;
  const exempt = client.invoice?.taxes === false;
  const { gst, qst } = taxesOf(s, [...items.filter((i) => i.taxable).map((i) => i.amountCents), ...discountLines.filter((l) => l.taxable).map((l) => -l.amountCents)], exempt);
  const total = subtotal + gst + qst;
  // what the client has on account in QuickBooks: shown, and taken off the invoice (never more than it comes to)
  const credit = await creditOf(client.id);
  const useCredit = p.applyCredit !== false && credit.cents > 0;
  const creditCents = useCredit ? Math.min(credit.cents, total) : 0;
  return {
    client: { id: client.id, name: client.name, address: client.address, city: client.city, province: client.province, postalCode: client.postalCode, email: client.invoice?.billingEmail || client.email },
    number: await peekNumber(),
    issuedOn,
    dueOn,
    termsDays: p.dueOn ? null : termsDays,
    poNumber: p.poNumber ?? null,
    notes: p.notes ?? null,
    poRequired: Boolean(client.invoice?.poRequired),
    exempt,
    items,
    grouped,
    lines: items.flatMap((i) => [
      {
      itemId: i.id as string | null,
      sectionClientId: grouped ? i.clientId : null,
      sectionName: projs.get(i.id)?.heading ?? (grouped ? (names.get(i.clientId) ?? null) : null),
      sectionNote: projs.get(i.id)?.note ?? null,
      date: i.date,
      contractName: i.contractName ?? null,
      kind: i.kind,
      description: [i.ticketNumber && `[${i.ticketNumber}]`, i.description, i.resourceName && `(${i.resourceName})`].filter(Boolean).join(" "),
      quantity: i.quantityX100 / 100,
      unitPriceCents: i.unitPriceCents,
      amountCents: i.amountCents,
      taxable: i.taxable,
      qbItemId: i.qbItemId ?? null,
      qbTaxCodeId: i.qbTaxCodeId ?? null,
      },
      ...discountLines
        .filter((l) => l.afterItemId === i.id)
        .map((l) => ({
          itemId: null as string | null,
          sectionClientId: null as string | null,
          sectionName: l.sectionName,
          sectionNote: l.sectionNote,
          date: null as string | null,
          contractName: null as string | null,
          kind: "discount" as string,
          description: l.description,
          quantity: 1,
          unitPriceCents: -l.amountCents,
          amountCents: -l.amountCents,
          taxable: l.taxable,
          qbItemId: null as string | null,
          qbTaxCodeId: null as string | null,
        })),
    ]),
    discountCents: discountTotal,
    projects: [...new Map([...projs.values()].map((x) => [x.projectId, { id: x.projectId, number: x.number, heading: x.heading }])).values()],
    subtotalCents: subtotal,
    gstCents: gst,
    qstCents: qst,
    totalCents: total,
    credit: { availableCents: credit.cents, appliedCents: creditCents, apply: p.applyCredit !== false, items: credit.credits },
    balanceCents: total - creditCents,
    company: s.company,
    taxes: s.taxes,
    // the pay button: this invoice's choice, else the client's, else the template default (shown only when Stripe can take it)
    payOnline: p.payOnline ?? client.invoice?.payOnline ?? s.template.showPaymentLink,
    payReady: await stripePayReady(),
    template: { ...s.template, showPaymentLink: p.payOnline ?? client.invoice?.payOnline ?? s.template.showPaymentLink },
  };
}

let numbering: Promise<unknown> = Promise.resolve();

/** The number the next invoice would get: the setting, after the highest one used (the copied ones included). */
async function peekNumber(): Promise<string> {
  // with QuickBooks connected, its numbering is looked at first (at most every 2 minutes): never a number it already has
  await alignNumbering().catch(() => undefined);
  const s = await billingSettings();
  // invoices and credit notes share one sequence (QuickBooks numbers its sales forms together)
  const all = [...(await db().select({ number: schema.clientInvoices.number }).from(schema.clientInvoices)), ...(await db().select({ number: schema.creditNotes.number }).from(schema.creditNotes))];
  const used = new Set(all.map((x) => x.number));
  const highest = all.reduce((m, x) => {
    const digits = x.number.startsWith(s.numbering.prefix) ? x.number.slice(s.numbering.prefix.length) : "";
    return /^\d+$/.test(digits) ? Math.max(m, Number(digits)) : m;
  }, 0);
  let value = Math.max(s.numbering.next, highest + 1);
  while (used.has(formatInvoiceNumber(s.numbering, value))) value++;
  // checked in QuickBooks too, right before the invoice is made: a credit memo or an invoice typed there takes numbers
  // from the same sequence (a QuickBooks that does not answer never blocks an invoice)
  for (let tries = 0; tries < 50; tries++) {
    const taken = await qbNumberTaken(formatInvoiceNumber(s.numbering, value)).catch(() => false);
    if (!taken) break;
    value++;
    while (used.has(formatInvoiceNumber(s.numbering, value))) value++;
  }
  return formatInvoiceNumber(s.numbering, value);
}

/**
 * Something that takes the next number of the invoices' sequence (a credit note): run in the same queue as the
 * invoices, so two never get the same number, and the numbering moves on after it.
 */
export function withNextNumber<T>(actorId: string | null, fn: (number: string) => Promise<T>): Promise<T> {
  const run = numbering.then(async () => {
    const number = await peekNumber();
    const s = await billingSettings();
    const out = await fn(number);
    const digits = number.slice(s.numbering.prefix.length);
    if (/^\d+$/.test(digits)) await saveBillingSettings(actorId, { numbering: { next: Number(digits) + 1 } });
    return out;
  });
  numbering = run.catch(() => undefined);
  return run;
}

/**
 * An invoice the portal made whose number QuickBooks already has (a credit memo or an invoice typed there): it takes
 * the next number free in both, and is sent to QuickBooks again. Only one not in QuickBooks yet, not voided.
 */
export function renumberInvoice(actorId: string, invoiceId: string) {
  const run = numbering.then(async () => {
    const [inv] = await db().select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, invoiceId));
    if (!inv) throw new DraftError("not_found");
    if (inv.voided) throw new DraftError("invoice_voided");
    if (inv.quickbooksId) throw new DraftError("invoice_in_quickbooks");
    if (inv.source !== "portal") throw new DraftError("invoice_not_portal");
    const number = await peekNumber();
    const s = await billingSettings();
    await db().update(schema.clientInvoices).set({ number, quickbooksError: null, updatedAt: new Date() }).where(eq(schema.clientInvoices.id, inv.id));
    const digits = number.slice(s.numbering.prefix.length);
    if (/^\d+$/.test(digits)) await saveBillingSettings(actorId, { numbering: { next: Number(digits) + 1 } });
    return { from: inv.number, number };
  });
  numbering = run.catch(() => undefined);
  return run.then(async (r) => ({ ...r, quickbooks: await pushInvoice(invoiceId).catch((e) => ({ error: e instanceof Error ? e.message : "quickbooks_failed" })) }));
}

/** Make the invoice of a draft: the number, the lines; the items are posted. One at a time (numbers never repeat). */
export function createInvoice(actorId: string | null, p: InvoiceDraft) {
  const run = numbering.then(async () => {
    const draft = await draftInvoice(p);
    const s = await billingSettings();
    // what goes to QuickBooks is settled here, line by line: the line's own, else the invoice's, else the defaults
    const qbDefaults = (await quickbooksSettings()).invoice;
    const invoiceItem = p.qbItemId || qbDefaults.itemId || null;
    const invoiceTax = p.qbTaxCodeId || qbDefaults.taxCodeId || (qbDefaults.itemId || p.qbItemId ? (await autoTaxCodes().catch(() => null))?.taxable : null) || null;
    // the QuickBooks item of each line, from its portal service or product (made in QuickBooks when missing): outside the transaction (it talks to QuickBooks)
    const autoItems = await qbItemsForBillingItems(draft.items.map((i) => ({ id: i.id, sourceId: i.sourceId, kind: i.kind })), { kindFallback: !invoiceItem }).catch(() => new Map<string, string>());
    const number = draft.number;
    // all or nothing: the invoice, its lines and the items posted (a crash never leaves items to bill twice)
    const inv = await db().transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.clientInvoices)
        .values({
          clientId: draft.client.id,
          number,
          issuedOn: draft.issuedOn,
          dueOn: draft.dueOn,
          totalCents: draft.totalCents,
          taxCents: draft.gstCents + draft.qstCents,
          source: "portal",
          notes: draft.notes,
          poNumber: draft.poNumber,
          qbItemId: invoiceItem,
          qbTaxCodeId: invoiceTax,
          payOnline: p.payOnline ?? null,
        })
        .returning();
      await tx.insert(schema.invoiceLines).values(
        draft.lines.map((l, n) => ({
          invoiceId: row.id,
          billingItemId: l.itemId,
          kind: l.kind,
          description: l.description,
          quantityX100: Math.round(l.quantity * 100),
          unitPriceCents: l.unitPriceCents,
          amountCents: l.amountCents,
          taxable: l.taxable,
          // its own pick, else its portal service or product, else the invoice's item (the default)
          qbItemId: l.qbItemId || (l.itemId ? autoItems.get(l.itemId) : null) || invoiceItem,
          qbTaxCodeId: l.qbTaxCodeId || invoiceTax,
          sectionClientId: l.sectionClientId,
          sectionName: l.sectionName,
          sectionNote: l.sectionNote,
          ledgerAccountId: s.accounts[ACCOUNT_OF[l.kind as BillableKind] ?? "labour"] ?? null,
          position: n,
        })),
      );
      // only items still approved (one sent back meanwhile stops the invoice)
      const posted = await tx
        .update(schema.billingItems)
        .set({ status: "posted", invoiceId: row.id, postedAt: new Date(), updatedAt: new Date() })
        .where(and(inArray(schema.billingItems.id, draft.items.map((i) => i.id)), eq(schema.billingItems.status, "approved")))
        .returning({ id: schema.billingItems.id });
      if (posted.length !== draft.items.length) throw new DraftError("billing_items_changed");
      return row;
    });
    const digits = number.slice(s.numbering.prefix.length);
    if (/^\d+$/.test(digits)) await saveBillingSettings(actorId, { numbering: { next: Number(digits) + 1 } });
    // the client's credit on account comes off this invoice (a payment of it, applied in QuickBooks when it is sent there)
    if (draft.credit.appliedCents > 0) await applyCreditsToInvoice(inv.id, draft.client.id, draft.credit.appliedCents, draft.issuedOn).catch((e) => console.warn("[credit] apply:", e instanceof Error ? e.message : e));
    return { id: inv.id, number, client: draft.client.name, totalCents: draft.totalCents, creditCents: draft.credit.appliedCents };
  });
  numbering = run.catch(() => undefined);
  return run;
}

/**
 * Take back an invoice made by the portal: it is voided (its number stays, shown as voided) and its items are
 * approved again, ready for another invoice. Refused once money was received, or the invoice is in QuickBooks.
 */
export async function unpostInvoice(actorId: string, invoiceId: string): Promise<{ number: string; items: number; quickbooks: boolean; from: string | null; to: string | null }> {
  const [inv] = await db().select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, invoiceId));
  if (!inv) throw new DraftError("not_found");
  if (inv.source !== "portal") throw new DraftError("invoice_not_portal");
  if (inv.voided) throw new DraftError("invoice_voided");
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.invoicePayments).where(eq(schema.invoicePayments.invoiceId, invoiceId));
  if (n > 0) throw new DraftError("invoice_has_payments");
  // an invoice already in QuickBooks is voided there first: when QuickBooks refuses, nothing changes here
  if (inv.quickbooksId) {
    try {
      await voidInvoiceInQb(inv.quickbooksId);
    } catch {
      throw new DraftError("quickbooks_void_failed");
    }
  }
  const now = new Date();
  const items = await db().transaction(async (tx) => {
    await tx.update(schema.clientInvoices).set({ voided: true, quickbooksError: null, quickbooksSyncedAt: inv.quickbooksId ? now : null, updatedAt: now }).where(eq(schema.clientInvoices.id, invoiceId));
    // the lines of an invoice typed by hand were never work to bill: they go with it
    await tx.update(schema.invoiceLines).set({ billingItemId: null }).where(and(eq(schema.invoiceLines.invoiceId, invoiceId), inArray(schema.invoiceLines.billingItemId, tx.select({ id: schema.billingItems.id }).from(schema.billingItems).where(and(eq(schema.billingItems.invoiceId, invoiceId), eq(schema.billingItems.source, "manual"))))));
    await tx.delete(schema.billingItems).where(and(eq(schema.billingItems.invoiceId, invoiceId), eq(schema.billingItems.source, "manual")));
    const back = await tx
      .update(schema.billingItems)
      .set({ status: "approved", invoiceId: null, postedAt: null, approvedBy: actorId, approvedAt: now, updatedAt: now })
      .where(and(eq(schema.billingItems.invoiceId, invoiceId), eq(schema.billingItems.status, "posted")))
      .returning({ id: schema.billingItems.id, date: schema.billingItems.date });
    return back;
  });
  // the days of the work given back: Éléments à facturer opens on them (it lists one time frame only)
  const days = items.map((i) => i.date).sort();
  return { number: inv.number, items: items.length, quickbooks: Boolean(inv.quickbooksId), from: days[0] ?? null, to: days.at(-1) ?? null };
}

/** Every approved item waiting for an invoice, whatever its day: how many, and the first and last day. */
export async function approvedSpan() {
  const b = schema.billingItems;
  const [r] = await db()
    .select({ n: sql<number>`count(*)::int`, from: sql<string | null>`min(${b.date})`, to: sql<string | null>`max(${b.date})` })
    .from(b)
    .where(eq(b.status, "approved"));
  return { count: r?.n ?? 0, from: r?.from ?? null, to: r?.to ?? null };
}

/**
 * An invoice typed by hand (Comptabilité › Factures › Nouvelle facture): its lines become approved work to bill of their
 * own (source "manual"), then the usual invoice is made from them — the same numbering, taxes, QuickBooks and emails.
 * Nothing is left behind when the invoice cannot be made; voiding it later drops these lines (they were never work).
 */
export type QuickLine = { description: string; quantity: number; unitPriceCents: number; taxable: boolean; /** its own source id ("deposit:<quote>:…"), else a manual one */ sourceId?: string };
export async function quickInvoice(actorId: string, p: Omit<InvoiceDraft, "itemIds" | "kinds" | "from" | "to"> & { lines: QuickLine[] }) {
  const day = p.issuedOn ?? todayQc();
  const now = new Date();
  const items = await db()
    .insert(schema.billingItems)
    .values(
      p.lines.map((l) => {
        const quantityX100 = Math.round(l.quantity * 100);
        return {
          clientId: p.clientId,
          kind: "charge",
          source: "manual",
          sourceId: l.sourceId ?? `manual:${crypto.randomUUID()}`,
          date: day,
          description: l.description,
          quantityX100,
          unitPriceCents: l.unitPriceCents,
          amountCents: amountOf(quantityX100, l.unitPriceCents),
          taxable: l.taxable,
          status: "approved",
          approvedBy: actorId,
          approvedAt: now,
          edited: true,
        };
      }),
    )
    .returning({ id: schema.billingItems.id });
  const { lines: _lines, ...draft } = p;
  try {
    return await createInvoice(actorId, { ...draft, itemIds: items.map((i) => i.id) });
  } catch (e) {
    await db().delete(schema.billingItems).where(inArray(schema.billingItems.id, items.map((i) => i.id)));
    throw e;
  }
}

/** What invoicing every client at once would make (their defaults). */
export async function postPreview(clientIds?: string[], period?: Period) {
  const groups = await invoiceableClients(period);
  const out = [];
  for (const g of groups.filter((x) => !clientIds?.length || clientIds.includes(x.client.id))) {
    const dr = await draftInvoice({ clientId: g.client.id, ...period });
    out.push({ client: g.client, items: dr.items, count: dr.items.length, subtotalCents: dr.subtotalCents, gstCents: dr.gstCents, qstCents: dr.qstCents, totalCents: dr.totalCents, exempt: dr.exempt, termsDays: dr.termsDays ?? 0 });
  }
  return out;
}

/** Invoice every approved item: one invoice per client (all clients, or the ones given), their defaults. */
export async function postInvoices(actorId: string, clientIds?: string[], period?: Period) {
  const groups = await invoiceableClients(period);
  const made = [];
  for (const g of groups.filter((x) => !clientIds?.length || clientIds.includes(x.client.id))) made.push(await createInvoice(actorId, { clientId: g.client.id, ...period }));
  return made;
}
