import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Check, Loader2, PiggyBank, Thermometer, TreePalm } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

type HrFileData = {
  userId: string;
  hourlyWageCents: number | null;
  overtimeAfterHours: number;
  bankCents: number | null;
  bankHours: number;
  bankAllFrom: string | null;
  vacationCents: number;
  vacationHours: number | null;
  sickHours: number;
  negative: ("bank" | "vacation" | "sick")[];
  canEdit: boolean;
  /** pop-up warning of ITDR security alerts (default on) */
  alertPopup?: boolean;
};
type LedgerRow = { id: string; account: "bank" | "vacation" | "sick"; kind: string; cents: number | null; hours: number | null; weekStart: string | null; note: string | null; by: string | null; at: string };
type BankWeeks = { weeks: { weekStart: string; bankedHours: number; addedHours: number; paidHours: number; balanceHours: number }[]; omitted: number };
type Account = "bank" | "vacation" | "sick";

/** A day as YYYY-MM-DD, and the Monday of its week */
const iso = (d: Date) => d.toISOString().slice(0, 10);
const mondayOf = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return iso(d);
};
const thisMonday = () => mondayOf(new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" }));

const KEY = (id: string) => ["hr", id];

/**
 * The RH tab of an employee: hourly wage, the hours bank (in hours, with its value when there is a wage), the vacation
 * bank (in dollars) and the sick days (in hours). HR (hr.manage) changes everything here, each change by hand confirmed with a tick.
 * Entries on the timesheet move the accounts by themselves (banked hours add, bank payouts, vacation and sick entries take off).
 */
export function HrFile({ userId }: { userId: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const loc = i18n.language === "en" ? "en-CA" : "fr-CA";
  const { data, isLoading } = useQuery({ queryKey: KEY(userId), queryFn: () => api.get<HrFileData>(`/hr/${userId}`) });
  const { data: ledger } = useQuery({ queryKey: [...KEY(userId), "ledger"], queryFn: () => api.get<LedgerRow[]>(`/hr/${userId}/ledger`) });
  const { data: account } = useQuery({ queryKey: [...KEY(userId), "bank-weeks"], queryFn: () => api.get<BankWeeks>(`/hr/${userId}/bank-weeks`) });
  const day = (d: string) => new Intl.DateTimeFormat(loc, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const money = (cents: number) => new Intl.NumberFormat(loc, { style: "currency", currency: "CAD" }).format(cents / 100);
  const h = (n: number) => n.toLocaleString(loc, { maximumFractionDigits: 2 });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: KEY(userId) });
    void qc.invalidateQueries({ queryKey: ["hr", "people"] });
  };
  const fail = (e: unknown) => toast.error(e instanceof ApiError && e.code === "hr_wage_missing" ? t("hr.wageMissing") : t("common.error"));

  const [wage, setWage] = useState<string | null>(null);
  const [overtime, setOvertime] = useState<string | null>(null);
  const saveProfile = useMutation({
    mutationFn: () =>
      api.put(`/hr/${userId}/profile`, {
        ...(wage !== null ? { hourlyWage: wage.trim() === "" ? null : Number(wage.replace(",", ".")) } : {}),
        ...(overtime !== null ? { overtimeAfterHours: Number(overtime.replace(",", ".")) } : {}),
      }),
    onSuccess: () => {
      toast.success(t("common.saved"));
      setWage(null);
      setOvertime(null);
      refresh();
    },
    onError: fail,
  });

  const popupSwitch = useMutation({
    mutationFn: (alertPopup: boolean) => api.put(`/hr/${userId}/profile`, { alertPopup }),
    onSuccess: () => {
      toast.success(t("common.saved"));
      refresh();
    },
    onError: fail,
  });

  const [adj, setAdj] = useState({ account: "bank" as Account, value: "", note: "", confirm: false, unit: "amount" as "amount" | "hours" });
  const adjust = useMutation({
    mutationFn: () => {
      const n = Number(adj.value.replace(",", "."));
      return api.post(`/hr/${userId}/adjust`, { account: adj.account, ...(adj.account === "sick" || adj.unit === "hours" ? { hours: n } : { amount: n }), note: adj.note, confirm: true });
    },
    onSuccess: () => {
      toast.success(t("hr.adjusted"));
      setAdj({ ...adj, value: "", note: "", confirm: false });
      refresh();
    },
    onError: fail,
  });

  // "banks all their hours": kept as a draft until saved, since turning it on also banks the days already entered
  const [bankAll, setBankAll] = useState<{ on: boolean; from: string } | null>(null);
  const saveBankAll = useMutation({
    mutationFn: (bankAllFrom: string | null) => api.put(`/hr/${userId}/profile`, { bankAllFrom }),
    onSuccess: () => {
      toast.success(t("common.saved"));
      setBankAll(null);
      refresh();
    },
    onError: fail,
  });

  const [add, setAdd] = useState(() => ({ hours: "", week: thisMonday(), note: "", confirm: false }));
  const addHours = useMutation({
    mutationFn: () => api.post(`/hr/${userId}/adjust`, { account: "bank", hours: Number(add.hours.replace(",", ".")), weekStart: add.week, note: add.note, confirm: true }),
    onSuccess: () => {
      toast.success(t("hr.adjusted"));
      setAdd({ ...add, hours: "", note: "", confirm: false });
      refresh();
    },
    onError: fail,
  });

  if (isLoading || !data) return <Loader2 className="mx-auto my-6 size-5 animate-spin text-muted-foreground" />;
  const wageShown = wage ?? (data.hourlyWageCents != null ? String(data.hourlyWageCents / 100) : "");
  const overtimeShown = overtime ?? String(data.overtimeAfterHours);
  const dirty = wage !== null || overtime !== null;
  const nv = Number(adj.value.replace(",", "."));
  const adjOk = Number.isFinite(nv) && nv !== 0 && adj.confirm;
  const addN = Number(add.hours.replace(",", "."));
  const addOk = Number.isFinite(addN) && addN !== 0 && Boolean(add.week) && add.confirm;
  const allOn = bankAll?.on ?? Boolean(data.bankAllFrom);
  const allFrom = bankAll?.from ?? data.bankAllFrom ?? thisMonday();
  const allDirty = bankAll !== null && (allOn ? allFrom !== data.bankAllFrom && Boolean(allFrom) : data.bankAllFrom !== null);
  // the bank in dollars when there is a value, else in hours (never 0 $ for hours that have no value yet)
  const bankInMoney = data.bankCents != null && (data.hourlyWageCents != null || data.bankCents !== 0);
  const bankBad = data.negative.includes("bank");

  const Balance = ({ icon: Icon, label, value, sub, bad, tone }: { icon: typeof PiggyBank; label: string; value: string; sub?: string; bad: boolean; tone: string }) => (
    <div className={cn("rounded-xl border p-3", bad ? "border-destructive/50 bg-destructive/10" : "bg-card/40")}>
      <p className={cn("flex items-center gap-1.5 text-xs font-medium", tone)}>
        <Icon className="size-3.5" /> {label}
      </p>
      <p className={cn("mt-1 font-mono text-lg font-semibold", bad && "text-destructive")}>{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );

  return (
    <div className="min-w-0 space-y-5">
      {data.negative.length > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {t("hr.negative", { accounts: data.negative.map((a) => t(`hr.account.${a}`)).join(", ") })}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Balance icon={PiggyBank} tone="text-sky-300" label={t("hr.account.bank")} value={bankInMoney ? money(data.bankCents!) : `${h(data.bankHours)} h`} sub={bankInMoney ? (data.hourlyWageCents != null ? t("hr.hoursAtWage", { hours: h(data.bankHours) }) : undefined) : t("hr.noWageHours")} bad={bankBad} />
        <Balance icon={TreePalm} tone="text-emerald-300" label={t("hr.account.vacation")} value={money(data.vacationCents)} sub={data.vacationHours != null ? t("hr.hoursAtWage", { hours: h(data.vacationHours) }) : undefined} bad={data.vacationCents < 0} />
        <Balance icon={Thermometer} tone="text-rose-300" label={t("hr.account.sick")} value={`${h(data.sickHours)} h`} bad={data.sickHours < 0} />
      </div>

      <section className="space-y-2 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">{t("hr.pay")}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground">{t("hr.wage")}</span>
            <Input value={wageShown} inputMode="decimal" disabled={!data.canEdit} onChange={(e) => setWage(e.target.value)} className="font-mono" placeholder="0,00" />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground">{t("hr.overtimeAfter")}</span>
            <Input value={overtimeShown} inputMode="decimal" disabled={!data.canEdit} onChange={(e) => setOvertime(e.target.value)} className="font-mono" />
          </label>
        </div>
        <p className="text-[11px] text-muted-foreground">{t("hr.payHint")}</p>
        {data.canEdit && (
          <div className="flex justify-end">
            <Button size="sm" disabled={!dirty || saveProfile.isPending} onClick={() => saveProfile.mutate()}>
              {saveProfile.isPending && <Loader2 className="size-4 animate-spin" />} {t("common.save")}
            </Button>
          </div>
        )}
      </section>

      {data.canEdit && (
        <section className="space-y-3 rounded-xl border p-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p id={`bankall-${userId}`} className="text-sm font-semibold">{t("hr.bankAll.label")}</p>
              <p className="text-[11px] text-muted-foreground">{t("hr.bankAll.help")}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allOn}
              aria-labelledby={`bankall-${userId}`}
              disabled={saveBankAll.isPending}
              onClick={() => setBankAll({ on: !allOn, from: allFrom })}
              className={cn("relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50", allOn ? "border-emerald-500/60 bg-emerald-500/70" : "bg-muted")}
            >
              <span className={cn("absolute top-0.5 size-[18px] rounded-full bg-white shadow transition-all", allOn ? "left-[1.4rem]" : "left-0.5")} />
            </button>
          </div>
          {allOn && (
            <label className="block max-w-56 space-y-1 text-xs">
              <span className="text-muted-foreground">{t("hr.bankAll.from")}</span>
              <Input type="date" value={allFrom} onChange={(e) => setBankAll({ on: true, from: e.target.value })} />
            </label>
          )}
          {allDirty && (
            <div className="flex justify-end">
              <Button size="sm" disabled={saveBankAll.isPending} onClick={() => saveBankAll.mutate(allOn ? allFrom : null)}>
                {saveBankAll.isPending && <Loader2 className="size-4 animate-spin" />} {t("common.save")}
              </Button>
            </div>
          )}
        </section>
      )}

      {data.canEdit && (
        <section className="space-y-3 rounded-xl border p-3">
          <div>
            <h3 className="text-sm font-semibold">{t("hr.add.title")}</h3>
            <p className="text-[11px] text-muted-foreground">{t("hr.add.help")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("hr.valueHours")}</span>
              <Input value={add.hours} inputMode="decimal" onChange={(e) => setAdd({ ...add, hours: e.target.value })} className="font-mono" placeholder="+ / −" />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("hr.add.week")}</span>
              <Input type="date" value={add.week} onChange={(e) => setAdd({ ...add, week: e.target.value ? mondayOf(e.target.value) : "" })} />
              {add.week && <span className="block text-[11px] text-muted-foreground">{t("hr.add.weekOf", { date: day(add.week) })}</span>}
            </label>
          </div>
          <Input value={add.note} maxLength={300} onChange={(e) => setAdd({ ...add, note: e.target.value })} placeholder={t("hr.note")} />
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={add.confirm} onChange={(e) => setAdd({ ...add, confirm: e.target.checked })} className="mt-0.5" />
            <span>{t("hr.confirm")}</span>
          </label>
          <div className="flex justify-end">
            <Button size="sm" disabled={!addOk || addHours.isPending} onClick={() => addHours.mutate()}>
              {addHours.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} {t("hr.add.button")}
            </Button>
          </div>
        </section>
      )}

      <section className="space-y-2">
        <div>
          <h3 className="text-sm font-semibold">{t("hr.weeks.title")}</h3>
          <p className={cn("mt-1 font-mono text-3xl font-semibold", bankBad && "text-destructive")}>{h(data.bankHours)} h</p>
          <p className="text-[11px] text-muted-foreground">
            {t("hr.weeks.total")}
            {data.hourlyWageCents != null && data.bankCents != null ? ` ${t("hr.weeks.value", { value: money(data.bankCents) })}` : ""}
          </p>
        </div>
        {!account?.weeks.length ? (
          <p className="text-xs text-muted-foreground">{t("hr.noHistory")}</p>
        ) : (
          <div className="max-h-80 overflow-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-[11px] text-muted-foreground">
                  <th className="px-3 py-1.5 font-medium">{t("hr.weeks.week")}</th>
                  <th className="px-2 py-1.5 text-right font-medium">{t("hr.weeks.banked")}</th>
                  <th className="px-2 py-1.5 text-right font-medium">{t("hr.weeks.added")}</th>
                  <th className="px-2 py-1.5 text-right font-medium">{t("hr.weeks.paid")}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t("hr.weeks.balance")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {account.weeks.map((w) => (
                  <tr key={w.weekStart}>
                    <td className="px-3 py-1.5 text-xs">{day(w.weekStart)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{w.bankedHours ? h(w.bankedHours) : ""}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{w.addedHours ? h(w.addedHours) : ""}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{w.paidHours ? h(w.paidHours) : ""}</td>
                    <td className={cn("px-3 py-1.5 text-right font-mono font-semibold", w.balanceHours < 0 && "text-destructive")}>{h(w.balanceHours)} h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {Boolean(account?.omitted) && <p className="text-[11px] text-muted-foreground">{t("hr.weeks.omitted", { count: account!.omitted })}</p>}
      </section>

      {data.canEdit && (
        <section className="flex items-start justify-between gap-4 rounded-xl border p-3">
          <div className="min-w-0">
            <p id={`alertpopup-${userId}`} className="text-sm font-semibold">{t("itdrAlert.hr.popup")}</p>
            <p className="text-[11px] text-muted-foreground">{t("itdrAlert.hr.popupHelp")}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={data.alertPopup !== false}
            aria-labelledby={`alertpopup-${userId}`}
            disabled={popupSwitch.isPending}
            onClick={() => popupSwitch.mutate(data.alertPopup === false)}
            className={cn("relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50", data.alertPopup !== false ? "border-emerald-500/60 bg-emerald-500/70" : "bg-muted")}
          >
            <span className={cn("absolute top-0.5 size-[18px] rounded-full bg-white shadow transition-all", data.alertPopup !== false ? "left-[1.4rem]" : "left-0.5")} />
          </button>
        </section>
      )}

      {data.canEdit && (
        <section className="space-y-3 rounded-xl border p-3">
          <h3 className="text-sm font-semibold">{t("hr.adjust")}</h3>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr]">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{t("hr.account.label")}</span>
              <select value={adj.account} onChange={(e) => setAdj({ ...adj, account: e.target.value as Account })} className="h-9 w-full rounded-md border bg-transparent px-2 text-sm">
                {(["bank", "vacation", "sick"] as const).map((a) => (
                  <option key={a} value={a}>
                    {t(`hr.account.${a}`)}
                  </option>
                ))}
              </select>
            </label>
            {adj.account !== "sick" && (
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("hr.unit")}</span>
                <select value={adj.unit} onChange={(e) => setAdj({ ...adj, unit: e.target.value as "amount" | "hours" })} className="h-9 w-full rounded-md border bg-transparent px-2 text-sm">
                  <option value="amount">$</option>
                  <option value="hours">{t("hr.hoursAtWageUnit")}</option>
                </select>
              </label>
            )}
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">{adj.account === "sick" || adj.unit === "hours" ? t("hr.valueHours") : t("hr.valueAmount")}</span>
              <Input value={adj.value} inputMode="decimal" onChange={(e) => setAdj({ ...adj, value: e.target.value })} className="font-mono" placeholder="+ / −" />
            </label>
          </div>
          <Input value={adj.note} maxLength={300} onChange={(e) => setAdj({ ...adj, note: e.target.value })} placeholder={t("hr.note")} />
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={adj.confirm} onChange={(e) => setAdj({ ...adj, confirm: e.target.checked })} className="mt-0.5" />
            <span>{t("hr.confirm")}</span>
          </label>
          <div className="flex justify-end">
            <Button size="sm" disabled={!adjOk || adjust.isPending} onClick={() => adjust.mutate()}>
              {adjust.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} {t("hr.apply")}
            </Button>
          </div>
        </section>
      )}

      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold">{t("hr.history")}</h3>
        {!ledger?.length ? (
          <p className="text-xs text-muted-foreground">{t("hr.noHistory")}</p>
        ) : (
          <ul className="divide-y divide-border/50 rounded-xl border text-sm">
            {ledger.slice(0, 60).map((r) => {
              const value = r.cents != null ? money(r.cents) : `${h(r.hours ?? 0)} h`;
              const negative = (r.cents ?? r.hours ?? 0) < 0;
              return (
                <li key={r.id} className="flex items-center gap-3 px-3 py-1.5">
                  <span className="w-20 shrink-0 text-[11px] text-muted-foreground">{new Intl.DateTimeFormat(loc, { day: "numeric", month: "short", year: "numeric" }).format(new Date(r.at))}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {t(`hr.account.${r.account}`)} · {t(`hr.kind.${r.kind}`)}
                    {r.kind === "manual" && r.weekStart ? <span className="text-muted-foreground"> · {t("hr.add.weekOf", { date: day(r.weekStart) })}</span> : null}
                    {r.note ? <span className="text-muted-foreground"> — {r.note}</span> : null}
                    {r.by ? <span className="text-muted-foreground"> ({r.by})</span> : null}
                  </span>
                  <span className={cn("shrink-0 font-mono", negative ? "text-destructive" : "text-emerald-300")}>{`${negative ? "" : "+"}${value}`}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
