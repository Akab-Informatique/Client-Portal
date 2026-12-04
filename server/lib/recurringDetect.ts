/**
 * Recurring spending found in what QuickBooks recorded (pure functions: no database, no network).
 * Transactions (bills, purchases and bill payments of the last months) are grouped by vendor, a cadence is looked for
 * in the days between them, and the usual amount and day are the medians. Used by the cash flow forecast.
 */
export type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
export type SpendTxn = { vendorId: string | null; vendorName: string; date: string; cents: number; kind: "bill" | "purchase" | "payment" };
export type Detection = {
  vendorKey: string;
  vendorId: string | null;
  vendorName: string;
  cadence: Cadence;
  amountCents: number;
  /** Usual day of the month, or ISO weekday for weekly / biweekly */
  day: number;
  /** Yearly: the month */
  month: number | null;
  lastDate: string;
  occurrences: number;
};

export const normName = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(inc|ltee|ltd|llc|enr|senc)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const vendorKeyOf = (id: string | null | undefined, name: string) => (id ? `v:${id}` : `n:${normName(name)}`);

const ms = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000);
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const isoWeekday = (iso: string) => ((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const addDays = (iso: string, n: number) => new Date(ms(iso) + n * 86_400_000).toISOString().slice(0, 10);

/** How long after its last occurrence a cadence is still considered alive */
const ALIVE: Record<Cadence, number> = { weekly: 21, biweekly: 35, monthly: 50, quarterly: 135, yearly: 440 };
const share = (v: number[], lo: number, hi: number) => v.filter((x) => x >= lo && x <= hi).length / v.length;

function cadenceOf(dates: string[]): Cadence | null {
  if (dates.length < 2) return null;
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
  const months = new Set(dates.map((d) => d.slice(0, 7))).size;
  if (dates.length >= 4 && share(gaps, 6, 8) >= 0.6) return "weekly";
  if (dates.length >= 4 && share(gaps, 12, 16) >= 0.6) return "biweekly";
  if (dates.length >= 3 && months >= 3 && share(gaps, 25, 35) >= 0.6) return "monthly";
  if (dates.length >= 3 && share(gaps, 80, 100) >= 0.6) return "quarterly";
  if (dates.length >= 2 && gaps.some((g) => g >= 330 && g <= 400)) return "yearly";
  return null;
}

/** Looks for recurring spending in the transactions. A vendor with bills is read from its bills and purchases (its bill payments would count the same money twice). */
export function detectRecurring(txns: SpendTxn[], today: string): Detection[] {
  const groups = new Map<string, SpendTxn[]>();
  for (const t of txns) {
    if (t.cents <= 0) continue;
    const k = vendorKeyOf(t.vendorId, t.vendorName);
    if (k === "n:") continue;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const out: Detection[] = [];
  for (const [key, all] of groups) {
    const rows = all.some((t) => t.kind === "bill") ? all.filter((t) => t.kind !== "payment") : all;
    // the same day counts once (two purchases the same day are one payment)
    const byDay = new Map<string, number>();
    for (const t of rows) byDay.set(t.date, (byDay.get(t.date) ?? 0) + t.cents);
    const dates = [...byDay.keys()].sort();
    const cadence = cadenceOf(dates);
    if (!cadence) continue;
    const last = dates[dates.length - 1];
    if (daysBetween(last, today) > ALIVE[cadence]) continue;
    const amounts = dates.map((d) => byDay.get(d)!);
    const weekly = cadence === "weekly" || cadence === "biweekly";
    const first = rows[0];
    out.push({
      vendorKey: key,
      vendorId: first.vendorId,
      vendorName: rows.reduce((n, t) => (t.vendorName.length > n.length ? t.vendorName : n), first.vendorName),
      cadence,
      amountCents: Math.round(median(amounts)),
      day: weekly ? Math.round(median(dates.map(isoWeekday))) : Math.round(median(dates.map((d) => Number(d.slice(8, 10))))),
      month: cadence === "yearly" ? Number(last.slice(5, 7)) : null,
      lastDate: last,
      occurrences: dates.length,
    });
  }
  return out.sort((a, b) => b.amountCents - a.amountCents || a.vendorName.localeCompare(b.vendorName));
}

const monthsOf = (c: Cadence) => (c === "monthly" ? 1 : c === "quarterly" ? 3 : c === "yearly" ? 12 : 0);

/** The days a detection will fall on between `from` and `to` (both included), from its last occurrence. */
export function projectDetection(d: Pick<Detection, "cadence" | "day" | "lastDate">, from: string, to: string): string[] {
  const out: string[] = [];
  if (d.cadence === "weekly" || d.cadence === "biweekly") {
    const step = d.cadence === "weekly" ? 7 : 14;
    let n = addDays(d.lastDate, step);
    while (n < from) n = addDays(n, step);
    for (; n <= to; n = addDays(n, step)) out.push(n);
    return out;
  }
  const step = monthsOf(d.cadence);
  let y = Number(d.lastDate.slice(0, 4));
  let m = Number(d.lastDate.slice(5, 7));
  for (let guard = 0; guard < 400; guard++) {
    m += step;
    while (m > 12) {
      m -= 12;
      y++;
    }
    const date = `${y}-${pad(m)}-${pad(Math.min(d.day || 1, lastDayOf(y, m)))}`;
    if (date > to) break;
    if (date >= from) out.push(date);
  }
  return out;
}
