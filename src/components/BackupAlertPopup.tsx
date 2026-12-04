import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";

type Alert = { id: string; ticketId: number; number: string; title: string; client: string; since: string; reasons: string };
type Data = { alerts: Alert[]; technicians: { id: string; name: string }[]; me: string | null };
const KEY = ["uniview", "alerts"];

/**
 * Backup alerts waiting for a technician: shown at sign-in and when a new one arrives (checked every minute).
 * "OK" hides it for this person until a new alert; taking charge or giving it to someone closes it for everybody.
 */
export function BackupAlertPopup() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<Data>("/uniview/alerts"), refetchInterval: 60_000, retry: false });
  const [who, setWho] = useState<Record<string, string>>({});
  const done = () => qc.invalidateQueries({ queryKey: KEY });
  const err = (e: unknown) => toast.error(e instanceof ApiError ? e.code : t("common.error"));
  const ack = useMutation({ mutationFn: (id: string) => api.post(`/uniview/alerts/${id}/ack`, {}), onSuccess: done, onError: err });
  const assign = useMutation({
    mutationFn: (v: { id: string; personId?: string }) => api.post<{ ticketId: number }>(`/uniview/alerts/${v.id}/assign`, v.personId ? { personId: v.personId } : {}),
    onSuccess: () => {
      toast.success(t("backupAlert.done"));
      void done();
    },
    onError: err,
  });
  const alerts = data?.alerts ?? [];
  if (!alerts.length) return null;
  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent className="max-w-xl border-red-500/50" onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogTitle className="flex items-center gap-2 text-red-300">
          <AlertTriangle className="size-5 animate-pulse" />
          {t("backupAlert.title", { count: alerts.length })}
        </DialogTitle>
        <DialogDescription>{t("backupAlert.help")}</DialogDescription>
        <div className="max-h-[60vh] space-y-3 overflow-auto">
          {alerts.map((a) => (
            <div key={a.id} className="space-y-2 rounded-xl border border-red-500/30 bg-red-500/5 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{a.client}</p>
                  <p className="truncate text-xs text-muted-foreground">{a.title}</p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(a.since)}</span>
              </div>
              {a.reasons && <p className="text-xs text-red-300">{a.reasons}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={assign.isPending || !data?.me} onClick={() => assign.mutate({ id: a.id })}>
                  {t("backupAlert.take")}
                </Button>
                <select
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                  value={who[a.id] ?? ""}
                  onChange={(e) => setWho((w) => ({ ...w, [a.id]: e.target.value }))}
                >
                  <option value="">{t("backupAlert.assignTo")}</option>
                  {data?.technicians.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <Button size="sm" variant="outline" disabled={!who[a.id] || assign.isPending} onClick={() => assign.mutate({ id: a.id, personId: who[a.id] })}>
                  {t("backupAlert.assign")}
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto" disabled={ack.isPending} onClick={() => ack.mutate(a.id)}>
                  {t("backupAlert.ok")}
                </Button>
                <Button asChild size="sm" variant="link">
                  <a href={`/tickets?t=${a.ticketId}`}>{a.number}</a>
                </Button>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
