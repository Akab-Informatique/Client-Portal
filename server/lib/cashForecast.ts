import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { payrollNameMatcher, plannedWeekly } from "./payroll.ts";
import { occurrences, type Frequency } from "./recurringPayments.ts";
import { applyCredits, openCredits } from "./vendorBills.ts";
import { normName } from "./recurringDetect.ts";

/**
 * Cash forecast (Accounting › Paiements fournisseurs): the money in (the portal's unpaid client invoices, on their due
 * day) against the money out (the vendors' unpaid bills copied from QuickBooks, on their due day), day by day from the
 * balance typed by hand. A forecast, never a booking: nothing is paid or collected by it.
 */
export type ForecastSettings = {
  /** What is in the bank today (cents), typed by hand: the portal does not read the bank */
  balanceCents: number;
  balanceOn: string | null;
  /** Clients usually pay this many days after the due day */
  payDelayDays: number;
  /** An invoice already late is counted as collected this many days from today */
  lateDelayDays: number;
  /** Payday, every week: ISO weekday, 1 = Monday … 7 = Sunday (Friday by default) */
  payrollWeekday: number;
  /** Where "cash now" comes from: the bank accounts read in QuickBooks, or the balance typed by hand */
  balanceSource: "quickbooks" | "manual";
  /** The QuickBooks bank accounts that count (none ticked = all of them) */
  bankAccountIds: string[];
  /** When the spending found in QuickBooks' history was last refreshed (ISO) */
  detectedAt: string | null;
  /** The day of the month the credit card is paid from the bank (21 by default) */
  cardDueDay: number;
};

const PROVIDER = "vendor.forecast";
const DEFAULTS: ForecastSettings = { balanceCents: 0, balanceOn: null, payDelayDays: 0, lateDelayDays: 14, payrollWeekday: 5, balanceSource: "quickbooks", bankAccountIds: [], detectedAt: null, cardDueDay: 21 };

export async function forecastSettings(): Promise<ForecastSettings> {
  const [r] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, PROVIDER));
  return { ...DEFAULTS, ...((r?.config ?? {}) as Partial<ForecastSettings>) };
}

export async function saveForecastSettings(actorId: string | null, p: Partial<ForecastSettings>) {
  const cur = await forecastSettings();
  const n = { ...cur, ...p };
  const config = { balanceCents: n.balanceCents, balanceOn: n.balanceOn, payDelayDays: n.payDelayDays, lateDelayDays: n.lateDelayDays, payrollWeekday: n.payrollWeekday, balanceSource: n.balanceSource, bankAccountIds: n.bankAccountIds, detectedAt: n.detectedAt, cardDueDay: n.cardDueDay };
  const set = { config, updatedBy: actorId, updatedAt: new Date() };
  await db()
    .insert(schema.integrations)
    .values({ provider: PROVIDER, enabled: true, ...set })
    .onConflictDoUpdate({ target: schema.integrations.provider, set });
  return n;
}

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
export const addDay = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type FlowCategory = "bills" | "recurring" | "detected" | "payroll" | "invoices" | "contracts" | "card" | "average" | "sales_avg";
export type ForecastEvent = { kind: "in" | "out"; date: string; cents: number; label: string; ref: string | null; late: boolean; category?: FlowCategory; /** Worked out from the history or the contracts, not a bill or invoice on hand */ estimated?: boolean;
  /** Charged to the credit card: shown with a "carte" tag, never summed (the card payment from the bank is the cash event) */ card?: boolean;
  /** Where it is paid from, for the label of a statements detection */ paidFrom?: string;
  /** Order inside one day: payroll and DAS 1, fixed payments 2, vendors 3, the card 4, the credit line 5 */ rank?: number;
  /** The card payment: what it is made of */ detail?: { recurringCents: number; otherCents: number; byCategory: Record<string, number> } };
export type ForecastDay = { date: string; inCents: number; outCents: number; balanceCents: number };

/** The money in and out that is on hand: unpaid invoices, unpaid vendor bills, recurring payments and payroll, up to `horizon` (events beyond it are kept so they can be counted apart). */
export async function baseEvents(s: ForecastSettings, today: string, horizon: string, cardFrom?: string) {
  const d = db();

  // money in: what is still owed on the invoices (not voided, not paid), on the due day plus the clients' usual delay
  const invoices = await d
    .select({ i: schema.clientInvoices, client: schema.clients.name })
    .from(schema.clientInvoices)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.clientInvoices.clientId))
    .where(and(eq(schema.clientInvoices.voided, false)));
  const open = invoices.filter((x) => x.i.paidOn === null);
  const payments = open.length ? await d.select().from(schema.invoicePayments).where(inArray(schema.invoicePayments.invoiceId, open.map((x) => x.i.id))) : [];
  const received = new Map<string, number>();
  for (const p of payments) received.set(p.invoiceId, (received.get(p.invoiceId) ?? 0) + p.amountCents);

  const events: ForecastEvent[] = [];
  let noDueIn = 0;
  for (const { i, client } of open) {
    const balance = i.totalCents - (received.get(i.id) ?? 0);
    if (balance <= 0) continue;
    if (!i.dueOn) {
      noDueIn += balance;
      continue;
    }
    const expected = addDay(i.dueOn, s.payDelayDays);
    const late = expected < today;
    events.push({ kind: "in", date: late ? addDay(today, s.lateDelayDays) : expected, cents: balance, label: `${client} · #${i.number}`, ref: i.id, late, category: "invoices" });
  }

  // money out: the vendors' unpaid bills, on their due day (a late one is paid today)
  const bills = applyCredits(await d.select().from(schema.vendorBills), await openCredits()).bills;
  let noDueOut = 0;
  for (const b of bills) {
    if (b.balanceCents <= 0) continue;
    if (!b.dueOn) {
      noDueOut += b.balanceCents;
      continue;
    }
    const late = b.dueOn < today;
    events.push({ kind: "out", date: late ? today : b.dueOn, cents: b.balanceCents, label: `${b.vendorName}${b.docNumber ? ` · #${b.docNumber}` : ""}`, ref: b.id, late, category: "bills", rank: 3 });
  }

  // money out: vendor invoices dropped for payment by bank transfer, on their due day (a late one is paid today).
  // Never counted twice: skipped when a QuickBooks bill is the same invoice (same vendor and number, or the same vendor, a total
  // within 1 $ and a due day within 10 days)
  const dropped = (await d.select().from(schema.vendorDroppedInvoices).where(eq(schema.vendorDroppedInvoices.status, "to_pay"))).filter((x) => x.totalCents > 0);
  if (dropped.length) {
    const allBills = await d.select().from(schema.vendorBills);
    const near = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) <= 10 * 86_400_000;
    for (const x of dropped) {
      const same = allBills.some((b) => normName(b.vendorName) === normName(x.vendorName) && ((x.docNumber && b.docNumber && x.docNumber.trim().toLowerCase() === b.docNumber.trim().toLowerCase()) || (Math.abs(b.totalCents - x.totalCents) <= 100 && x.dueOn && b.dueOn && near(x.dueOn, b.dueOn))));
      if (same) continue;
      if (!x.dueOn) {
        noDueOut += x.totalCents;
        continue;
      }
      const late = x.dueOn < today;
      events.push({ kind: "out", date: late ? today : x.dueOn, cents: x.totalCents, label: `${x.vendorName}${x.docNumber ? ` · #${x.docNumber}` : ""}`, ref: `dropped:${x.id}`, late, category: "bills" });
    }
  }

  // money out: the recurring payments (rent, insurance, subscriptions, payroll…) on the days they fall, from today on
  let noAmount = 0;
  let noDay = 0;
  let payrollDuplicates = 0;
  const payroll = await plannedWeekly(today);
  const isStaff = payroll.cents > 0 ? payrollNameMatcher(payroll.names) : () => false;
  for (const r of await d.select().from(schema.recurringPayments).where(and(eq(schema.recurringPayments.active, true), eq(schema.recurringPayments.inQuickbooks, false)))) {
    if (isStaff(r.name)) {
      payrollDuplicates++;
      continue;
    }
    const onCard = r.paidFrom === "card" || r.paidFrom === "credit_line";
    const days = occurrences({ frequency: r.frequency as Frequency, dayOfMonth: r.dayOfMonth, weekday: r.weekday, month: r.month }, onCard && cardFrom ? cardFrom : today, horizon);
    if (r.amountCents === null || r.amountCents <= 0) {
      noAmount++;
      continue;
    }
    if (days.length === 0 && r.frequency !== "weekly" && (!r.dayOfMonth || ((r.frequency === "yearly" || r.frequency === "quarterly") && !r.month))) noDay++;
    for (const date of days) events.push({ kind: "out", date, cents: r.amountCents, label: r.name, ref: `r:${r.id}`, late: false, category: "recurring", rank: 2, ...(onCard ? { card: true, paidFrom: r.account ?? "Carte" } : {}) });
  }

  // money out: payroll, the planned weekly amounts of all the employees together, on payday every week
  if (payroll.cents > 0) {
    for (const date of occurrences({ frequency: "weekly", dayOfMonth: null, weekday: s.payrollWeekday, month: null }, today, horizon)) {
      events.push({ kind: "out", date, cents: payroll.cents, label: String(payroll.people), ref: "payroll", late: false, category: "payroll", rank: 1, ...(payroll.estimated ? { estimated: true } : {}) });
    }
  }
  return { events, noAmount, noDay, noDueIn, noDueOut, payroll, payrollDuplicates };
}

/** The events of the horizon, day by day, the running balance and the verdict (first day the money runs out). */
export async function cashForecast(days: number, today = todayQc()) {
  const s = await forecastSettings();
  const horizon = addDay(today, days);
  const { events, noAmount, noDay, noDueIn, noDueOut, payroll } = await baseEvents(s, today, horizon);

  const inside = events.filter((e) => e.date <= horizon).sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "in" ? -1 : 1));
  const series: ForecastDay[] = [];
  let balance = s.balanceCents;
  let lowest = { date: today, balanceCents: balance };
  let shortfall: { date: string; balanceCents: number } | null = null;
  for (let n = 0; n <= days; n++) {
    const date = addDay(today, n);
    const today_ = inside.filter((e) => e.date === date);
    const inCents = today_.filter((e) => e.kind === "in").reduce((x, e) => x + e.cents, 0);
    const outCents = today_.filter((e) => e.kind === "out").reduce((x, e) => x + e.cents, 0);
    balance += inCents - outCents;
    series.push({ date, inCents, outCents, balanceCents: balance });
    if (balance < lowest.balanceCents) lowest = { date, balanceCents: balance };
    if (!shortfall && balance < 0) shortfall = { date, balanceCents: balance };
  }
  const sum = (kind: "in" | "out") => inside.filter((e) => e.kind === kind).reduce((x, e) => x + e.cents, 0);
  return {
    today,
    days,
    settings: s,
    payroll: { cents: payroll.cents, people: payroll.people, estimated: payroll.estimated },
    startCents: s.balanceCents,
    inCents: sum("in"),
    outCents: sum("out"),
    endCents: balance,
    lowest,
    /** the first day the balance goes below zero: the money to find, and when */
    shortfall,
    /** what is not on the line: no due date, or beyond the horizon */
    leftOut: { noAmount, noDay, noDueIn, noDueOut, beyondIn: events.filter((e) => e.kind === "in" && e.date > horizon).reduce((x, e) => x + e.cents, 0), beyondOut: events.filter((e) => e.kind === "out" && e.date > horizon).reduce((x, e) => x + e.cents, 0) },
    series,
    events: inside,
  };
}
