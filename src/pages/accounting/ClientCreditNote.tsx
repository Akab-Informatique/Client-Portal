import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CircleCheck, FileMinus, Loader2, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { taxesOfLines } from "@shared/invoiceTax";
import { isNoCustomer } from "./QbFix";

type Note = {
  id: string;
  number: string;
  clientId: string;
  client: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  issuedOn: string;
  reason: string | null;
  totalCents: number;
  appliedCents: number;
  remainingCents: number | null;
  standalone: boolean;
  quickbooks: { id: string | null; applied: boolean; error: string | null };
};
type Defaults = { client: { id: string; name: string }; exempt: boolean; rates: { gstRate: number; qstRate: number }; quickbooksId: string | null; onAccountCents: number };
type Row = { key: string; description: string; quantity: string; price: string; taxable: boolean; qbItemId: string };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const num = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const blank = (): Row => ({ key: crypto.randomUUID(), description: "", quantity: "1", price: "", taxable: true, qbItemId: "" });
const FIELD = "h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm";

/** The "Note de crédit" button (accounting.manage) of Accounting › Factures and of a client's Factures tab: a credit to a client, not tied to an invoice */
export function NewCreditNoteButton({ clientId, className }: { clientId?: string; className?: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const [open, setOpen] = useState(false);
  if (!can("accounting.manage")) return null;
  return (
    <>
      <Button type="button" size="sm" variant="outline" className={className} onClick={() => setOpen(true)}>
        <FileMinus className="size-3.5" /> {t("clientCredit.open")}
      </Button>
      {open && <ClientCreditDialog clientId={clientId} onClose={() => setOpen(false)} />}
    </>
  );
}

function ClientCreditDialog({ clientId: fixed, onClose }: { clientId?: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const m = (c: number) => money(c, i18n.language);
  const [clientId, setClientId] = useState<string | null>(fixed ?? null);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [reason, setReason] = useState("");
  const [day, setDay] = useState(today());
  const [invoiceId, setInvoiceId] = useState("");

  const clients = useQuery({ queryKey: ["crm", "clients"], queryFn: () => api.get<{ id: string; name: string; active?: boolean }[]>("/crm/clients"), enabled: !fixed, staleTime: 60_000 });
  const defs = useQuery({ queryKey: ["crm", "credit-defaults", clientId], queryFn: () => api.get<Defaults>(`/crm/clients/${clientId}/credit-defaults`), enabled: !!clientId });
  const invoices = useQuery({
    queryKey: ["crm", "client", clientId, "invoices-for-credit"],
    queryFn: () => api.get<{ items: { id: string; number: string; status: string; totalCents: number; balanceCents: number }[] }>(`/crm/clients/${clientId}/invoices`),
    enabled: !!clientId,
  });
  const codes = useQuery({
    queryKey: ["billables", "qb-codes"],
    queryFn: () => api.get<{ connected: boolean; items: { id: string; name: string }[] }>("/billables/quickbooks-codes"),
    staleTime: 60_000,
  });
  const matches = useMemo(() => {
    const k = norm(q.trim());
    return (clients.data ?? []).filter((c) => !k || norm(c.name).includes(k)).slice(0, 8);
  }, [clients.data, q]);

  const set = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const valid = rows.filter((r) => r.description.trim() && num(r.quantity) > 0 && num(r.price) > 0);
  const totals = useMemo(() => {
    const d = defs.data;
    const cents = valid.map((r) => ({ cents: Math.round((Math.round(num(r.quantity) * 100) * Math.round(num(r.price) * 100)) / 100), taxable: r.taxable }));
    const sub = cents.reduce((n, x) => n + x.cents, 0);
    const tax = d && !d.exempt ? taxesOfLines(cents.filter((x) => x.taxable).map((x) => x.cents), d.rates.gstRate, d.rates.qstRate) : { gst: 0, qst: 0 };
    return { sub, gst: tax.gst, qst: tax.qst, total: sub + tax.gst + tax.qst };
  }, [valid, defs.data]);
  const picked = invoices.data?.items.find((i) => i.id === invoiceId);

  const make = useMutation({
    mutationFn: () =>
      api.post<Note>(`/crm/clients/${clientId}/credit-notes`, {
        invoiceId: invoiceId || null,
        issuedOn: day,
        reason: reason.trim() || null,
        lines: valid.map((r) => ({ description: r.description.trim(), quantity: num(r.quantity), unitPrice: num(r.price), taxable: r.taxable, qbItemId: r.qbItemId || null })),
      }),
    onSuccess: (n) => {
      void qc.invalidateQueries({ queryKey: ["crm"] });
      const err = n.quickbooks.error;
      toast.success(t("clientCredit.made", { number: n.number, total: m(n.totalCents) }), {
        description: err ? t("creditNote.qbFailed", { error: err }) : n.quickbooks.id ? t("clientCredit.qbSent") : undefined,
        ...(err && isNoCustomer(err) ? { action: { label: t("qbFix.chooseCustomer"), onClick: () => navigate(`/?admin=integrations&integration=quickbooks&qbClient=${n.clientId}`) } } : {}),
      });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? t(`creditNote.errors.${e.code}`, { defaultValue: t("common.error") }) : t("common.error")),
  });
  const over = picked ? totals.total > picked.totalCents : false;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileMinus className="size-5 text-primary" /> {t("clientCredit.title")}
          </DialogTitle>
          <DialogDescription>{t("clientCredit.text")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          {/* the client */}
          {clientId && defs.data ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2">
              <span className="font-medium">{defs.data.client.name}</span>
              {defs.data.quickbooksId ? (
                <span className="flex items-center gap-1 text-xs text-emerald-300">
                  <CircleCheck className="size-3.5" /> {t("clientCredit.inQb")}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">{t("clientCredit.notInQb")}</span>
              )}
              {defs.data.onAccountCents > 0 && <span className="text-xs text-muted-foreground">· {t("clientCredit.onAccount", { amount: m(defs.data.onAccountCents) })}</span>}
              {!fixed && (
                <button type="button" className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => { setClientId(null); setInvoiceId(""); }} aria-label={t("common.close")}>
                  <X className="size-4" />
                </button>
              )}
            </div>
          ) : !clientId ? (
            <div className="space-y-1.5">
              <Label htmlFor="cc-client">{t("clientCredit.client")}</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input id="cc-client" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("clientCredit.search")} className="pl-8" />
              </div>
              <ul className="max-h-48 overflow-y-auto rounded-lg border">
                {clients.isLoading && <li className="p-2 text-xs text-muted-foreground">…</li>}
                {matches.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="w-full px-3 py-1.5 text-left hover:bg-accent" onClick={() => setClientId(c.id)}>
                      {c.name}
                    </button>
                  </li>
                ))}
                {!clients.isLoading && !matches.length && <li className="p-2 text-xs text-muted-foreground">{t("clientCredit.none")}</li>}
              </ul>
            </div>
          ) : (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          )}

          {clientId && defs.data && (
            <>
              {/* lines */}
              <div className="space-y-1.5">
                <Label>{t("clientCredit.lines")}</Label>
                <div className="hidden grid-cols-[1fr_4rem_6rem_3rem_9rem_1.5rem] gap-2 px-1 text-[10px] uppercase tracking-wide text-muted-foreground sm:grid">
                  <span>{t("clientCredit.desc")}</span>
                  <span>{t("clientCredit.qty")}</span>
                  <span>{t("clientCredit.unit")}</span>
                  <span>{t("creditNote.taxShort")}</span>
                  <span>{codes.data?.connected ? t("clientCredit.item") : ""}</span>
                  <span />
                </div>
                <ul className="space-y-1.5">
                  {rows.map((r) => (
                    <li key={r.key} className="grid items-center gap-2 rounded-lg border px-2 py-1.5 sm:grid-cols-[1fr_4rem_6rem_3rem_9rem_1.5rem]">
                      <Input value={r.description} onChange={(e) => set(r.key, { description: e.target.value })} className="h-8" placeholder={t("creditNote.freeLine")} />
                      <Input inputMode="decimal" value={r.quantity} onChange={(e) => set(r.key, { quantity: e.target.value })} className="h-8 text-right font-mono" aria-label={t("clientCredit.qty")} />
                      <Input inputMode="decimal" value={r.price} onChange={(e) => set(r.key, { price: e.target.value })} className="h-8 text-right font-mono" placeholder="0,00" aria-label={t("clientCredit.unit")} />
                      <Switch checked={r.taxable} onCheckedChange={(v) => set(r.key, { taxable: v })} className="scale-75" aria-label={t("creditNote.taxable")} />
                      {codes.data?.connected ? (
                        <select value={r.qbItemId} onChange={(e) => set(r.key, { qbItemId: e.target.value })} className={FIELD} aria-label={t("clientCredit.item")}>
                          <option value="">{t("clientCredit.itemAuto")}</option>
                          {codes.data.items.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span />
                      )}
                      <button type="button" disabled={rows.length === 1} className="text-muted-foreground hover:text-red-400 disabled:opacity-30" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={t("common.delete")}>
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
                <button type="button" className="flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => setRows((rs) => [...rs, blank()])}>
                  <Plus className="size-3.5" /> {t("clientCredit.addLine")}
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
                <div className="space-y-1.5">
                  <Label htmlFor="cc-reason">{t("creditNote.reason")}</Label>
                  <Textarea id="cc-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("creditNote.reasonHint")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cc-day">{t("creditNote.date")}</Label>
                  <Input id="cc-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
                </div>
              </div>

              {/* optional: tied to one of the client's invoices */}
              <div className="space-y-1.5">
                <Label htmlFor="cc-inv">{t("clientCredit.invoice")}</Label>
                <select id="cc-inv" value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className={FIELD}>
                  <option value="">{t("clientCredit.noInvoice")}</option>
                  {(invoices.data?.items ?? [])
                    .filter((i) => i.status !== "voided")
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.number} · {m(i.totalCents)} · {t("creditNote.balance")} {m(i.balanceCents)}
                      </option>
                    ))}
                </select>
                <p className="text-xs text-muted-foreground">{invoiceId ? t("clientCredit.tiedHint") : t("clientCredit.looseHint")}</p>
              </div>

              <dl className="space-y-1 rounded-xl border bg-background/30 p-3">
                <Row2 label={t("creditNote.subtotal")} value={m(totals.sub)} />
                {totals.gst > 0 && <Row2 label={t("creditNote.gst")} value={m(totals.gst)} muted />}
                {totals.qst > 0 && <Row2 label={t("creditNote.qst")} value={m(totals.qst)} muted />}
                <Row2 label={t("creditNote.total")} value={`−${m(totals.total)}`} strong />
                {over && <p className="text-xs text-red-400">{t("creditNote.errors.credit_over_invoice")}</p>}
              </dl>
            </>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105" disabled={!clientId || !defs.data || !valid.length || totals.total <= 0 || over || make.isPending} onClick={() => make.mutate()}>
            {make.isPending ? <Loader2 className="size-4 animate-spin" /> : <FileMinus className="size-4" />} {t("creditNote.make")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row2({ label, value, muted, strong }: { label: string; value: string; muted?: boolean; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", muted && "text-muted-foreground", strong && "border-t pt-1 font-semibold")}>
      <dt>{label}</dt>
      <dd className={cn("font-mono", strong && "text-primary")}>{value}</dd>
    </div>
  );
}

/** The credit notes (all, or of one client): number, client, day, reason, total, used / left, QuickBooks state with a resend */
export function CreditNotesList({ clientId }: { clientId?: string }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const m = (c: number) => money(c, i18n.language);
  const { data } = useQuery({ queryKey: ["crm", "credit-notes", clientId ?? "all"], queryFn: () => api.get<Note[]>(`/crm/credit-notes${clientId ? `?clientId=${clientId}` : ""}`) });
  const resend = useMutation({
    mutationFn: (id: string) => api.post(`/crm/credit-notes/${id}/quickbooks`),
    onSuccess: () => toast.success(t("creditNote.qbSent")),
    onError: (e) => toast.error(e instanceof ApiError ? e.message || t("common.error") : t("common.error")),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["crm"] }),
  });
  if (!data?.length) return null;
  return (
    <section className="glass space-y-2 rounded-2xl border p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <FileMinus className="size-4 text-primary" /> {t("clientCredit.listTitle")} <span className="text-xs font-normal text-muted-foreground">({data.length})</span>
      </h3>
      <ul className="divide-y text-xs">
        {data.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <span className="font-mono text-primary">{n.number}</span>
            {!clientId && <span className="font-medium">{n.client}</span>}
            <span className="text-muted-foreground">{n.issuedOn}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{n.reason}</span>
            <span className="text-muted-foreground">{n.invoiceNumber ? t("clientCredit.onInvoice", { number: n.invoiceNumber }) : t("clientCredit.onAccountShort")}</span>
            <span className="font-mono">−{m(n.totalCents)}</span>
            <span className="text-muted-foreground">{n.remainingCents == null ? t("clientCredit.applied", { amount: m(n.appliedCents) }) : t("clientCredit.left", { used: m(n.appliedCents), left: m(n.remainingCents) })}</span>
            {n.quickbooks.id && !n.quickbooks.error ? (
              <span className="flex items-center gap-1 text-emerald-300">
                <CircleCheck className="size-3.5" /> QuickBooks
              </span>
            ) : (
              can("accounting.manage") && (
                <span className="flex items-center gap-1">
                  {n.quickbooks.error && <span className="max-w-56 truncate text-red-300" title={n.quickbooks.error}><AlertTriangle className="mr-1 inline size-3" />{n.quickbooks.error}</span>}
                  {n.quickbooks.error && isNoCustomer(n.quickbooks.error) && (
                    <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => navigate(`/?admin=integrations&integration=quickbooks&qbClient=${n.clientId}`)}>
                      {t("qbFix.chooseCustomer")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="h-6 text-[11px]" disabled={resend.isPending} onClick={() => resend.mutate(n.id)}>
                    <RefreshCw className="size-3" /> {t("clientCredit.resend")}
                  </Button>
                </span>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
