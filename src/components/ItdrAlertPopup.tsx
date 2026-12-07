import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Eye, Siren, ShieldAlert } from "lucide-react";
import type { PopupAlert, PopupData } from "@shared/itdr";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const KEY = ["itdr", "popup"];

/**
 * ITDR security alerts for every technician: a red window that cannot be dismissed by clicking outside.
 * "Acknowledge" removes it from this person's screen (and marks the ticket); administrators can assign it,
 * and the assigned technician gets the urgent variant, where the only way out is to take it in charge.
 */
export function ItdrAlertPopup() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<PopupData>("/itdr/popup"), refetchInterval: 30_000, retry: false });
  const [who, setWho] = useState<Record<string, string>>({});
  const done = () => qc.invalidateQueries({ queryKey: KEY });
  const err = (e: unknown) => toast.error(e instanceof ApiError ? e.code : t("common.error"));
  const ack = useMutation({ mutationFn: (id: string) => api.post(`/itdr/popup/${id}/ack`, {}), onSuccess: done, onError: err });
  const assign = useMutation({
    mutationFn: (v: { id: string; personId: string }) => api.post(`/itdr/popup/${v.id}/assign`, { personId: v.personId }),
    onSuccess: () => {
      toast.success(t("itdrAlert.popup.assigned"));
      void done();
    },
    onError: err,
  });
  const take = useMutation({
    mutationFn: (id: string) => api.post(`/itdr/popup/${id}/take`, {}),
    onSuccess: () => {
      toast.success(t("itdrAlert.popup.taken"));
      void done();
    },
    onError: err,
  });

  const alerts = data?.alerts ?? [];
  if (!alerts.length) return null;
  // The emergency ones first
  const sorted = [...alerts].sort((a, b) => Number(b.assignedToMe) - Number(a.assignedToMe));
  const urgent = sorted.some((a) => a.assignedToMe);

  const card = (a: PopupAlert) => {
    const info = !a.assignedToMe && a.takenByName;
    return (
      <div className={cn("space-y-2 rounded-xl border p-3", a.assignedToMe ? "border-red-500 bg-red-500/15 ring-2 ring-red-500/60" : "border-red-500/30 bg-red-500/5")}>
        {a.assignedToMe && (
          <div className="flex items-start gap-2 rounded-lg bg-red-600 px-3 py-2 text-white">
            <Siren className="mt-0.5 size-5 shrink-0 animate-pulse" />
            <div className="min-w-0">
              <p className="text-sm font-bold">{t("itdrAlert.popup.urgent")}</p>
              {a.assignedByName && <p className="text-xs opacity-90">{t("itdrAlert.popup.urgentBy", { name: a.assignedByName })}</p>}
            </div>
          </div>
        )}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              <span className="mr-2 rounded-full border border-red-500/40 px-2 py-0.5 text-[11px] uppercase text-red-300">{t(`itdr.severity.${a.severity}`)}</span>
              {a.title}
            </p>
            <p className="mt-1 truncate text-xs text-muted-foreground">{t("itdrAlert.popup.tenant", { name: a.tenantName })}</p>
            {a.upn && <p className="truncate text-xs text-muted-foreground">{t("itdrAlert.popup.user", { upn: a.upn })}</p>}
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(a.firstSeenAt)}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {a.acknowledgedBy.length ? t("itdrAlert.popup.knownBy", { names: a.acknowledgedBy.map((k) => k.name).join(", ") }) : t("itdrAlert.popup.nobodyYet")}
        </p>
        {info && <p className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-xs text-sky-300">{t("itdrAlert.popup.takenBy", { name: a.takenByName })} — {t("itdrAlert.popup.takenInfo")}</p>}
        {a.assignedToMe && <p className="text-xs text-red-200">{t("itdrAlert.popup.urgentHelp")}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {a.assignedToMe ? (
            <Button size="sm" className="bg-red-600 text-white hover:bg-red-700" disabled={take.isPending} onClick={() => take.mutate(a.id)}>
              <ShieldAlert className="mr-1 size-4" />
              {t("itdrAlert.popup.take")}
            </Button>
          ) : (
            <Button size="sm" disabled={ack.isPending} onClick={() => ack.mutate(a.id)}>
              <Eye className="mr-1 size-4" />
              {t("itdrAlert.popup.ack")}
            </Button>
          )}
          {data?.canAssign && !a.assignedToMe && !a.takenByName && (
            <>
              <select className="h-8 rounded-md border bg-background px-2 text-xs" value={who[a.id] ?? ""} onChange={(e) => setWho((w) => ({ ...w, [a.id]: e.target.value }))}>
                <option value="">{t("itdrAlert.popup.assignTo")}</option>
                {data.technicians.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="outline" disabled={!who[a.id] || assign.isPending} onClick={() => assign.mutate({ id: a.id, personId: who[a.id]! })}>
                {t("itdrAlert.popup.assign")}
              </Button>
            </>
          )}
          {a.ticketId && (
            <Button asChild size="sm" variant="link" className="ml-auto">
              <a href={`/tickets?t=${a.ticketId}`}>{a.ticketNumber ?? t("itdrAlert.popup.ticket", { number: a.ticketId })}</a>
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      {/* z-[60]: above the backup alert window when both are open */}
      <DialogContent
        showCloseButton={false}
        className={cn("z-[60] max-w-2xl", urgent ? "border-2 border-red-500 shadow-[0_0_40px_rgba(239,68,68,0.45)]" : "border-red-500/50")}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <DialogTitle className="flex items-center gap-2 text-red-300">
          <ShieldAlert className="size-5 animate-pulse" />
          {t("itdrAlert.popup.title", { count: alerts.length })}
        </DialogTitle>
        <DialogDescription>{t("itdrAlert.popup.help")}</DialogDescription>
        <div className="max-h-[60vh] space-y-3 overflow-auto">
          {sorted.map((a) => (
            <div key={a.id}>{card(a)}</div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
