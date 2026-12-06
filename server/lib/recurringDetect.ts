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

// ───────────── recurring spending found in imported statements (bank, card, credit line) ─────────────

export type StmtLine = { date: string; cents: number; description: string; counterparty?: string | null; category?: string | null; personal?: boolean; accountId: string; accountLabel: string; accountKind: string };
export type StmtDetection = {
  /** `s:<card|bank>:<name>` — the card and the bank are told apart, the same name on two bank accounts is one */
  key: string;
  name: string;
  /** What was seen on a bank account or a card: the kind and label of the account that paid it last */
  accountKind: string;
  accountLabel: string;
  cadence: Cadence;
  amountCents: number;
  day: number;
  month: number | null;
  lastDate: string;
  occurrences: number;
  category: string;
  looksPayroll: boolean;
  sample: string;
  /** The amount moves from one payment to the next (a vendor with several charges a month, a utility): shown as "variable" */
  variable: boolean;
  /** Small frequent shops (meals, groceries, lines marked personal): found, but not projected until confirmed */
  personal: boolean;
};

const strip = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * The payee of a bank line written "Paiement internet à / Alex/Nov05", "Virement Interac à / NAME/", "… / NEX-IT/60090":
 * the part between the first "/" and the next one, cleaned. Only for lines that start like a payment or a transfer.
 * None when the line has no such shape (then the whole counterparty or description is used).
 */
export function payeeOf(description: string): string | null {
  const parts = strip(description).split("/");
  if (parts.length < 2 || !/^\s*(paiement|virement|prelevement|retrait|depot|transfert|achat|interac)/.test(parts[0])) return null;
  const words = parts[1]
    .replace(/\b(jan|feb|fev|mar|apr|avr|may|mai|jun|jul|aug|aou|sep|oct|nov|nv|dec|dc)\.?\d{1,2}\b/g, " ")
    .split(/[^a-z0-9.&'-]+/)
    .map((w) => w.replace(/^[.'-]+|[.'-]+$/g, ""))
    .filter((w) => w.length > 0 && !/^\d+$/.test(w));
  const name = words.slice(0, 3).join(" ");
  return name.length > 1 ? name : null;
}

/** A short stable name: no accents, no reference or invoice number (after "/"), no token with a digit, no store code, four words at most */
export function stmtName(counterparty: string | null | undefined, description: string): string {
  const payee = payeeOf(description);
  if (payee) return payee;
  const src = (counterparty && counterparty.trim()) || description;
  const base = src
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split("/")[0]
    .replace(/\b(achat|paiement|pre-?autorise|prelevement|interac|retrait|debit|credit)\b/g, " ")
    .replace(/\b(jan|feb|fev|mar|apr|avr|may|mai|jun|jul|aug|aou|sep|oct|nov|nv|dec|dc)\.?\d{1,2}\b/g, " ");
  const words = base
    .split(/[^a-z0-9.&'-]+/)
    .map((w) => w.replace(/^[.'-]+|[.'-]+$/g, ""))
    .filter((w) => w.length > 1 && !/\d/.test(w));
  return words.slice(0, 4).join(" ") || normName(src).slice(0, 40);
}

/** The Visa card and the Visa credit line are used the same way (and one replaced the other): one group; the bank accounts another */
export const isCardKind = (kind: string) => kind === "card" || kind === "credit_line";
const kindGroup = (kind: string) => (isCardKind(kind) ? "card" : "bank");

/** Extra purchases or a missed month break the gaps: a monthly charge is also one that is there in most months, around the same day (±5) */
function monthlyByCoverage(dates: string[]): boolean {
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))].sort();
  const span = (Number(months[months.length - 1].slice(0, 4)) - Number(months[0].slice(0, 4))) * 12 + Number(months[months.length - 1].slice(5, 7)) - Number(months[0].slice(5, 7)) + 1;
  if (months.length / span < 0.7) return false;
  const day = median(dates.map((d) => Number(d.slice(8, 10))));
  const near = months.filter((m) => dates.some((d) => d.startsWith(m) && Math.min(Math.abs(Number(d.slice(8, 10)) - day), 30 - Math.abs(Number(d.slice(8, 10)) - day)) <= 5)).length;
  return near / months.length >= 0.7;
}

function stmtCadence(dates: string[], amounts: number[], rawCount: number): Cadence | null {
  if (dates.length < 2) return null;
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
  const months = new Set(dates.map((d) => d.slice(0, 7)));
  const spread = (() => {
    const m = median(amounts);
    return m > 0 ? median(amounts.map((a) => Math.abs(a - m))) / m : 1;
  })();
  const perMonth = rawCount / Math.max(1, months.size);
  let c: Cadence | null = null;
  if (dates.length >= 4 && share(gaps, 6, 8) >= 0.6) c = "weekly";
  else if (dates.length >= 4 && share(gaps, 12, 16) >= 0.6) c = "biweekly";
  else if (dates.length >= 3 && months.size >= 3 && perMonth <= 2.5 && share(gaps, 24, 38) >= 0.6) c = "monthly";
  else if (months.size >= 4 && perMonth <= 1.6 && monthlyByCoverage(dates)) c = "monthly";
  else if (dates.length >= 3 && share(gaps, 78, 105) >= 0.6) c = "quarterly";
  else if (gaps.some((g) => g >= 350 && g <= 380)) c = "yearly";
  // a purchase at a shop is not regular: the amounts must hold together (utilities vary a little, a shop does not repeat)
  if (c && c !== "yearly" && spread > 0.6) return null;
  return c;
}

/** Looks for every recurring charge (weekly to yearly) in money-out statement lines. Pure: nothing flagged as a transfer or card payment must be given. */
type Alt = { cadence: Cadence; amountCents: number; day: number; month: number | null; lastDate: string; occurrences: number; variable: boolean };
const minusMonths = (ym: string, n: number) => {
  let y = Number(ym.slice(0, 4));
  let m = Number(ym.slice(5, 7)) - n;
  while (m < 1) {
    m += 12;
    y--;
  }
  return `${y}-${pad(m)}`;
};
const MIN_MONTHLY_CENTS = 2000;

/** Month totals and the day of the biggest charge of each month */
function monthStats(rows: StmtLine[]) {
  const m = new Map<string, { total: number; biggest: number; day: number }>();
  for (const r of rows) {
    const k = r.date.slice(0, 7);
    const e = m.get(k) ?? { total: 0, biggest: 0, day: 1 };
    e.total += r.cents;
    if (r.cents > e.biggest) {
      e.biggest = r.cents;
      e.day = Number(r.date.slice(8, 10));
    }
    m.set(k, e);
  }
  return m;
}

/** A counterparty with money out in at least 4 of the last 6 full months (or 8 of 12): monthly, the amount is the median of its monthly totals */
function vendorMonthly(rows: StmtLine[], today: string): Alt | null {
  const stats = monthStats(rows);
  const cur = today.slice(0, 7);
  const window = (n: number) => Array.from({ length: n }, (_, i) => minusMonths(cur, i + 1)).filter((k) => stats.has(k));
  const w6 = window(6);
  const w12 = window(12);
  const use = w6.length >= 4 ? w6 : w12.length >= 8 ? w12 : null;
  if (!use) return null;
  // the MEAN of the monthly totals over the whole window, the months with nothing counting as zero
  const size = use === w6 ? 6 : 12;
  const amount = Math.round(use.reduce((x, k) => x + stats.get(k)!.total, 0) / size);
  if (amount < MIN_MONTHLY_CENTS) return null;
  const last = rows.reduce((d, r) => (r.date > d ? r.date : d), "");
  return { cadence: "monthly", amountCents: amount, day: Math.round(median(use.map((k) => stats.get(k)!.day))), month: null, lastDate: last, occurrences: rows.length, variable: true };
}

/** Money out in the same calendar month (± 1) in two different years: yearly, the amount is the median of those months' totals */
function yearlyByCalendar(rows: StmtLine[], today: string): Alt | null {
  const stats = monthStats(rows);
  const keys = [...stats.keys()].sort();
  const lastKey = keys[keys.length - 1];
  if (daysBetween(`${lastKey}-15`, today) > 440) return null;
  const mo = Number(lastKey.slice(5, 7));
  const year = Number(lastKey.slice(0, 4));
  const near = (m: number) => Math.min(Math.abs(m - mo), 12 - Math.abs(m - mo)) <= 1;
  const byYear = new Map<number, { key: string; total: number }>();
  for (const k of keys) {
    const y = Number(k.slice(0, 4));
    if (!near(Number(k.slice(5, 7)))) continue;
    // the same season belongs to one year: December and the next January are one (the later year counts for the January)
    const ys = Number(k.slice(5, 7)) < mo - 6 ? y - 1 : Number(k.slice(5, 7)) > mo + 6 ? y + 1 : y;
    const e = byYear.get(ys);
    const t = stats.get(k)!.total;
    if (!e || t > e.total) byYear.set(ys, { key: k, total: t });
  }
  if (byYear.size < 2 || !byYear.has(year)) return null;
  const picked = [...byYear.values()];
  const amount = Math.round(median(picked.map((x) => x.total)));
  if (amount < MIN_MONTHLY_CENTS) return null;
  const last = rows.reduce((d, r) => (r.date > d ? r.date : d), "");
  return { cadence: "yearly", amountCents: amount, day: Math.round(median(picked.map((x) => stats.get(x.key)!.day))), month: mo, lastDate: last, occurrences: picked.length, variable: true };
}

export function detectFromStatements(lines: StmtLine[], today: string): StmtDetection[] {
  const groups = new Map<string, StmtLine[]>();
  for (const l of lines) {
    if (l.cents <= 0) continue;
    const name = stmtName(l.counterparty, l.description);
    if (!name) continue;
    const k = `s:${kindGroup(l.accountKind)}:${name}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const out: StmtDetection[] = [];
  for (const [key, rows] of groups) {
    const byDay = new Map<string, number>();
    for (const r of rows) byDay.set(r.date, (byDay.get(r.date) ?? 0) + r.cents);
    const dates = [...byDay.keys()].sort();
    const amounts = dates.map((d) => byDay.get(d)!);
    const cadence = stmtCadence(dates, amounts, rows.length);
    let alt: Alt | null = null;
    if (cadence) {
      const last = dates[dates.length - 1];
      // a weekly payee: the mean weekly amount of the last 12 full weeks (empty weeks count), a fortnightly one twice that per payment
      const weeklyMean = () => {
        const mon = addDays(today, -(isoWeekday(today) - 1));
        const from = addDays(mon, -84);
        return Math.round(rows.filter((r) => r.date >= from && r.date < mon).reduce((x, r) => x + r.cents, 0) / 12);
      };
      if (daysBetween(last, today) <= ALIVE[cadence]) {
        const weekly = cadence === "weekly" || cadence === "biweekly";
        const m = median(amounts);
        const variable = m > 0 && median(amounts.map((a) => Math.abs(a - m))) / m > 0.1;
        // a monthly charge whose amount moves: the mean of the last 6 full months, the empty ones counting as zero (a fixed one keeps its median)
        const cur = today.slice(0, 7);
        const win = new Set(Array.from({ length: 6 }, (_, i) => minusMonths(cur, i + 1)));
        const meanMonthly = Math.round(rows.filter((r) => win.has(r.date.slice(0, 7))).reduce((x, r) => x + r.cents, 0) / 6);
        alt = {
          cadence,
          amountCents: cadence === "yearly" ? amounts[amounts.length - 1] : cadence === "weekly" ? weeklyMean() || Math.round(m) : cadence === "biweekly" ? weeklyMean() * 2 || Math.round(m) : cadence === "monthly" && variable && meanMonthly > 0 ? meanMonthly : Math.round(m),
          day: weekly ? Math.round(median(dates.map(isoWeekday))) : Math.round(median(dates.map((d) => Number(d.slice(8, 10))))),
          month: cadence === "yearly" ? Number(last.slice(5, 7)) : null,
          lastDate: last,
          occurrences: dates.length,
          variable,
        };
      }
    } else {
      alt = vendorMonthly(rows, today) ?? yearlyByCalendar(rows, today);
    }
    if (!alt) continue;
    // the account and the category that count are the latest ones
    const latest = rows.filter((r) => r.date === rows.reduce((d, x) => (x.date > d ? x.date : d), ""))[0];
    const cats = new Map<string, number>();
    for (const r of rows) cats.set(r.category ?? "other", (cats.get(r.category ?? "other") ?? 0) + 1);
    const category = [...cats.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const payrollShare = ((cats.get("payroll") ?? 0) + (cats.get("payroll_candidate") ?? 0)) / rows.length;
    out.push({
      key,
      name: key.split(":").slice(2).join(":"),
      accountKind: latest.accountKind,
      accountLabel: latest.accountLabel,
      ...alt,
      category,
      looksPayroll: payrollShare >= 0.5,
      personal: category === "meals" || rows.filter((r) => r.personal).length / rows.length >= 0.5,
      sample: latest.description.slice(0, 120),
    });
  }
  return out.sort((a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name));
}

/** Two vendor names that are the same: equal, or one is the other's first word(s) (min 4 letters) */
export function sameVendor(a: string, b: string): boolean {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 4 && (l === s || l.startsWith(`${s} `));
}
