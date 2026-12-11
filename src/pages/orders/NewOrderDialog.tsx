import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronsUpDown, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useDraft } from "@/lib/useDraft";
import { cn } from "@/lib/utils";
import { centsOf, dollars, orderError, useDebounced, useOrdersRefresh } from "./shared";

type Client = { id: string; name: string };
type Product = { id: string; sku: string | null; name: string; description: string; priceCents: number; costCents: number; serialized: boolean; stock: number };
export type LineDraft = { storeProductId: string | null; sku: string; name: string; description: string; quantity: string; cost: string; price: string; billable: boolean };
const emptyLine = (): LineDraft => ({ storeProductId: null, sku: "", name: "", description: "", quantity: "1", cost: "", price: "", billable: true });
export const lineBody = (l: LineDraft) => ({
  storeProductId: l.storeProductId,
  sku: l.sku.trim() || null,
  name: l.name.trim(),
  description: l.description.trim(),
  quantity: Math.max(1, Math.round(Number(l.quantity) || 1)),
  unitCostCents: centsOf(l.cost),
  unitPriceCents: centsOf(l.price),
  billable: l.billable,
});

/** A line: pick from the catalogue (fills name, SKU, cost and price) or type it freely */
export function LineFields({ value, onChange }: { value: LineDraft; onChange: (l: LineDraft) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const found = useQuery({ queryKey: ["orders", "products", dq], queryFn: () => api.get<Product[]>(`/orders/products?q=${encodeURIComponent(dq)}`), enabled: dq.length >= 2 });
  const set = (p: Partial<LineDraft>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-3">
      {!value.storeProductId && (
        <div className="space-y-1.5">
          <Label>{t("orders.line.search")}</Label>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("orders.line.searchPh")} />
          {found.data && found.data.length > 0 && (
            <ul className="max-h-44 overflow-y-auto rounded-md border">
              {found.data.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm hover:bg-accent"
                    onClick={() => {
                      set({ storeProductId: p.id, sku: p.sku ?? "", name: p.name, description: p.description, cost: dollars(p.costCents), price: dollars(p.priceCents) });
                      setQ("");
                    }}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.sku ?? ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {value.storeProductId && (
        <p className="flex items-center justify-between rounded-md bg-muted/40 px-3 py-1.5 text-sm">
          <span>{t("orders.line.fromCatalogue")}</span>
          <button type="button" className="text-xs text-primary underline" onClick={() => set({ storeProductId: null })}>
            {t("orders.line.free")}
          </button>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
        <div className="space-y-1.5">
          <Label>{t("orders.line.name")}</Label>
          <Input value={value.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label>{t("orders.line.sku")}</Label>
          <Input value={value.sku} maxLength={80} onChange={(e) => set({ sku: e.target.value })} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label>{t("orders.line.qty")}</Label>
          <Input inputMode="numeric" value={value.quantity} onChange={(e) => set({ quantity: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label>{t("orders.line.cost")}</Label>
          <Input inputMode="decimal" value={value.cost} onChange={(e) => set({ cost: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label>{t("orders.line.price")}</Label>
          <Input inputMode="decimal" value={value.price} onChange={(e) => set({ price: e.target.value })} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>{t("orders.line.description")}</Label>
        <Input value={value.description} maxLength={2000} onChange={(e) => set({ description: e.target.value })} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={value.billable} onCheckedChange={(v) => set({ billable: v })} /> {t("orders.line.billable")}
      </label>
    </div>
  );
}

/** Add or change one line of an order that already exists */
export function LineDialog({ orderId, lineId, initial, onClose }: { orderId: string; lineId?: string; initial?: LineDraft; onClose: (warnings?: { name: string }[]) => void }) {
  const { t } = useTranslation();
  const refresh = useOrdersRefresh();
  const [line, setLine] = useState<LineDraft>(initial ?? emptyLine());
  const save = useMutation({
    mutationFn: () => (lineId ? api.patch<{ warnings?: { name: string }[] }>(`/orders/${orderId}/lines/${lineId}`, lineBody(line)) : api.post<{ warnings?: { name: string }[] }>(`/orders/${orderId}/lines`, lineBody(line))),
    onSuccess: (r) => {
      refresh();
      onClose(r.warnings);
    },
    onError: (e) => toast.error(orderError(e, t)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{lineId ? t("orders.line.editTitle") : t("orders.line.addTitle")}</DialogTitle>
          <DialogDescription>{t("orders.line.hint")}</DialogDescription>
        </DialogHeader>
        <LineFields value={line} onChange={setLine} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!line.name.trim() || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ClientPicker({ value, onChange }: { value: Client | null; onChange: (c: Client) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const q = useDebounced(text);
  const list = useQuery({ queryKey: ["orders", "clients", q], queryFn: () => api.get<Client[]>(`/orders/clients?q=${encodeURIComponent(q)}`), enabled: open, placeholderData: (p) => p });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn("flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 text-left text-sm", !value && "text-muted-foreground")}>
          <span className="truncate">{value ? value.name : t("orders.new.clientPh")}</span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-2">
        <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={t("orders.new.clientSearch")} className="h-9" />
        <ul className="mt-2 max-h-64 overflow-y-auto">
          {(list.data ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
              >
                <span className="truncate">{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Make an order (a draft): the client, its ticket (picked or made right here), the vendor and the lines */
export function NewOrderDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation();
  const refresh = useOrdersRefresh();
  const [client, setClient] = useState<Client | null>(null);
  const [ticketId, setTicketId] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const [title, setTitle] = useState("");
  const [contactId, setContactId] = useState<string>("none");
  const [techId, setTechId] = useState<string>("none");
  const [vendorId, setVendorId] = useState<string>("free");
  const [vendorName, setVendorName] = useState("");
  const [vendorRef, setVendorRef] = useState("");
  const [orderedOn, setOrderedOn] = useState("");
  const [expectedOn, setExpectedOn] = useState("");
  const [tracking, setTracking] = useState("");
  const [notes, setNotes, clearNotes] = useDraft("orders:new:notes");
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);

  const tickets = useQuery({ queryKey: ["orders", "tickets", client?.id], queryFn: () => api.get<{ id: number; number: string; title: string; assignee: string | null }[]>(`/orders/clients/${client!.id}/tickets`), enabled: Boolean(client) });
  const people = useQuery({ queryKey: ["orders", "people", client?.id], queryFn: () => api.get<{ contacts: { id: string; name: string }[]; technicians: { id: string; name: string }[] }>(`/orders/clients/${client!.id}/ticket-people`), enabled: Boolean(client) && making });
  const vendors = useQuery({ queryKey: ["orders", "vendors"], queryFn: () => api.get<{ id: string; name: string }[]>("/orders/vendors") });

  const makeTicket = useMutation({
    mutationFn: () => api.post<{ id: number; number: string }>("/orders/tickets", { clientId: client!.id, title: title.trim(), contactId: contactId === "none" ? null : contactId, assigneeId: techId === "none" ? null : techId }),
    onSuccess: (r) => {
      setTicketId(r.id);
      setMaking(false);
      void tickets.refetch();
      toast.success(t("orders.new.ticketMade", { number: r.number }));
    },
    onError: (e) => toast.error(orderError(e, t)),
  });
  const create = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>("/orders", {
        clientId: client!.id,
        ticketId,
        vendorId: vendorId === "free" ? null : vendorId,
        vendorName: vendorId === "free" ? vendorName.trim() : undefined,
        vendorRef: vendorRef.trim(),
        orderedOn: orderedOn || null,
        expectedOn: expectedOn || null,
        tracking: tracking.trim(),
        notes: notes.trim(),
        lines: lines.filter((l) => l.name.trim()).map(lineBody),
      }),
    onSuccess: (r) => {
      clearNotes();
      refresh();
      onCreated(r.id);
    },
    onError: (e) => toast.error(orderError(e, t)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("orders.new.title")}</DialogTitle>
          <DialogDescription>{t("orders.new.hint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("orders.new.client")}</Label>
              <ClientPicker
                value={client}
                onChange={(c) => {
                  setClient(c);
                  setTicketId(null);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t("orders.new.ticket")}</Label>
              <Select value={ticketId ? String(ticketId) : ""} onValueChange={(v) => setTicketId(Number(v))} disabled={!client}>
                <SelectTrigger>
                  <SelectValue placeholder={client ? t("orders.new.ticketPh") : t("orders.new.pickClientFirst")} />
                </SelectTrigger>
                <SelectContent>
                  {(tickets.data ?? []).map((x) => (
                    <SelectItem key={x.id} value={String(x.id)}>
                      {x.number} {x.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {client && !making && (
                <button type="button" className="text-xs text-primary underline" onClick={() => setMaking(true)}>
                  {t("orders.new.makeTicket")}
                </button>
              )}
            </div>
          </div>
          {making && client && (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-sm font-medium">{t("orders.new.makeTicket")}</p>
              <div className="space-y-1.5">
                <Label>{t("orders.new.ticketTitle")}</Label>
                <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>{t("orders.new.contact")}</Label>
                  <Select value={contactId} onValueChange={setContactId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("orders.new.none")}</SelectItem>
                      {(people.data?.contacts ?? []).map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>{t("orders.new.technician")}</Label>
                  <Select value={techId} onValueChange={setTechId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("orders.new.none")}</SelectItem>
                      {(people.data?.technicians ?? []).map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setMaking(false)}>
                  {t("common.cancel")}
                </Button>
                <Button size="sm" disabled={!title.trim() || makeTicket.isPending} onClick={() => makeTicket.mutate()}>
                  {makeTicket.isPending && <Loader2 className="size-4 animate-spin" />} {t("orders.new.makeTicketGo")}
                </Button>
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t("orders.new.vendor")}</Label>
              <Select value={vendorId} onValueChange={setVendorId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="free">{t("orders.new.vendorFree")}</SelectItem>
                  {(vendors.data ?? []).map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {vendorId === "free" && <Input value={vendorName} maxLength={120} onChange={(e) => setVendorName(e.target.value)} placeholder={t("orders.new.vendorName")} />}
            </div>
            <div className="space-y-1.5">
              <Label>{t("orders.new.vendorRef")}</Label>
              <Input value={vendorRef} maxLength={120} onChange={(e) => setVendorRef(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("orders.new.orderedOn")}</Label>
              <Input type="date" value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("orders.new.expectedOn")}</Label>
              <Input type="date" value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{t("orders.new.tracking")}</Label>
              <Input value={tracking} maxLength={200} onChange={(e) => setTracking(e.target.value)} />
            </div>
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium">{t("orders.new.lines")}</p>
            {lines.map((l, i) => (
              <div key={i} className="relative rounded-lg border p-3">
                <LineFields value={l} onChange={(v) => setLines(lines.map((x, j) => (j === i ? v : x)))} />
                {lines.length > 1 && (
                  <Button variant="ghost" size="icon" className="absolute right-1 top-1" aria-label={t("orders.line.remove")} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines([...lines, emptyLine()])}>
              <Plus className="size-4" /> {t("orders.new.addLine")}
            </Button>
          </div>

          <div className="space-y-1.5">
            <Label>{t("orders.new.notes")}</Label>
            <Textarea value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} rows={3} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!client || !ticketId || create.isPending} onClick={() => create.mutate()}>
            {create.isPending && <Loader2 className="size-4 animate-spin" />} {t("orders.new.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
