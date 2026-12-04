import { quickbooksSettings } from "./billing.ts";
import { errText, query } from "./quickbooks.ts";
import { normName } from "./recurringDetect.ts";
import { addDays } from "./timesheets.ts";
import { mondayOf } from "./pipeline.ts";

/**
 * What was really paid to each employee, read only from QuickBooks: Purchases (cheques, expenses) whose payee is an
 * Employee over the last 12 weeks. Average per week = total ÷ the number of distinct weeks with a payment. Kept one
 * hour in memory; QuickBooks off or failing = nothing (never an error).
 */
const WEEKS = 12;
const TTL = 3_600_000;
let cache: { at: number; realm: string; byName: Map<string, { avgCents: number; weeks: number }> } | null = null;
export const resetQbPayrollCache = () => {
  cache = null;
};

type Raw = { Id: string; TxnDate: string; TotalAmt?: number; EntityRef?: { value?: string; name?: string; type?: string } };

export async function qbPaidByEmployee(today: string): Promise<Map<string, { avgCents: number; weeks: number }>> {
  const qb = await quickbooksSettings();
  if (!(qb.enabled && qb.refreshToken && qb.realmId)) return new Map();
  if (cache && cache.realm === qb.realmId && Date.now() - cache.at < TTL) return cache.byName;
  const byName = new Map<string, { avgCents: number; weeks: number }>();
  try {
    const since = addDays(today, -WEEKS * 7);
    const rows = await query<Raw>("Purchase", `TxnDate >= '${since}'`);
    const per = new Map<string, Map<string, number>>();
    for (const r of rows) {
      if (r.EntityRef?.type !== "Employee" || !r.EntityRef.name) continue;
      const key = normName(r.EntityRef.name);
      const weeks = per.get(key) ?? new Map<string, number>();
      const wk = mondayOf(r.TxnDate);
      weeks.set(wk, (weeks.get(wk) ?? 0) + Math.round((r.TotalAmt ?? 0) * 100));
      per.set(key, weeks);
    }
    for (const [key, weeks] of per) {
      const total = [...weeks.values()].reduce((x, c) => x + c, 0);
      if (total > 0) byName.set(key, { avgCents: Math.round(total / weeks.size), weeks: weeks.size });
    }
    cache = { at: Date.now(), realm: qb.realmId, byName };
  } catch (e) {
    console.error("[cashflow] employee payments", errText(e));
  }
  return byName;
}
