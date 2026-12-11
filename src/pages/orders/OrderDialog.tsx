import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Ban, HandHelping, Loader2, PackageCheck, Pencil, Plus, Printer, Send, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useTicketWorkspace } from "@/pages/tickets/workspace";
import { LineDialog, type LineDraft } from "./NewOrderDialog";
import { OrderLabelsDialog } from "./OrderLabels";
import { dollars, orderError, useOrder, useOrdersRefresh, type OrderDetail, type OrderLine, type OrderStatus } from "./shared";

export const STATUS_TONE: Record<OrderStatus, string> = {
  draft: "border-muted-foreground/40 text-muted-foreground",
  ordered: "border-sky-400/50 text-sky-300",
  partial: "border-orange-400/60 text-orange-300",
  received: "border-emerald-400/50 text-emerald-300",
  canceled: "border-red-400/40 text-red-300 line-through",
};
export function StatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn("shrink-0", STATUS_TONE[status])}>
      {t(`orders.status.${status}`)}
    </Badge>
  );
}

function ReceiveDialog({ order, line, onClose }: { order: OrderDetail; line: OrderLine; onClose: () => void }) {
  const { t } = useTranslation();
  const refresh = useOrdersRefresh();
  const [qty, setQty] = useState(String(line.remaining));
  const [serials, setSerials] = useState<string[]>([]);
  const n = Math.min(line.remaining, Math.max(1, Math.round(Number(qty) || 1)));
  const go = useMutation({
    mutationFn: () => api.post(`/orders/${order.id}/lines/${line.id}/receive`, { quantity: n, serials: serials.slice(0, n).map((s) => s.trim()).filter(Boolean) }),
    onSuccess: () => {
      refresh();
      toast.success(t("orders.receive.done"));
      onClose();
    },
    onError: (e) => toast.error(orderError(e, t)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("orders.receive.title", { name: line.name })}</DialogTitle>
          <DialogDescription>{t("orders.receive.hint", { remaining: line.remaining })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="w-32 space-y-1.5">
            <Label>{t("orders.receive.qty")}</Label>
            <Input autoFocus inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>{t("orders.receive.serials")}</Label>
            {Array.from({ length: Math.min(n, 100) }, (_, i) => (
              <Input key={i} value={serials[i] ?? ""} placeholder={t("orders.receive.serialPh", { n: i + 1 })} onChange={(e) => setSerials(Array.from({ length: Math.max(n, serials.length) }, (_, j) => (j === i ? e.target.value : (serials[j] ?? ""))))} />
            ))}
            <p className="text-xs text-muted-foreground">{t("orders.receive.serialHint")}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={go.isPending} onClick={() => go.mutate()}>
            {go.isPending ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />} {t("orders.receive.go")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HandOverDialog({ order, line, onClose }: { order: OrderDetail; line: OrderLine; onClose: () => void }) {
  const { t } = useTranslation();
  const refresh = useOrdersRefresh();
  const left = line.units.filter((u) => !u.handedOverAt);
  const [picked, setPicked] = useState<string[]>(left.map((u) => u.id));
  const go = useMutation({
    mutationFn: () => api.post(`/orders/${order.id}/lines/${line.id}/hand-over`, { unitIds: picked }),
    onSuccess: () => {
      refresh();
      toast.success(t("orders.handover.done"));
      onClose();
    },
    onError: (e) => toast.error(orderError(e, t)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("orders.handover.title", { name: line.name })}</DialogTitle>
          <DialogDescription>{t("orders.handover.hint")}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-1.5">
          {left.map((u, i) => (
            <li key={u.id}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} />
                <span className="font-mono">{u.serial ?? t("orders.handover.unit", { n: i + 1 })}</span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!picked.length || go.isPending} onClick={() => go.mutate()}>
            {go.isPending && <Loader2 className="size-4 animate-spin" />} {t("orders.handover.go", { count: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const draftOf = (l: OrderLine): LineDraft => ({ storeProductId: l.storeProductId, sku: l.sku ?? "", name: l.name, description: l.description, quantity: String(l.quantity), cost: dollars(l.unitCostCents), price: dollars(l.unitPriceCents), billable: l.billable });

/** One order: where it stands, what was ordered and what remains, and the work on it (receive, labels, hand over) */
export function OrderDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const ws = useTicketWorkspace();
  const refresh = useOrdersRefresh();
  const q = useOrder(id);
  const o = q.data;
  const [receiving, setReceiving] = useState<OrderLine | null>(null);
  const [handing, setHanding] = useState<OrderLine | null>(null);
  const [labels, setLabels] = useState<{ line: OrderLine | null } | null>(null);
  const [lineForm, setLineForm] = useState<{ id?: string; draft?: LineDraft } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ vendorRef: "", tracking: "", orderedOn: "", expectedOn: "", notes: "" });
  const edit = can("orders.edit");
  const manage = can("orders.manage");

  const act = useMutation({
    mutationFn: ({ method, path, body }: { method: "post" | "patch" | "del"; path: string; body?: unknown }) => (method === "del" ? api.del<OrderDetail>(path) : method === "patch" ? api.patch<OrderDetail>(path, body ?? {}) : api.post<OrderDetail>(path, body ?? {})),
    onSuccess: (r) => {
      refresh();
      setWarnings((r.warnings ?? []).map((w) => w.name));
      setEditing(false);
    },
    onError: (e) => toast.error(orderError(e, t)),
  });
  const run = (method: "post" | "patch" | "del", path: string, body?: unknown, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    act.mutate({ method, path, body });
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        {!o ? (
          <div className="grid h-40 place-items-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
            <DialogTitle className="sr-only">{t("orders.title")}</DialogTitle>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{o.number}</span> <StatusBadge status={o.status} />
              </DialogTitle>
              <DialogDescription className="text-base text-foreground">{o.client.name}</DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted-foreground">{t("orders.card.ticket")}</p>
                <button type="button" className="text-left font-medium text-primary hover:underline" onClick={() => ws.open(o.ticket.id)}>
                  {o.ticket.number} {o.ticket.title}
                </button>
                <p className="text-xs text-muted-foreground">{o.ticket.assignee ? t("orders.card.assignee", { name: o.ticket.assignee }) : t("orders.card.unassigned")}</p>
              </div>
              {!editing ? (
                <div className="space-y-0.5">
                  <p>
                    <span className="text-muted-foreground">{t("orders.new.vendor")} : </span>
                    {o.vendor || "-"} {o.vendorRef && <span className="font-mono text-xs">({o.vendorRef})</span>}
                  </p>
                  <p>
                    <span className="text-muted-foreground">{t("orders.new.tracking")} : </span>
                    <span className="font-mono">{o.tracking || "-"}</span>
                  </p>
                  <p>
                    <span className="text-muted-foreground">{t("orders.new.expectedOn")} : </span>
                    {o.expectedOn ?? "-"}
                  </p>
                  {o.notes && <p className="whitespace-pre-wrap text-muted-foreground">{o.notes}</p>}
                </div>
              ) : (
                <div className="space-y-2">
                  <Input value={f.vendorRef} onChange={(e) => setF({ ...f, vendorRef: e.target.value })} placeholder={t("orders.new.vendorRef")} aria-label={t("orders.new.vendorRef")} />
                  <Input value={f.tracking} onChange={(e) => setF({ ...f, tracking: e.target.value })} placeholder={t("orders.new.tracking")} aria-label={t("orders.new.tracking")} />
                  <div className="grid grid-cols-2 gap-2">
                    <Input type="date" value={f.orderedOn} onChange={(e) => setF({ ...f, orderedOn: e.target.value })} aria-label={t("orders.new.orderedOn")} />
                    <Input type="date" value={f.expectedOn} onChange={(e) => setF({ ...f, expectedOn: e.target.value })} aria-label={t("orders.new.expectedOn")} />
                  </div>
                  <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder={t("orders.new.notes")} aria-label={t("orders.new.notes")} />
                  <div className="flex gap-2">
                    <Button size="sm" disabled={act.isPending} onClick={() => run("patch", `/orders/${o.id}`, { vendorRef: f.vendorRef, tracking: f.tracking, orderedOn: f.orderedOn || null, expectedOn: f.expectedOn || null, notes: f.notes })}>
                      {t("common.save")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {warnings.length > 0 && (
              <div className="flex gap-2 rounded-lg border border-orange-400/50 bg-orange-400/10 p-3 text-sm text-orange-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium">{t("orders.warnings.locked")}</p>
                  <p>{warnings.join(", ")}</p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {edit && o.status === "draft" && (
                <Button onClick={() => run("post", `/orders/${o.id}/place`, {}, t("orders.confirm.place"))} disabled={act.isPending || o.lines.length === 0}>
                  <Send className="size-4" /> {t("orders.actions.place")}
                </Button>
              )}
              {edit && o.status !== "canceled" && (
                <Button variant="outline" onClick={() => setLineForm({})}>
                  <Plus className="size-4" /> {t("orders.actions.addLine")}
                </Button>
              )}
              {edit && o.status !== "canceled" && !editing && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setF({ vendorRef: o.vendorRef, tracking: o.tracking, orderedOn: o.orderedOn ?? "", expectedOn: o.expectedOn ?? "", notes: o.notes });
                    setEditing(true);
                  }}
                >
                  <Pencil className="size-4" /> {t("orders.actions.edit")}
                </Button>
              )}
              {edit && o.summary.received > 0 && (
                <Button variant="outline" onClick={() => setLabels({ line: null })}>
                  <Printer className="size-4" /> {t("orders.actions.parcelLabel")}
                </Button>
              )}
              {manage && o.status !== "canceled" && o.summary.received === 0 && (
                <Button variant="outline" className="text-red-300" onClick={() => run("post", `/orders/${o.id}/cancel`, {}, t("orders.confirm.cancel"))} disabled={act.isPending}>
                  <Ban className="size-4" /> {t("orders.actions.cancel")}
                </Button>
              )}
            </div>

            <ul className="space-y-3">
              {o.lines.map((l) => (
                <li key={l.id} className={cn("rounded-lg border p-3", l.canceled && "opacity-50")}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={cn("font-medium", l.canceled && "line-through")}>{l.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {l.sku && <span className="font-mono">{l.sku} </span>}
                        {t("orders.line.amounts", { cost: dollars(l.unitCostCents), price: dollars(l.unitPriceCents) })}
                      </p>
                      {l.charge && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("orders.line.charge")} : {t(`orders.billing.${l.charge.billing}`, { defaultValue: l.charge.billing })}
                          {l.charge.locked && <span className="ml-1 text-orange-300">({t("orders.line.locked")})</span>}
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-lg font-semibold tabular-nums">
                        {l.receivedQty}/{l.quantity}
                      </p>
                      <p className="text-xs text-muted-foreground">{l.canceled ? t("orders.line.canceled") : t("orders.line.remaining", { count: l.remaining })}</p>
                    </div>
                  </div>
                  {l.units.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {l.units.map((u, i) => (
                        <li key={u.id} className={cn("rounded-full border px-2 py-0.5 font-mono text-xs", u.handedOverAt && "text-muted-foreground line-through")} title={u.handedOverAt ? t("orders.units.handed") : t("orders.units.inStock")}>
                          {u.serial ?? `#${i + 1}`}
                          {u.labelPrintedAt && " ✓"}
                        </li>
                      ))}
                    </ul>
                  )}
                  {edit && !l.canceled && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {(o.status === "ordered" || o.status === "partial") && l.remaining > 0 && (
                        <Button size="sm" onClick={() => setReceiving(l)}>
                          <PackageCheck className="size-4" /> {t("orders.actions.receive")}
                        </Button>
                      )}
                      {l.units.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => setLabels({ line: l })}>
                          <Printer className="size-4" /> {t("orders.actions.label")}
                        </Button>
                      )}
                      {l.units.some((u) => !u.handedOverAt) && (
                        <Button size="sm" variant="outline" onClick={() => setHanding(l)}>
                          <HandHelping className="size-4" /> {t("orders.actions.handOver")}
                        </Button>
                      )}
                      {l.receivedQty === 0 && (
                        <Button size="sm" variant="ghost" onClick={() => setLineForm({ id: l.id, draft: draftOf(l) })}>
                          <Pencil className="size-4" /> {t("orders.actions.edit")}
                        </Button>
                      )}
                      {l.receivedQty === 0 && (o.status === "draft" || manage) && (
                        <Button size="sm" variant="ghost" className="text-red-300" aria-label={t("orders.line.remove")} onClick={() => run("del", `/orders/${o.id}/lines/${l.id}`, undefined, o.status === "draft" ? undefined : t("orders.confirm.cancelLine"))}>
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
              {o.lines.length === 0 && <li className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t("orders.empty.lines")}</li>}
            </ul>
          </>
        )}
        {receiving && o && <ReceiveDialog order={o} line={receiving} onClose={() => setReceiving(null)} />}
        {handing && o && <HandOverDialog order={o} line={handing} onClose={() => setHanding(null)} />}
        {labels && o && <OrderLabelsDialog order={o} line={labels.line} onClose={() => setLabels(null)} />}
        {lineForm && o && (
          <LineDialog
            orderId={o.id}
            lineId={lineForm.id}
            initial={lineForm.draft}
            onClose={(w) => {
              setLineForm(null);
              if (w?.length) setWarnings(w.map((x) => x.name));
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
