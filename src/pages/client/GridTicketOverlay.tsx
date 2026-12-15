import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, ExternalLink, Link2, Send, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useDraft } from "@/lib/useDraft";
import { cn } from "@/lib/utils";
import { ChoiceSelect, HelpButton, useGridError, type Choice } from "./gridShared";

type Detail = {
  id: number;
  number: string;
  title: string;
  description: string;
  companyName: string;
  source: "portal" | "monday";
  contact: string | null;
  priority: Choice;
  status: Choice;
  synced: boolean;
  mondayUrl: string | null;
  escalated: boolean;
  createdAt: string;
  updatedAt: string;
  dueAt: string | null;
  activity: { id: string; author: string; at: string; text: string; work: boolean }[];
};

const when = (iso: string | null, lang: string) => (iso ? new Date(iso).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" }) : "—");
const dayOf = (iso: string | null, lang: string) => (iso ? new Date(iso).toLocaleDateString(lang, { dateStyle: "medium" }) : "—");

/**
 * A ticket of the client grid, opened over the list as a large page (Escape or the cross closes it). Shows what was said
 * to the client only; priority and status change here like in the list; the lifebuoy asks AKAB for help.
 */
export function GridTicketOverlay({
  id,
  onClose,
  canEdit,
  canComment,
  priorities,
  statuses,
  onChanged,
}: {
  id: number | null;
  onClose: () => void;
  canEdit: boolean;
  canComment: boolean;
  priorities: Choice[];
  statuses: Choice[];
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const fail = useGridError();
  const key = ["grid", "ticket", id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Detail>(`/portal/grid/tickets/${id}`), enabled: id != null, refetchInterval: 15_000 });
  const [text, setText, clearText] = useDraft(id != null ? `grid-ticket:${id}:reply` : null);
  const endRef = useRef<HTMLDivElement>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    onChanged();
  };

  useEffect(() => {
    if (id == null) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [id, onClose]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [q.data?.activity.length]);

  const edit = useMutation({
    mutationFn: (patch: Record<string, string>) => api.patch(`/portal/grid/tickets/${id}`, patch),
    onSuccess: () => {
      toast.success(t("clientGrid.saved"));
      refresh();
    },
    onError: (e) => {
      fail(e);
      refresh();
    },
  });
  const escalate = useMutation({
    mutationFn: () => api.post(`/portal/grid/tickets/${id}/escalate`, {}),
    onSuccess: () => {
      toast.success(t("clientGrid.escalateDone"));
      refresh();
    },
    onError: fail,
  });
  const reply = useMutation({
    mutationFn: () => api.post(`/portal/grid/tickets/${id}/comments`, { text }),
    onSuccess: () => {
      clearText();
      toast.success(t("clientGrid.overlay.sent"));
      refresh();
    },
    onError: fail,
  });

  if (id == null) return null;
  const d = q.data;
  const closed = d?.status.kind === "complete";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/70 p-2 backdrop-blur-sm sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={d ? `${d.number} ${d.title}` : t("clientGrid.title")} className="flex w-full max-w-[1500px] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl">
        {/* header */}
        <div className="flex items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-xs text-amber-300">{d?.number ?? "…"}</span>
              {d && <span className={cn("rounded-full border px-2 py-0.5 text-xs", d.source === "monday" ? "border-fuchsia-500/40 text-fuchsia-400" : "border-primary/40 text-primary")}>{t(`clientGrid.source.${d.source}`)}</span>}
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold leading-tight sm:text-2xl">{d?.title ?? ""}</h2>
          </div>
          {d && <HelpButton size="md" escalated={d.escalated} canAsk={canEdit && !closed} pending={escalate.isPending} onAsk={() => escalate.mutate()} />}
          <Button variant="ghost" size="icon" aria-label={t("clientGrid.overlay.close")} onClick={onClose}>
            <X className="size-5" />
          </Button>
        </div>

        {/* what the ticket is */}
        {d && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b bg-muted/20 px-5 py-2.5 text-sm">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Building2 className="size-4" /> <span className="text-foreground">{d.companyName}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <User className="size-4" /> <span className="text-foreground">{d.contact ?? t("clientGrid.noContact")}</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("clientGrid.cols.priority")}</span>
              <ChoiceSelect value={d.priority} options={priorities} disabled={!canEdit} onPick={(k) => edit.mutate({ priority: k })} />
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("clientGrid.cols.status")}</span>
              <ChoiceSelect value={d.status} options={statuses} disabled={!canEdit} onPick={(k) => edit.mutate({ status: k })} />
            </span>
            <span className={cn("inline-flex items-center gap-1.5 text-xs", d.synced ? "text-emerald-400" : "text-muted-foreground")}>
              <Link2 className="size-3.5" /> {d.synced ? t("clientGrid.synced") : t("clientGrid.notSynced")}
            </span>
          </div>
        )}

        {/* body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="flex min-h-0 flex-col">
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
              {q.isLoading && <p className="text-sm text-muted-foreground">…</p>}
              {d && (
                <>
                  <section>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientGrid.overlay.description")}</h3>
                    <div className="whitespace-pre-wrap rounded-xl border bg-muted/10 p-4 text-sm leading-relaxed">{d.description.trim() || <span className="text-muted-foreground">{t("clientGrid.overlay.noDescription")}</span>}</div>
                  </section>
                  <section>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientGrid.overlay.conversation")}</h3>
                    {d.activity.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t("clientGrid.overlay.empty")}</p>
                    ) : (
                      <ol className="space-y-3">
                        {d.activity.map((n) => (
                          <li key={n.id} className={cn("rounded-xl border p-3.5", n.work ? "border-sky-500/30 bg-sky-500/5" : "bg-muted/10")}>
                            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-medium text-foreground">{n.author}</span>
                              {n.work && <span className="rounded-full border border-sky-500/40 px-1.5 text-sky-400">{t("clientGrid.overlay.work")}</span>}
                              <span>{when(n.at, i18n.language)}</span>
                            </div>
                            <p className="whitespace-pre-wrap text-sm leading-relaxed">{n.text}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                    <div ref={endRef} />
                  </section>
                </>
              )}
            </div>
            {d && canComment && (
              <form
                className="flex items-end gap-2 border-t px-5 py-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) reply.mutate();
                }}
              >
                <Textarea
                  rows={2}
                  value={text}
                  maxLength={6000}
                  placeholder={t("clientGrid.overlay.reply")}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) reply.mutate();
                  }}
                />
                <Button type="submit" disabled={!text.trim() || reply.isPending}>
                  <Send className="mr-1.5 size-4" /> {t("clientGrid.overlay.send")}
                </Button>
              </form>
            )}
          </div>
          {d && (
            <aside className="space-y-3 border-t px-5 py-5 text-sm lg:border-l lg:border-t-0">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientGrid.overlay.details")}</h3>
              <dl className="space-y-2">
                {[
                  [t("clientGrid.overlay.created"), when(d.createdAt, i18n.language)],
                  [t("clientGrid.overlay.updated"), when(d.updatedAt, i18n.language)],
                  [t("clientGrid.overlay.due"), dayOf(d.dueAt, i18n.language)],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="text-right">{v}</dd>
                  </div>
                ))}
              </dl>
              {d.mondayUrl && (
                <a href={d.mondayUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:underline">
                  <ExternalLink className="size-3.5" /> {t("clientGrid.overlay.openMonday")}
                </a>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
