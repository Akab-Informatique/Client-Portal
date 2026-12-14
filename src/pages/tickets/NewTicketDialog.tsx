import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, FileText, ListChecks, Loader2, Paperclip, Ticket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AiTextarea } from "@/components/AiPolish";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";
import { useCan, useMe } from "@/lib/session";
import type { PlannedItem } from "./planned";
import { cn } from "@/lib/utils";
import { fileToBase64 } from "../outlook/shared";
import { CompanyPicker, ContactPicker, useCompanies, useContracts } from "./pickers";
import { ChecklistField, type DraftItem } from "./Checklist";
import { TermPicker, type TicketTerm } from "./Term";
import { PRIORITY_STYLE, useChoiceText, type TicketList, type TicketSummary, ticketErrorText } from "./shared";

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** Same limit as the API */
const MAX_FILE = 5 * 1024 * 1024;
const sizeText = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} Ko` : `${(b / 1024 / 1024).toFixed(1)} Mo`);

/** Quick ticket creation: the essentials first, assigned to me by default. */
export function NewTicketDialog({
  open,
  onOpenChange,
  facets,
  onCreated,
  initial,
  planned = false,
  editing = null,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  facets: TicketList["facets"];
  onCreated: (id: number) => void;
  /** Pre-filled title / description (e.g. a ticket made from an email). */
  initial?: { title?: string; description?: string; companyId?: number | null; contactId?: string | null; source?: string; term?: TicketTerm };
  /** A planned ticket: the same form plus the day it appears; saved as a plan, not as a ticket (no files). */
  planned?: boolean;
  /** A planned ticket being changed */
  editing?: PlannedItem | null;
}) {
  const { t } = useTranslation();
  const txt = useChoiceText();
  const { data: companies = [] } = useCompanies();
  const qc = useQueryClient();
  const me = useMe();
  const can = useCan();
  const empty = () => ({
    companyId: editing ? String(editing.companyId) : initial?.companyId ? String(initial.companyId) : "",
    contactId: (editing ? editing.contactId : (initial?.contactId ?? null)) as string | null,
    // by hand it is a phone ticket; an email (or a text) says so
    source: editing?.source ?? initial?.source ?? "phone",
    title: (editing?.title ?? initial?.title ?? "").slice(0, 250),
    description: (editing?.description ?? initial?.description ?? "").slice(0, 8000),
    priority: editing?.priority ?? (facets.priorities.find((p) => p.kind === "medium") ?? facets.priorities[0])?.value ?? "",
    // null: not chosen yet (the client's default contract is picked once loaded); "": none
    contractId: (editing ? (editing.contractId ?? "") : null) as string | null,
    assigneeId: (editing ? (editing.assigneeId ?? "none") : me.id) as string,
    dueDate: editing?.dueOn ?? (planned ? inDays(9) : inDays(2)),
    dueTime: "17:00",
    term: (editing?.term ?? initial?.term ?? "short") as TicketTerm,
    // planned only: the day the ticket appears
    showOn: editing?.showOn ?? inDays(7),
  });
  const [checklist, setChecklist] = useState<DraftItem[]>([]);
  const [f, setF] = useState(empty);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setF(empty());
      setFiles([]);
      setChecklist(editing ? editing.checklist.map((x) => ({ text: x.text, dependsOn: x.dependsOn ?? null })) : []);
    }
  }, [open]);

  // the client's contracts: its default one is picked (still changeable)
  const { data: contracts, isFetching: loadingContracts } = useContracts(f.companyId ? Number(f.companyId) : null);
  useEffect(() => {
    if (f.contractId === null && contracts) setF((x) => ({ ...x, contractId: contracts.find((k) => k.isDefault)?.id ?? "" }));
  }, [contracts, f.contractId]);

  const addFiles = (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    for (const x of picked.filter((x) => x.size > MAX_FILE)) toast.error(t("tickets.attachTooBig", { name: x.name }));
    setFiles((old) => [...old, ...picked.filter((x) => x.size <= MAX_FILE && !old.some((o) => o.name === x.name && o.size === x.size))]);
  };

  // a planned ticket: saved as a plan (nothing is made until its day, or "create now")
  const savePlan = useMutation({
    mutationFn: () => {
      const payload = {
        showOn: f.showOn,
        title: f.title,
        description: f.description,
        companyId: Number(f.companyId),
        contactId: f.contactId,
        priority: f.priority,
        source: f.source,
        assigneeId: f.assigneeId === "none" ? null : f.assigneeId,
        contractId: f.contractId || null,
        term: f.term,
        dueOn: f.dueDate,
        checklist,
      };
      return editing ? api.put<PlannedItem>(`/planned-tickets/${editing.id}`, payload) : api.post<PlannedItem>("/planned-tickets", payload);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["planned-tickets"] });
      toast.success(t(editing ? "planned.saved" : "planned.created", { date: f.showOn }));
      onOpenChange(false);
    },
    onError: (e) => toast.error(e instanceof ApiError && ["planned_not_future", "planned_due_before", "planned_not_pending"].includes(e.code) ? t(`planned.errors.${e.code}`) : ticketErrorText(t, e)),
  });

  const create = useMutation({
    mutationFn: () =>
      api.post<TicketSummary>("/tickets", {
        ...f,
        companyId: Number(f.companyId),
        contactId: f.contactId,
        contractId: f.contractId || null,
        assigneeId: f.assigneeId === "none" ? null : f.assigneeId,
        // the due day at the time chosen (local time)
        dueAt: new Date(`${f.dueDate}T${f.dueTime || "17:00"}:00`).toISOString(),
        dueTime: undefined,
        checklist,
      }),
    onSuccess: async (tk) => {
      // the files, one at a time, once the ticket exists
      if (files.length) {
        setUploading(true);
        for (const x of files) {
          try {
            await api.post(`/tickets/${tk.id}/attachments`, { name: x.name, contentType: x.type || "application/octet-stream", data: await fileToBase64(x) });
          } catch {
            toast.error(t("tickets.attachFailed", { name: x.name }));
          }
        }
        setUploading(false);
      }
      void qc.invalidateQueries({ queryKey: ["tickets"] });
      toast.success(t("tickets.created", { number: tk.number }));
      onOpenChange(false);
      onCreated(tk.id);
    },
    onError: (e) => toast.error(ticketErrorText(t, e)),
  });
  const busy = create.isPending || uploading || savePlan.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {planned ? <CalendarClock className="size-5 text-primary" /> : <Ticket className="size-5 text-primary" />} {planned ? t(editing ? "planned.edit" : "planned.new") : t("tickets.new")}
          </DialogTitle>
          <DialogDescription>{planned ? t("planned.newText") : t("tickets.newText")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (planned) savePlan.mutate();
            else create.mutate();
          }}
        >
          {planned && (
            <div className="space-y-2 rounded-lg border border-[color:var(--gold)]/40 bg-[color:var(--gold)]/[0.06] p-3">
              <Label htmlFor="nt-show" className="flex items-center gap-1.5">
                <CalendarClock className="size-3.5 text-primary" /> {t("planned.showOn")}
              </Label>
              <Input
                id="nt-show"
                type="date"
                required
                min={inDays(1)}
                className="w-48"
                value={f.showOn}
                onChange={(e) => setF({ ...f, showOn: e.target.value, dueDate: f.dueDate < e.target.value ? e.target.value : f.dueDate })}
              />
              <p className="text-xs text-muted-foreground">{t("planned.showOnHint")}</p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="nt-company">{t("tickets.fields.company")}</Label>
              <CompanyPicker
                triggerClassName="h-9 rounded-md border bg-transparent px-3 text-sm dark:bg-input/30"
                value={companies.find((c) => String(c.id) === f.companyId) ?? null}
                companies={companies}
                canCreate={can("tickets.clients")}
                onChange={(c) => setF({ ...f, companyId: String(c.id), contactId: null, contractId: null })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="nt-contact">{t("tickets.fields.contact")}</Label>
              <ContactPicker
                triggerClassName="h-9 rounded-md border bg-transparent px-3 text-sm dark:bg-input/30"
                canCreate
                companyId={f.companyId ? Number(f.companyId) : null}
                value={f.contactId}
                onChange={(c) => setF({ ...f, contactId: c?.id ?? null })}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="nt-title">{t("tickets.fields.title")}</Label>
            <Input id="nt-title" required autoFocus maxLength={250} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Label>{t("tickets.term.label")}</Label>
            <TermPicker value={f.term} onChange={(term) => setF({ ...f, term })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="nt-desc">{t("tickets.description")}</Label>
            <AiTextarea id="nt-desc" rows={6} className="max-h-72 break-words" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <ListChecks className="size-3.5 text-primary" /> {t("tickets.checklist.title")}
            </Label>
            <ChecklistField value={checklist} onChange={setChecklist} />
          </div>

          {!planned && (
          <div className="space-y-2">
            <Label>{t("tickets.attachments")}</Label>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-left text-sm text-muted-foreground transition-colors hover:border-[color:var(--gold)]/50 hover:text-foreground",
                dragging && "border-[color:var(--gold)]/70 bg-[color:var(--gold)]/[0.06] text-foreground",
              )}
            >
              <Paperclip className="size-4 shrink-0 text-primary" />
              <span className="flex-1">{t("tickets.attachHint")}</span>
              <span className="text-[11px]">{t("tickets.attachLimit")}</span>
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {files.length > 0 && (
              <ul className="flex flex-wrap gap-1.5">
                {files.map((x) => (
                  <li key={`${x.name}-${x.size}`} className="flex max-w-full items-center gap-1.5 rounded-md border bg-background/40 py-1 pl-2 pr-1 text-xs">
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{x.name}</span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{sizeText(x.size)}</span>
                    <button
                      type="button"
                      aria-label={t("tickets.attachRemove", { name: x.name })}
                      onClick={() => setFiles((old) => old.filter((o) => o !== x))}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          )}

          <div className="space-y-2">
            <Label>{t("tickets.fields.priority")}</Label>
            <div className="grid grid-cols-4 gap-2">
              {facets.priorities.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  aria-pressed={f.priority === p.value}
                  onClick={() => setF({ ...f, priority: p.value })}
                  className={cn(
                    "flex items-center justify-center gap-1.5 rounded-lg border py-2 text-sm transition-colors",
                    f.priority === p.value ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10 font-medium" : "text-muted-foreground hover:bg-accent/50",
                  )}
                >
                  <span className={cn("size-2 rounded-full", PRIORITY_STYLE[p.kind].dot)} /> {txt.priority(p)}
                </button>
              ))}
            </div>
          </div>

          {(facets.sources ?? []).length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="nt-source">{t("tickets.fields.source")}</Label>
              <div id="nt-source" className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("tickets.fields.source")}>
                {(facets.sources ?? []).map((x) => (
                  <button
                    key={x.value}
                    type="button"
                    role="radio"
                    aria-checked={f.source === x.value}
                    onClick={() => setF({ ...f, source: x.value })}
                    className={cn(
                      "rounded-lg border px-3 py-1.5 text-sm transition-colors",
                      f.source === x.value ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10 font-medium" : "text-muted-foreground hover:bg-accent/50",
                    )}
                  >
                    {x.label ?? x.value}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="nt-contract" className="flex items-center gap-1.5">
                {t("tickets.contract")}
                {loadingContracts && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
              </Label>
              <Select value={f.contractId || "none"} onValueChange={(v) => setF({ ...f, contractId: v === "none" ? "" : v })} disabled={!f.companyId}>
                <SelectTrigger id="nt-contract" className="w-full">
                  <SelectValue>
                    {/* the name only (the list also shows "default" and the end date) */}
                    {!f.companyId ? (
                      <span className="text-muted-foreground">{t("tickets.pickCompanyFirst")}</span>
                    ) : (
                      (contracts?.find((k) => k.id === f.contractId)?.name ?? (contracts?.length ? t("tickets.noContract") : t("tickets.noContracts")))
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-72">
                  <SelectItem value="none">{contracts?.length ? t("tickets.noContract") : t("tickets.noContracts")}</SelectItem>
                  {(contracts ?? []).map((k) => (
                    <SelectItem key={k.id} value={k.id}>
                      {k.name}
                      {(k.isDefault || k.endDate) && (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          {[k.isDefault && t("tickets.contractDefault"), k.endDate && t("tickets.contractEnds", { date: k.endDate })].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="nt-assignee">{t("tickets.fields.assignee")}</Label>
              <Select value={f.assigneeId} onValueChange={(v) => setF({ ...f, assigneeId: v })}>
                <SelectTrigger id="nt-assignee" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-72">
                  <SelectItem value="none">{t("tickets.unassigned")}</SelectItem>
                  {facets.technicians.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                      {p.id === me.id && ` (${t("tickets.me")})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="nt-due">{t("tickets.fields.due")}</Label>
              <div className="flex gap-2">
                <Input id="nt-due" type="date" required min={planned ? f.showOn : undefined} className="min-w-0 flex-1" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !f.companyId || !f.title.trim()} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
              {busy && <Loader2 className="size-4 animate-spin" />} {planned ? t(editing ? "planned.saveChanges" : "planned.save") : uploading ? t("tickets.attaching") : t("tickets.create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
