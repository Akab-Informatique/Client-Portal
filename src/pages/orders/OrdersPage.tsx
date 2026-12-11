import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { PackageCheck, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useTicketWorkspace } from "@/pages/tickets/workspace";
import { NewOrderDialog } from "./NewOrderDialog";
import { OrderDialog, StatusBadge } from "./OrderDialog";
import { useDebounced, useOrderList, type OrderCard, type StatusFilter } from "./shared";

const FILTERS: StatusFilter[] = ["open", "draft", "received", "canceled", "all"];

function Card({ o, onOpen }: { o: OrderCard; onOpen: () => void }) {
  const { t } = useTranslation();
  const ws = useTicketWorkspace();
  const waiting = o.status === "ordered" || o.status === "partial";
  return (
    <li className={cn("rounded-xl border bg-card/60 p-4", waiting && "border-l-4 border-l-[color:var(--gold)]")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold leading-tight">{o.client.name}</p>
          <button type="button" className="mt-0.5 text-left text-sm font-medium text-primary hover:underline" onClick={() => o.ticket.id && ws.open(o.ticket.id)}>
            {o.ticket.number} {o.ticket.title}
          </button>
          <p className="text-xs text-muted-foreground">{o.ticket.assignee ? t("orders.card.assignee", { name: o.ticket.assignee }) : t("orders.card.unassigned")}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm text-muted-foreground">{o.number}</span>
          <StatusBadge status={o.status} />
        </div>
      </div>
      <ul className="mt-3 space-y-0.5 text-sm">
        {o.lines.slice(0, 4).map((l) => (
          <li key={l.id} className="flex items-baseline justify-between gap-3">
            <span className="truncate">{l.name}</span>
            <span className={cn("shrink-0 tabular-nums", l.receivedQty >= l.quantity ? "text-emerald-300" : "text-muted-foreground")}>
              {l.receivedQty}/{l.quantity}
            </span>
          </li>
        ))}
        {o.lines.length > 4 && <li className="text-xs text-muted-foreground">{t("orders.card.more", { count: o.lines.length - 4 })}</li>}
      </ul>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {[o.vendor, o.vendorRef, o.expectedOn && t("orders.card.expected", { date: o.expectedOn })].filter(Boolean).join(" | ")}
        </span>
        <Button size="sm" variant={waiting ? "default" : "outline"} onClick={onOpen}>
          {waiting ? t("orders.card.receive", { count: o.summary.remaining }) : t("orders.card.open")}
        </Button>
      </div>
    </li>
  );
}

/** Gestion › Commandes: equipment ordered for clients' tickets, what is waiting to be received first. */
export function OrdersPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [sp, setSp] = useSearchParams();
  const [text, setText] = useState(sp.get("q") ?? "");
  const [status, setStatus] = useState<StatusFilter>("open");
  const [creating, setCreating] = useState(false);
  const q = useDebounced(text, 250);
  const list = useOrderList(q, status);
  const input = useRef<HTMLInputElement>(null);
  const openId = sp.get("o");
  useEffect(() => input.current?.focus(), []);
  const setOpen = (id: string | null) =>
    setSp((p) => {
      const n = new URLSearchParams(p);
      if (id) n.set("o", id);
      else n.delete("o");
      return n;
    });
  const orders = list.data?.orders ?? [];
  // a scanned code (Enter) that matches exactly one order opens it
  const onEnter = () => {
    if (orders.length === 1) setOpen(orders[0].id);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <PackageCheck className="size-6 text-primary" /> {t("orders.title")}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("orders.subtitle")}</p>
        </div>
        {can("orders.edit") && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> {t("orders.new.button")}
          </Button>
        )}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input ref={input} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter()} placeholder={t("orders.search")} aria-label={t("orders.search")} className="h-12 pl-11 text-base" />
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const c = list.data?.counts;
          const n = f === "open" ? c?.open : f === "draft" ? c?.draft : f === "received" ? c?.received : f === "canceled" ? c?.canceled : c ? c.open + c.draft + c.received + c.canceled : undefined;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setStatus(f)}
              className={cn("rounded-full border px-3 py-1 text-sm transition-colors", status === f ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/15 text-primary" : "text-muted-foreground hover:text-foreground")}
            >
              {t(`orders.filters.${f}`)} {n !== undefined && <span className="tabular-nums">({n})</span>}
            </button>
          );
        })}
      </div>

      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : orders.length === 0 ? (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{q ? t("orders.empty.search") : t("orders.empty.list")}</p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {orders.map((o) => (
            <Card key={o.id} o={o} onOpen={() => setOpen(o.id)} />
          ))}
        </ul>
      )}

      {openId && <OrderDialog id={openId} onClose={() => setOpen(null)} />}
      {creating && (
        <NewOrderDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      )}
    </div>
  );
}
