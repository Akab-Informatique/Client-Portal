import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Landmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import type { ProjDetail } from "./shared";

const money = (cents: number) => new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" }).format(cents / 100);

/** "Paid / partially paid (X left) / unpaid / overdue" of the invoice a project line landed on */
export function paidLabel(t: (k: string, o?: Record<string, unknown>) => string, b: { paid?: string; balanceCents?: number } | undefined): string | null {
  if (!b?.paid) return null;
  if (b.paid === "partial" && b.balanceCents != null) return t("projMgmt.paid.partialLeft", { amount: money(b.balanceCents) });
  return t(`projMgmt.paid.${b.paid}`);
}

/** Strip of an opened project that has an hours bank: the whole-bank invoicing button, or where the billed bank stands */
export function BankBillStrip({ project }: { project: ProjDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const can = useCan();
  const bk = project.billing.bankable;
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState(bk ? String(bk.hours) : "");
  const send = useMutation({
    mutationFn: (h: number) => api.post(`/proj/${project.id}/bill-bank`, { hours: h }),
    onSuccess: () => {
      setOpen(false);
      toast.success(t("projMgmt.bankBtn.done"));
      void qc.invalidateQueries({ queryKey: ["proj"] });
      void qc.invalidateQueries({ queryKey: ["billables"] });
    },
    onError: (e) => {
      const key = e instanceof ApiError ? `projMgmt.bankBtn.errors.${e.code}` : "";
      toast.error(key && t(key) !== key ? t(key) : t("projWork.error"));
    },
  });
  if (!bk && !project.billing.bank) return null;
  const billed = Boolean(project.billing.bank) || bk?.billed;
  const h = Number(hours.replace(",", "."));
  const paid = paidLabel(t, project.billing);
  const rate = bk?.rateCents ?? 0;
  const canBill = can("proj.edit") && can("accounting.manage");
  if (!billed && !canBill) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-violet-500/5 px-5 py-2 text-sm">
      <Landmark className="size-4 text-violet-300" aria-hidden />
      {billed ? (
        <span>
          {project.billing.bank?.amountCents != null ? t("projMgmt.bankBilledDetail", { hours: project.billing.bank.hours.toLocaleString("fr-CA"), amount: money(project.billing.bank.amountCents) }) : t("projMgmt.bankBilled")}
          {" · "}
          {t(`projMgmt.bill.${project.billing.status}Badge`)}
          {project.billing.invoiceNumber ? ` n° ${project.billing.invoiceNumber}` : ""}
          {paid ? ` · ${paid}` : ""}
        </span>
      ) : (
        <>
          <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
            {t("projMgmt.bankBtn.button")}
          </Button>
          {open && (
            <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
              <DialogContent className="max-w-md">
                <DialogHeader>
                  <DialogTitle>{t("projMgmt.bankBtn.title")}</DialogTitle>
                  <DialogDescription>{t("projMgmt.bankBtn.text")}</DialogDescription>
                </DialogHeader>
                <label className="block space-y-1 text-left">
                  <span className="text-sm font-medium">{t("projMgmt.bankBtn.hours")}</span>
                  <Input type="number" inputMode="decimal" min={0} step={0.25} value={hours} onChange={(e) => setHours(e.target.value)} />
                  {h > 0 && rate > 0 && <span className="block text-xs text-muted-foreground">{t("projMgmt.bankBtn.total", { hours: h.toLocaleString("fr-CA"), rate: money(rate), amount: money(Math.round(h * rate)) })}</span>}
                </label>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setOpen(false)}>
                    {t("common.cancel")}
                  </Button>
                  <Button disabled={send.isPending || !(h > 0)} onClick={() => send.mutate(h)}>
                    {t("projMgmt.bankBtn.confirm")}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          )}
        </>
      )}
    </div>
  );
}
