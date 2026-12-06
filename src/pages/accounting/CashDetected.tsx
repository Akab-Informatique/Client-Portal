import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, EyeOff, Loader2, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { longDateTime, shortDate } from "@/pages/tickets/shared";

type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
export type Detection = {
  id: string;
  vendorName: string;
  cadence: Cadence;
  amountCents: number;
  day: number | null;
  month: number | null;
  lastDate: string;
  occurrences: number;
  status: "pending" | "confirmed" | "ignored";
  source?: "quickbooks" | "statements";
  accountLabel?: string | null;
  looksPayroll?: boolean;
  variable?: boolean;
  personal?: boolean;
};
type Freq = "weekly" | "monthly" | "quarterly" | "yearly";
export const DETECTIONS_KEY = ["cash-flow", "detections"];

const errMsg = (t: TFunction, e: unknown) => t(`cashFlow.errors.${e instanceof ApiError ? e.message : "other"}`, { defaultValue: t("cashFlow.errors.other") });

/** Suivi du cash flow › Détectés: the recurring spending found in QuickBooks' history, to confirm or ignore. */
export function CashDetected({ connected }: { connected: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const manage = useCan()("accounting.manage");
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState<Detection | null>(null);
  const q = useQuery({ queryKey: DETECTIONS_KEY, queryFn: () => api.get<{ detectedAt: string | null; detections: Detection[] }>("/cash-flow/detections?auto=1") });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["cash-flow"] });
    void qc.invalidateQueries({ queryKey: ["vendor-bills", "recurring"] });
  };
  const refresh = useMutation({
    mutationFn: () => api.post<{ added: number; removed: number }>("/cash-flow/detections/refresh"),
    onSuccess: (r) => {
      toast.success(t("cashFlow.detected.done", r));
      done();
    },
    onError: (e) => toast.error(errMsg(t, e)),
  });
  const act = useMutation({
    mutationFn: (p: { id: string; what: "ignore" | "restore" }) => api.post(`/cash-flow/detections/${p.id}/${p.what}`),
    onSuccess: (_r, p) => {
      if (p.what === "ignore") toast.success(t("cashFlow.detected.ignoredToast"));
      done();
    },
    onError: (e) => toast.error(errMsg(t, e)),
  });

  const rows = q.data?.detections ?? [];
  const groups = (["pending", "confirmed", "ignored"] as const).map((s) => ({ s, list: rows.filter((r) => r.status === s) }));
  const dayText = (r: Detection) =>
    r.cadence === "weekly" || r.cadence === "biweekly"
      ? t("cashFlow.detected.usualWeekday", { day: t(`vendorBills.recurring.weekdays.${r.day ?? 5}`) })
      : r.cadence === "yearly" && r.month
        ? t("vendorBills.recurring.everyYear", { day: r.day ?? 1, month: t(`vendorBills.recurring.months.${r.month}`) })
        : t("cashFlow.detected.usualDay", { day: r.day ?? 1 });

  return (
    <section className="space-y-4">
      <div className="glass flex flex-wrap items-start justify-between gap-3 rounded-2xl border p-4">
        <div className="max-w-3xl">
          <h2 className="text-lg font-semibold">{t("cashFlow.detected.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("cashFlow.detected.subtitle")}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {manage && (
            <Button size="sm" variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
              {refresh.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />} {t("cashFlow.detected.refresh")}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{q.data?.detectedAt ? t("cashFlow.detected.last", { when: longDateTime(q.data.detectedAt) }) : t("cashFlow.detected.never")}</p>
        </div>
      </div>

      {!connected && !rows.some((r) => r.source === "statements") && <p className="glass rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">{t("cashFlow.detected.notConnected")}</p>}
      {q.isLoading && <Skeleton className="h-40 rounded-2xl" />}

      {groups.map(({ s, list }) => (
        <div key={s} className="glass overflow-hidden rounded-2xl border">
          <h3 className="border-b px-4 py-2.5 text-sm font-semibold">{t(`cashFlow.detected.${s}`, { count: list.length })}</h3>
          {list.length === 0 ? (
            s === "pending" ? <p className="p-4 text-sm text-muted-foreground">{t("cashFlow.detected.none")}</p> : null
          ) : (
            <ul className="divide-y">
              {list.map((r) => (
                <li key={r.id} className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm", s !== "pending" && "opacity-70")}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{r.vendorName}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(`cashFlow.detected.cadence.${r.cadence}`)}, {dayText(r)}
                    </p>
                    <p className="text-xs text-muted-foreground">{t("cashFlow.detected.seen", { count: r.occurrences, date: shortDate(r.lastDate) })}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="rounded border px-1">{t(r.source === "statements" ? "cashFlow.detected.sourceStatements" : "cashFlow.detected.sourceQuickbooks")}</span>
                      {r.accountLabel && <span>{t("cashFlow.detected.paidFrom", { account: r.accountLabel })}</span>}
                      {r.personal && <span className="rounded border border-dashed border-sky-400/60 px-1 text-sky-300">{t("cashFlow.detected.personal")}</span>}
                      {r.variable && <span className="rounded border border-dashed px-1">{t("cashFlow.detected.variable")}</span>}
                      {r.looksPayroll && <span className="rounded border border-dashed border-amber-400/60 px-1 text-amber-300">{t("cashFlow.detected.payrollNote")}</span>}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">{t("cashFlow.detected.usual")}</p>
                    <p className="font-semibold tabular-nums">{money(r.amountCents, lang)}</p>
                  </div>
                  {manage && (
                    <div className="flex gap-2">
                      {s === "pending" && (
                        <>
                          <Button size="sm" onClick={() => setConfirming(r)}>
                            <Check className="size-3.5" /> {t("cashFlow.detected.confirm")}
                          </Button>
                          <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: r.id, what: "ignore" })}>
                            <EyeOff className="size-3.5" /> {t("cashFlow.detected.ignore")}
                          </Button>
                        </>
                      )}
                      {s === "ignored" && (
                        <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ id: r.id, what: "restore" })}>
                          <RotateCcw className="size-3.5" /> {t("cashFlow.detected.restore")}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {confirming && <ConfirmDialog d={confirming} onClose={() => setConfirming(null)} onDone={done} />}
    </section>
  );
}

function ConfirmDialog({ d, onClose, onDone }: { d: Detection; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  // a fortnightly payment is counted every week for half the amount; the rest keeps its cadence
  const start: Freq = d.cadence === "biweekly" ? "weekly" : (d.cadence as Freq);
  const [f, setF] = useState({
    name: d.vendorName,
    amount: String((d.cadence === "biweekly" ? Math.round(d.amountCents / 2) : d.amountCents) / 100),
    frequency: start,
    day: String(d.day ?? 1),
    weekday: String(d.day ?? 5),
    month: String(d.month ?? Number(d.lastDate.slice(5, 7))),
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const save = useMutation({
    mutationFn: () => {
      const cents = Math.round(Number(f.amount.replace(/[\s$]/g, "").replace(",", ".")) * 100);
      return api.post(`/cash-flow/detections/${d.id}/confirm`, {
        name: f.name.trim(),
        amountCents: Number.isFinite(cents) ? cents : 0,
        frequency: f.frequency,
        dayOfMonth: f.frequency === "weekly" ? null : Number(f.day) || 1,
        weekday: f.frequency === "weekly" ? Number(f.weekday) : null,
        month: f.frequency === "yearly" || f.frequency === "quarterly" ? Number(f.month) : null,
      });
    },
    onSuccess: () => {
      toast.success(t("cashFlow.detected.confirmedToast"));
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errMsg(t, e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("cashFlow.detected.confirmTitle", { name: d.vendorName })}</DialogTitle>
          <DialogDescription>{t("cashFlow.detected.confirmText")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (f.name.trim()) save.mutate();
          }}
        >
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="cd-name">{t("cashFlow.detected.name")}</Label>
            <Input id="cd-name" value={f.name} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cd-amount">{t("cashFlow.detected.amount")}</Label>
            <Input id="cd-amount" inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label>{t("cashFlow.detected.frequency")}</Label>
            <Select value={f.frequency} onValueChange={(v) => set({ frequency: v as Freq })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["weekly", "monthly", "quarterly", "yearly"] as const).map((x) => (
                  <SelectItem key={x} value={x}>
                    {t(`cashFlow.detected.cadence.${x}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {f.frequency === "weekly" ? (
            <div className="space-y-1">
              <Label>{t("cashFlow.detected.weekday")}</Label>
              <Select value={f.weekday} onValueChange={(v) => set({ weekday: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t(`vendorBills.recurring.weekdays.${n}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <>
              {(f.frequency === "yearly" || f.frequency === "quarterly") && (
                <div className="space-y-1">
                  <Label>{f.frequency === "quarterly" ? t("cashFlow.quarterMonth") : t("cashFlow.detected.month")}</Label>
                  <Select value={f.month} onValueChange={(v) => set({ month: v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {t(`vendorBills.recurring.months.${n}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="cd-day">{t("cashFlow.detected.dayOfMonth")}</Label>
                <Input id="cd-day" inputMode="numeric" value={f.day} onChange={(e) => set({ day: e.target.value.replace(/\D/g, "").slice(0, 2) })} />
              </div>
            </>
          )}
          {d.cadence === "biweekly" && <p className="text-xs text-muted-foreground sm:col-span-2">{t("cashFlow.detected.biweeklyNote")}</p>}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cashFlow.detected.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending || !f.name.trim()}>
              {save.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("cashFlow.detected.confirm")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
