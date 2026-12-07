import { and, eq, gt, gte, inArray, isNotNull, isNull, like, lt, ne } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { contractCharges, linesForCharges, type ChargeLine } from "../../shared/contractCharges.ts";
import { withTopupCharges } from "../../shared/bank.ts";
import { netCents } from "../../shared/rebate.ts";
import { addDay, baseEvents, forecastSettings, type FlowCategory, type ForecastEvent, type ForecastSettings } from "./cashForecast.ts";
import { cashNow, type CashNow } from "./cashNow.ts";
import { topupHoursOf } from "./contracts.ts";
import { isCardKind, normName, projectDetection, sameVendor } from "./recurringDetect.ts";
import { payrollNameMatcher } from "./payroll.ts";
import { billingSettings } from "./billing.ts";
import { nonRecurringCard, otherSpending } from "./cashStatements.ts";
import { actuals } from "./cashActuals.ts";
import { billsSummary } from "./vendorBills.ts";
import { apCheck } from "./apCheck.ts";
import { PLACEHOLDER_CENTS } from "./billables.ts";

/**
 * Cash flow (Accounting, Suivi du cash flow): twelve months from today, month by month and day by day, starting from
 * the cash in the bank now. Money out = unpaid vendor bills, recurring payments, payroll and the recurring spending
 * found in the QuickBooks history (estimates). Money in = unpaid portal invoices and the future recurring charges of
 * the contracts (before taxes, estimates). A forecast only: nothing is booked, paid or collected by it.
 */
const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const MONTHS = 12;

/** The 12 months from today's: YYYY-MM, their first and last day (the first starts today) */
export function horizonMonths(today: string) {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const out: { month: string; start: string; end: string }[] = [];
  for (let i = 0; i < MONTHS; i++) {
    const month = `${y}-${pad(m)}`;
    out.push({ month, start: i === 0 ? today : `${month}-01`, end: `${month}-${pad(lastDayOf(y, m))}` });
    if (m === 12) {
      y++;
      m = 1;
    } else m++;
  }
  return out;
}

const within = (a: string, b: string, days: number) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) <= days * 86_400_000;

const FIXED_CATS = new Set(["loan", "rent", "insurance"]);
const rankOfCategory = (c: string | null | undefined) => (c === "payroll" || c === "payroll_candidate" || c === "taxes" ? 1 : c && FIXED_CATS.has(c) ? 2 : 3);

/**
 * The recurring spending found in the history (QuickBooks and the imported statements) and still pending, projected as
 * estimates. Never counted twice: a recurring payment of the same name, a QuickBooks detection or an unpaid bill of the
 * same vendor (10 days) already counts it; a statements detection that looks like payroll is left out when payroll plans
 * exist (payroll is already in the forecast). Card charges are projected from `cardFrom` so the card payment can add up the month.
 */
async function detectedEvents(today: string, horizon: string, hasPayroll: boolean, cardFrom: string, isStaff: (n: string) => boolean = () => false): Promise<{ events: ForecastEvent[]; duplicates: number }> {
  let duplicates = 0;
  const d = db();
  const all = await d.select().from(schema.cashflowDetections);
  const pending = all.filter((r) => r.status === "pending");
  if (!pending.length) return { events: [], duplicates };
  const names = (await d.select({ name: schema.recurringPayments.name }).from(schema.recurringPayments)).map((r) => r.name);
  const normNames = new Set(names.map(normName));
  const qb = all.filter((r) => r.source !== "statements" && r.status !== "ignored");
  const bills = await d.select().from(schema.vendorBills).where(gt(schema.vendorBills.balanceCents, 0));
  const out: ForecastEvent[] = [];
  for (const det of pending) {
    const stmt = det.source === "statements";
    if (hasPayroll && (det.category === "payroll" || det.looksPayroll || isStaff(det.vendorName))) {
      duplicates++;
      continue;
    }
    if (normNames.has(normName(det.vendorName))) continue;
    if (stmt) {
      if (det.personal) continue;
      if (names.some((n) => sameVendor(n, det.vendorName)) || qb.some((q) => sameVendor(q.vendorName, det.vendorName))) continue;
    }
    const card = stmt && isCardKind(det.accountKind ?? "");
    const mine = bills.filter((b) => b.dueOn && ((det.qbVendorId && b.qbVendorId === det.qbVendorId) || normName(b.vendorName) === normName(det.vendorName) || (stmt && sameVendor(b.vendorName, det.vendorName))));
    for (const date of projectDetection({ cadence: det.cadence as never, day: det.day ?? 1, lastDate: det.lastDate }, card ? cardFrom : today, horizon)) {
      // an unpaid bill of the same vendor within 10 days is that very payment
      if (mine.some((b) => within(b.dueOn!, date, 10))) continue;
      out.push({ kind: "out", date, cents: det.amountCents, label: det.vendorName, ref: `d:${det.id}`, late: false, category: "detected", estimated: true, rank: rankOfCategory(det.category), ...(card ? { card: true, paidFrom: det.accountLabel ?? "Carte" } : stmt ? { paidFrom: det.accountLabel ?? undefined } : {}) });
    }
  }
  return { events: out, duplicates };
}

/**
 * What the bank account usually pays beyond everything detected: ONE estimated line a month (the last day), the average of the
 * last 6 full months of its money-out lines that no detection covers (payroll left out when payroll plans exist). The
 * current month only counts what is left of it.
 */
async function bankOtherEvents(months: { month: string; end: string }[], today: string, hasPayroll: boolean) {
  const other = await otherSpending("bank", today, hasPayroll);
  const out: ForecastEvent[] = [];
  if (other.avgCents <= 0) return { events: out, other };
  months.forEach((m, i) => {
    const len = lastDayOf(Number(m.month.slice(0, 4)), Number(m.month.slice(5)));
    const left = i === 0 ? Math.max(0, len - Number(today.slice(8, 10)) + 1) / len : 1;
    const cents = Math.round(other.avgCents * left);
    if (cents > 0) out.push({ kind: "out", date: m.end, cents, label: "Autres dépenses du compte (moyenne)", ref: `avg:${m.month}`, late: false, category: "average", estimated: true, rank: 3, detail: { recurringCents: 0, otherCents: cents, byCategory: other.byCategory } });
  });
  return { events: out, other };
}

const monthKey = (d: string) => d.slice(0, 7);
const prevMonth = (m: string) => (m.slice(5) === "01" ? `${Number(m.slice(0, 4)) - 1}-12` : `${m.slice(0, 4)}-${pad(Number(m.slice(5)) - 1)}`);

/**
 * The credit card, as the bank sees it: ONE payment a month on the card's due day = the card's recurring charges of the
 * previous month + the average of the other card purchases of the last three full months. The individual charges stay
 * visible (tagged "carte") but are never summed: the payment is the cash event.
 */
async function cardPayments(months: { month: string }[], today: string, dueDay: number, cardEvents: ForecastEvent[]) {
  const other = await nonRecurringCard(today);
  const out: ForecastEvent[] = [];
  for (const m of months) {
    const date = `${m.month}-${pad(Math.min(Math.max(1, dueDay), lastDayOf(Number(m.month.slice(0, 4)), Number(m.month.slice(5)))))}`;
    if (date < today) continue;
    const cycle = cardEvents.filter((e) => monthKey(e.date) === prevMonth(m.month));
    const recurringCents = cycle.reduce((x, e) => x + e.cents, 0);
    const cents = recurringCents + other.avgCents;
    if (cents <= 0) continue;
    out.push({ kind: "out", date, cents, label: "Paiement carte Visa", ref: `card:${m.month}`, late: false, category: "card", estimated: true, rank: 4, detail: { recurringCents, otherCents: other.avgCents, byCategory: other.byCategory } });
  }
  return { events: out, other };
}

/** What the active contracts will charge on dates after today (before taxes), as money expected on the charge day plus the clients' usual delay. */
type ContractClientRow = { clientId: string; name: string; monthlyCents: number; yearlyCents: number };
async function contractEvents(s: ForecastSettings, today: string, horizon: string): Promise<{ events: ForecastEvent[]; variableLines: number; byClient: ContractClientRow[] }> {
  const d = db();
  const rows = (
    await d
      .select({ k: schema.clientContracts, client: schema.clients.name })
      .from(schema.clientContracts)
      .innerJoin(schema.clients, eq(schema.clients.id, schema.clientContracts.clientId))
      .where(and(eq(schema.clientContracts.active, true), eq(schema.clients.active, true), isNotNull(schema.clientContracts.startDate), isNotNull(schema.clientContracts.endDate)))
  ).filter((r) => !r.k.bankPrepaid);
  if (!rows.length) return { events: [], variableLines: 0, byClient: [] };
  const allLines = await d.select().from(schema.contractServices);
  // lines whose amount is typed each month (or that carry a placeholder price, Azure) are not forecast
  const varIds = new Set((await d.select({ id: schema.services.id }).from(schema.services).where(eq(schema.services.variableAmount, true))).map((r) => r.id));
  const plain = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const isVariable = (l: (typeof allLines)[number]) => (l.serviceId != null && varIds.has(l.serviceId)) || plain(l.name).includes("azure") || l.priceCents >= PLACEHOLDER_CENTS;
  const lines = allLines.filter((l) => !isVariable(l));
  const variableLines = allLines.length - lines.length;
  // charge dates already in Approbation (or invoiced) are not expected a second time
  // only an item on an invoice (counted as an invoice) or set aside hides its charge date; a pending or approved one is still money to come
  const made = new Set<string>();
  const open = new Set<string>();
  for (const r of await d.select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status }).from(schema.billingItems).where(like(schema.billingItems.sourceId, "contract:%"))) {
    const m = /^contract:([^:]+):[^:]+:(\d{4}-\d{2}-\d{2})/.exec(r.sourceId ?? "");
    if (!m) continue;
    if (r.status === "pending" || r.status === "approved") open.add(`${m[1]}:${m[2]}`);
    else made.add(`${m[1]}:${m[2]}`);
  }
  const clientRows = new Map<string, ContractClientRow>();
  const topups = await topupHoursOf(rows.map((r) => r.k));
  const out: ForecastEvent[] = [];
  for (const { k, client } of rows) {
    const period = k.billingPeriod === "yearly" ? "yearly" : "monthly";
    const services: ChargeLine[] = lines
      .filter((l) => l.contractId === k.id)
      .map((l) => ({ id: l.id, name: l.name, kind: l.kind === "recurring_yearly" ? "recurring_yearly" : "recurring", priceCents: l.priceCents, quantity: l.quantity, addedOn: l.addedOn, endedOn: l.endedOn, rebateBps: l.rebateBps }));
    // an active contract that was not stopped is assumed renewed: its charges go on past the term end, same lines and prices
    const renewed = !k.endedOn && !!k.endDate && k.endDate < horizon;
    let ch = contractCharges({ startDate: k.startDate, endDate: renewed ? addDay(horizon, 400) : k.endDate, endedOn: k.endedOn, billingPeriod: period }, linesForCharges({ name: k.name, startDate: k.startDate, billingPeriod: period, bundlePriceCents: k.bundlePriceCents, bundleQuantity: k.bundleQuantity, rebateBps: k.rebateBps }, services));
    const topup = topups.get(k.id);
    if (topup && k.bankRateCents != null) ch = withTopupCharges(ch, topup, netCents(k.bankRateCents, k.rebateBps));
    // the sure money of a running contract, per month and per year (steady state, renewal assumed)
    if (!k.endedOn) {
      const row = clientRows.get(k.clientId) ?? { clientId: k.clientId, name: client, monthlyCents: 0, yearlyCents: 0 };
      if (period === "yearly") row.yearlyCents += ch.perPeriodCents;
      else {
        row.monthlyCents += ch.perPeriodCents;
        row.yearlyCents += ch.yearlyExtraCents;
      }
      clientRows.set(k.clientId, row);
    }
    for (const e of ch.entries) {
      const key = `${k.id}:${e.date}`;
      if (e.amountCents <= 0 || (k.billedThrough && e.date <= k.billedThrough) || made.has(key)) continue;
      if (e.date <= today && !open.has(key)) continue;
      const date = e.date <= today ? today : addDay(e.date, s.payDelayDays);
      if (date > horizon) continue;
      out.push({ kind: "in", date, cents: e.amountCents, label: `${client} · ${k.name}`, ref: `k:${k.id}`, late: false, category: "contracts", estimated: true });
    }
  }
  const byClient = [...clientRows.values()].sort((a, b) => b.monthlyCents + b.yearlyCents / 12 - (a.monthlyCents + a.yearlyCents / 12));
  return { events: out, variableLines, byClient };
}

/**
 * Money in from work outside the recurring contract lines (projects, hardware, deposits, hours banks, labour): the average, over
 * the last 12 full months, of each portal invoice's total times the share of its lines that are not contract lines (a line is a
 * contract line when its billing item is `contract:...`). Invoices copied from QuickBooks carry no such link and are left out.
 */
export async function salesAverage(today: string) {
  const d = db();
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const end = `${y}-${pad(m)}-01`;
  const start = `${y - 1}-${pad(m)}-01`;
  const invs = await d.select({ id: schema.clientInvoices.id, total: schema.clientInvoices.totalCents, on: schema.clientInvoices.issuedOn }).from(schema.clientInvoices).where(and(eq(schema.clientInvoices.voided, false), ne(schema.clientInvoices.source, "quickbooks"), gte(schema.clientInvoices.issuedOn, start), lt(schema.clientInvoices.issuedOn, end)));
  if (!invs.length) return { monthlyCents: 0, monthsCounted: 0 };
  const lines = await d.select({ invoiceId: schema.invoiceLines.invoiceId, amount: schema.invoiceLines.amountCents, source: schema.billingItems.sourceId }).from(schema.invoiceLines).leftJoin(schema.billingItems, eq(schema.billingItems.id, schema.invoiceLines.billingItemId)).where(inArray(schema.invoiceLines.invoiceId, invs.map((i) => i.id)));
  const by = new Map<string, { all: number; other: number }>();
  for (const l of lines) {
    const x = by.get(l.invoiceId) ?? { all: 0, other: 0 };
    x.all += Math.abs(l.amount);
    if (!(l.source ?? "").startsWith("contract:")) x.other += Math.abs(l.amount);
    by.set(l.invoiceId, x);
  }
  let total = 0;
  let first = invs[0].on;
  for (const i of invs) {
    const x = by.get(i.id);
    total += !x || x.all <= 0 ? i.total : (i.total * x.other) / x.all;
    if (i.on < first) first = i.on;
  }
  const n = Math.min(12, Math.max(1, y * 12 + m - 1 - (Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1)));
  return { monthlyCents: Math.max(0, Math.round(total / n)), monthsCounted: n };
}

export type MonthCard = {
  month: string;
  start: string;
  end: string;
  startCents: number;
  inCents: number;
  outCents: number;
  netCents: number;
  endCents: number;
  short: boolean;
  /** The lowest the balance goes inside the month */
  lowestCents: number;
  byCategory: Record<FlowCategory, number>;
};
/** Is a negative bank balance covered by the room left on the cards and the credit line, and what can be repaid each month. */
export function creditOutlook(
  accts: { limitCents: number | null; balanceCents: number | null }[],
  months: { endCents: number }[],
  cashNowCents: number,
  lowestCents: number,
) {
  const withBal = accts.filter((a) => a.balanceCents != null);
  const owedCents = withBal.reduce((x, a) => x + (a.balanceCents ?? 0), 0);
  const limitCents = withBal.reduce((x, a) => x + (a.limitCents ?? 0), 0);
  const both = accts.filter((a) => a.balanceCents != null && a.limitCents != null);
  const availableCents = both.length ? both.reduce((x, a) => x + Math.max(0, (a.limitCents ?? 0) - (a.balanceCents ?? 0)), 0) : null;
  const status: "ok" | "covered" | "short" = lowestCents >= 0 ? "ok" : availableCents != null && -lowestCents <= availableCents ? "covered" : "short";
  let monthlyCents = 0;
  if (cashNowCents >= 0 && months.every((m) => m.endCents >= 0)) {
    monthlyCents = Math.max(0, Math.floor(Math.min(...months.map((m, i) => m.endCents / (i + 1)))));
  }
  const monthsToRepay = monthlyCents > 0 && owedCents > 0 ? Math.ceil(owedCents / monthlyCents) : null;
  return { owedCents: withBal.length ? owedCents : null, limitCents: withBal.length ? limitCents : null, availableCents, status, repay: { monthlyCents, monthsToRepay } };
}

/**
 * Break-even, month by month: the contracts are the sure money; what is left to sell (time, projects) to pay the month's
 * expenses is the gap. Uses what the forecast already computed (nothing counted twice): the expenses are the month's money out,
 * the contracts the month's contract inflow, the sales average the 12-month average of non-contract invoicing.
 */
export async function breakEven(o: { today: string; months: MonthCard[]; contractEvents: ForecastEvent[]; byClient: ContractClientRow[]; salesMonthlyCents: number }) {
  const rate = (await billingSettings()).rates.hourly;
  const rateCents = Math.max(1, Math.round(rate * 100));
  const d = db();
  const monthly = o.byClient.reduce((x, r) => x + r.monthlyCents, 0);
  const yearly = o.byClient.reduce((x, r) => x + r.yearlyCents, 0);
  const rows = o.months.map((m, i) => {
    const contractsCents = o.contractEvents.filter((e) => e.date.slice(0, 7) === m.month).reduce((x, e) => x + e.cents, 0);
    const expensesCents = m.outCents;
    const gapCents = Math.max(0, expensesCents - contractsCents);
    const marginCents = contractsCents + o.salesMonthlyCents - expensesCents;
    const status: "covered" | "ok" | "short" = contractsCents >= expensesCents ? "covered" : marginCents >= 0 ? "ok" : "short";
    return { month: m.month, partial: i === 0, expensesCents, contractsCents, gapCents, hoursNeeded: Math.round((gapCents / rateCents) * 10) / 10, salesAvgCents: o.salesMonthlyCents, marginCents, status };
  });
  // this month: what already went out (real spending) and what is still to come, against what is already invoiced and the contracts still to come
  const first = `${o.today.slice(0, 7)}-01`;
  const spent = (await d.select({ c: schema.cashLines.amountCents }).from(schema.cashLines).where(and(isNull(schema.cashLines.flag), lt(schema.cashLines.amountCents, 0), gte(schema.cashLines.date, first), lt(schema.cashLines.date, o.today)))).reduce((x, r) => x - r.c, 0);
  const invoiced = (await d.select({ t: schema.clientInvoices.totalCents }).from(schema.clientInvoices).where(and(eq(schema.clientInvoices.voided, false), gte(schema.clientInvoices.issuedOn, first)))).reduce((x, r) => x + r.t, 0);
  const toCome = o.months[0]?.outCents ?? 0;
  const contractsToCome = rows[0]?.contractsCents ?? 0;
  const expenses = spent + toCome;
  const leftToSellCents = Math.max(0, expenses - invoiced - contractsToCome);
  const status: "covered" | "ok" | "short" = leftToSellCents === 0 ? "covered" : invoiced + contractsToCome + o.salesMonthlyCents >= expenses ? "ok" : "short";
  return {
    hourlyRate: rate,
    contracts: { monthlyCents: monthly, yearlyCents: yearly, perMonthCents: Math.round(monthly + yearly / 12), byClient: o.byClient },
    months: rows,
    thisMonth: { month: o.months[0]?.month ?? first.slice(0, 7), status, spentCents: spent, toComeCents: toCome, expensesCents: expenses, invoicedCents: invoiced, contractsToComeCents: contractsToCome, leftToSellCents, hoursLeft: Math.round((leftToSellCents / rateCents) * 10) / 10 },
  };
}

export type FlowDay ={ date: string; inCents: number; outCents: number; balanceCents: number; past: boolean; events: ForecastEvent[] };

const CATS: FlowCategory[] = ["bills", "recurring", "detected", "payroll", "invoices", "contracts", "card", "average", "sales_avg"];

export async function cashFlow(opts: { month?: string; today?: string; forceCash?: boolean } = {}) {
  const today = opts.today ?? todayQc();
  const s = await forecastSettings();
  const months = horizonMonths(today);
  const horizon = months[MONTHS - 1].end;
  const cash: CashNow = await cashNow({ force: opts.forceCash, settings: s });
  // the card cycle that is paid this month is last month's: card charges are projected from the first day of last month
  const cardFrom = `${prevMonth(months[0].month)}-01`;
  const base = await baseEvents(s, today, horizon, cardFrom);
  const isStaff = base.payroll.cents > 0 ? payrollNameMatcher(base.payroll.names) : () => false;
  const det = await detectedEvents(today, horizon, base.payroll.cents > 0, cardFrom, isStaff);
  const detected = det.events;
  const salesAvg = await salesAverage(today);
  const salesEvents: ForecastEvent[] = salesAvg.monthlyCents > 0 ? months.slice(1).map((m) => ({ kind: "in" as const, date: `${m.month}-15`, cents: salesAvg.monthlyCents, label: "Revenus hors contrat (moyenne)", ref: `sales:${m.month}`, late: false, category: "sales_avg" as const, estimated: true })) : [];
  const cardEvents = [...base.events, ...detected].filter((e) => e.card && e.date <= horizon);
  const cardPay = await cardPayments(months, today, s.cardDueDay, cardEvents);
  const bankOther = await bankOtherEvents(months, today, base.payroll.cents > 0);
  const contracts = await contractEvents(s, today, horizon);
  const all: ForecastEvent[] = [...base.events, ...detected, ...cardPay.events, ...bankOther.events, ...contracts.events, ...salesEvents];
  // order inside a day: money in first, then payroll / DAS, fixed payments, vendors, the card, the credit line
  const inside = all.filter((e) => e.date <= horizon && (e.date >= today || e.card)).sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "in" ? -1 : 1) - (b.kind === "in" ? -1 : 1) || (a.rank ?? 3) - (b.rank ?? 3));

  // day by day over the whole horizon, then rolled up per month
  const byDate = new Map<string, ForecastEvent[]>();
  for (const e of inside) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  // what is charged to the card is shown (tagged) but never summed: the card payment is the cash event
  const counts = (e: ForecastEvent) => !e.card;
  let balance = cash.totalCents;
  let shortfall: { date: string; balanceCents: number } | null = null;
  let lowest = { date: today, balanceCents: balance };
  const cards: MonthCard[] = [];
  const dayRows: FlowDay[] = [];
  for (const m of months) {
    const card: MonthCard = { month: m.month, start: m.start, end: m.end, startCents: balance, inCents: 0, outCents: 0, netCents: 0, endCents: balance, short: false, lowestCents: balance, byCategory: Object.fromEntries(CATS.map((c) => [c, 0])) as Record<FlowCategory, number> };
    for (let date = m.start; date <= m.end; date = addDay(date, 1)) {
      const evs = byDate.get(date) ?? [];
      const inC = evs.filter((e) => e.kind === "in" && counts(e)).reduce((x, e) => x + e.cents, 0);
      const outC = evs.filter((e) => e.kind === "out" && counts(e)).reduce((x, e) => x + e.cents, 0);
      balance += inC - outC;
      card.inCents += inC;
      card.outCents += outC;
      for (const e of evs) if (e.category && counts(e)) card.byCategory[e.category] += e.cents;
      if (balance < card.lowestCents) card.lowestCents = balance;
      if (balance < lowest.balanceCents) lowest = { date, balanceCents: balance };
      if (!shortfall && balance < 0) shortfall = { date, balanceCents: balance };
      if (opts.month === m.month) dayRows.push({ date, inCents: inC, outCents: outC, balanceCents: balance, past: false, events: evs });
    }
    card.netCents = card.inCents - card.outCents;
    card.endCents = balance;
    card.short = card.lowestCents < 0;
    cards.push(card);
  }
  // the days of the current month before today are shown empty, so the calendar can start on the 1st
  if (opts.month === months[0].month) {
    const past: FlowDay[] = [];
    for (let date = `${opts.month}-01`; date < today; date = addDay(date, 1)) past.push({ date, inCents: 0, outCents: 0, balanceCents: cash.totalCents, past: true, events: [] });
    dayRows.unshift(...past);
  }

  const out = (until: string) => inside.filter((e) => e.kind === "out" && counts(e) && e.date <= until).reduce((x, e) => x + e.cents, 0);
  const openBills = base.events.filter((e) => e.category === "bills").reduce((x, e) => x + e.cents, 0);
  const sum = (kind: "in" | "out", beyond: boolean) => all.filter((e) => e.kind === kind && counts(e) && e.date >= today && (e.date > horizon) === beyond).reduce((x, e) => x + e.cents, 0);
  const summary = await billsSummary(today);
  const nextCard = cardPay.events[0] ?? null;
  const accounts = (await db().select().from(schema.cashAccounts).where(eq(schema.cashAccounts.active, true))).filter((a) => isCardKind(a.kind));
  const cardAccounts = accounts.map((a) => ({
    id: a.id,
    label: a.label,
    kind: a.kind,
    limitCents: a.creditLimitCents,
    balanceCents: a.balanceCents,
    balanceOn: a.balanceOn,
    pctUsed: a.creditLimitCents && a.balanceCents != null ? Math.round((a.balanceCents / a.creditLimitCents) * 1000) / 10 : null,
    /** a card is paid by the card payment: its balance after the next one (never below zero) */
    afterNextPaymentCents: a.balanceCents != null && a.kind === "card" ? Math.max(0, a.balanceCents - (nextCard?.cents ?? 0)) : a.balanceCents,
  }));
  const real = await actuals({ skipForecast: true });
  const credit = creditOutlook(cardAccounts, cards, cash.totalCents, lowest.balanceCents);
  return {
    credit,
    today,
    horizon,
    ap: await apCheck(summary.portalPayableCents, opts.forceCash),
    credits: summary.credits,
    pendingDetections: (await db().select({ id: schema.cashflowDetections.id }).from(schema.cashflowDetections).where(eq(schema.cashflowDetections.status, "pending"))).length,
    settings: { payDelayDays: s.payDelayDays, lateDelayDays: s.lateDelayDays, payrollWeekday: s.payrollWeekday, balanceSource: s.balanceSource, bankAccountIds: s.bankAccountIds, balanceCents: s.balanceCents, balanceOn: s.balanceOn, detectedAt: s.detectedAt },
    cashNow: cash,
    months: cards,
    needs: { thisMonth: out(months[0].end), next30: out(addDay(today, 30)), next90: out(addDay(today, 90)), all: out(horizon), openBills },
    inCents: sum("in", false),
    outCents: sum("out", false),
    endCents: balance,
    lowest,
    shortfall,
    payroll: { cents: base.payroll.cents, people: base.payroll.people, estimated: base.payroll.estimated },
    salesAvg,
    breakEven: await breakEven({ today, months: cards, contractEvents: contracts.events, byClient: contracts.byClient, salesMonthlyCents: salesAvg.monthlyCents }),
    cards: cardAccounts,
    cardPayment: { dueDay: s.cardDueDay, next: nextCard ? { date: nextCard.date, cents: nextCard.cents, ...nextCard.detail } : null, avgNonRecurringCents: cardPay.other.avgCents, avgBankOtherCents: bankOther.other.avgCents, byCategory: cardPay.other.byCategory },
    /** what the statements say went out each month, against what this forecast has going out (the full months after the first) */
    statements: { actualAvgOutCents: real.avgRealOutCents, monthsCounted: real.monthsCounted, forecastAvgOutCents: Math.round(cards.slice(1).reduce((x, m) => x + m.outCents, 0) / Math.max(1, cards.length - 1)) },
    leftOut: { noAmount: base.noAmount, noDay: base.noDay, noDueIn: base.noDueIn, noDueOut: base.noDueOut, variableContractLines: contracts.variableLines, payrollDuplicates: base.payrollDuplicates + det.duplicates, beyondIn: sum("in", true), beyondOut: sum("out", true) },
    ...(opts.month ? { month: opts.month, days: dayRows } : {}),
  };
}
