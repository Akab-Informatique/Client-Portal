import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowUpRight, Check, Link2, Plus, Search, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Pager, pageSizeOf } from "@/components/Pager";
import { ApiError, api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { PageHeader, Pane, Segmented } from "./ui";
import { TicketOverlay } from "./ClientTicketsPage";

type Choice = { key: string; label: string; kind: string };
type Row = {
  id: number;
  number: string;
  title: string;
  source: "portal" | "monday";
  priority: Choice;
  status: Choice;
  synced: boolean;
  mondayUrl: string | null;
  escalated: boolean;
  escalatedByClient: boolean;
  companyId: number;
  companyName: string;
  contact: string | null;
  mine: boolean;
  updatedAt: string;
};
type List = { items: Row[]; total: number; page: number; pages: number; size: number };
type Options = { canEdit: boolean; canAll: boolean; ownCompanyId: number; companies: { id: number; name: string }[]; statuses: Choice[]; priorities: Choice[]; contacts: { id: string; name: string }[] };
type Tab = "open" | "closed" | "all";
const TABS: Tab[] = ["open", "closed", "all"];

const KIND_TONE: Record<string, string> = {
  complete: "border-emerald-500/40 text-emerald-400",
  new: "border-sky-500/40 text-sky-400",
  inProgress: "border-amber-500/40 text-amber-400",
  waitingCustomer: "border-violet-500/40 text-violet-400",
  waitingVendor: "border-violet-500/40 text-violet-400",
  needsAttention: "border-red-500/40 text-red-400",
  critical: "border-red-500/50 text-red-400",
  high: "border-orange-500/50 text-orange-400",
  medium: "border-amber-500/40 text-amber-400",
  low: "border-emerald-500/40 text-emerald-400",
};

function useGridError() {
  const { t } = useTranslation();
  return (e: unknown) => {
    const code = e instanceof ApiError ? e.message : "generic";
    toast.error(t(`clientGrid.errors.${code}`, { defaultValue: t("clientGrid.errors.generic") }));
  };
}

/** A select that saves as soon as it changes, coloured by the kind of its value */
function ChoiceSelect({ value, options, disabled, onPick }: { value: Choice; options: Choice[]; disabled: boolean; onPick: (key: string) => void }) {
  const list = options.some((o) => o.key === value.key) ? options : [value, ...options];
  return (
    <select
      value={value.key}
      disabled={disabled}
      onChange={(e) => onPick(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      className={cn("h-8 max-w-full rounded-md border bg-transparent px-2 text-xs font-medium outline-none focus:ring-1 focus:ring-primary", KIND_TONE[value.kind], disabled && "cursor-default appearance-none")}
    >
      {list.map((o) => (
        <option key={o.key} value={o.key} className="bg-background text-foreground">
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** The ticket's name: click to change it, Enter or the check saves, Escape puts it back */
function NameCell({ row, canEdit, onSave, onOpen }: { row: Row; canEdit: boolean; onSave: (title: string) => void; onOpen?: () => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(row.title);
  useEffect(() => setV(row.title), [row.title]);
  if (edit) {
    const save = () => {
      setEdit(false);
      if (v.trim() && v.trim() !== row.title) onSave(v.trim());
      else setV(row.title);
    };
    return (
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          value={v}
          maxLength={200}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") {
              setEdit(false);
              setV(row.title);
            }
          }}
          className="h-8"
        />
        <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0 text-emerald-400" onClick={save}>
          <Check className="size-4" />
        </Button>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">{row.number}</span>
      <button type="button" disabled={!canEdit} className={cn("min-w-0 truncate text-left text-sm font-medium", canEdit && "hover:text-primary")} title={row.title} onClick={() => setEdit(true)}>
        {row.title}
      </button>
      {onOpen && (
        <button type="button" className="shrink-0 text-muted-foreground hover:text-primary" onClick={onOpen}>
          <ArrowUpRight className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function NewTicketDialog({ open, onClose, options, onCreated }: { open: boolean; onClose: () => void; options: Options; onCreated: () => void }) {
  const { t } = useTranslation();
  const fail = useGridError();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [companyId, setCompanyId] = useState(options.ownCompanyId);
  const [contactId, setContactId] = useState("");
  const contacts = useQuery({ queryKey: ["grid", "contacts", companyId], queryFn: () => api.get<Options>(`/portal/grid/options?companyId=${companyId}`), enabled: open, staleTime: 60_000 });
  const make = useMutation({
    mutationFn: () => api.post<{ id: number; number: string }>("/portal/grid/tickets", { title, description, companyId, contactId: contactId || null }),
    onSuccess: (r) => {
      toast.success(t("clientGrid.form.created", { number: r.number }));
      setTitle("");
      setDescription("");
      setContactId("");
      onCreated();
      onClose();
    },
    onError: fail,
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("clientGrid.form.title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("clientGrid.form.title")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) make.mutate();
          }}
        >
          {options.companies.length > 1 && (
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">{t("clientGrid.form.company")}</span>
              <select value={companyId} onChange={(e) => { setCompanyId(Number(e.target.value)); setContactId(""); }} className="h-9 w-full rounded-md border bg-transparent px-2">
                {options.companies.map((c) => (
                  <option key={c.id} value={c.id} className="bg-background">
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{t("clientGrid.form.name")}</span>
            <Input autoFocus value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{t("clientGrid.form.description")}</span>
            <Textarea rows={5} value={description} maxLength={8000} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{t("clientGrid.form.contact")}</span>
            <select value={contactId} onChange={(e) => setContactId(e.target.value)} className="h-9 w-full rounded-md border bg-transparent px-2">
              <option value="" className="bg-background">
                {t("clientGrid.form.none")}
              </option>
              {(contacts.data?.contacts ?? options.contacts).map((c) => (
                <option key={c.id} value={c.id} className="bg-background">
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex justify-end">
            <Button type="submit" disabled={!title.trim() || make.isPending}>
              {t("clientGrid.form.create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Client portal › Billets for a company with the custom ticket interface (Icodev and its children): one row per ticket,
 * name / priority / status edited in place, Monday sync and "escalated to AKAB" shown.
 */
export function ClientGridPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const fail = useGridError();
  const [params, setParams] = useSearchParams();
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
        if (!("page" in patch)) p.delete("page");
        return p;
      },
      { replace: true },
    );
  const status = (TABS.includes(params.get("status") as Tab) ? params.get("status") : "open") as Tab;
  const q = params.get("q") ?? "";
  const companyId = params.get("co") ?? "";
  const esc = params.get("esc") ?? "";
  const source = params.get("src") ?? "";
  const page = Math.max(1, Math.floor(Number(params.get("page"))) || 1);
  const size = pageSizeOf(params.get("size"), 25);
  const openId = Number(params.get("t")) || null;
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState(q);
  useEffect(() => {
    const h = window.setTimeout(() => search !== q && set({ q: search || null }), 300);
    return () => window.clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const options = useQuery({ queryKey: ["grid", "options"], queryFn: () => api.get<Options>("/portal/grid/options"), staleTime: 5 * 60_000 });
  const qs = new URLSearchParams({ status, size: String(size), page: String(page) });
  if (q.trim()) qs.set("q", q.trim());
  if (companyId) qs.set("companyId", companyId);
  if (esc) qs.set("escalated", esc);
  if (source) qs.set("source", source);
  const key = ["grid", "tickets", qs.toString()];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<List>(`/portal/grid/tickets?${qs}`), refetchInterval: 30_000, placeholderData: (p) => p });
  const refresh = () => qc.invalidateQueries({ queryKey: ["grid", "tickets"] });
  const edit = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: Record<string, string> }) => api.patch(`/portal/grid/tickets/${id}`, patch),
    onSuccess: () => {
      toast.success(t("clientGrid.saved"));
      void refresh();
    },
    onError: (e) => {
      fail(e);
      void refresh();
    },
  });
  const escalate = useMutation({
    mutationFn: (id: number) => api.post(`/portal/grid/tickets/${id}/escalate`, {}),
    onSuccess: () => {
      toast.success(t("clientGrid.escalateDone"));
      void refresh();
    },
    onError: fail,
  });

  const o = options.data;
  const canEdit = Boolean(o?.canEdit);
  const multi = (o?.companies.length ?? 0) > 1;
  const items = list.data?.items ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Ticket}
        eyebrow={t("clientGrid.eyebrow")}
        title={t("clientGrid.title")}
        subtitle={t("clientGrid.subtitle")}
        actions={
          canEdit && o ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 size-4" /> {t("clientGrid.newTicket")}
            </Button>
          ) : undefined
        }
      />

      <Pane className="flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("clientGrid.search")} className="pl-9" />
        </div>
        <Segmented id="grid-status" value={status} options={TABS.map((v) => ({ value: v, label: t(`clientGrid.tabs.${v}`) }))} onChange={(v) => set({ status: v === "open" ? null : v })} />
        {multi && (
          <select value={companyId} onChange={(e) => set({ co: e.target.value || null })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
            <option value="" className="bg-background">
              {t("clientGrid.allCompanies")}
            </option>
            {o!.companies.map((c) => (
              <option key={c.id} value={c.id} className="bg-background">
                {c.name}
              </option>
            ))}
          </select>
        )}
        <select value={esc} onChange={(e) => set({ esc: e.target.value || null })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
          <option value="" className="bg-background">{t("clientGrid.escFilter.all")}</option>
          <option value="1" className="bg-background">{t("clientGrid.escFilter.yes")}</option>
          <option value="0" className="bg-background">{t("clientGrid.escFilter.no")}</option>
        </select>
        <select value={source} onChange={(e) => set({ src: e.target.value || null })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
          <option value="" className="bg-background">{t("clientGrid.sourceFilter.all")}</option>
          <option value="portal" className="bg-background">{t("clientGrid.sourceFilter.portal")}</option>
          <option value="monday" className="bg-background">{t("clientGrid.sourceFilter.monday")}</option>
        </select>
      </Pane>

      <Pane className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">{t("clientGrid.cols.ticket")}</th>
                {multi && <th className="px-3 py-2.5">{t("clientGrid.cols.company")}</th>}
                <th className="px-3 py-2.5">{t("clientGrid.cols.source")}</th>
                <th className="px-3 py-2.5">{t("clientGrid.cols.priority")}</th>
                <th className="px-3 py-2.5">{t("clientGrid.cols.status")}</th>
                <th className="px-3 py-2.5">{t("clientGrid.cols.synced")}</th>
                <th className="px-3 py-2.5">{t("clientGrid.cols.escalated")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.isLoading && (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">…</td>
                </tr>
              )}
              {!list.isLoading && items.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-10 text-center text-muted-foreground">{t("clientGrid.empty")}</td>
                </tr>
              )}
              {items.map((r) => (
                <tr key={r.id} className="hover:bg-muted/20">
                  <td className="max-w-[28rem] px-4 py-2">
                    <NameCell row={r} canEdit={canEdit} onSave={(title) => edit.mutate({ id: r.id, patch: { title } })} onOpen={r.companyId === o?.ownCompanyId ? () => set({ t: String(r.id) }) : undefined} />
                  </td>
                  {multi && <td className="px-3 py-2 text-xs text-muted-foreground">{r.companyName}</td>}
                  <td className="px-3 py-2">
                    <span className={cn("rounded-full border px-2 py-0.5 text-xs", r.source === "monday" ? "border-fuchsia-500/40 text-fuchsia-400" : "border-primary/40 text-primary")}>{t(`clientGrid.source.${r.source}`)}</span>
                  </td>
                  <td className="px-3 py-2">
                    <ChoiceSelect value={r.priority} options={o?.priorities ?? []} disabled={!canEdit} onPick={(k) => edit.mutate({ id: r.id, patch: { priority: k } })} />
                  </td>
                  <td className="px-3 py-2">
                    <ChoiceSelect value={r.status} options={o?.statuses ?? []} disabled={!canEdit} onPick={(k) => edit.mutate({ id: r.id, patch: { status: k } })} />
                  </td>
                  <td className="px-3 py-2">
                    {r.synced ? (
                      r.mondayUrl ? (
                        <a href={r.mondayUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline" title={t("clientGrid.synced")}>
                          <Link2 className="size-3.5" /> {t("clientGrid.synced")}
                        </a>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                          <Link2 className="size-3.5" /> {t("clientGrid.synced")}
                        </span>
                      )
                    ) : (
                      <span className="text-xs text-muted-foreground">{t("clientGrid.notSynced")}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {r.escalated ? (
                      <span className="rounded-full border border-primary/50 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{t("clientGrid.escalatedYes")}</span>
                    ) : canEdit && r.status.kind !== "complete" ? (
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={escalate.isPending} onClick={() => window.confirm(t("clientGrid.escalateConfirm")) && escalate.mutate(r.id)}>
                        {t("clientGrid.escalateBtn")}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{t("clientGrid.escalatedNo")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager total={list.data?.total ?? 0} page={page} size={size} onPage={(p) => set({ page: p > 1 ? String(p) : null })} onSize={(s) => set({ size: String(s) })} />
      </Pane>

      {o && <NewTicketDialog open={creating} onClose={() => setCreating(false)} options={o} onCreated={() => void refresh()} />}
      <TicketOverlay id={openId} onClose={() => set({ t: null })} contact={null} />
    </div>
  );
}
