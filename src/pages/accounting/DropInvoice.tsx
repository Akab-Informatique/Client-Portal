import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ExternalLink, FileUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";

type Fields = {
  vendorName: string;
  docNumber: string | null;
  issuedOn: string | null;
  dueOn: string | null;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  currency: string;
  paymentMethod: string | null;
  clientId: string | null;
  clientName: string | null;
  category: string | null;
  reason: string | null;
};
type ReadAnswer = { fields: Fields; aiUsed: boolean; aiError?: string; kind: string; categories: string[]; folder: string | null; sharepointError: string | null; suggestedName: string | null };
type Dropped = { id: string; vendorName: string; docNumber: string | null; dueOn: string | null; totalCents: number; currency: string; clientName: string | null; folderPath: string | null; fileName: string | null; sharepointUrl: string | null; status: "to_pay" | "paid"; source: string; reason: string | null };
type Settings = { siteHostname: string; sitePath: string; library: string; basePath: string; accountingEmail: string; inboxEnabled: boolean; inboxMailbox: string; inboxSenders: string[]; lastRun: { at: string; ok: boolean; filed: number; review: number; error?: string } | null };

const LIST_KEY = ["vendor-invoices"];
const SETTINGS_KEY = ["vendor-invoices", "settings"];
const toBase64 = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
const toCents = (v: string) => Math.round((Number(v.replace(/[\s$]/g, "").replace(",", ".")) || 0) * 100);
const fromCents = (c: number) => (c ? (c / 100).toFixed(2) : "");

/** Suivi du cash flow › Déposer une facture */
export function DropInvoice() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const can = useCan();
  const manage = can("accounting.manage");
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<{ data: string; name: string } | null>(null);
  const [read, setRead] = useState<ReadAnswer | null>(null);
  const [f, setF] = useState<Fields | null>(null);
  const [amounts, setAmounts] = useState({ subtotal: "", tax: "", total: "" });

  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`vendorInvoice.errors.${e.code}`, { defaultValue: t("vendorInvoice.errors.generic") }) : t("vendorInvoice.errors.generic"));
  const clients = useQuery({ queryKey: ["crm", "clients"], queryFn: () => api.get<{ id: string; name: string; active?: boolean }[]>("/crm/clients"), enabled: manage, staleTime: 60_000 });
  const list = useQuery({ queryKey: LIST_KEY, queryFn: () => api.get<{ items: Dropped[] }>("/vendor-invoices") });

  const reset = () => {
    setFile(null);
    setRead(null);
    setF(null);
  };
  const reader = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 10 * 1024 * 1024) throw new ApiError(400, "invoice_file_size");
      const data = await toBase64(file);
      const r = await api.post<ReadAnswer>("/vendor-invoices/read", { data });
      return { data, name: file.name, r };
    },
    onSuccess: ({ data, name, r }) => {
      setFile({ data, name });
      setRead(r);
      setF(r.fields);
      setAmounts({ subtotal: fromCents(r.fields.subtotalCents), tax: fromCents(r.fields.taxCents), total: fromCents(r.fields.totalCents) });
    },
    onError: err,
  });
  const confirm = useMutation({
    mutationFn: () => api.post<{ fileName: string; emailed: boolean }>("/vendor-invoices/confirm", { data: file!.data, fields: { ...f, subtotalCents: toCents(amounts.subtotal), taxCents: toCents(amounts.tax), totalCents: toCents(amounts.total), clientName: undefined } }),
    onSuccess: (r) => {
      toast.success(t("vendorInvoice.done", { file: r.fileName }));
      if (r.emailed) toast.success(t("vendorInvoice.doneEmail"));
      else toast.warning(t("vendorInvoice.doneNoEmail"));
      reset();
      void qc.invalidateQueries({ queryKey: LIST_KEY });
      void qc.invalidateQueries({ queryKey: ["cash-flow"] });
    },
    onError: err,
  });
  const paid = useMutation({
    mutationFn: (p: { id: string; paid: boolean }) => api.post(`/vendor-invoices/${p.id}/paid`, { paid: p.paid }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: LIST_KEY });
      void qc.invalidateQueries({ queryKey: ["cash-flow"] });
    },
    onError: err,
  });

  const set = (p: Partial<Fields>) => setF((x) => (x ? { ...x, ...p } : x));
  const pick = (files: FileList | null) => {
    const one = files?.[0];
    if (one && manage) reader.mutate(one);
  };

  return (
    <section className="space-y-4">
      {manage && (
        <div className="glass space-y-4 rounded-2xl border p-5">
          <div>
            <h2 className="text-lg font-semibold">{t("vendorInvoice.title")}</h2>
            <p className="max-w-3xl text-sm text-muted-foreground">{t("vendorInvoice.subtitle")}</p>
          </div>

          {!f && (
            <button
              type="button"
              disabled={reader.isPending}
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                pick(e.dataTransfer.files);
              }}
              className={cn("flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-6 py-10 text-sm transition-colors", over ? "border-[color:var(--gold)] bg-[color:var(--gold)]/5" : "border-border hover:border-[color:var(--gold)]/60")}
            >
              {reader.isPending ? <Loader2 className="size-6 animate-spin" /> : <FileUp className="size-6 text-[color:var(--gold)]" />}
              <span className="font-medium">{reader.isPending ? t("vendorInvoice.reading") : t("vendorInvoice.drop")}</span>
              <span className="text-xs text-muted-foreground">{t("vendorInvoice.dropHint")}</span>
            </button>
          )}
          <input ref={input} type="file" accept="application/pdf,image/png,image/jpeg" className="hidden" onChange={(e) => (pick(e.target.files), (e.target.value = ""))} />

          {f && read && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                confirm.mutate();
              }}
            >
              {!read.aiUsed && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-400">{t("vendorInvoice.aiOff", { code: read.aiError ?? "?" })}</p>}
              {read.sharepointError && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">{t("vendorInvoice.spError", { error: t(`vendorInvoice.errors.${read.sharepointError}`, { defaultValue: read.sharepointError }) })}</p>}
              <p className="text-xs text-muted-foreground">{file?.name}</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label={t("vendorInvoice.fields.vendor")}>
                  <Input required value={f.vendorName} onChange={(e) => set({ vendorName: e.target.value })} />
                </Field>
                <Field label={t("vendorInvoice.fields.number")}>
                  <Input value={f.docNumber ?? ""} onChange={(e) => set({ docNumber: e.target.value || null })} />
                </Field>
                <Field label={t("vendorInvoice.fields.method")}>
                  <Input value={f.paymentMethod ?? ""} onChange={(e) => set({ paymentMethod: e.target.value || null })} />
                </Field>
                <Field label={t("vendorInvoice.fields.issued")}>
                  <Input type="date" value={f.issuedOn ?? ""} onChange={(e) => set({ issuedOn: e.target.value || null })} />
                </Field>
                <Field label={t("vendorInvoice.fields.due")}>
                  <Input type="date" value={f.dueOn ?? ""} onChange={(e) => set({ dueOn: e.target.value || null })} />
                </Field>
                <Field label={t("vendorInvoice.fields.currency")}>
                  <Input maxLength={3} value={f.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
                </Field>
                <Field label={t("vendorInvoice.fields.subtotal")}>
                  <Input inputMode="decimal" value={amounts.subtotal} onChange={(e) => setAmounts((x) => ({ ...x, subtotal: e.target.value }))} />
                </Field>
                <Field label={t("vendorInvoice.fields.taxes")}>
                  <Input inputMode="decimal" value={amounts.tax} onChange={(e) => setAmounts((x) => ({ ...x, tax: e.target.value }))} />
                </Field>
                <Field label={t("vendorInvoice.fields.total")}>
                  <Input required inputMode="decimal" value={amounts.total} onChange={(e) => setAmounts((x) => ({ ...x, total: e.target.value }))} />
                </Field>
                <Field label={t("vendorInvoice.fields.client")}>
                  <Select value={f.clientId ?? "none"} onValueChange={(v) => set({ clientId: v === "none" ? null : v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("vendorInvoice.fields.none")}</SelectItem>
                      {(clients.data ?? []).filter((c) => c.active !== false).map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={t("vendorInvoice.fields.category")}>
                  <Select value={f.category ?? "none"} onValueChange={(v) => set({ category: v === "none" ? null : v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t("vendorInvoice.fields.noCategory")}</SelectItem>
                      {read.categories.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label={t("vendorInvoice.fields.reason")}>
                  <Input value={f.reason ?? ""} onChange={(e) => set({ reason: e.target.value || null })} />
                </Field>
              </div>
              {read.suggestedName && <p className="text-xs text-muted-foreground">{t("vendorInvoice.suggested", { name: read.suggestedName })}</p>}
              {read.folder && <p className="text-xs text-muted-foreground">{t("vendorInvoice.folder", { path: read.folder })}</p>}
              <div className="flex gap-2">
                <Button type="submit" disabled={confirm.isPending || !f.vendorName || !toCents(amounts.total)}>
                  {confirm.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
                  {t("vendorInvoice.confirm")}
                </Button>
                <Button type="button" variant="ghost" onClick={reset} disabled={confirm.isPending}>
                  {t("vendorInvoice.cancel")}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}

      <div className="glass overflow-hidden rounded-2xl border">
        <div className="border-b px-4 py-2.5">
          <h3 className="text-sm font-semibold">{t("vendorInvoice.list.title")}</h3>
        </div>
        {(list.data?.items.length ?? 0) === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">{t("vendorInvoice.list.empty")}</p>
        ) : (
          <ul className="divide-y">
            {list.data!.items.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {x.vendorName}
                    {x.docNumber ? ` · #${x.docNumber}` : ""}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[x.clientName, x.folderPath, x.fileName, x.dueOn ? t("vendorInvoice.list.due", { date: x.dueOn }) : t("vendorInvoice.list.noDue"), x.source === "email" ? t("vendorInvoice.list.fromEmail") : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span className="font-semibold tabular-nums">{money(x.totalCents, lang)}</span>
                <span className={cn("rounded-full px-2 py-0.5 text-xs", x.status === "paid" ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400")}>{t(x.status === "paid" ? "vendorInvoice.list.paid" : "vendorInvoice.list.toPay")}</span>
                {x.sharepointUrl && (
                  <a href={/^https:\/\//i.test(x.sharepointUrl ?? "") ? x.sharepointUrl : undefined} target="_blank" rel="noreferrer noopener" className="text-muted-foreground hover:text-foreground" aria-label={t("vendorInvoice.list.open")} title={t("vendorInvoice.list.open")}>
                    <ExternalLink className="size-4" />
                  </a>
                )}
                {manage && (
                  <Button size="sm" variant="outline" disabled={paid.isPending} onClick={() => paid.mutate({ id: x.id, paid: x.status !== "paid" })}>
                    {t(x.status === "paid" ? "vendorInvoice.list.markUnpaid" : "vendorInvoice.list.markPaid")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {can("admin.billing") && <DropSettings />}
    </section>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="space-y-1.5">
    <Label className="text-xs">{label}</Label>
    {children}
  </div>
);

function DropSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => api.get<Settings>("/vendor-invoices/settings") });
  const [f, setF] = useState<Settings | null>(null);
  const s = f ?? q.data;
  // one address or @domain per line (commas and spaces also split)
  const [sendersText, setSendersText] = useState<string | null>(null);
  const senders = sendersText ?? (s?.inboxSenders ?? []).join("\n");
  const save = useMutation({
    mutationFn: () =>
      api.put<Settings>("/vendor-invoices/settings", {
        siteHostname: s!.siteHostname,
        sitePath: s!.sitePath,
        library: s!.library,
        basePath: s!.basePath,
        accountingEmail: s!.accountingEmail,
        inboxEnabled: s!.inboxEnabled,
        inboxMailbox: s!.inboxMailbox,
        inboxSenders: senders.split(/[\s,;]+/).filter(Boolean),
      }),
    onSuccess: (n) => {
      qc.setQueryData(SETTINGS_KEY, n);
      setF(null);
      setSendersText(null);
      toast.success(t("vendorInvoice.settings.saved"));
    },
    onError: (e) => toast.error(e instanceof ApiError ? t(`vendorInvoice.errors.${e.code}`, { defaultValue: t("vendorInvoice.errors.generic") }) : t("vendorInvoice.errors.generic")),
  });
  if (!s) return null;
  const set = (p: Partial<Settings>) => setF({ ...s, ...p });
  return (
    <form
      className="glass max-w-2xl space-y-4 rounded-2xl border p-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div>
        <h3 className="text-base font-semibold">{t("vendorInvoice.settings.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("vendorInvoice.settings.hint")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("vendorInvoice.settings.host")}>
          <Input value={s.siteHostname} placeholder={t("vendorInvoice.settings.hostPlaceholder")} onChange={(e) => set({ siteHostname: e.target.value })} />
        </Field>
        <Field label={t("vendorInvoice.settings.sitePath")}>
          <Input value={s.sitePath} placeholder={t("vendorInvoice.settings.sitePathPlaceholder")} onChange={(e) => set({ sitePath: e.target.value })} />
        </Field>
        <Field label={t("vendorInvoice.settings.library")}>
          <Input value={s.library} onChange={(e) => set({ library: e.target.value })} />
          <p className="text-xs text-muted-foreground">{t("vendorInvoice.settings.libraryHint")}</p>
        </Field>
        <Field label={t("vendorInvoice.settings.basePath")}>
          <Input value={s.basePath} onChange={(e) => set({ basePath: e.target.value })} />
          <p className="text-xs text-muted-foreground">{t("vendorInvoice.settings.baseHint")}</p>
        </Field>
        <Field label={t("vendorInvoice.settings.email")}>
          <Input type="email" value={s.accountingEmail} onChange={(e) => set({ accountingEmail: e.target.value })} />
          <p className="text-xs text-muted-foreground">{t("vendorInvoice.settings.emailHint")}</p>
        </Field>
      </div>
      <div className="space-y-2 rounded-xl border p-3">
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          {t("vendorInvoice.settings.inbox")}
          <Switch checked={s.inboxEnabled} onCheckedChange={(v) => set({ inboxEnabled: v })} />
        </label>
        <p className="text-xs text-muted-foreground">{t("vendorInvoice.settings.inboxHint")}</p>
        {s.inboxEnabled && (
          <>
            <Field label={t("vendorInvoice.settings.mailbox")}>
              <Input type="email" value={s.inboxMailbox} onChange={(e) => set({ inboxMailbox: e.target.value })} />
            </Field>
            <Field label={t("vendorInvoice.settings.senders")}>
              <Textarea
                rows={4}
                value={senders}
                placeholder={t("vendorInvoice.settings.sendersPlaceholder")}
                onChange={(e) => {
                  setSendersText(e.target.value);
                  if (!f) setF({ ...s });
                }}
              />
              <p className="text-xs text-muted-foreground">{t("vendorInvoice.settings.sendersHint")}</p>
            </Field>
          </>
        )}
      </div>
      <Button type="submit" disabled={save.isPending || !f}>
        {t("vendorInvoice.settings.save")}
      </Button>
    </form>
  );
}
