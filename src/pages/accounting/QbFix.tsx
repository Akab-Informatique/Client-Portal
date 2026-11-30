import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Hash, Loader2, RefreshCw, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useConfirm } from "@/components/ConfirmDialog";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";

/** A duplicate number in QuickBooks (a credit memo or an invoice typed there took it) */
export type QbSent = {
  code?: string;
  fault?: { code?: string; message?: string; detail?: string; element?: string }[] | null;
  customerId?: string | null;
  txnDate?: string;
  lines?: { description: string; amount: number; qty: number; unitPrice: number; itemId: string | null; itemName?: string | null; taxCodeId: string | null; taxCodeName?: string | null }[];
};

export const isDuplicateNumber = (error: string) => /duplicate|doublon|d[ée]j[àa] utilis|6140/i.test(error);

/**
 * The red "Erreur" of an invoice's QuickBooks column, as a button: the whole error, and what fixes it right there —
 * send it again, or (a portal invoice not in QuickBooks yet) take a new number when QuickBooks already has this one.
 */
export const isNoCustomer = (error: string) => /not_mapped|customer_ambiguous|name_taken/i.test(error);

export function QbErrorBadge({ invoice }: { invoice: { id: string; clientId?: string; number: string; source?: string; status: string; quickbooks?: { id: string | null; error: string | null; sent?: QbSent | null } | null } }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const error = invoice.quickbooks?.error ?? "";
  const sent = invoice.quickbooks?.sent;
  const manage = can("accounting.manage") && invoice.status !== "voided";
  const canRenumber = manage && !invoice.quickbooks?.id && invoice.source === "portal";
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? t(`crm.invoices.qb.errors.${e.code}`, { defaultValue: e.message || t("crm.invoices.qb.failed") }) : t("crm.invoices.qb.failed"));
  const refresh = () => void qc.invalidateQueries({ queryKey: ["crm"] });
  const send = useMutation({ mutationFn: () => api.post(`/crm/invoices/${invoice.id}/quickbooks`), onSuccess: () => toast.success(t("crm.invoices.qb.sent")), onError: fail, onSettled: refresh });
  const renumber = useMutation({
    mutationFn: () => api.post<{ from: string; number: string; quickbooks: { quickbooksId?: string } }>(`/crm/invoices/${invoice.id}/renumber`),
    onSuccess: (r) => (r.quickbooks?.quickbooksId ? toast.success(t("crm.invoices.qb.renumbered", { from: r.from, to: r.number })) : toast.warning(t("crm.invoices.qb.renumberedNotSent", { from: r.from, to: r.number }))),
    onError: fail,
    onSettled: refresh,
  });
  const missing = /not_mapped/i.test(error) && !!invoice.clientId;
  const ambiguous = /customer_ambiguous|name_taken/i.test(error);
  // tie to the same-name customer or make it, then send the invoice again
  const createCustomer = useMutation({
    mutationFn: async () => {
      await api.post(`/crm/clients/${invoice.clientId}/quickbooks/create`);
      return api.post(`/crm/invoices/${invoice.id}/quickbooks`);
    },
    onSuccess: () => toast.success(t("crm.invoices.qb.sent")),
    onError: fail,
    onSettled: refresh,
  });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="rounded border border-red-500/30 px-1.5 py-0.5 text-[10px] text-red-300 hover:bg-red-500/10" title={error}>
          {t("allInvoices.qbErrorShort")}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[80vh] w-80 space-y-2 overflow-y-auto text-xs sm:w-[34rem]">
        <p className="flex items-center gap-1.5 font-medium text-red-300">
          <AlertTriangle className="size-3.5" /> {t("qbFix.title", { number: invoice.number })}
        </p>
        <p className="whitespace-pre-wrap break-words rounded-lg border bg-background/40 p-2 font-mono text-[11px]">{error}</p>
        {!!sent?.fault?.length && (
          <div className="space-y-1">
            <p className="font-medium">{t("qbFix.faultTitle")}</p>
            {sent.fault.map((f, i) => (
              <p key={i} className="break-words rounded-lg border bg-background/40 p-2 font-mono text-[11px]">
                {[f.code && `#${f.code}`, f.message, f.detail, f.element && `(${f.element})`].filter(Boolean).join(" — ")}
              </p>
            ))}
          </div>
        )}
        {!!sent?.lines?.length && (
          <div className="space-y-1">
            <p className="font-medium">{t("qbFix.sentTitle")}</p>
            <p className="text-muted-foreground">{t("qbFix.sentMeta", { customer: sent.customerId ?? "—", date: sent.txnDate ?? "—" })}</p>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-[10px]">
                <thead className="text-muted-foreground">
                  <tr>
                    {(["desc", "amount", "qty", "unit", "item", "tax"] as const).map((c) => (
                      <th key={c} className="px-1.5 py-1 text-left font-medium">{t(`qbFix.cols.${c}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sent.lines.map((l, i) => (
                    <tr key={i} className="border-t">
                      <td className="max-w-[10rem] truncate px-1.5 py-1" title={l.description}>{l.description}</td>
                      <td className="px-1.5 py-1 tabular-nums">{l.amount}</td>
                      <td className="px-1.5 py-1 tabular-nums">{l.qty}</td>
                      <td className="px-1.5 py-1 tabular-nums">{l.unitPrice}</td>
                      <td className="px-1.5 py-1">{l.itemName ? `${l.itemName} (${l.itemId})` : l.itemId ?? "—"}</td>
                      <td className="px-1.5 py-1">{l.taxCodeName ? `${l.taxCodeName} (${l.taxCodeId})` : l.taxCodeId ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {isDuplicateNumber(error) && <p className="text-muted-foreground">{t("qbFix.duplicate")}</p>}
        {missing && <p className="text-muted-foreground">{t("qbFix.noCustomer")}</p>}
        {ambiguous && <p className="text-muted-foreground">{t("qbFix.ambiguous")}</p>}
        {manage && (
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            {missing && (
              <Button size="sm" className="h-7 bg-grad-gold text-xs font-semibold text-[#1a1204] hover:brightness-105" disabled={createCustomer.isPending} onClick={() => createCustomer.mutate()}>
                {createCustomer.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />} {t("qbFix.createCustomer")}
              </Button>
            )}
            {ambiguous && (
              <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                <a href={`/?admin=integrations&integration=quickbooks${invoice.clientId ? `&qbClient=${invoice.clientId}` : ""}`}>{t("qbFix.chooseCustomer")}</a>
              </Button>
            )}
            {canRenumber && (
              <Button
                size="sm"
                className="h-7 bg-grad-gold text-xs font-semibold text-[#1a1204] hover:brightness-105"
                disabled={renumber.isPending}
                onClick={() => void confirm({ title: t("crm.invoices.qb.renumberTitle", { number: invoice.number }), description: t("crm.invoices.qb.renumberText"), confirmLabel: t("crm.invoices.qb.renumber") }).then((ok) => ok && renumber.mutate())}
              >
                {renumber.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Hash className="size-3.5" />} {t("crm.invoices.qb.renumber")}
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} {t("crm.invoices.qb.resend")}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
