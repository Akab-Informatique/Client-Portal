import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { shortDate } from "@/pages/tickets/shared";

type Category = "bills" | "recurring" | "detected" | "payroll" | "invoices" | "contracts" | "card" | "average" | "sales_avg";
type Ev = { kind: "in" | "out"; date: string; cents: number; label: string; ref: string | null; late: boolean; category?: Category; estimated?: boolean; card?: boolean; paidFrom?: string; detail?: { recurringCents: number; otherCents: number; byCategory: Record<string, number> } };
type CardAcc = { id: string; label: string; kind: string; limitCents: number | null; balanceCents: number | null; balanceOn: string | null; pctUsed: number | null; afterNextPaymentCents: number | null };
type Account = { id: string; name: string; balanceCents: number };
type CashNow = { totalCents: number; accounts: Account[]; source: "quickbooks" | "manual"; readAt: string | null; connected: boolean; fallback: string | null; allAccounts: Account[] };
type MonthCard = { month: string; start: string; end: string; startCents: number; inCents: number; outCents: number; netCents: number; endCents: number; short: boolean; lowestCents: number; byCategory: Record<Category, number> };
type FlowDay = { date: string; inCents: number; outCents: number; balanceCents: number; past: boolean; events: Ev[] };
export type CashFlowData = {
  today: string;
  cashNow: CashNow;
  settings: { balanceCents: number; balanceOn: string | null; payDelayDays: number; lateDelayDays: number; balanceSource: "quickbooks" | "manual"; bankAccountIds: string[]; detectedAt: string | null };
  months: MonthCard[];
  needs: { thisMonth: number; next30: number; next90: number; all: number; openBills: number };
  inCents: number;
  outCents: number;
  endCents: number;
  lowest: { date: string; balanceCents: number };
  shortfall: { date: string; balanceCents: number } | null;
  credit: { owedCents: number | null; limitCents: number | null; availableCents: number | null; status: "ok" | "covered" | "short"; repay: { monthlyCents: number; monthsToRepay: number | null } };
  ap: { quickbooksCents: number; portalCents: number; differenceCents: number; ok: boolean } | null;
  pendingDetections: number;
  cards: CardAcc[];
  cardPayment: { dueDay: number; next: { date: string; cents: number; recurringCents?: number; otherCents?: number } | null; avgNonRecurringCents: number };
  salesAvg?: { monthlyCents: number; monthsCounted: number };
  breakEven?: BreakEven;
  statements: { actualAvgOutCents: number; monthsCounted: number; forecastAvgOutCents: number };
  leftOut: { noAmount: number; noDay: number; noDueIn: number; noDueOut: number; beyondIn: number; beyondOut: number };
  month?: string;
  days?: FlowDay[];
};

type BreakEven = {
  hourlyRate: number;
  contracts: { monthlyCents: number; yearlyCents: number; perMonthCents: number; byClient: { clientId: string; name: string; monthlyCents: number; yearlyCents: number }[] };
  months: { month: string; partial: boolean; expensesCents: number; contractsCents: number; gapCents: number; hoursNeeded: number; salesAvgCents: number; marginCents: number; status: "covered" | "ok" | "short" }[];
  thisMonth: { month: string; status: "covered" | "ok" | "short"; spentCents: number; toComeCents: number; expensesCents: number; invoicedCents: number; contractsToComeCents: number; leftToSellCents: number; hoursLeft: number };
};

function BreakEvenCard({ b, avg, lang }: { b: BreakEven; avg: number; lang: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const th = b.thisMonth;
  const tone = th.status === "covered" ? "border-emerald-500/40 bg-emerald-500/10" : th.status === "ok" ? "border-amber-500/40 bg-amber-500/10" : "border-red-500/40 bg-red-500/10";
  return (
    <section className={cn("rounded-2xl border p-4", tone)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">{t("cashFlow.be.title")}</h2>
        <span className="text-sm font-medium">{t(`cashFlow.be.verdict.${th.status}`)}</span>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><p className="text-xs text-muted-foreground">{t("cashFlow.be.expenses")}</p><p className="text-xl font-semibold">{money(th.expensesCents, lang)}</p></div>
        <div><p className="text-xs text-muted-foreground">{t("cashFlow.be.contracts")}</p><p className="text-xl font-semibold">{money(b.contracts.perMonthCents, lang)}</p></div>
        <div><p className="text-xs text-muted-foreground">{t("cashFlow.be.toSell")}</p><p className="text-xl font-semibold">{money(th.leftToSellCents, lang)}</p><p className="text-xs text-muted-foreground">{t("cashFlow.be.hours", { hours: th.hoursLeft, rate: b.hourlyRate })}</p></div>
        <div><p className="text-xs text-muted-foreground">{t("cashFlow.be.avg")}</p><p className="text-xl font-semibold">{money(avg, lang)}</p></div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground"><tr>{["month", "exp", "con", "gap", "hrs", "avg", "margin"].map((k) => <th key={k} className={cn("px-2 py-1", k === "month" ? "text-left" : "text-right")}>{t(`cashFlow.be.col.${k}`)}</th>)}</tr></thead>
          <tbody>
            {b.months.map((r) => (
              <tr key={r.month} className="border-t border-border/40">
                <td className="px-2 py-1">{r.month}</td>
                <td className="px-2 py-1 text-right">{money(r.expensesCents, lang)}</td>
                <td className="px-2 py-1 text-right">{money(r.contractsCents, lang)}</td>
                <td className="px-2 py-1 text-right">{money(r.gapCents, lang)}</td>
                <td className="px-2 py-1 text-right">{r.hoursNeeded}</td>
                <td className="px-2 py-1 text-right">{money(r.salesAvgCents, lang)}</td>
                <td className={cn("px-2 py-1 text-right font-medium", r.status === "short" ? "text-red-400" : r.status === "ok" ? "text-amber-300" : "text-emerald-400")}>{money(r.marginCents, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="mt-3 text-sm underline" onClick={() => setOpen(!open)}>{t("cashFlow.be.byClient")} ({b.contracts.byClient.length})</button>
      {open && (
        <table className="mt-2 w-full text-sm">
          <thead className="text-xs text-muted-foreground"><tr><th className="px-2 py-1 text-left">{t("cashFlow.be.client")}</th><th className="px-2 py-1 text-right">{t("cashFlow.be.monthly")}</th><th className="px-2 py-1 text-right">{t("cashFlow.be.yearly")}</th><th className="px-2 py-1 text-right">{t("cashFlow.be.sum")}</th></tr></thead>
          <tbody>
            {b.contracts.byClient.map((c) => (
              <tr key={c.clientId} className="border-t border-border/40"><td className="px-2 py-1">{c.name}</td><td className="px-2 py-1 text-right">{money(c.monthlyCents, lang)}</td><td className="px-2 py-1 text-right">{money(c.yearlyCents, lang)}</td><td className="px-2 py-1 text-right">{money(Math.round(c.monthlyCents + c.yearlyCents / 12), lang)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export const CASH_KEY = ["cash-flow", "overview"];
const CATS: Category[] = ["bills", "recurring", "detected", "payroll", "invoices", "contracts", "card", "average", "sales_avg"];
const pad = (n: number) => String(n).padStart(2, "0");

const useLocale = () => {
  const { i18n } = useTranslation();
  return i18n.language === "en" ? "en-CA" : "fr-CA";
};
/** Whole dollars, for the small cells of the calendar */
const whole = (cents: number, locale: string) => new Intl.NumberFormat(locale, { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(cents / 100);
const monthName = (ym: string, locale: string, long = true) => new Intl.DateTimeFormat(locale, { month: long ? "long" : "short", year: long ? "numeric" : undefined }).format(new Date(`${ym}-01T12:00:00`));

/** Suivi du cash flow › Vue d'ensemble: cash now, what it takes to pay, 12 month cards, then one month day by day. */
export function CashOverview() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const locale = useLocale();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const month = sp.get("month");
  const q = useQuery({ queryKey: CASH_KEY, queryFn: () => api.get<CashFlowData>("/cash-flow"), refetchInterval: 60_000 });
  const [reading, setReading] = useState(false);
  const d = q.data;

  const setMonth = (m: string | null) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (m) n.set("month", m);
        else n.delete("month");
        return n;
      },
      { replace: true },
    );
  const reread = async () => {
    setReading(true);
    try {
      qc.setQueryData(CASH_KEY, await api.get<CashFlowData>("/cash-flow?refresh=1"));
    } finally {
      setReading(false);
    }
  };

  if (q.isError) return <p className="glass rounded-2xl border p-4 text-sm text-red-300">{t("cashFlow.loadFailed")}</p>;
  if (!d) return <OverviewSkeleton />;

  const cash = d.cashNow;
  const needs: { key: "thisMonth" | "next30" | "next90" | "all"; cents: number }[] = [
    { key: "thisMonth", cents: d.needs.thisMonth },
    { key: "next30", cents: d.needs.next30 },
    { key: "next90", cents: d.needs.next90 },
    { key: "all", cents: d.needs.all },
  ];
  const srcLine =
    cash.source === "quickbooks"
      ? t("cashFlow.now.sourceQb", { time: cash.readAt ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(cash.readAt)) : "" })
      : cash.readAt
        ? t("cashFlow.now.sourceManualOn", { date: shortDate(cash.readAt) })
        : t("cashFlow.now.sourceManual");
  const selected = d.months.find((m) => m.month === month) ?? null;

  return (
    <div className="space-y-6">
      {d.breakEven && <BreakEvenCard b={d.breakEven} avg={d.salesAvg?.monthlyCents ?? 0} lang={lang} />}
      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section className="glass flex flex-col gap-3 rounded-2xl border p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashFlow.now.title")}</h2>
            <Button size="sm" variant="ghost" disabled={reading || !cash.connected} onClick={() => void reread()} title={t("cashFlow.now.refresh")}>
              <RefreshCw className={cn("size-3.5", reading && "animate-spin")} /> {t("cashFlow.now.refresh")}
            </Button>
          </div>
          <p className={cn("font-display text-5xl font-bold tabular-nums tracking-tight", cash.totalCents < 0 ? "text-red-300" : "text-primary")}>{money(cash.totalCents, lang)}</p>
          <p className="text-xs text-muted-foreground">{srcLine}</p>
          {cash.fallback && <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">{t(`cashFlow.now.fallback.${cash.fallback}`)}</p>}
          {cash.source === "manual" && cash.totalCents === 0 && !cash.fallback && <p className="text-xs text-amber-200">{t("cashFlow.now.noBalance")}</p>}
          {cash.accounts.length > 0 && (
            <div className="mt-1">
              <p className="mb-1 text-xs text-muted-foreground">{t("cashFlow.now.accounts")}</p>
              <ul className="divide-y rounded-xl border text-sm">
                {cash.accounts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                    <span className="truncate">{a.name}</span>
                    <span className={cn("shrink-0 tabular-nums", a.balanceCents < 0 && "text-red-300")}>{money(a.balanceCents, lang)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="glass flex flex-col gap-3 rounded-2xl border p-5">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashFlow.need.title")}</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {needs.map((n) => {
              const left = cash.totalCents - n.cents;
              return (
                <li key={n.key} className={cn("rounded-xl border p-3", left < 0 ? "border-red-500/40" : "border-emerald-500/30")}>
                  <p className="text-xs text-muted-foreground">{t(`cashFlow.need.${n.key}`)}</p>
                  <p className="mt-0.5 text-xl font-bold tabular-nums">{money(n.cents, lang)}</p>
                  <p className={cn("text-xs font-medium", left < 0 ? "text-red-300" : "text-emerald-300")}>{left < 0 ? t("cashFlow.need.missing", { amount: money(-left, lang) }) : t("cashFlow.need.covered")}</p>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">{t("cashFlow.need.openBills", { amount: money(d.needs.openBills, lang) })}</p>
          <p className="text-xs text-muted-foreground">{t("cashFlow.need.hint")}</p>
          {d.pendingDetections > 0 && (
            <p className="text-xs text-amber-300">
              {t("cashFlow.detectedLine", { count: d.pendingDetections })}{" "}
              <button type="button" className="underline" onClick={() => setSp((p) => { const n = new URLSearchParams(p); n.set("tab", "detected"); n.delete("month"); return n; })}>
                {t("cashFlow.detectedLink")}
              </button>
            </p>
          )}
        </section>
      </div>

      {(d.cards.length > 0 || d.cardPayment.next) && (
        <section className="glass space-y-2 rounded-2xl border p-5">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashFlow.card.title")}</h2>
          {d.cards.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("cashFlow.card.none")}</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {d.cards.map((a) => (
                <li key={a.id} className={cn("rounded-xl border p-3 text-sm", a.pctUsed !== null && a.pctUsed > 90 && "border-red-500/50 bg-red-500/10")}>
                  <p className="font-medium">{a.label}</p>
                  {a.limitCents === null || a.balanceCents === null ? (
                    <p className="text-xs text-muted-foreground">{t("cashFlow.card.none")}</p>
                  ) : (
                    <>
                      <p className="tabular-nums">
                        {money(a.balanceCents, lang)} <span className="text-muted-foreground">/ {money(a.limitCents, lang)}</span>
                      </p>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border">
                        <div className={cn("h-full", (a.pctUsed ?? 0) > 90 ? "bg-red-400" : "bg-emerald-400/80")} style={{ width: `${Math.min(100, a.pctUsed ?? 0)}%` }} />
                      </div>
                      <p className={cn("text-xs", (a.pctUsed ?? 0) > 90 ? "text-red-300" : "text-muted-foreground")}>{t("cashFlow.card.used", { pct: a.pctUsed ?? 0 })}</p>
                      {a.afterNextPaymentCents !== null && <p className="text-xs text-muted-foreground">{t("cashFlow.card.after", { amount: money(a.afterNextPaymentCents, lang) })}</p>}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {d.cardPayment.next && <p className="text-xs">{t("cashFlow.card.next", { amount: money(d.cardPayment.next.cents, lang), date: shortDate(d.cardPayment.next.date) })}</p>}
          <p className="text-xs text-muted-foreground">{t("cashFlow.card.rule", { day: d.cardPayment.dueDay })}</p>
          <p className="text-xs text-muted-foreground">{t("cashFlow.order")}</p>
        </section>
      )}

      {d.salesAvg && d.salesAvg.monthlyCents > 0 && (
        <p className="rounded-2xl border p-3 text-sm text-muted-foreground">{t("cashFlow.salesAvgLine", { amount: money(d.salesAvg.monthlyCents, lang), months: d.salesAvg.monthsCounted })}</p>
      )}
      {d.statements.monthsCounted > 0 && (
        <p className={cn("rounded-2xl border p-3 text-sm", d.statements.actualAvgOutCents - d.statements.forecastAvgOutCents > 200_000 ? "border-amber-500/40 bg-amber-500/10 text-amber-200" : "text-muted-foreground")}>
          {t("cashFlow.statementsLine", { actual: money(d.statements.actualAvgOutCents, lang), months: d.statements.monthsCounted, forecast: money(d.statements.forecastAvgOutCents, lang) })}
        </p>
      )}

      <section className="glass space-y-1 rounded-2xl border p-5">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashFlow.repay.title")}</h2>
        {d.credit.owedCents === null ? (
          <p className="text-xs text-muted-foreground">{t("cashFlow.repay.hint")}</p>
        ) : (
          <dl className="grid gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">{t("cashFlow.repay.owed")}</dt>
              <dd className="font-semibold tabular-nums">{money(d.credit.owedCents, lang)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("cashFlow.repay.available")}</dt>
              <dd className="font-semibold tabular-nums">{d.credit.availableCents === null ? "—" : money(d.credit.availableCents, lang)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("cashFlow.repay.monthly")}</dt>
              <dd className="font-semibold tabular-nums">{money(d.credit.repay.monthlyCents, lang)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("cashFlow.repay.months")}</dt>
              <dd className="font-semibold tabular-nums">{d.credit.repay.monthsToRepay ?? "—"}</dd>
            </div>
          </dl>
        )}
      </section>

      <div className={cn("flex items-start gap-3 rounded-2xl border p-4", d.credit.status === "short" ? "border-red-500/50 bg-red-500/10" : d.credit.status === "covered" ? "border-amber-500/50 bg-amber-500/10" : "border-emerald-500/40 bg-emerald-500/10")}>
        {d.credit.status === "short" ? <CircleAlert className="mt-0.5 size-5 shrink-0 text-red-300" /> : d.credit.status === "covered" ? <CircleAlert className="mt-0.5 size-5 shrink-0 text-amber-300" /> : <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-300" />}
        <div className="text-sm">
          {d.credit.status === "short" && d.shortfall ? (
            <>
              <p className="font-semibold text-red-200">{t("cashFlow.verdict.short", { date: shortDate(d.shortfall.date), amount: money(d.shortfall.balanceCents, lang) })}</p>
              <p className="text-muted-foreground">{t("cashFlow.verdict.shortHint", { date: shortDate(d.lowest.date), amount: money(d.lowest.balanceCents, lang) })}</p>
            </>
          ) : d.credit.status === "covered" && d.shortfall ? (
            <p className="font-semibold text-amber-200">{t("cashFlow.verdict.covered", { date: shortDate(d.shortfall.date), amount: money(d.lowest.balanceCents, lang), available: money(d.credit.availableCents ?? 0, lang) })}</p>
          ) : (
            <>
              <p className="font-semibold text-emerald-200">{t("cashFlow.verdict.ok", { amount: money(d.lowest.balanceCents, lang), date: shortDate(d.lowest.date) })}</p>
              {d.credit.owedCents !== null && (
                <p className="text-muted-foreground">
                  {d.credit.owedCents <= 0
                    ? t("cashFlow.verdict.repayNone")
                    : d.credit.repay.monthlyCents > 0
                      ? t("cashFlow.verdict.repay", { amount: money(d.credit.repay.monthlyCents, lang), debt: money(d.credit.owedCents, lang), months: d.credit.repay.monthsToRepay ?? 0 })
                      : t("cashFlow.verdict.repayNoRoom")}
                </p>
              )}
            </>
          )}
        </div>
        <dl className="ml-auto hidden shrink-0 gap-6 text-right text-xs sm:flex">
          <div>
            <dt className="text-muted-foreground">{t("cashFlow.totals.in")}</dt>
            <dd className="text-base font-semibold tabular-nums text-emerald-300">{money(d.inCents, lang)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("cashFlow.totals.out")}</dt>
            <dd className="text-base font-semibold tabular-nums text-red-300">{money(d.outCents, lang)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("cashFlow.totals.end")}</dt>
            <dd className={cn("text-base font-semibold tabular-nums", d.endCents < 0 && (d.credit.status === "short" ? "text-red-300" : "text-amber-300"))}>{money(d.endCents, lang)}</dd>
          </div>
        </dl>
      </div>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold">{t("cashFlow.months.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("cashFlow.months.subtitle")}</p>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {d.months.map((m, i) => (
            <MonthTile key={m.month} m={m} current={i === 0} active={m.month === month} covered={d.credit.status !== "short"} lang={lang} locale={locale} onPick={() => setMonth(m.month === month ? null : m.month)} />
          ))}
        </ul>
        {(d.leftOut.noDueIn > 0 || d.leftOut.noDueOut > 0) && <p className="text-xs text-muted-foreground">{t("cashFlow.leftOut", { in: money(d.leftOut.noDueIn, lang), out: money(d.leftOut.noDueOut, lang), beyond: "" })}</p>}
        {d.leftOut.noDay > 0 && <p className="text-xs text-muted-foreground">{t("cashFlow.leftOutNoDay", { count: d.leftOut.noDay })}</p>}
      </section>

      {selected && <MonthDetail m={selected} months={d.months} today={d.today} lang={lang} locale={locale} onMonth={setMonth} />}
    </div>
  );
}

function MonthTile({ m, current, active, covered, lang, locale, onPick }: { m: MonthCard; current: boolean; active: boolean; covered: boolean; lang: string; locale: string; onPick: () => void }) {
  const { t } = useTranslation();
  const max = Math.max(m.inCents, m.outCents, 1);
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        aria-pressed={active}
        className={cn(
          "glass group flex h-full w-full flex-col gap-2 rounded-2xl border p-4 text-left transition hover:-translate-y-px hover:border-[color:var(--gold)]/60 active:translate-y-0",
          m.short && (covered ? "border-amber-500/50" : "border-red-500/50"),
          active && "ring-2 ring-[color:var(--gold)]",
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold capitalize">{monthName(m.month, locale)}</span>
          {current ? <span className="rounded-full bg-[color:var(--gold)]/20 px-2 py-0.5 text-[10px] font-medium text-primary">{t("cashFlow.months.current")}</span> : m.short ? <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", covered ? "bg-amber-500/20 text-amber-300" : "bg-red-500/20 text-red-300")}>{t("cashFlow.months.short")}</span> : null}
        </span>
        <span>
          <span className="block text-[11px] text-muted-foreground">{t("cashFlow.months.out")}</span>
          <span className="block text-2xl font-bold tabular-nums tracking-tight">{money(m.outCents, lang)}</span>
        </span>
        <span className="space-y-1">
          <span className="flex h-1.5 overflow-hidden rounded-full">
            <span className="bg-red-400/80" style={{ width: `${(m.outCents / max) * 100}%` }} />
          </span>
          <span className="flex h-1.5 overflow-hidden rounded-full">
            <span className="bg-emerald-400/80" style={{ width: `${(m.inCents / max) * 100}%` }} />
          </span>
        </span>
        <span className="flex items-baseline justify-between text-xs">
          <span className="text-muted-foreground">{t("cashFlow.months.in")}</span>
          <span className="tabular-nums text-emerald-300">{money(m.inCents, lang)}</span>
        </span>
        <span className="flex items-baseline justify-between text-xs">
          <span className="text-muted-foreground">{t("cashFlow.months.net")}</span>
          <span className={cn("tabular-nums", m.netCents < 0 ? "text-red-300" : "text-emerald-300")}>{m.netCents < 0 ? "" : "+"}{money(m.netCents, lang)}</span>
        </span>
        <span className="mt-auto flex items-baseline justify-between gap-2 border-t pt-2 text-xs">
          <span className="tabular-nums text-muted-foreground">{whole(m.startCents, locale)}</span>
          <span className="text-muted-foreground">→</span>
          <span className={cn("font-semibold tabular-nums", m.endCents < 0 && (covered ? "text-amber-300" : "text-red-300"))}>{whole(m.endCents, locale)}</span>
        </span>
      </button>
    </li>
  );
}

function MonthDetail({ m, months, today, lang, locale, onMonth }: { m: MonthCard; months: MonthCard[]; today: string; lang: string; locale: string; onMonth: (m: string | null) => void }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["cash-flow", "month", m.month], queryFn: () => api.get<CashFlowData>(`/cash-flow?month=${m.month}`), refetchInterval: 60_000 });
  const days = q.data?.days ?? [];
  const byDate = useMemo(() => new Map(days.map((x) => [x.date, x])), [days]);
  const idx = months.findIndex((x) => x.month === m.month);
  const [y, mo] = m.month.split("-").map(Number);
  const first = new Date(y, mo - 1, 1);
  const offset = (first.getDay() + 6) % 7;
  const length = new Date(y, mo, 0).getDate();
  const cells = Array.from({ length: Math.ceil((offset + length) / 7) * 7 }, (_, i) => (i < offset || i >= offset + length ? null : i - offset + 1));
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(2024, 0, 1 + i)));
  const shown = picked ? (byDate.get(picked)?.events ?? []) : [];

  return (
    <section className="glass space-y-4 rounded-2xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon" variant="ghost" disabled={idx <= 0} onClick={() => onMonth(months[idx - 1].month)} aria-label={t("cashFlow.month.prev")}>
            <ChevronLeft className="size-4" />
          </Button>
          <h2 className="min-w-40 text-center text-lg font-semibold capitalize">{monthName(m.month, locale)}</h2>
          <Button size="icon" variant="ghost" disabled={idx >= months.length - 1} onClick={() => onMonth(months[idx + 1].month)} aria-label={t("cashFlow.month.next")}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <Button size="sm" variant="ghost" onClick={() => onMonth(null)}>
          <X className="size-3.5" /> {t("cashFlow.month.close")}
        </Button>
      </div>

      <ul className="flex flex-wrap gap-2">
        {CATS.filter((c) => m.byCategory[c] > 0).map((c) => (
          <li key={c} className="rounded-full border px-2.5 py-1 text-xs">
            <span className="text-muted-foreground">{t(`cashFlow.cats.${c}`)} </span>
            <span className={cn("font-semibold tabular-nums", c === "invoices" || c === "contracts" ? "text-emerald-300" : "text-red-300")}>{money(m.byCategory[c], lang)}</span>
          </li>
        ))}
      </ul>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {q.isLoading ? (
          <Skeleton className="h-96" />
        ) : (
          <div className="grid grid-cols-[repeat(7,minmax(0,1fr))] gap-px overflow-hidden rounded-xl border bg-border">
            {weekdays.map((w) => (
              <div key={w} className="bg-background/60 p-0.5 text-center text-[9px] font-medium uppercase text-muted-foreground sm:p-1.5 sm:text-[11px]">
                {w}
              </div>
            ))}
            {cells.map((n, i) => {
              if (n === null) return <div key={i} className="min-h-20 bg-background/30" />;
              const key = `${m.month}-${pad(n)}`;
              const day = byDate.get(key);
              const evs = day?.events ?? [];
              const allEstOut = evs.filter((e) => e.kind === "out").length > 0 && evs.filter((e) => e.kind === "out").every((e) => e.estimated);
              const allEstIn = evs.filter((e) => e.kind === "in").length > 0 && evs.filter((e) => e.kind === "in").every((e) => e.estimated);
              const past = key < today;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={past}
                  onClick={() => setPicked(picked === key ? null : key)}
                  className={cn("min-h-20 min-w-0 overflow-hidden bg-background/60 p-0.5 text-left align-top transition hover:bg-background/80 disabled:cursor-default disabled:opacity-40 sm:p-1.5", key === today && "ring-1 ring-inset ring-[color:var(--gold)]", picked === key && "bg-[color:var(--gold)]/10")}
                >
                  <span className={cn("text-xs", key === today ? "font-bold text-primary" : "text-muted-foreground")}>{n}</span>
                  {day && day.outCents > 0 && <span className={cn("mt-0.5 block truncate rounded px-0.5 text-[9px] font-semibold tabular-nums text-red-300 sm:px-1 sm:text-[11px]", allEstOut ? "border border-dashed border-red-400/60 italic" : "bg-red-500/15")}>{`-${whole(day.outCents, locale)}`}</span>}
                  {day && day.inCents > 0 && <span className={cn("mt-0.5 block truncate rounded px-0.5 text-[9px] font-semibold tabular-nums text-emerald-300 sm:px-1 sm:text-[11px]", allEstIn ? "border border-dashed border-emerald-400/60 italic" : "bg-emerald-500/15")}>{`+${whole(day.inCents, locale)}`}</span>}
                  {day && !past && <span className={cn("mt-0.5 hidden truncate text-[10px] tabular-nums sm:block", day.balanceCents < 0 ? "text-red-300" : "text-muted-foreground")}>{whole(day.balanceCents, locale)}</span>}
                </button>
              );
            })}
          </div>
        )}

        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("cashFlow.month.legend")}</p>
          {!picked ? (
            <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t("cashFlow.month.pickDay")}</p>
          ) : (
            <div className="overflow-hidden rounded-xl border">
              <h3 className="border-b px-3 py-2 text-sm font-semibold">
                {shortDate(picked)}
                {byDate.get(picked) && <span className="ml-2 text-xs font-normal text-muted-foreground">{t("cashFlow.month.balance")} : {money(byDate.get(picked)!.balanceCents, lang)}</span>}
              </h3>
              {shown.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">{t("cashFlow.month.empty")}</p>
              ) : (
                <ul className="divide-y">
                  {shown.map((e, i) => (
                    <li key={`${e.ref}-${i}`} className={cn("flex items-start justify-between gap-3 px-3 py-2 text-sm", e.estimated && "italic")}>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{e.category === "payroll" ? t("cashFlow.pay.planned", { count: Number(e.label) || 0 }) : e.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {e.category ? t(`cashFlow.cats.${e.category}`) : ""}
                          {e.card && <span className="ml-1 rounded border px-1">{t("cashFlow.card.tag")}</span>}
                          {e.paidFrom && !e.card && <span className="ml-1">{e.paidFrom}</span>}
                          {e.estimated && <span className="ml-1 rounded border border-dashed px-1">{t("cashFlow.month.estimated")}</span>}
                          {e.late && <span className="ml-1 text-red-300">{t("cashFlow.month.late")}</span>}
                        </p>
                        {e.detail && <p className="text-[11px] text-muted-foreground">{t("cashFlow.card.detail", { recurring: money(e.detail.recurringCents, lang), other: money(e.detail.otherCents, lang) })}</p>}
                      </div>
                      <span className={cn("shrink-0 font-semibold tabular-nums", e.card ? "text-muted-foreground line-through decoration-dotted" : e.kind === "in" ? "text-emerald-300" : "text-red-300")}>{e.kind === "in" ? "+" : "-"}{money(e.cents, lang)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="h-52 rounded-2xl" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
      <Skeleton className="h-16 rounded-2xl" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-44 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
