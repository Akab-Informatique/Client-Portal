import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CalendarPlus, CreditCard, Loader2 } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { shortDate } from "@/pages/tickets/shared";

type Line = { id: string; date: string; description: string; quantity: number; unitPriceCents: number; amountCents: number; amountRequired: boolean };
type Contract = { id: string; name: string; reason: "topup_bank" | "no_dates" | "already_billed" | "nothing_due" | null; billAheadThrough: string | null; autoApproved: boolean; autopay: boolean; lines: Line[]; totalCents: number };
type Preview = { month: string; through: string; contracts: Contract[] };
type Done = { month: string; lines: number; approved: number; skipped: number; from: string | null; to: string | null };

/** The 12 coming months, next one first */
function comingMonths(lang: string) {
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() + i + 1, 1);
    return { value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: new Intl.DateTimeFormat(lang === "en" ? "en-CA" : "fr-CA", { month: "long", year: "numeric" }).format(d) };
  });
}

/** Contract charges invoiced before their day (January in December). With no client given, one is picked in the window. */
export function BillAheadButton({ clientId, className }: { clientId?: string; className?: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const [open, setOpen] = useState(false);
  if (!can("accounting.manage")) return null;
  return (
    <>
      <Button type="button" size="sm" variant="outline" className={className} onClick={() => setOpen(true)}>
        <CalendarPlus className="size-3.5" /> {t("billAhead.button")}
      </Button>
      {open && <BillAheadDialog clientId={clientId} onClose={() => setOpen(false)} />}
    </>
  );
}

function BillAheadDialog({ clientId: fixed, onClose }: { clientId?: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const months = comingMonths(i18n.language);
  const [clientId, setClientId] = useState(fixed ?? "");
  const [month, setMonth] = useState(months[0].value);
  // what the person ticked or unticked; a contract paid by card starts unticked
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [approve, setApprove] = useState(true);
  const [done, setDone] = useState<Done | null>(null);
  const { data: clients = [] } = useQuery({ queryKey: ["billables", "quick-clients"], queryFn: () => api.get<{ id: string; name: string }[]>("/billables/quick-clients"), enabled: !fixed });
  const { data: pv, isFetching } = useQuery({ queryKey: ["billables", "ahead", clientId, month], queryFn: () => api.get<Preview>(`/billables/ahead?clientId=${clientId}&through=${month}`), enabled: Boolean(clientId) && !done });
  const ticked = (k: Contract) => !k.reason && (ticks[k.id] ?? !k.autopay);
  const picked = (pv?.contracts ?? []).filter(ticked);
  const total = picked.reduce((n, k) => n + k.totalCents, 0);
  const run = useMutation({
    mutationFn: () => api.post<Done>("/billables/ahead", { clientId, through: month, contractIds: picked.map((k) => k.id), approve }),
    onSuccess: (r) => {
      setDone(r);
      void qc.invalidateQueries({ queryKey: ["billables"] });
      void qc.invalidateQueries({ queryKey: ["crm"] });
    },
    onError: (e) => toast.error(e instanceof ApiError && ["invalid_month", "contract_invalid", "topup_bank", "nothing_due"].includes(e.code) ? t(`billAhead.error.${e.code}`) : t("common.error")),
  });
  // the period of the lines in Éléments à facturer: one month, or from the first line to the last
  const period = done?.from && done.to ? (done.from.slice(0, 7) === done.to.slice(0, 7) ? `period=month&from=${done.from.slice(0, 7)}-01` : `period=custom&from=${done.from}&to=${done.to}`) : "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarPlus className="size-5 text-primary" /> {t("billAhead.title")}
          </DialogTitle>
          <DialogDescription>{t("billAhead.text")}</DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-3 text-sm">
            <p className="text-emerald-300">{t("billAhead.done", { count: done.lines, approved: done.approved })}</p>
            {done.skipped > 0 && <p className="text-amber-300">{t("billAhead.skipped", { count: done.skipped })}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("billAhead.close")}
              </Button>
              {done.approved < done.lines && (
                <Button asChild variant="outline">
                  <Link to="/accounting/approvals?tab=contract" onClick={onClose}>
                    {t("billAhead.goApprove")}
                  </Link>
                </Button>
              )}
              {done.approved > 0 && (
                <Button asChild className="bg-grad-gold font-semibold text-[#1a1204]">
                  <Link to={`/accounting/invoices?tab=items&${period}`} onClick={onClose}>
                    {t("billAhead.goInvoice")}
                  </Link>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-3">
              {!fixed && (
                <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-muted-foreground">
                  {t("billAhead.client")}
                  <select value={clientId} onChange={(e) => { setClientId(e.target.value); setTicks({}); }} className="h-9 rounded-md border bg-background px-2 text-sm text-foreground">
                    <option value="">{t("billAhead.pickClient")}</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("billAhead.through")}
                <select value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm capitalize text-foreground">
                  {months.map((x) => (
                    <option key={x.value} value={x.value}>
                      {x.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {isFetching && !pv && <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />}
            {pv && pv.contracts.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">{t("billAhead.none")}</p>}
            {pv && pv.contracts.length > 0 && (
              <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border">
                {pv.contracts.map((k) => (
                  <li key={k.id} className={cn("px-3 py-2", k.reason && "opacity-60")}>
                    <label className="flex cursor-pointer items-center gap-3 text-sm">
                      <Checkbox disabled={Boolean(k.reason)} checked={ticked(k)} onCheckedChange={(v) => setTicks((s) => ({ ...s, [k.id]: Boolean(v) }))} />
                      <span className="min-w-0 flex-1 truncate font-medium">{k.name}</span>
                      {!k.reason && k.autoApproved && <span className="rounded-md border border-sky-500/40 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">{t("billAhead.autoApproved")}</span>}
                      {!k.reason && <span className="font-mono text-sm">{money(k.totalCents, i18n.language)}</span>}
                    </label>
                    {k.reason && <p className="pl-7 text-xs text-muted-foreground">{t(`billAhead.reason.${k.reason}`)}</p>}
                    {!k.reason && k.autopay && (
                      <p className="mt-1 flex items-start gap-1.5 rounded-md border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-xs text-amber-200">
                        <CreditCard className="mt-0.5 size-3.5 shrink-0" /> {t(k.autoApproved ? "billAhead.cardAuto" : "billAhead.cardWarning")}
                      </p>
                    )}
                    {k.lines.length > 0 && (
                      <ul className="mt-1 space-y-0.5 pl-7 text-xs text-muted-foreground">
                        {k.lines.map((l) => (
                          <li key={l.id} className="flex gap-3">
                            <span className="w-20 shrink-0 font-mono">{shortDate(l.date)}</span>
                            <span className="min-w-0 flex-1">{l.description}</span>
                            <span className="shrink-0 font-mono">
                              {l.quantity} × {money(l.unitPriceCents, i18n.language)}
                            </span>
                            <span className={cn("w-24 shrink-0 text-right font-mono", l.amountRequired && "text-red-400")}>{l.amountRequired ? t("billAhead.toType") : money(l.amountCents, i18n.language)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-between text-sm font-semibold">
              <span>{t("billAhead.total")}</span>
              <span className="font-mono">{money(total, i18n.language)}</span>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Switch checked={approve} onCheckedChange={setApprove} />
              <span>
                {t("billAhead.approve")}
                <span className="block text-xs text-muted-foreground">{t("billAhead.approveHint")}</span>
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button type="button" disabled={!picked.length || run.isPending || isFetching} onClick={() => run.mutate()} className="bg-grad-gold font-semibold text-[#1a1204]">
                {run.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("billAhead.confirm")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A contract billed ahead: says up to when, with the way to stop */
export function BilledAheadNotice({ clientId, contractId, through, onDone }: { clientId: string; contractId: string; through: string; onDone: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const cancel = useMutation({
    mutationFn: () => api.post<{ removed: number }>("/billables/ahead/cancel", { clientId, contractId }),
    onSuccess: (r) => {
      toast.success(t("billAhead.cancelled", { count: r.removed }));
      void qc.invalidateQueries({ queryKey: ["billables"] });
      onDone();
    },
    onError: () => toast.error(t("common.error")),
  });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/[0.07] px-3 py-1.5 text-xs text-sky-300">
      <CalendarPlus className="size-3.5" />
      <span className="flex-1">{t("billAhead.badge", { date: shortDate(through) })}</span>
      {can("accounting.manage") && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={cancel.isPending}
          onClick={() => void confirm({ title: t("billAhead.cancelTitle"), description: t("billAhead.cancelText"), confirmLabel: t("billAhead.cancelConfirm"), destructive: true }).then((ok) => ok && cancel.mutate())}
        >
          {t("billAhead.cancel")}
        </Button>
      )}
    </div>
  );
}
