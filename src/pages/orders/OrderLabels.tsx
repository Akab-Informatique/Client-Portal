import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Printer, Tag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { FormatPicker, printLabel, qrDataUrl, useLabelFormat, type LabelFormat } from "@/pages/store/LabelDialog";
import type { OrderDetail, OrderLine, OrderUnit } from "./shared";
import { useOrdersRefresh } from "./shared";

const SIZE: Record<LabelFormat, { width: string; height: string; page: string }> = {
  large: { width: "4in", height: "2in", page: "4in 2in" },
  dymo: { width: "3.5in", height: "1in", page: "3.5in 1in" },
};

type Item = { key: string; unitId: string | null; product: string; serial: string | null; n: number; of: number };

/** One label: client, ticket, order, product and serial, and a QR code that opens the order. Black on white whatever the theme. */
function OrderLabel({ order, item, parcel, qr, format, className }: { order: OrderDetail; item: Item; parcel: number | null; qr: string | null; format: LabelFormat; className?: string }) {
  const { t } = useTranslation();
  const size = SIZE[format];
  const dymo = format === "dymo";
  const code = qr ? <img src={qr} alt="" className={dymo ? "size-[0.82in]" : "size-[1.45in]"} style={{ imageRendering: "pixelated" }} /> : <Loader2 className="size-5 animate-spin" />;
  return (
    <div className={cn("box-border flex shrink-0 items-center gap-[0.08in] overflow-hidden bg-white text-black", dymo ? "px-[0.1in] py-[0.07in]" : "p-[0.14in]", className)} style={{ width: size.width, height: size.height, colorScheme: "light" }}>
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <p className={cn("truncate font-bold leading-[1.1]", dymo ? "text-[14px]" : "text-[18px]")}>{order.client.name}</p>
        <p className={cn("flex items-baseline gap-1.5 leading-tight", dymo ? "text-[11px]" : "text-[13px]")}>
          <span className="shrink-0 font-mono font-bold">{order.ticket.number}</span>
          <span className="shrink-0 font-mono">{order.number}</span>
        </p>
        <div className="mt-auto">
          {parcel !== null ? (
            <p className={cn("font-bold leading-tight", dymo ? "text-[13px]" : "text-[18px]")}>{t("orders.label.parcel", { count: parcel })}</p>
          ) : (
            <>
              <p className={cn("line-clamp-2 font-semibold leading-[1.1]", dymo ? "text-[12px]" : "text-[15px]")}>{item.product}</p>
              {item.serial && <p className={cn("truncate font-mono leading-tight", dymo ? "text-[11px]" : "text-[13px]")}>{t("orders.label.serial")} {item.serial}</p>}
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-center">{code}</div>
    </div>
  );
}

/** Labels of a received line (one per unit) or of the whole order (one "colis" label). Printing never touches the inventory. */
export function OrderLabelsDialog({ order, line, onClose }: { order: OrderDetail; line: OrderLine | null; onClose: () => void }) {
  const { t } = useTranslation();
  const refresh = useOrdersRefresh();
  const [format, setFormat] = useLabelFormat();
  const [qr, setQr] = useState<string | null>(null);
  const [mode, setMode] = useState<"units" | "parcel">(line ? "units" : "parcel");
  useEffect(() => {
    let off = false;
    void qrDataUrl(`${window.location.origin}/orders?o=${order.id}`).then((u) => !off && setQr(u));
    return () => {
      off = true;
    };
  }, [order.id]);

  const units: { line: OrderLine; unit: OrderUnit }[] = useMemo(() => (line ? line.units.map((unit) => ({ line, unit })) : order.lines.flatMap((l) => l.units.map((unit) => ({ line: l, unit })))), [order, line]);
  const items: Item[] = units.map(({ line: l, unit }, i) => ({ key: unit.id, unitId: unit.id, product: l.name, serial: unit.serial, n: i + 1, of: units.length }));
  const copies = mode === "parcel" ? [items[0] ?? { key: "p", unitId: null, product: "", serial: null, n: 1, of: 1 }] : items;

  const print = async () => {
    printLabel(SIZE[format].page);
    try {
      await api.post(`/orders/${order.id}/labels`, { unitIds: mode === "units" ? items.map((i) => i.key) : undefined });
      refresh();
    } catch {
      toast.error(t("orders.errors.generic"));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Tag className="size-5 text-primary" /> {t("orders.label.title")}
          </DialogTitle>
          <DialogDescription>{t("orders.label.hint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <FormatPicker format={format} onChange={setFormat} />
            {line && (
              <div className="inline-flex rounded-full border p-0.5 text-xs">
                {(["units", "parcel"] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setMode(m)} className={cn("rounded-full px-3 py-1 font-medium transition-colors", mode === m ? "bg-[color:var(--gold)]/15 text-primary" : "text-muted-foreground hover:text-foreground")}>
                    {t(`orders.label.mode.${m}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex justify-center overflow-x-auto rounded-xl bg-muted/40 p-4">
            {copies[0] && <OrderLabel order={order} item={copies[0]} parcel={mode === "parcel" ? order.summary.received : null} qr={qr} format={format} className="shadow-lg" />}
          </div>
          <p className="text-sm text-muted-foreground">{units.length === 0 && mode === "units" ? t("orders.label.noUnits") : t("orders.label.willPrint", { count: copies.length })}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button onClick={() => void print()} disabled={!qr || (mode === "units" && units.length === 0)}>
            <Printer className="size-4" /> {t("orders.label.print")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {qr &&
        createPortal(
          <div className="labels-print">
            {copies.map((it) => (
              <OrderLabel key={it.key} order={order} item={it} parcel={mode === "parcel" ? order.summary.received : null} qr={qr} format={format} className="labels-print-page" />
            ))}
          </div>,
          document.body,
        )}
    </Dialog>
  );
}
