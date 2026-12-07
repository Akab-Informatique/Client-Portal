import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";

type Brief = {
  months: { month: string; inCents: number; outCents: number; netCents: number }[];
  verdict: "sinking" | "steady" | "rising" | null;
  perMonthCents: number;
  debt: { owedCents: number | null; limitCents: number | null };
  cash: { cents: number; connected: boolean } | null;
  thisMonth: { hourlyRate: number; status: "covered" | "ok" | "short"; leftToSellCents: number; hoursLeft: number } | null;
  outlook: { total: number; covered: number; ok: number; short: number };
};

const TONE = {
  sinking: "text-red-400 border-red-500/40 bg-red-500/10",
  steady: "text-amber-300 border-amber-500/40 bg-amber-500/10",
  rising: "text-emerald-400 border-emerald-500/40 bg-emerald-500/10",
} as const;

/** Comptabilité › Suivi du cash flow › En bref: are we sinking or not, in five seconds, each figure explained. */
export function CashBrief() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const q = useQuery({ queryKey: ["cash-flow", "brief"], queryFn: () => api.get<Brief>("/cash-flow/brief") });
  if (q.isLoading || !q.data) return <Skeleton className="h-64 w-full rounded-2xl" />;
  const d = q.data;
  const locale = lang === "en" ? "en-CA" : "fr-CA";
  const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString(locale, { month: "short" });
  const monthLong = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString(locale, { month: "long", year: "numeric" });
  const max = Math.max(1, ...d.months.map((m) => Math.abs(m.netCents)));
  const sentence = d.perMonthCents < -50_000 ? "out" : d.perMonthCents > 50_000 ? "in" : "even";
  const th = d.thisMonth;
  const need = th != null && th.leftToSellCents > 0;
  const note = "mt-2 text-xs leading-relaxed text-muted-foreground";

  return (
    <div className="space-y-6">
      {d.verdict ? (
        <section className={cn("rounded-2xl border p-6 sm:p-8", TONE[d.verdict])}>
          <h2 className="font-display text-4xl font-bold tracking-tight sm:text-6xl">{t(`cashBrief.verdict.${d.verdict}`)}</h2>
          <p className="mt-3 text-lg text-foreground sm:text-xl">{t(`cashBrief.line.${sentence}`, { amount: money(Math.abs(d.perMonthCents), lang) })}</p>
          <p className={note}>{t("cashBrief.why")}</p>
        </section>
      ) : (
        <section className="rounded-2xl border p-6 text-muted-foreground">{t("cashBrief.none")}</section>
      )}

      {th && (
        <section>
          <p className="font-display text-xl font-semibold sm:text-2xl">{need ? t("cashBrief.sell", { amount: money(th.leftToSellCents, lang), hours: th.hoursLeft.toLocaleString(locale, { maximumFractionDigits: 1 }) }) : t("cashBrief.covered")}</p>
          <p className={note}>{need ? t("cashBrief.sellWhy", { rate: th.hourlyRate }) : t("cashBrief.coveredWhy")}</p>
        </section>
      )}

      <section className="rounded-2xl border p-4">
        <h3 className="font-display text-base font-semibold">{t("cashBrief.chart")}</h3>
        <p className={cn(note, "mb-4")}>{t("cashBrief.legend")}</p>
        <div className="grid grid-cols-6 gap-2 sm:gap-4">
          {d.months.map((m) => {
            const h = Math.max(3, Math.round((Math.abs(m.netCents) / max) * 64));
            const up = m.netCents >= 0;
            return (
              <div key={m.month} className="flex flex-col items-center">
                {/* zero line in the middle: green goes up from it, red goes down */}
                <div className="flex h-[64px] w-full items-end">{up && <div className="w-full rounded-t-md bg-emerald-500" style={{ height: h }} />}</div>
                <div className="h-px w-full bg-foreground/40" />
                <div className="flex h-[64px] w-full items-start">{!up && <div className="w-full rounded-b-md bg-red-500" style={{ height: h }} />}</div>
                <p className={cn("mt-1 text-center text-xs font-semibold tabular-nums", up ? "text-emerald-400" : "text-red-400")}>{money(m.netCents, lang)}</p>
                <p className="text-xs text-muted-foreground">{monthName(m.month)}</p>
              </div>
            );
          })}
        </div>
        {d.months.length > 0 && <p className={note}>{t("cashBrief.months", { from: monthLong(d.months[0].month), to: monthLong(d.months[d.months.length - 1].month) })}</p>}
      </section>

      <section className="space-y-3 text-sm">
        <div>
          <p>{t("cashBrief.cash")} : <span className="font-semibold tabular-nums">{d.cash ? money(d.cash.cents, lang) : "-"}</span></p>
          <p className="text-xs text-muted-foreground">{t("cashBrief.cashWhy")}</p>
        </div>
        <div>
          <p>{t("cashBrief.debt")} : <span className="font-semibold tabular-nums">{d.debt.owedCents == null ? t("cashBrief.debtMissing") : money(d.debt.owedCents, lang)}</span></p>
          <p className="text-xs text-muted-foreground">{t("cashBrief.debtWhy")}</p>
        </div>
        {d.outlook.total > 0 && (
          <div>
            <p className="font-semibold">{t("cashBrief.outlook", { covered: d.outlook.covered, ok: d.outlook.ok, short: d.outlook.short })}</p>
            <p className="text-xs text-muted-foreground">{t("cashBrief.outlookWhy")}</p>
          </div>
        )}
      </section>

      <details className="rounded-2xl border p-4 text-sm">
        <summary className="cursor-pointer font-medium">{t("cashBrief.howTitle")}</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted-foreground">
          {(t("cashBrief.how", { returnObjects: true }) as string[]).map((x, i) => <li key={i}>{x}</li>)}
        </ul>
      </details>
    </div>
  );
}
