import { and, eq, gte, isNull, lt, ne } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { addDays, detectFromStatements, isCardKind, sameVendor, stmtName, type StmtLine } from "./recurringDetect.ts";
import { saveForecastSettings } from "./cashForecast.ts";
import { tellAboutNew } from "./cashflowDetect.ts";

/**
 * Recurring spending found in the imported statements (bank, card, credit line): every weekly, monthly, quarterly and
 * yearly charge, whatever account paid it. Kept in `cashflow_detections` with `source = "statements"` (same states and
 * the same bell as the QuickBooks ones). The history is the whole import (so a yearly charge seen twice shows up).
 */
const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });

async function moneyOut(): Promise<StmtLine[]> {
  const rows = await db()
    .select({ l: schema.cashLines, label: schema.cashAccounts.label, kind: schema.cashAccounts.kind })
    .from(schema.cashLines)
    .innerJoin(schema.cashAccounts, eq(schema.cashAccounts.id, schema.cashLines.accountId))
    .where(and(isNull(schema.cashLines.flag), lt(schema.cashLines.amountCents, 0)));
  return rows.map((r) => ({ date: r.l.date, cents: -r.l.amountCents, description: r.l.description, counterparty: r.l.counterparty, category: r.l.category, personal: r.l.personal, accountId: r.l.accountId, accountLabel: r.label, accountKind: r.kind }));
}

export async function refreshStatementDetections(actorId: string | null) {
  const found = detectFromStatements(await moneyOut(), todayQc());
  const d = db();
  const have = new Map((await d.select().from(schema.cashflowDetections).where(eq(schema.cashflowDetections.source, "statements"))).map((r) => [r.vendorKey, r]));
  const now = new Date();
  let added = 0;
  let updated = 0;
  for (const f of found) {
    const hit = have.get(f.key);
    const seen = { vendorName: f.name, lastDate: f.lastDate, occurrences: f.occurrences, lastSeenAt: now, updatedAt: now, accountLabel: f.accountLabel, accountKind: f.accountKind, category: f.category, looksPayroll: f.looksPayroll, variable: f.variable, personal: f.personal, sample: f.sample };
    const decided = { cadence: f.cadence, amountCents: f.amountCents, day: f.day, month: f.month };
    if (!hit) {
      await d.insert(schema.cashflowDetections).values({ vendorKey: f.key, source: "statements", ...decided, ...seen }).onConflictDoNothing();
      added++;
    } else if (hit.status === "pending") {
      await d.update(schema.cashflowDetections).set({ ...decided, ...seen }).where(eq(schema.cashflowDetections.id, hit.id));
      updated++;
    } else {
      await d.update(schema.cashflowDetections).set({ ...seen }).where(eq(schema.cashflowDetections.id, hit.id));
    }
  }
  const keys = new Set(found.map((f) => f.key));
  let removed = 0;
  for (const r of have.values()) {
    if (r.status === "pending" && !keys.has(r.vendorKey)) {
      await d.delete(schema.cashflowDetections).where(eq(schema.cashflowDetections.id, r.id));
      removed++;
    }
  }
  await saveForecastSettings(actorId, { detectedAt: now.toISOString() });
  const notified = await tellAboutNew();
  return { at: now.toISOString(), added, updated, removed, found: found.length, notified };
}

/**
 * What the card (or the bank account) costs each month beyond its recurring and vendor-month charges: the average, over the
 * last 12 full months (from its first month with lines, so quiet months inside count as zero), of the money-out lines that no detection covers
 * (pending or confirmed, statements; a QuickBooks detection or a recurring payment of the same vendor too). On the bank side,
 * payroll lines are left out when payroll plans exist (payroll is already in the forecast). By category.
 */
export const OTHER_MONTHS = 12;
export async function otherSpending(kind: "card" | "bank", today = todayQc(), hasPayroll = false) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const end = `${y}-${String(m).padStart(2, "0")}-01`;
  const startM = m; // twelve full months back = the same month of last year
  const start = `${y - 1}-${String(startM).padStart(2, "0")}-01`;
  const rows = await db()
    .select({ l: schema.cashLines, kind: schema.cashAccounts.kind })
    .from(schema.cashLines)
    .innerJoin(schema.cashAccounts, eq(schema.cashAccounts.id, schema.cashLines.accountId))
    .where(and(isNull(schema.cashLines.flag), lt(schema.cashLines.amountCents, 0), gte(schema.cashLines.date, start), lt(schema.cashLines.date, end)));
  const dets = await db().select().from(schema.cashflowDetections).where(ne(schema.cashflowDetections.status, "ignored"));
  // what a detection really projects: a pending "possibly personal" one is not projected, so its lines stay in the average
  const recurring = new Set(dets.filter((r) => r.source === "statements" && !(r.status === "pending" && r.personal)).map((r) => r.vendorKey));
  const others = [...dets.filter((r) => r.source !== "statements").map((r) => r.vendorName), ...(await db().select({ n: schema.recurringPayments.name }).from(schema.recurringPayments)).map((r) => r.n)];
  const wantCard = kind === "card";
  const byCategory: Record<string, number> = {};
  const months = new Set<string>();
  let total = 0;
  for (const { l, kind: k } of rows) {
    if (isCardKind(k) !== wantCard) continue;
    months.add(l.date.slice(0, 7));
    const name = stmtName(l.counterparty, l.description);
    if (recurring.has(`s:${wantCard ? "card" : "bank"}:${name}`)) continue;
    if (others.some((o) => sameVendor(o, name))) continue;
    if (!wantCard && hasPayroll && (l.category === "payroll" || l.category === "payroll_candidate")) continue;
    total += -l.amountCents;
    byCategory[l.category] = (byCategory[l.category] ?? 0) + -l.amountCents;
  }
  // the months from the first one with lines to the last full month (quiet ones inside count as zero), twelve at most
  const first = [...months].sort()[0];
  const n = first ? Math.min(OTHER_MONTHS, Math.max(1, (y * 12 + m - 1) - (Number(first.slice(0, 4)) * 12 + Number(first.slice(5, 7)) - 1))) : 1;
  return { avgCents: Math.round(total / n), byCategory: Object.fromEntries(Object.entries(byCategory).map(([c, v]) => [c, Math.round(v / n)])), months: months.size, from: start, to: addDays(end, -1) };
}

export const nonRecurringCard = (today = todayQc()) => otherSpending("card", today);
