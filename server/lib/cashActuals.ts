import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { CASH_CATEGORIES, type CashCategory, type CashFlag } from "../../shared/cashCategories.ts";
import { cashFlow } from "./cashFlow.ts";
import { payeeOf } from "./recurringDetect.ts";

/**
 * Real transactions (bank, card, credit line) imported from statements: what really went out, shown next to the forecast.
 * Amounts are signed cents (negative = money out). Lines flagged `transfer` or `card_payment` are not spending
 * (money moved between our own accounts, or a card paid from the bank where the card's own lines already count).
 */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export type RawLine = { date: string; description: string; amountCents: number; category?: string | null; flag?: string | null; personal?: boolean; counterparty?: string | null; occurrence?: number };

/** Small rule list: first match wins. Payroll names cannot be guessed: a payment to a person is only a candidate. */
export function classify(description: string, amountCents: number): { category: CashCategory; flag: CashFlag | null } {
  const d = norm(description);
  if (/paiement.*(visa|mastercard|carte)|(visa|mastercard).*paiement/.test(d)) return { category: "other", flag: "card_payment" };
  if (/virement.*(entre|compte|folio|akab)|transfert.*(entre|compte)|akab informatique|folio/.test(d)) return { category: "other", flag: "transfer" };
  if (/\bdas\b|remise gouvernementale|revenu quebec|agence du revenu|\barc\b|\bcra\b|\bcnesst\b|\brqap\b/.test(d)) return { category: "taxes", flag: null };
  if (/ford credit|\bprets?\b|financement/.test(d)) return { category: "loan", flag: null };
  if (/assurance|intact|sun life|industrielle alliance/.test(d)) return { category: "insurance", flag: null };
  if (/^paiement internet a\b/.test(d)) return { category: "payroll_candidate", flag: null };
  if (/\bintuit\b|quickbooks|microsoft|google|adobe|dropbox|zoom/.test(d)) return { category: "software", flag: null };
  if (/kaseya|itcloud|ingram|ubiquiti|lenovo|\badi\b|synnex|tech data/.test(d)) return { category: "vendors", flag: null };
  if (/telus|\bbell\b|voip\.ms|voipms|starlink|videotron|rogers|fido|koodo/.test(d)) return { category: "telecom", flag: null };
  if (/restaurant|\bresto\b|cafe|tim hortons|mcdonald|subway|pizza|sushi|a&w|st-hubert|boulangerie|bistro|brasserie|starbucks/.test(d)) return { category: "meals", flag: null };
  if (/interet|frais (de|mensuel|d'|service)|frais bancaires|service charge/.test(d)) return { category: "bank_fees", flag: null };
  if (amountCents > 0) return { category: "income", flag: null };
  return { category: "other", flag: null };
}

/** A short, stable name for a line: lowercase, no accents, no digits or references, the first three words */
export function counterpartyOf(description: string): string {
  // "Paiement internet à / Alex/Nov05": the payee is the part between the first two slashes
  const payee = payeeOf(description);
  if (payee) return payee.slice(0, 120);
  const w = norm(description)
    .replace(/[0-9#*]+/g, " ")
    .replace(/[^a-z' .&-]+/g, " ")
    .split(/\s+/)
    .filter((x) => x.length > 1);
  return w.slice(0, 3).join(" ").slice(0, 120) || norm(description).slice(0, 60);
}

export const sourceHash = (accountId: string, l: { date: string; amountCents: number; description: string }, occurrence: number) => createHash("sha256").update(`${accountId}|${l.date}|${l.amountCents}|${l.description}|${occurrence}`).digest("hex");

export async function importLines(accountId: string, lines: RawLine[], by: { userId: string; via: string | null }) {
  const rows = lines.map((l) => {
    const auto = classify(l.description, l.amountCents);
    const given = l.category && (CASH_CATEGORIES as readonly string[]).includes(l.category) ? l.category : null;
    const flag = l.flag === "transfer" || l.flag === "card_payment" ? l.flag : l.flag === undefined || l.flag === null ? auto.flag : null;
    return {
      accountId,
      date: l.date,
      description: l.description.trim(),
      amountCents: l.amountCents,
      category: given ?? auto.category,
      flag,
      personal: l.personal ?? false,
      counterparty: (l.counterparty?.trim() || counterpartyOf(l.description)).slice(0, 120),
      sourceHash: sourceHash(accountId, { date: l.date, amountCents: l.amountCents, description: l.description.trim() }, l.occurrence ?? 0),
      importedBy: by.userId,
      importedVia: by.via,
    };
  });
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const r = await db().insert(schema.cashLines).values(rows.slice(i, i + 200)).onConflictDoNothing({ target: schema.cashLines.sourceHash }).returning({ id: schema.cashLines.id });
    inserted += r.length;
  }
  return { inserted, skipped: rows.length - inserted };
}

const month = (d: string) => d.slice(0, 7);
const pad = (n: number) => String(n).padStart(2, "0");
const monthsBetween = (from: string, to: string) => {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  while (`${y}-${pad(m)}` <= to && out.length < 36) {
    out.push(`${y}-${pad(m)}`);
    if (m === 12) {
      y++;
      m = 1;
    } else m++;
  }
  return out;
};

export type ActualMonth = { month: string; inCents: number; outCents: number; realOutCents: number; personalCents: number; byCategory: Record<string, number> };
const emptyMonth = (m: string): ActualMonth => ({ month: m, inCents: 0, outCents: 0, realOutCents: 0, personalCents: 0, byCategory: {} });

export async function actuals(opts: { from?: string; to?: string; accountId?: string; skipForecast?: boolean }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  const to = opts.to ?? month(today);
  const ty = Number(to.slice(0, 4));
  const tm = Number(to.slice(5, 7));
  const from = opts.from ?? (tm === 12 ? `${ty}-01` : `${ty - 1}-${pad(tm + 1)}`);
  const conds = [gte(schema.cashLines.date, `${from}-01`), lte(schema.cashLines.date, `${to}-31`)];
  if (opts.accountId) conds.push(eq(schema.cashLines.accountId, opts.accountId));
  const lines = await db().select().from(schema.cashLines).where(and(...conds)).orderBy(asc(schema.cashLines.date));
  const accounts = await db().select().from(schema.cashAccounts).orderBy(asc(schema.cashAccounts.label));

  const months = new Map<string, ActualMonth>();
  for (const m of monthsBetween(from, to)) months.set(m, emptyMonth(m));
  const byAccount = new Map<string, { inCents: number; outCents: number; realOutCents: number }>();
  const cps = new Map<string, { name: string; totalCents: number; count: number }>();
  for (const l of lines) {
    const mk = month(l.date);
    if (!months.has(mk)) months.set(mk, emptyMonth(mk));
    const m = months.get(mk)!;
    const a = byAccount.get(l.accountId) ?? { inCents: 0, outCents: 0, realOutCents: 0 };
    byAccount.set(l.accountId, a);
    const out = l.amountCents < 0 ? -l.amountCents : 0;
    if (l.amountCents > 0) {
      m.inCents += l.amountCents;
      a.inCents += l.amountCents;
    } else {
      m.outCents += out;
      a.outCents += out;
    }
    if (out && !l.flag) {
      m.realOutCents += out;
      a.realOutCents += out;
      m.byCategory[l.category] = (m.byCategory[l.category] ?? 0) + out;
      if (l.personal) m.personalCents += out;
      const key = l.counterparty ?? counterpartyOf(l.description);
      const c = cps.get(key) ?? { name: key, totalCents: 0, count: 0 };
      c.totalCents += out;
      c.count++;
      cps.set(key, c);
    }
  }
  const list = [...months.values()].sort((x, y) => x.month.localeCompare(y.month));
  const withData = list.filter((m) => m.outCents > 0 || m.inCents > 0).slice(-12);
  const avgRealOutCents = withData.length ? Math.round(withData.reduce((x, m) => x + m.realOutCents, 0) / withData.length) : 0;

  const stats = await db()
    .select({ accountId: schema.cashLines.accountId, count: sql<number>`count(*)::int`, first: sql<string>`min(${schema.cashLines.date})`, last: sql<string>`max(${schema.cashLines.date})` })
    .from(schema.cashLines)
    .groupBy(schema.cashLines.accountId);
  const stat = new Map(stats.map((s) => [s.accountId, s]));

  let forecastAvgOutCents: number | null = null;
  try {
    if (opts.skipForecast) throw new Error("skip");
    const f = await cashFlow({});
    forecastAvgOutCents = Math.round(f.months.reduce((x, m) => x + m.outCents, 0) / f.months.length);
  } catch {
    forecastAvgOutCents = null;
  }
  return {
    from,
    to,
    months: list,
    accounts: accounts.map((a) => ({ id: a.id, label: a.label, kind: a.kind, last4: a.last4, active: a.active, creditLimitCents: a.creditLimitCents, balanceCents: a.balanceCents, balanceOn: a.balanceOn, lineCount: stat.get(a.id)?.count ?? 0, firstDate: stat.get(a.id)?.first ?? null, lastDate: stat.get(a.id)?.last ?? null, ...(byAccount.get(a.id) ?? { inCents: 0, outCents: 0, realOutCents: 0 }) })),
    topCounterparties: [...cps.values()].sort((x, y) => y.totalCents - x.totalCents).slice(0, 40),
    avgRealOutCents,
    monthsCounted: withData.length,
    forecastAvgOutCents,
    missingCents: forecastAvgOutCents === null ? null : avgRealOutCents - forecastAvgOutCents,
  };
}

export async function listLines(q: { month?: string; accountId?: string; category?: string; excluded?: boolean; personal?: boolean; limit: number; offset: number }) {
  const conds = [];
  if (q.month) conds.push(gte(schema.cashLines.date, `${q.month}-01`), lte(schema.cashLines.date, `${q.month}-31`));
  if (q.accountId) conds.push(eq(schema.cashLines.accountId, q.accountId));
  if (q.category) conds.push(eq(schema.cashLines.category, q.category));
  if (q.excluded === true) conds.push(sql`${schema.cashLines.flag} is not null`);
  if (q.excluded === false) conds.push(sql`${schema.cashLines.flag} is null`);
  if (q.personal !== undefined) conds.push(eq(schema.cashLines.personal, q.personal));
  const where = conds.length ? and(...conds) : undefined;
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.cashLines).where(where);
  const rows = await db().select().from(schema.cashLines).where(where).orderBy(desc(schema.cashLines.date), desc(schema.cashLines.importedAt)).limit(q.limit).offset(q.offset);
  return { total: n, lines: rows.map((r) => ({ id: r.id, accountId: r.accountId, date: r.date, description: r.description, amountCents: r.amountCents, category: r.category, flag: r.flag, personal: r.personal, counterparty: r.counterparty })) };
}
