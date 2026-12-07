import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { weekPay } from "./hr.ts";
import { mondayOf } from "./pipeline.ts";
import { addDays } from "./timesheets.ts";
import { qbPaidByEmployee } from "./qbPayroll.ts";
import { normName } from "./recurringDetect.ts";

/**
 * Payroll for the cash forecast. Each employee has a weekly amount fixed by hand (`payroll_plans`); the average of what
 * they were really paid the last weeks (their timesheet × their hourly wage of the HR file, as `weekPay` works it
 * out) is shown beside it to help choose. Payday is one weekday for everyone (the forecast settings).
 */
export const AVERAGE_WEEKS = 8;

export type PayrollRow = {
  userId: string;
  name: string;
  wageCents: number | null;
  /** Average paid a week over the last complete weeks that had pay (none when no wage or no pay) */
  avgWeeklyCents: number | null;
  weeks: number;
  /** The last complete week's pay */
  lastWeekCents: number | null;
  planCents: number | null;
  active: boolean;
  /** Average paid a week to this employee in QuickBooks (cheques to an Employee, last 12 weeks), read only */
  qbAvgWeeklyCents: number | null;
  /** What the forecast expects on each payday, and where it comes from */
  expectedCents: number;
  source: "fixed" | "timesheet" | "quickbooks" | "none";
};

/** Fixed by hand wins, then the timesheet average, then the QuickBooks average */
export function expectedOf(plan: number | null, avg: number | null, qb: number | null): { cents: number; source: PayrollRow["source"] } {
  if (plan && plan > 0) return { cents: plan, source: "fixed" };
  if (avg && avg > 0) return { cents: avg, source: "timesheet" };
  if (qb && qb > 0) return { cents: qb, source: "quickbooks" };
  return { cents: 0, source: "none" };
}

/** Every active staff member, the owners included (they may not fill a timesheet, but still have a pay to plan). */
export async function payrollTable(today: string): Promise<PayrollRow[]> {
  const d = db();
  const staff = await d
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.users)
    .where(and(eq(schema.users.kind, "staff"), eq(schema.users.active, true)));
  const ids = staff.map((s) => s.id);
  if (!ids.length) return [];
  const plans = new Map((await d.select().from(schema.payrollPlans).where(inArray(schema.payrollPlans.userId, ids))).map((p) => [p.userId, p]));
  const wages = new Map((await d.select().from(schema.hrProfiles).where(inArray(schema.hrProfiles.userId, ids))).map((p) => [p.userId, p.hourlyWageCents]));
  const lastMonday = addDays(mondayOf(today), -7);
  const rows: PayrollRow[] = [];
  const qbPaid = await qbPaidByEmployee(today);
  for (const s of staff) {
    const plan = plans.get(s.id);
    const wage = wages.get(s.id) ?? null;
    const paid: number[] = [];
    let last: number | null = null;
    for (let i = 0; i < AVERAGE_WEEKS && wage !== null; i++) {
      const week = addDays(lastMonday, -7 * i);
      const cents = (await weekPay(s.id, week)).paidCents;
      if (i === 0) last = cents;
      if (cents && cents > 0) paid.push(cents);
    }
    const avg = paid.length ? Math.round(paid.reduce((x, c) => x + c, 0) / paid.length) : null;
    const qbAvg = qbPaid.get(normName(s.name))?.avgCents ?? null;
    const exp = expectedOf(plan?.weeklyCents ?? null, avg, qbAvg);
    rows.push({
      qbAvgWeeklyCents: qbAvg,
      expectedCents: exp.cents,
      source: exp.source,
      userId: s.id,
      name: s.name,
      wageCents: wage,
      avgWeeklyCents: paid.length ? Math.round(paid.reduce((x, c) => x + c, 0) / paid.length) : null,
      weeks: paid.length,
      lastWeekCents: last,
      planCents: plan?.weeklyCents ?? null,
      active: plan?.active ?? true,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What the forecast expects to pay each payday: every active staff member (not turned off in the plan) at the amount
 * fixed by hand, else their timesheet average, else the QuickBooks average. `estimated` when any of it is an average.
 */
export async function plannedWeekly(today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" })): Promise<{ cents: number; people: number; estimated: boolean; names: string[] }> {
  const rows = (await payrollTable(today)).filter((r) => r.active && r.expectedCents > 0);
  return { cents: rows.reduce((x, r) => x + r.expectedCents, 0), people: rows.length, estimated: rows.some((r) => r.source !== "fixed"), names: rows.map((r) => r.name) };
}

/** Does a payment name stand for one of these people (full name, first name alone, or first name + last initial; accents and case ignored)? */
export function payrollNameMatcher(names: string[]): (name: string) => boolean {
  const keys = new Set<string>();
  for (const full of names) {
    const parts = normName(full).split(" ").filter(Boolean);
    if (!parts.length) continue;
    keys.add(parts.join(" "));
    keys.add(parts[0]);
    if (parts.length > 1) keys.add(`${parts[0]} ${parts[parts.length - 1][0]}`);
  }
  return (name) => keys.has(normName(name));
}
