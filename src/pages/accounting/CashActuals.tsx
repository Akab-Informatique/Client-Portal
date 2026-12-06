import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { shortDate } from "@/pages/tickets/shared";
import { CASH_CATEGORIES } from "../../../shared/cashCategories";

type Month = { month: string; inCents: number; outCents: number; realOutCents: number; personalCents: number; byCategory: Record<string, number> };
type Account = { id: string; label: string; kind: string; last4: string | null; lineCount: number; firstDate: string | null; lastDate: string | null; inCents: number; outCents: number; realOutCents: number; creditLimitCents?: number | null; balanceCents?: number | null; balanceOn?: string | null };
type Actuals = {
  from: string;
  to: string;
  months: Month[];
  accounts: Account[];
  topCounterparties: { name: string; totalCents: number; count: number }[];
  avgRealOutCents: number;
  monthsCounted: number;
  forecastAvgOutCents: number | null;
  missingCents: number | null;
};
type Line = { id: string; accountId: string; date: string; description: string; amountCents: number; category: string; flag: string | null; personal: boolean; counterparty: string | null };
type Lines = { total: number; lines: Line[] };

const COLORS = ["#ffce1a", "#f59410", "#60a5fa", "#34d399", "#c084fc", "#f472b6", "#fb7185", "#2dd4bf", "#a3e635", "#94a3b8", "#e879f9", "#64748b"];
const colorOf = (c: string) => COLORS[Math.max(0, CASH_CATEGORIES.indexOf(c as never)) % COLORS.length];
const ACTUALS_KEY = ["cash-flow", "actuals"];

const monthName = (ym: string, locale: string) => new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" }).format(new Date(`${ym}-01T12:00:00`));

type ImportAccount = {
  accountKey?: string;
  label: string;
  kind: "bank" | "card" | "credit_line";
  last4?: string | null;
  lines: { date: string; description: string; amount: number; flag?: string | null; category?: string; personal?: boolean; counterparty?: string | null; occurrence?: number }[];
};
const validImport = (x: unknown): x is ImportAccount[] =>
  Array.isArray(x) &&
  x.length > 0 &&
  x.every(
    (a) =>
      a &&
      typeof a.label === "string" &&
      a.label.trim() &&
      ["bank", "card", "credit_line"].includes(a.kind) &&
      Array.isArray(a.lines) &&
      a.lines.every((l: Record<string, unknown>) => l && typeof l.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(l.date) && typeof l.description === "string" && typeof l.amount === "number" && Number.isFinite(l.amount)),
  );

/** Suivi du cash flow › Dépenses réelles: what really went out (imported statements) next to the forecast. */
export function CashActuals() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const locale = lang === "en" ? "en-CA" : "fr-CA";
  const can = useCan();
  const manage = can("accounting.manage");
  const qc = useQueryClient();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [accountId, setAccountId] = useState("");
  const [lm, setLm] = useState("");
  const [lcat, setLcat] = useState("");
  const [lstatus, setLstatus] = useState<"" | "counted" | "excluded" | "personal">("");
  const [limit, setLimit] = useState(100);

  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  if (accountId) qs.set("accountId", accountId);
  const q = useQuery({ queryKey: [...ACTUALS_KEY, qs.toString()], queryFn: () => api.get<Actuals>(`/cash-flow/actuals?${qs}`) });

  const lq = new URLSearchParams({ limit: String(limit) });
  if (lm) lq.set("month", lm);
  if (accountId) lq.set("accountId", accountId);
  if (lcat) lq.set("category", lcat);
  if (lstatus === "counted") lq.set("excluded", "0");
  if (lstatus === "excluded") lq.set("excluded", "1");
  if (lstatus === "personal") lq.set("personal", "1");
  const lines = useQuery({ queryKey: ["cash-flow", "lines", lq.toString()], queryFn: () => api.get<Lines>(`/cash-flow/lines?${lq}`) });

  const change = useMutation({
    mutationFn: (v: { id: string; body: Record<string, unknown> }) => api.patch(`/cash-flow/lines/${v.id}`, v.body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["cash-flow", "lines"] });
      void qc.invalidateQueries({ queryKey: ACTUALS_KEY });
    },
    onError: () => toast.error(t("cashActuals.lines.saveFailed")),
  });

  const fileRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const importFile = async (file: File) => {
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      toast.error(t("cashActuals.import.badFile"));
      return;
    }
    if (!validImport(data)) {
      toast.error(t("cashActuals.import.badFile"));
      return;
    }
    let inserted = 0;
    let skipped = 0;
    try {
      for (let i = 0; i < data.length; i++) {
        const a = data[i];
        setProgress(t("cashActuals.import.progress", { x: i + 1, y: data.length }));
        const acc = await api.post<{ id: string }>("/cash-flow/accounts", { label: a.label.trim().slice(0, 120), kind: a.kind, ...(a.last4 && /^\d{1,4}$/.test(a.last4) ? { last4: a.last4 } : {}) });
        const mapped = a.lines.map((l) => ({
          date: l.date,
          description: (l.description.trim() || "—").slice(0, 300),
          amountCents: Math.round(l.amount * 100),
          ...(l.category && (CASH_CATEGORIES as readonly string[]).includes(l.category) ? { category: l.category } : {}),
          flag: l.flag === "transfer" || l.flag === "card_payment" ? l.flag : null,
          personal: !!l.personal,
          ...(l.counterparty ? { counterparty: l.counterparty.slice(0, 120) } : {}),
          ...(typeof l.occurrence === "number" ? { occurrence: l.occurrence } : {}),
        }));
        for (let j = 0; j < mapped.length; j += 1000) {
          const r = await api.post<{ inserted: number; skipped: number }>("/cash-flow/lines/import", { accountId: acc.id, lines: mapped.slice(j, j + 1000) });
          inserted += r.inserted;
          skipped += r.skipped;
        }
      }
      toast.success(t("cashActuals.import.done", { inserted, skipped }));
    } catch {
      toast.error(t("cashActuals.import.failed"));
    } finally {
      setProgress(null);
      void qc.invalidateQueries({ queryKey: ["cash-flow"] });
    }
  };

  if (q.isError) return <p className="glass rounded-2xl border p-4 text-sm text-red-300">{t("cashActuals.loadFailed")}</p>;
  const d = q.data;
  if (!d) return <Skeleton className="h-96 w-full rounded-2xl" />;

  const catTotals = new Map<string, number>();
  for (const m of d.months) for (const [k, v] of Object.entries(m.byCategory)) catTotals.set(k, (catTotals.get(k) ?? 0) + v);
  const cats = [...catTotals.entries()].sort((a, b) => b[1] - a[1]);
  const catSum = cats.reduce((x, [, v]) => x + v, 0) || 1;
  const maxOut = Math.max(1, ...d.months.map((m) => m.realOutCents));
  const label = (k: string) => t(`cashActuals.categories.${k}`, { defaultValue: k });
  const hasData = d.monthsCounted > 0;
  const sel = "h-9 rounded-lg border bg-transparent px-2 text-sm";

  return (
    <div className="space-y-6">
      <section className="glass rounded-2xl border p-5">
        <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashActuals.banner.title")}</h2>
        {!hasData ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("cashActuals.banner.noData")}</p>
        ) : (
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">{t("cashActuals.banner.forecast")}</p>
              <p className="font-display text-3xl font-bold tabular-nums">{d.forecastAvgOutCents === null ? "—" : money(d.forecastAvgOutCents, lang)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t("cashActuals.banner.real")}</p>
              <p className="font-display text-3xl font-bold tabular-nums text-primary">{money(d.avgRealOutCents, lang)}</p>
            </div>
            <div className="flex items-center">
              {d.missingCents === null ? (
                <p className="text-sm text-muted-foreground">{t("cashActuals.banner.noForecast")}</p>
              ) : Math.abs(d.missingCents) < 5000 ? (
                <p className="text-sm font-medium text-emerald-300">{t("cashActuals.banner.same")}</p>
              ) : d.missingCents > 0 ? (
                <p className="text-sm font-semibold text-red-300">{t("cashActuals.banner.missing", { amount: money(d.missingCents, lang) })}</p>
              ) : (
                <p className="text-sm font-medium text-emerald-300">{t("cashActuals.banner.over", { amount: money(-d.missingCents, lang) })}</p>
              )}
            </div>
          </div>
        )}
        {hasData && <p className="mt-3 text-xs text-muted-foreground">{t("cashActuals.banner.basis", { n: d.monthsCounted })}</p>}
      </section>

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("cashActuals.from")}
          <input type="month" value={from || d.from} onChange={(e) => setFrom(e.target.value)} className={cn(sel, "block text-foreground")} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("cashActuals.to")}
          <input type="month" value={to || d.to} onChange={(e) => setTo(e.target.value)} className={cn(sel, "block text-foreground")} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("cashActuals.account")}
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={cn(sel, "block text-foreground")}>
            <option value="">{t("cashActuals.allAccounts")}</option>
            {d.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        {manage && (
          <div className="ml-auto flex items-center gap-2">
            {progress && <span className="text-xs text-muted-foreground">{progress}</span>}
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importFile(f);
              }}
            />
            <Button size="sm" variant="outline" disabled={!!progress} onClick={() => fileRef.current?.click()}>
              {t("cashActuals.import.button")}
            </Button>
          </div>
        )}
      </div>

      <section className="glass overflow-x-auto rounded-2xl border p-5">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashActuals.monthly.title")}</h2>
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">{t("cashActuals.monthly.month")}</th>
              <th className="py-1 pr-3 text-right font-medium">{t("cashActuals.monthly.in")}</th>
              <th className="py-1 pr-3 text-right font-medium">{t("cashActuals.monthly.out")}</th>
              <th className="py-1 pr-3 text-right font-medium">{t("cashActuals.monthly.real")}</th>
              <th className="py-1 pr-3 text-right font-medium">{t("cashActuals.monthly.personal")}</th>
              <th className="w-1/3 py-1 font-medium" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.months.map((m) => (
              <tr key={m.month}>
                <td className="py-1.5 pr-3 capitalize">
                  <button className="hover:underline" onClick={() => setLm(m.month === lm ? "" : m.month)}>
                    {monthName(m.month, locale)}
                  </button>
                </td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{money(m.inCents, lang)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-muted-foreground">{money(m.outCents, lang)}</td>
                <td className="py-1.5 pr-3 text-right font-semibold tabular-nums">{money(m.realOutCents, lang)}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums text-muted-foreground">{m.personalCents ? money(m.personalCents, lang) : "—"}</td>
                <td className="py-1.5">
                  <div className="flex h-3 overflow-hidden rounded-full bg-white/5" style={{ width: `${Math.max(2, (m.realOutCents / maxOut) * 100)}%` }}>
                    {Object.entries(m.byCategory)
                      .sort((a, b) => b[1] - a[1])
                      .map(([k, v]) => (
                        <div key={k} title={`${label(k)}: ${money(v, lang)}`} style={{ width: `${(v / (m.realOutCents || 1)) * 100}%`, background: colorOf(k) }} />
                      ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="glass rounded-2xl border p-5">
          <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashActuals.categories_title")}</h2>
          <ul className="space-y-2">
            {cats.map(([k, v]) => (
              <li key={k} className="text-sm">
                <div className="flex items-center justify-between gap-3">
                  <button className="flex items-center gap-2 hover:underline" onClick={() => setLcat(lcat === k ? "" : k)}>
                    <span className="size-2.5 rounded-full" style={{ background: colorOf(k) }} />
                    {label(k)}
                  </button>
                  <span className="tabular-nums">{money(v, lang)}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-white/5">
                  <div className="h-full rounded-full" style={{ width: `${(v / catSum) * 100}%`, background: colorOf(k) }} />
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="glass rounded-2xl border p-5">
          <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashActuals.top")}</h2>
          <ul className="max-h-96 divide-y overflow-y-auto text-sm">
            {d.topCounterparties.map((c) => (
              <li key={c.name} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate capitalize">
                  {c.name} <span className="text-xs text-muted-foreground">· {t("cashActuals.topCount", { n: c.count })}</span>
                </span>
                <span className="shrink-0 tabular-nums">{money(c.totalCents, lang)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="glass rounded-2xl border p-5">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashActuals.accounts.title")}</h2>
        {d.accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("cashActuals.accounts.none")}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {d.accounts.map((a) => (
              <li key={a.id} className="rounded-xl border p-3 text-sm">
                <p className="font-medium">
                  {a.label} {a.last4 && <span className="text-xs text-muted-foreground">•••• {a.last4}</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(`cashActuals.accounts.kind.${a.kind}`)} · {t("cashActuals.accounts.lines", { n: a.lineCount })}
                  {a.firstDate && a.lastDate ? ` · ${t("cashActuals.accounts.range", { from: shortDate(a.firstDate), to: shortDate(a.lastDate) })}` : ""}
                </p>
                {(a.kind === "card" || a.kind === "credit_line") && <LimitEditor a={a} manage={manage} lang={lang} onSaved={() => void qc.invalidateQueries({ queryKey: ["cash-flow"] })} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="glass rounded-2xl border p-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("cashActuals.lines.title")}</h2>
          <div className="flex flex-wrap gap-2">
            <select value={lm} onChange={(e) => setLm(e.target.value)} className={sel} aria-label={t("cashActuals.lines.month")}>
              <option value="">{t("cashActuals.lines.month")}</option>
              {d.months.map((m) => (
                <option key={m.month} value={m.month}>
                  {monthName(m.month, locale)}
                </option>
              ))}
            </select>
            <select value={lcat} onChange={(e) => setLcat(e.target.value)} className={sel} aria-label={t("cashActuals.lines.category")}>
              <option value="">{t("cashActuals.lines.category")}: {t("cashActuals.lines.allCategories")}</option>
              {CASH_CATEGORIES.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </select>
            <select value={lstatus} onChange={(e) => setLstatus(e.target.value as typeof lstatus)} className={sel} aria-label={t("cashActuals.lines.status")}>
              <option value="">{t("cashActuals.lines.all")}</option>
              <option value="counted">{t("cashActuals.lines.counted")}</option>
              <option value="excluded">{t("cashActuals.lines.excluded")}</option>
              <option value="personal">{t("cashActuals.lines.personalOnly")}</option>
            </select>
          </div>
        </div>
        {lines.data && lines.data.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("cashActuals.lines.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3 font-medium">{t("cashActuals.lines.date")}</th>
                  <th className="py-1 pr-3 font-medium">{t("cashActuals.lines.description")}</th>
                  <th className="py-1 pr-3 text-right font-medium">{t("cashActuals.lines.amount")}</th>
                  <th className="py-1 pr-3 font-medium">{t("cashActuals.lines.category")}</th>
                  <th className="py-1 pr-3 font-medium">{t("cashActuals.lines.flag")}</th>
                  <th className="py-1 font-medium">{t("cashActuals.lines.personal")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(lines.data?.lines ?? []).map((l) => (
                  <tr key={l.id} className={cn(l.flag && "opacity-60")}>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-muted-foreground">{shortDate(l.date)}</td>
                    <td className="max-w-md truncate py-1.5 pr-3" title={l.description}>
                      {l.description}
                    </td>
                    <td className={cn("whitespace-nowrap py-1.5 pr-3 text-right tabular-nums", l.amountCents > 0 && "text-emerald-300")}>{money(l.amountCents, lang)}</td>
                    <td className="py-1.5 pr-3">
                      {manage ? (
                        <select value={l.category} onChange={(e) => change.mutate({ id: l.id, body: { category: e.target.value } })} className="h-8 rounded-md border bg-transparent px-1 text-xs">
                          {CASH_CATEGORIES.map((k) => (
                            <option key={k} value={k}>
                              {label(k)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        label(l.category)
                      )}
                    </td>
                    <td className="py-1.5 pr-3">
                      {manage ? (
                        <select value={l.flag ?? ""} onChange={(e) => change.mutate({ id: l.id, body: { flag: e.target.value || null } })} className="h-8 rounded-md border bg-transparent px-1 text-xs">
                          <option value="">{t("cashActuals.lines.none")}</option>
                          <option value="transfer">{t("cashActuals.lines.transfer")}</option>
                          <option value="card_payment">{t("cashActuals.lines.card_payment")}</option>
                        </select>
                      ) : l.flag ? (
                        t(`cashActuals.lines.${l.flag}`)
                      ) : (
                        t("cashActuals.lines.none")
                      )}
                    </td>
                    <td className="py-1.5">
                      <input type="checkbox" checked={l.personal} disabled={!manage} onChange={(e) => change.mutate({ id: l.id, body: { personal: e.target.checked } })} aria-label={t("cashActuals.lines.personal")} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {lines.data && (
          <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("cashActuals.lines.total", { n: lines.data.total })}</span>
            {lines.data.total > lines.data.lines.length && (
              <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + 100)}>
                {t("cashActuals.lines.more")}
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** Card and credit line: the limit and the balance, typed by hand (the portal does not read them) */
function LimitEditor({ a, manage, lang, onSaved }: { a: Account; manage: boolean; lang: string; onSaved: () => void }) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(a.creditLimitCents != null ? String(a.creditLimitCents / 100) : "");
  const [balance, setBalance] = useState(a.balanceCents != null ? String(a.balanceCents / 100) : "");
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[s$]/g, "").replace(",", ".")));
  const save = useMutation({
    mutationFn: () => api.patch(`/cash-flow/accounts/${a.id}`, { creditLimit: num(limit), balance: num(balance) }),
    onSuccess: () => {
      toast.success(t("cashActuals.accounts.saved"));
      onSaved();
    },
    onError: () => toast.error(t("cashActuals.accounts.saveFailed")),
  });
  const bad = [limit, balance].some((v) => v.trim() !== "" && !Number.isFinite(num(v)));
  if (!manage) return a.creditLimitCents != null ? <p className="mt-1 text-xs tabular-nums">{money(a.balanceCents ?? 0, lang)} / {money(a.creditLimitCents, lang)}</p> : null;
  return (
    <form
      className="mt-2 grid grid-cols-2 gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) save.mutate();
      }}
    >
      <label className="text-xs text-muted-foreground">
        {t("cashActuals.accounts.limit")}
        <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={a.kind === "card" ? "30 000" : "20 000"} className="mt-0.5 block w-full rounded-md border bg-background px-2 py-1 text-sm text-foreground" />
      </label>
      <label className="text-xs text-muted-foreground">
        {t("cashActuals.accounts.balance")}
        <input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} className="mt-0.5 block w-full rounded-md border bg-background px-2 py-1 text-sm text-foreground" />
      </label>
      <p className="col-span-2 text-[11px] text-muted-foreground">{a.balanceOn ? t("cashActuals.accounts.balanceOn", { date: shortDate(a.balanceOn) }) : t("cashActuals.accounts.balanceHint")}</p>
      <Button type="submit" size="sm" variant="outline" className="col-span-2" disabled={bad || save.isPending}>
        {t("cashActuals.accounts.save")}
      </Button>
    </form>
  );
}
