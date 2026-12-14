import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Info, Minus, Plus, Trash2, Users, X } from "lucide-react";
import { ChargesTile } from "./ProjCharges";
import { projDock } from "@/lib/projDock";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { usePeople } from "@/pages/pipeline/TaskDialog";
import { PickEntryDialog } from "./PickEntryDialog";
import { ProjTaskDialog } from "./ProjTaskDialog";
import { ProjInfoDialog } from "./ProjInfoDialog";
import { ProjComposer } from "./ProjComposer";
import { ProjTimerChip } from "./ProjTimerChip";
import { ProjNotes } from "./ProjNotes";
import { WatchReminder, useWatchOnOpen } from "@/components/WatchReminder";
import { BankBillStrip } from "./ProjBankBill";
import { DeliveredActions, DeliverButton, useFinishProject, DeliveryReviewersButton, ProjNotifyButton } from "./ProjDelivery";
import { ProjCalendar } from "./ProjCalendar";
import { ProjSide } from "./ProjSide";
import { ProjGauge } from "./ProjGauge";
import { ProjTasks, projError, initials } from "./ProjTasks";
import { useTicketWorkspace } from "@/pages/tickets/workspace";
import { useProject, type ProjDetail, type ProjStatus, type ProjTask, type ProjTimer } from "./shared";

const STATUSES: ProjStatus[] = ["planning", "active", "waiting_customer", "waiting_vendor", "done"]; // both waiting ones read "En attente": the vendor one is offered only to a project that already has it
const inputCls = "h-9 rounded-md border bg-transparent px-2 text-sm outline-none focus:ring-2 focus:ring-violet-500/40 disabled:opacity-60";
const tileCls = "glass flex min-w-[9rem] items-center gap-3 rounded-2xl border border-violet-500/25 px-3 py-2 text-left transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent";

/** Project name, edited in place: saved on blur or Enter, put back on Escape */
function InlineName({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (v: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  const cancelled = useRef(false);
  useEffect(() => setText(value), [value]);

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setText(value);
      return;
    }
    const v = text.trim();
    if (!v) {
      setText(value);
      return;
    }
    if (v !== value) onSave(v);
  };

  return (
    <input
      aria-label={t("proj.name")}
      title={disabled ? undefined : t("proj.nameHint")}
      value={text}
      disabled={disabled}
      maxLength={200}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          (e.target as HTMLInputElement).blur();
        }
      }}
      className="-mx-2 w-full rounded-md bg-transparent px-2 py-1 text-2xl font-semibold outline-none hover:bg-white/5 focus:bg-white/5 focus:ring-2 focus:ring-violet-500/40 disabled:opacity-100"
    />
  );
}

/** The team: lead, members, add or remove people (memberIds), change the lead */
function TeamTile({ project, canEdit, onSave }: { project: ProjDetail; canEdit: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const people = usePeople();
  const [pick, setPick] = useState("");
  const members = project.members.filter((m) => m.id !== project.lead?.id);
  const count = new Set([...(project.lead ? [project.lead.id] : []), ...members.map((m) => m.id)]).size;
  const candidates = (people.data ?? []).filter((p) => p.id !== project.lead?.id && !members.some((m) => m.id === p.id));

  const addMember = (id: string) => {
    if (!id) return;
    onSave({ memberIds: [...members.map((m) => m.id), id] });
    setPick("");
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={tileCls} aria-label={t("proj.team.title")}>
          <Users className="size-5 shrink-0 text-violet-300" aria-hidden />
          <span className="min-w-0">
            <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("proj.tile.team")}</span>
            <span className="block text-sm">{t("proj.tile.teamCount", { count })}</span>
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-3" align="start">
        <div className="text-sm font-semibold">{t("proj.team.title")}</div>
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("proj.team.lead")}</div>
          {canEdit ? (
            <select className={cn(inputCls, "w-full")} value={project.lead?.id ?? ""} onChange={(e) => onSave({ leadId: e.target.value || null })} aria-label={t("proj.team.lead")}>
              <option value="">—</option>
              {project.lead && !(people.data ?? []).some((p) => p.id === project.lead?.id) && <option value={project.lead.id}>{project.lead.name}</option>}
              {(people.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="text-sm">{project.lead?.name ?? "—"}</div>
          )}
          <p className="text-[11px] text-muted-foreground">{t("proj.team.leadHint")}</p>
        </div>
        <ul className="max-h-56 space-y-1 overflow-y-auto">
          {members.length === 0 && <li className="text-xs text-muted-foreground">{t("proj.team.none")}</li>}
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-white/5">
              <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-violet-500/20 text-[10px] font-semibold text-violet-200">
                {initials(m.name)}
              </span>
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              {canEdit && (
                <button
                  type="button"
                  aria-label={t("proj.team.remove", { name: m.name })}
                  title={t("proj.team.remove", { name: m.name })}
                  onClick={() => onSave({ memberIds: members.filter((x) => x.id !== m.id).map((x) => x.id) })}
                  className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-red-500/10 hover:text-red-300"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="flex items-center gap-2">
            <select className={cn(inputCls, "min-w-0 flex-1")} value={pick} onChange={(e) => addMember(e.target.value)} aria-label={t("proj.team.add")}>
              <option value="">{t("proj.team.pick")}</option>
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The opened project: a near full-screen window (violet, "Projet" tag) with the header tiles,
 * the task list and notes on the left, the calendar and the client card on the right.
 */
/** A project turned into a long-term ticket opens that ticket instead */
export function ProjView({ id, onClose }: { id: string; onClose: () => void }) {
  const ws = useTicketWorkspace();
  const { data } = useProject(id);
  const converted = (data as { convertedTicketId?: number } | undefined)?.convertedTicketId ?? null;
  useEffect(() => {
    if (converted) {
      ws.open(converted);
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [converted]);
  if (converted) return null;
  return <ProjViewBody id={id} onClose={onClose} />;
}

function ProjViewBody({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: d, isLoading, isError } = useProject(id);
  useWatchOnOpen("proj", id);
  // an open project is no longer waiting in the drawer
  useEffect(() => projDock.remove(id), [id]);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [askTask, setAskTask] = useState<ProjTask | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  // an open project with no task left to do: a warning once when it is opened (not while it is being started)
  const [params] = useSearchParams();
  const [warnedNoTask, setWarnedNoTask] = useState(false);
  const noTaskAlert = Boolean(d) && !warnedNoTask && params.get("kickoff") !== "1" && d!.status !== "done" && d!.status !== "cancelled" && d!.status !== "delivered" && d!.tasks.every((x) => x.status === "done");

  const canEdit = can("proj.edit");
  // closing with a timer going asks: enter the time, throw it away, or wait (minimize to the drawer)
  const [closing, setClosing] = useState(false);
  const [, setParams] = useSearchParams();
  // under 3 minutes (a project only looked at), the time is thrown away without asking, like a ticket's
  const timerSeconds = (tm: ProjTimer) => tm.baseSeconds + (tm.paused ? 0 : Math.max(0, (Date.now() - new Date(tm.startedAt).getTime()) / 1000));
  const requestClose = () => {
    if (!d?.timer || !canEdit) return onClose();
    if (timerSeconds(d.timer) < 180) return discardTimer.mutate();
    setClosing(true);
  };
  const discardTimer = useMutation({
    mutationFn: () => api.post(`/proj/${id}/timer/discard`, {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["proj"] });
      setClosing(false);
      onClose();
    },
    onError: (e) => toast.error(projError(t, e)),
  });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch<ProjDetail>(`/proj/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["proj"] }),
    onError: (e) => toast.error(projError(t, e)),
  });

  const finishProject = useFinishProject(d ?? ({ id, billing: { prepaid: true }, soldHours: 1 } as unknown as ProjDetail));

  const remove = useMutation({
    mutationFn: () => api.del<{ deleted: boolean }>(`/proj/${id}`),
    onSuccess: () => {
      toast.success(t("proj.delete.done"));
      void qc.invalidateQueries({ queryKey: ["proj"] });
      onClose();
    },
    onError: (e) => toast.error(projError(t, e)),
  });

  const askRemove = async () => {
    if (!d) return;
    const ok = await confirm({ title: t("proj.delete.title"), description: t("proj.delete.text"), confirmLabel: t("common.delete"), destructive: true });
    if (ok) remove.mutate();
  };

  return (
    <>
      {noTaskAlert && (
        <Dialog open onOpenChange={() => setWarnedNoTask(true)}>
          <DialogContent className="max-w-md border-amber-400/50">
            <DialogTitle className="text-amber-300">{t("projList.noTaskTitle")}</DialogTitle>
            <DialogDescription>{t("projList.noTaskText")}</DialogDescription>
            <div className="flex justify-end">
              <Button onClick={() => setWarnedNoTask(true)}>OK</Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {closing && d && (
        <Dialog open onOpenChange={(o) => !o && setClosing(false)}>
          <DialogContent className="max-w-md border-violet-500/50">
            <DialogTitle className="flex items-center gap-2"><Clock className="size-4 text-violet-300" aria-hidden />{t("proj.closeTimer.title")}</DialogTitle>
            <DialogDescription>{t("proj.closeTimer.text")}</DialogDescription>
            <div className="flex flex-col gap-2">
              <Button
                onClick={() => {
                  setClosing(false);
                  setParams((p) => {
                    const n = new URLSearchParams(p);
                    n.set("time", "1");
                    return n;
                  }, { replace: true });
                }}
              >
                {t("proj.closeTimer.enter")}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  projDock.add({ id: d.id, number: d.number, name: d.name });
                  setClosing(false);
                  onClose();
                }}
              >
                {t("proj.closeTimer.later")}
              </Button>
              <Button variant="ghost" className="text-red-300 hover:text-red-200" disabled={discardTimer.isPending} onClick={() => discardTimer.mutate()}>
                {t("proj.closeTimer.discard")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      <Dialog open onOpenChange={(o) => !o && requestClose()}>
        <DialogContent
          showCloseButton={false}
          className="glass flex h-[min(94vh,1100px)] w-[min(1500px,calc(100vw-1.5rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl border border-t-4 border-violet-500/40 border-t-violet-500 p-0 sm:max-w-none"
        >
          <DialogTitle className="sr-only">{d ? `${d.number} · ${d.name}` : t("proj.tag")}</DialogTitle>
          <DialogDescription className="sr-only">{t("proj.tag")}</DialogDescription>

          {isLoading && <div className="p-8 text-sm text-muted-foreground">{t("proj.loading")}</div>}
          {isError && <div className="p-8 text-sm text-red-300">{t("proj.loadError")}</div>}

          {d && (
            <>
              <header className="flex flex-wrap items-start gap-4 border-b border-white/10 p-5">
                <div className="min-w-[16rem] flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-violet-200 tabular-nums">{d.number}</span>
                    <span className="rounded-full border border-violet-500/40 px-2 py-0.5 text-[11px] uppercase tracking-wide text-violet-300">{t("proj.tag")}</span>
                  </div>
                  <InlineName value={d.name} disabled={!canEdit} onSave={(name) => save.mutate({ name })} />
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="space-y-1">
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("proj.status")}</span>
                      <select className={inputCls} value={d.status} disabled={!canEdit || (d.status === "delivered" && !d.canManage)} onChange={(e) => (e.target.value === "done" && d.status !== "done" ? finishProject.finish() : save.mutate({ status: e.target.value }))}>
                        {(d.status === "delivered" ? [...STATUSES.slice(0, 4), "delivered" as ProjStatus, "done" as ProjStatus] : STATUSES).filter((s) => s !== "waiting_vendor" || d.status === "waiting_vendor").map((s) => (
                          <option key={s} value={s}>
                            {t(`proj.statusValue.${s}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {finishProject.dialog}
                    <label className="space-y-1">
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("proj.due")}</span>
                      <input
                        type="date"
                        className={inputCls}
                        value={d.dueDate ?? ""}
                        disabled={!canEdit}
                        onChange={(e) => save.mutate({ dueDate: e.target.value || null })}
                      />
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-stretch gap-3">
                  <TeamTile project={d} canEdit={canEdit} onSave={(body) => save.mutate(body)} />
                  <ProjGauge worked={d.worked.hours} sold={d.soldHours} canEdit={canEdit} onSaveSold={(hours) => save.mutate({ soldHours: hours })} />
                  <ChargesTile d={d} canEdit={canEdit} className={tileCls} />
                  <button type="button" className={tileCls} onClick={() => setInfoOpen(true)}>
                    <Info className="size-5 shrink-0 text-violet-300" aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{t("proj.tile.info")}</span>
                      <span className="block text-[11px] text-muted-foreground">{t("proj.tile.infoHint")}</span>
                    </span>
                  </button>
                </div>

                <ProjTimerChip project={d} />

                <WatchReminder kind="proj" id={d.id} info={d} canEdit={canEdit} compact />

                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                  <DeliverButton project={d} canEdit={canEdit} />
                  {canEdit && <ProjNotifyButton project={d} />}
                  {d.canManage && <DeliveryReviewersButton />}
                  {d.canManage && (
                    <Button type="button" variant="ghost" size="icon" aria-label={t("proj.delete.button")} title={t("proj.delete.button")} onClick={() => void askRemove()} disabled={remove.isPending}>
                      <Trash2 className="size-4 text-red-300" aria-hidden />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("proj.minimize")}
                    title={t("proj.minimize")}
                    onClick={() => {
                      projDock.add({ id: d.id, number: d.number, name: d.name });
                      onClose();
                    }}
                  >
                    <Minus className="size-4" aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={t("proj.close")} title={t("proj.close")} onClick={requestClose}>
                    <X className="size-4" aria-hidden />
                  </Button>
                </div>
              </header>

              <BankBillStrip project={d} />
              {d.status === "delivered" && (
                <div className="flex flex-wrap items-center gap-2 border-b border-teal-400/30 bg-teal-500/10 px-5 py-2 text-sm text-teal-100">
                  {t("projDeliver.deliver.banner")}
                  <DeliveredActions project={d} />
                </div>
              )}
              {d.status === "done" && (
                <div className="flex flex-wrap items-center gap-2 border-b border-emerald-400/30 bg-emerald-500/10 px-5 py-2 text-sm text-emerald-100">
                  {t("projMgmt.closedBanner")}
                  <DeliveredActions project={d} closeButton={false} />
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <div className="grid gap-5 lg:grid-cols-3">
                  <div className="min-w-0 space-y-5 lg:col-span-2">
                    <ProjTasks project={d} onOpenTask={(tid) => setTaskId(tid)} onAskDone={(task) => setAskTask(task)} />
                    <ProjComposer project={d} />
                    <ProjNotes project={d} onOpenTask={(tid) => setTaskId(tid)} />
                  </div>
                  <div className="min-w-0 space-y-5">
                    <ProjCalendar project={d} onOpenTask={(tid) => setTaskId(tid)} />
                    <ProjSide project={d} />
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {d && taskId && <ProjTaskDialog project={d} taskId={taskId} onClose={() => setTaskId(null)} />}
      {d && askTask && <PickEntryDialog project={d} task={askTask} onClose={() => setAskTask(null)} />}
      {d && infoOpen && <ProjInfoDialog project={d} onClose={() => setInfoOpen(false)} />}
    </>
  );
}
