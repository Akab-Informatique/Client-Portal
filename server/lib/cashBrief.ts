import { and, gte, lte } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { cashFlow } from "./cashFlow.ts";

/** "En bref": the cash flow in a few numbers, from the imported statements and the forecast. Numbers and codes only; the wording is the screen's. */
const SAME_CENTS = 50_000;

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const shift = (month: string, by: number) => {
  const n = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
};
const avg = (v: number[]) => (v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : 0);

export async function cashBrief() {
  const today = todayQc();
  const cur = today.slice(0, 7);
  const from = shift(cur, -6);
  const to = shift(cur, -1);
  const lines = await db().select().from(schema.cashLines).where(and(gte(schema.cashLines.date, `${from}-01`), lte(schema.cashLines.date, `${to}-31`)));
  const map = new Map<string, { inCents: number; outCents: number }>();
  for (let i = 0; i < 6; i++) map.set(shift(from, i), { inCents: 0, outCents: 0 });
  const accounts = await db().select({ id: schema.cashAccounts.id, kind: schema.cashAccounts.kind }).from(schema.cashAccounts);
  const isCredit = new Set(accounts.filter((a) => a.kind !== "bank").map((a) => a.id));
  // A cash advance moves money from the card / line to the bank: borrowed, neither earned nor spent.
  const ADVANCE = /avance de fonds|avance (visa|marge)|cash advance/i;
  for (const l of lines) {
    if (l.flag) continue; // own-account transfers, card payments
    if (ADVANCE.test(l.description ?? "")) continue;
    const m = map.get(l.date.slice(0, 7));
    if (!m) continue;
    if (l.amountCents < 0) m.outCents -= l.amountCents;
    // On a card or a line a credit is a refund: it lowers spending, it is not money from clients.
    else if (isCredit.has(l.accountId)) m.outCents -= l.amountCents;
    else m.inCents += l.amountCents;
  }
  const months = [...map.entries()].map(([month, v]) => ({ month, inCents: v.inCents, outCents: v.outCents, netCents: v.inCents - v.outCents }));
  const hasData = months.some((m) => m.inCents > 0 || m.outCents > 0);
  const last3 = avg(months.slice(3).map((m) => m.netCents));
  const before3 = avg(months.slice(0, 3).map((m) => m.netCents));
  const verdict: "sinking" | "steady" | "rising" | null = !hasData ? null : last3 < -SAME_CENTS ? "sinking" : last3 > SAME_CENTS ? "rising" : "steady";

  let f: Awaited<ReturnType<typeof cashFlow>> | null = null;
  try {
    f = await cashFlow({});
  } catch {
    f = null;
  }
  const cards = f?.cards ?? [];
  const withBal = cards.filter((a) => a.balanceCents != null);
  const be = f?.breakEven;
  const rows = be?.months ?? [];
  const t = be?.thisMonth;
  return {
    months,
    trend: { lastAvgCents: last3, beforeAvgCents: before3, better: last3 > before3 },
    verdict,
    perMonthCents: last3,
    debt: { owedCents: withBal.length ? withBal.reduce((x, a) => x + (a.balanceCents ?? 0), 0) : null, limitCents: cards.some((a) => a.limitCents != null) ? cards.reduce((x, a) => x + (a.limitCents ?? 0), 0) : null },
    cash: f ? { cents: f.cashNow.totalCents, connected: f.cashNow.connected } : null,
    thisMonth: t ? { hourlyRate: be?.hourlyRate ?? 0, status: t.status, expensesCents: t.expensesCents, contractsCents: t.contractsToComeCents, invoicedCents: t.invoicedCents, leftToSellCents: t.leftToSellCents, hoursLeft: t.hoursLeft } : null,
    outlook: { total: rows.length, covered: rows.filter((r) => r.status === "covered").length, ok: rows.filter((r) => r.status === "ok").length, short: rows.filter((r) => r.status === "short").length, avgMarginCents: avg(rows.map((r) => r.marginCents)) },
  };
}
