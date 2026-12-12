import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Field, useFleetMutation } from "./ui";
import type { FleetAlert } from "./types";

function AllowDialog({ alert, onClose }: { alert: FleetAlert; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const m = useFleetMutation(() => api.post(`/fleet/alerts/${alert.id}/allow`, { reason: reason.trim() }), { ok: "fleet.alertsTab.allowedDone", after: onClose });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("fleet.alertsTab.allowTitle")}</DialogTitle>
          <DialogDescription>{t("fleet.alertsTab.allowText")}</DialogDescription>
        </DialogHeader>
        <Field label={t("fleet.alertsTab.reason")}>
          <Textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} rows={3} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("fleet.common.cancel")}
          </Button>
          <Button disabled={!reason.trim() || m.isPending} onClick={() => m.mutate(undefined)}>
            {t("fleet.alertsTab.allow")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A vehicle's alerts: acknowledge, and (managers) allow an off-zone exit after the fact. */
export function AlertsTab({ vehicleId, canManage }: { vehicleId: string; canManage: boolean }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [allowing, setAllowing] = useState<FleetAlert | null>(null);
  const q = useQuery({ queryKey: ["fleet", "alerts", vehicleId, all], queryFn: () => api.get<{ alerts: FleetAlert[] }>(`/fleet/vehicles/${vehicleId}/alerts${all ? "?status=all" : ""}`), refetchInterval: 15_000 });
  const ack = useFleetMutation((id: string) => api.post(`/fleet/alerts/${id}/ack`, {}), { ok: "fleet.alertsTab.ackedDone" });
  const alerts = q.data?.alerts ?? [];
  return (
    <div className="space-y-3">
      <div className="flex gap-1">
        {[false, true].map((v) => (
          <Button key={String(v)} size="sm" variant={all === v ? "default" : "outline"} onClick={() => setAll(v)}>
            {t(v ? "fleet.alertsTab.all" : "fleet.alertsTab.onlyOpen")}
          </Button>
        ))}
      </div>
      {q.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("fleet.loading")}
        </div>
      ) : alerts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("fleet.alertsTab.none")}</p>
      ) : (
        <ul className="space-y-2">
          {alerts.map((a) => {
            const open = !a.endedAt;
            const allowed = a.closeReason?.startsWith("allowed:") ? a.closeReason.slice(8) : null;
            return (
              <li key={a.id} className={cn("rounded-xl border px-3 py-2.5", open ? "border-rose-500/40 bg-rose-500/10" : "border-border bg-card/40 opacity-80")}>
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldAlert className={cn("size-4", open ? "text-rose-400" : "text-muted-foreground")} />
                  <span className="font-medium">{t(`fleet.alertKind.${a.type}`, { defaultValue: a.type })}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {open ? t("fleet.alertsTab.open", { when: relativeTime(a.startedAt) }) : t("fleet.alertsTab.closedAt", { when: relativeTime(a.endedAt!) })}
                  {a.ackedAt && ` · ${t("fleet.alertsTab.acked", { when: relativeTime(a.ackedAt) })}`}
                </p>
                {allowed && <p className="mt-1 text-xs">{t("fleet.alertsTab.allowed", { reason: allowed })}</p>}
                {open && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {!a.ackedAt && (
                      <Button size="sm" variant="outline" disabled={ack.isPending} onClick={() => ack.mutate(a.id)}>
                        <Check className="mr-1 size-4" />
                        {t("fleet.alertsTab.ack")}
                      </Button>
                    )}
                    {canManage && a.type === "off_zone" && (
                      <Button size="sm" variant="outline" onClick={() => setAllowing(a)}>
                        {t("fleet.alertsTab.allow")}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("fleet.alertsTab.caption")}</p>
      {allowing && <AllowDialog alert={allowing} onClose={() => setAllowing(null)} />}
    </div>
  );
}
