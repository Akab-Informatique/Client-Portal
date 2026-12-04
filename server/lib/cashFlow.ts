import { and, eq, gt, isNotNull, like } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { contractCharges, linesForCharges, type ChargeLine } from "../../shared/contractCharges.ts";
import { withTopupCharges } from "../../shared/bank.ts";
import { netCents } from "../../shared/rebate.ts";
import { addDay, baseEvents, forecastSettings, type FlowCategory, type ForecastEvent, type ForecastSettings } from "./cashForecast.ts";
import { cashNow, type CashNow } from "./cashNow.ts";
import { topupHoursOf } from "./contracts.ts";
import { normName, projectDetection } from "./recurringDetect.ts";
import { billsSummary } from "./vendorBills.ts";
import { apCheck } from "./apCheck.ts";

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

/** The recurring spending found in the history and still pending, projected as estimates. Never counted twice (see below). */
async function detectedEvents(today: string, horizon: string): Promise<ForecastEvent[]> {
  const d = db();
  const pending = (await d.select().from(schema.cashflowDetections)).filter((r) => r.status === "pending");
  if (!pending.length) return [];
  const names = new Set((await d.select({ name: schema.recurringPayments.name }).from(schema.recurringPayments)).map((r) => normName(r.name)));
  const bills = await d.select().from(schema.vendorBills).where(gt(schema.vendorBills.balanceCents, 0));
  const out: ForecastEvent[] = [];
  for (const det of pending) {
    // a recurring payment with the same name already counts it
    if (names.has(normName(det.vendorName))) continue;
    const mine = bills.filter((b) => b.dueOn && ((det.qbVendorId && b.qbVendorId === det.qbVendorId) || normName(b.vendorName) === normName(det.vendorName)));
    for (const date of projectDetection({ cadence: det.cadence as never, day: det.day ?? 1, lastDate: det.lastDate }, today, horizon)) {
      // an unpaid bill of the same vendor within 10 days is that very payment
      if (mine.some((b) => within(b.dueOn!, date, 10))) continue;
      out.push({ kind: "out", date, cents: det.amountCents, label: det.vendorName, ref: `d:${det.id}`, late: false, category: "detected", estimated: true });
    }
  }
  return out;
}

/** What the active contracts will charge on dates after today (before taxes), as money expected on the charge day plus the clients' usual delay. */
async function contractEvents(s: ForecastSettings, today: string, horizon: string): Promise<ForecastEvent[]> {
  const d = db();
  const rows = (
    await d
      .select({ k: schema.clientContracts, client: schema.clients.name })
      .from(schema.clientContracts)
      .innerJoin(schema.clients, eq(schema.clients.id, schema.clientContracts.clientId))
      .where(and(eq(schema.clientContracts.active, true), eq(schema.clients.active, true), isNotNull(schema.clientContracts.startDate), isNotNull(schema.clientContracts.endDate)))
  ).filter((r) => !r.k.bankPrepaid);
  if (!rows.length) return [];
  const lines = await d.select().from(schema.contractServices);
  // charge dates already in Approbation (or invoiced) are not expected a second time
  const made = new Set<string>();
  for (const r of await d.select({ sourceId: schema.billingItems.sourceId }).from(schema.billingItems).where(like(schema.billingItems.sourceId, "contract:%"))) {
    const m = /^contract:([^:]+):[^:]+:(\d{4}-\d{2}-\d{2})/.exec(r.sourceId ?? "");
    if (m) made.add(`${m[1]}:${m[2]}`);
  }
  const topups = await topupHoursOf(rows.map((r) => r.k));
  const out: ForecastEvent[] = [];
  for (const { k, client } of rows) {
    const period = k.billingPeriod === "yearly" ? "yearly" : "monthly";
    const services: ChargeLine[] = lines
      .filter((l) => l.contractId === k.id)
      .map((l) => ({ id: l.id, name: l.name, kind: l.kind === "recurring_yearly" ? "recurring_yearly" : "recurring", priceCents: l.priceCents, quantity: l.quantity, addedOn: l.addedOn, endedOn: l.endedOn, rebateBps: l.rebateBps }));
    let ch = contractCharges({ startDate: k.startDate, endDate: k.endDate, endedOn: k.endedOn, billingPeriod: period }, linesForCharges({ name: k.name, startDate: k.startDate, billingPeriod: period, bundlePriceCents: k.bundlePriceCents, bundleQuantity: k.bundleQuantity, rebateBps: k.rebateBps }, services));
    const topup = topups.get(k.id);
    if (topup && k.bankRateCents != null) ch = withTopupCharges(ch, topup, netCents(k.bankRateCents, k.rebateBps));
    for (const e of ch.entries) {
      if (e.date <= today || e.amountCents <= 0 || (k.billedThrough && e.date <= k.billedThrough) || made.has(`${k.id}:${e.date}`)) continue;
      const date = addDay(e.date, s.payDelayDays);
      if (date > horizon) continue;
      out.push({ kind: "in", date, cents: e.amountCents, label: `${client} · ${k.name}`, ref: `k:${k.id}`, late: false, category: "contracts", estimated: true });
    }
  }
  return out;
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
export type FlowDay = { date: string; inCents: number; outCents: number; balanceCents: number; past: boolean; events: ForecastEvent[] };

const CATS: FlowCategory[] = ["bills", "recurring", "detected", "payroll", "invoices", "contracts"];

export async function cashFlow(opts: { month?: string; today?: string; forceCash?: boolean } = {}) {
  const today = opts.today ?? todayQc();
  const s = await forecastSettings();
  const months = horizonMonths(today);
  const horizon = months[MONTHS - 1].end;
  const cash: CashNow = await cashNow({ force: opts.forceCash, settings: s });
  const base = await baseEvents(s, today, horizon);
  const all: ForecastEvent[] = [...base.events, ...(await detectedEvents(today, horizon)), ...(await contractEvents(s, today, horizon))];
  const inside = all.filter((e) => e.date <= horizon).sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "in" ? -1 : 1));

  // day by day over the whole horizon, then rolled up per month
  const byDate = new Map<string, ForecastEvent[]>();
  for (const e of inside) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  let balance = cash.totalCents;
  let shortfall: { date: string; balanceCents: number } | null = null;
  let lowest = { date: today, balanceCents: balance };
  const cards: MonthCard[] = [];
  const dayRows: FlowDay[] = [];
  for (const m of months) {
    const card: MonthCard = { month: m.month, start: m.start, end: m.end, startCents: balance, inCents: 0, outCents: 0, netCents: 0, endCents: balance, short: false, lowestCents: balance, byCategory: Object.fromEntries(CATS.map((c) => [c, 0])) as Record<FlowCategory, number> };
    for (let date = m.start; date <= m.end; date = addDay(date, 1)) {
      const evs = byDate.get(date) ?? [];
      const inC = evs.filter((e) => e.kind === "in").reduce((x, e) => x + e.cents, 0);
      const outC = evs.filter((e) => e.kind === "out").reduce((x, e) => x + e.cents, 0);
      balance += inC - outC;
      card.inCents += inC;
      card.outCents += outC;
      for (const e of evs) if (e.category) card.byCategory[e.category] += e.cents;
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

  const out = (until: string) => inside.filter((e) => e.kind === "out" && e.date <= until).reduce((x, e) => x + e.cents, 0);
  const openBills = base.events.filter((e) => e.category === "bills").reduce((x, e) => x + e.cents, 0);
  const sum = (kind: "in" | "out", beyond: boolean) => all.filter((e) => e.kind === kind && (e.date > horizon) === beyond).reduce((x, e) => x + e.cents, 0);
  const summary = await billsSummary(today);
  return {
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
    payroll: base.payroll,
    leftOut: { noAmount: base.noAmount, noDay: base.noDay, noDueIn: base.noDueIn, noDueOut: base.noDueOut, beyondIn: sum("in", true), beyondOut: sum("out", true) },
    ...(opts.month ? { month: opts.month, days: dayRows } : {}),
  };
}
