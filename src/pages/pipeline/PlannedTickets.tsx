import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, Loader2, Pencil, Play, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { NewTicketDialog } from "@/pages/tickets/NewTicketDialog";
import type { PlannedItem, PlannedList } from "@/pages/tickets/planned";
import { PRIORITY_STYLE, fullDate, ticketErrorText, useChoiceText, type TicketList } from "@/pages/tickets/shared";
import { useTicketWorkspace } from "@/pages/tickets/workspace";

type View = "pending" | "released" | "canceled";

/** Whole days from today (Québec) to a day: 1 = tomorrow */
const daysUntil = (day: string) => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  return Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
};

/**
 * Opérations › Planifiés: the tickets written now that only become real tickets on their day. Until then they are in no ticket
 * list, gauge or report; here they can be changed, made right away, or canceled.
 */
export function PlannedTickets() {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const ws = useTicketWorkspace();
  const txt = useChoiceText();
  const canEdit = can("tickets.edit");
  const [view, setView] = useState<View>("pending");
  const [editing, setEditing] = useState<PlannedItem | null>(null);

  const list = useQuery({ queryKey: ["planned-tickets", "list", view], queryFn: () => api.get<PlannedList>(`/planned-tickets?status=${view}`), refetchInterval: 60_000 });
  // the form's lists (priorities, technicians, sources), loaded when the form opens
  const facets = useQuery({ queryKey: ["tickets", "view=mine"], queryFn: () => api.get<TicketList>("/tickets?view=mine"), enabled: canEdit && editing !== null, staleTime: 60_000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["planned-tickets"] });
  const fail = (e: unknown) => toast.error(e instanceof ApiError && e.code.startsWith("planned_") ? t(`planned.errors.${e.code}`, { defaultValue: t("common.error") }) : ticketErrorText(t, e));

  const release = useMutation({
    mutationFn: (p: PlannedItem) => api.post<{ id: number; number: string }>(`/planned-tickets/${p.id}/release`, {}),
    onSuccess: (r) => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["tickets"] });
      toast.success(t("planned.releasedNow", { number: r.number }));
    },
    onError: fail,
  });
  const cancel = useMutation({
    mutationFn: (p: PlannedItem) => api.del(`/planned-tickets/${p.id}`),
    onSuccess: () => {
      refresh();
      toast.success(t("planned.canceled"));
    },
    onError: fail,
  });
  const restore = useMutation({
    mutationFn: (p: PlannedItem) => api.post(`/planned-tickets/${p.id}/restore`, {}),
    onSuccess: () => {
      refresh();
      toast.success(t("planned.restored"));
    },
    onError: fail,
  });
  const busy = release.isPending || cancel.isPending || restore.isPending;
  const counts = list.data?.counts;
  const items = list.data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-fit items-center gap-0.5 rounded-xl border bg-background/40 p-0.5">
          {(["pending", "released", "canceled"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setView(k)} className={cn("rounded-lg px-3 py-1.5 text-sm font-medium transition-colors", view === k ? "bg-[color:var(--gold)]/15 text-primary" : "text-muted-foreground hover:text-foreground")}>
              {t(`planned.view.${k}`)} <span className="ml-1 text-xs opacity-70">{counts?.[k] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t("planned.intro")}</p>

      {list.isLoading ? (
        <Loader2 className="mx-auto mt-10 size-6 animate-spin text-muted-foreground" />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed py-14 text-center text-sm text-muted-foreground">
          <CalendarClock className="mx-auto mb-2 size-8 text-primary/60" />
          {t(`planned.empty.${view}`)}
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((p) => {
            const kind = (p.priority && facets.data?.facets.priorities.find((x) => x.value === p.priority)?.kind) || "medium";
            const label = facets.data?.facets.priorities.find((x) => x.value === p.priority);
            const n = daysUntil(p.showOn);
            return (
              <li key={p.id} className={cn("flex flex-wrap items-center gap-3 rounded-xl border bg-background/40 px-4 py-3", p.error && "border-red-500/50")}>
                <div className="w-36 shrink-0">
                  <div className="text-sm font-semibold text-primary">{fullDate(p.showOn)}</div>
                  <div className="text-xs text-muted-foreground">{view === "pending" ? (n === 1 ? t("planned.tomorrow") : n > 1 ? t("planned.inDays", { count: n }) : t("planned.today")) : p.status === "released" && p.releasedAt ? t("planned.madeOn", { date: fullDate(p.releasedAt.slice(0, 10)) }) : ""}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cn("size-2 shrink-0 rounded-full", PRIORITY_STYLE[kind as keyof typeof PRIORITY_STYLE].dot)} title={label ? txt.priority(label) : p.priority} />
                    <span className="truncate font-medium">{p.title}</span>
                    {p.ticketNumber && p.ticketId && (
                      <button type="button" onClick={() => ws.open(p.ticketId!)} className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[11px] text-primary hover:bg-accent">
                        {p.ticketNumber}
                      </button>
                    )}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {[p.companyName, p.contactName, p.assigneeName ?? t("tickets.unassigned"), t("planned.due", { date: fullDate(p.dueOn) })].filter(Boolean).join(" · ")}
                  </div>
                  {p.error && <div className="mt-1 text-xs text-red-400">{t("planned.failed", { why: p.error })}</div>}
                </div>
                {canEdit && p.status === "pending" && (
                  <div className="flex shrink-0 items-center gap-1">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm(t("planned.releaseConfirm")) && release.mutate(p)} title={t("planned.releaseNow")}>
                      <Play className="size-3.5" /> {t("planned.releaseNow")}
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8" aria-label={t("common.edit")} title={t("common.edit")} onClick={() => setEditing(p)}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8 text-red-400 hover:text-red-300" aria-label={t("planned.cancel")} title={t("planned.cancel")} disabled={busy} onClick={() => confirm(t("planned.cancelConfirm")) && cancel.mutate(p)}>
                      <X className="size-4" />
                    </Button>
                  </div>
                )}
                {canEdit && p.status === "canceled" && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => restore.mutate(p)}>
                    <RotateCcw className="size-3.5" /> {t("planned.restore")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {editing && facets.data && <NewTicketDialog planned editing={editing} open onOpenChange={(o) => !o && setEditing(null)} facets={facets.data.facets} onCreated={() => undefined} />}
    </div>
  );
}
