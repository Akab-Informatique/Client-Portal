import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Eye, Loader2, ShieldAlert, UserCheck } from "lucide-react";
import type { PopupAlert } from "@shared/itdr";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type ActionData = { alert: PopupAlert; technicians: { id: string; name: string }[]; canAssign: boolean; me: string | null; status: "open" | "taken" | "resolved" };
type Done = "ack" | "take" | "assign";

/**
 * Opened from a button of the Teams card (/alert-action?alert=<id>&do=ack|take|assign). A signed-out person lands on the
 * normal sign-in and comes back here (the address is kept). `do` only highlights a button: nothing is ever done on load.
 */
export function AlertActionPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const params = new URLSearchParams(window.location.search);
  const alertId = params.get("alert") ?? "";
  const want = params.get("do");
  const [who, setWho] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const key = ["itdr", "action", alertId];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<ActionData>(`/itdr/action/${encodeURIComponent(alertId)}`), enabled: !!alertId, retry: false });
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.code : t("common.error"));
  const after = (d: Done) => () => {
    setDone(d);
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["itdr", "popup"] });
  };
  const ack = useMutation({ mutationFn: () => api.post(`/itdr/popup/${alertId}/ack`, {}), onSuccess: after("ack"), onError: fail });
  const take = useMutation({ mutationFn: () => api.post(`/itdr/popup/${alertId}/take`, {}), onSuccess: after("take"), onError: fail });
  const assign = useMutation({ mutationFn: () => api.post(`/itdr/popup/${alertId}/assign`, { personId: who }), onSuccess: after("assign"), onError: fail });

  const shell = (children: React.ReactNode) => (
    <div className="mx-auto max-w-2xl py-6">
      <h1 className="mb-4 flex items-center gap-2 font-display text-xl font-semibold">
        <ShieldAlert className="size-5 text-red-400" />
        {t("itdrActionPage.title")}
      </h1>
      {children}
    </div>
  );

  if (!alertId) return shell(<p className="text-sm text-muted-foreground">{t("itdrActionPage.notFound")}</p>);
  if (q.isLoading)
    return shell(
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("itdrActionPage.loading")}
      </p>,
    );
  if (q.isError || !q.data) {
    const e = q.error;
    return shell(<p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{e instanceof ApiError && e.status !== 404 ? t("itdrActionPage.failed", { code: e.code }) : t("itdrActionPage.notFound")}</p>);
  }

  const { alert: a, technicians, canAssign, status } = q.data;
  const resolved = status === "resolved";
  const handled = status === "taken" || !!a.takenByName;
  const hl = (k: string) => (want === k ? "ring-2 ring-[color:var(--gold)]/70" : "");
  const doneText = done ? t(`itdrActionPage.done${done === "ack" ? "Ack" : done === "take" ? "Take" : "Assign"}`) : null;

  return shell(
    <div className="space-y-3 rounded-2xl border border-red-500/30 bg-red-500/5 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            <span className="mr-2 rounded-full border border-red-500/40 px-2 py-0.5 text-[11px] uppercase text-red-300">{t(`itdr.severity.${a.severity}`)}</span>
            {a.title}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t("itdrActionPage.tenant", { name: a.tenantName })}</p>
          {a.upn && <p className="text-xs text-muted-foreground">{t("itdrActionPage.user", { upn: a.upn })}</p>}
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">{t("itdrActionPage.seen", { when: relativeTime(a.firstSeenAt) })}</span>
      </div>
      <p className="text-xs text-muted-foreground">{a.acknowledgedBy.length ? t("itdrActionPage.knownBy", { names: a.acknowledgedBy.map((k) => k.name).join(", ") }) : t("itdrActionPage.nobodyYet")}</p>
      {a.takenByName && <p className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-xs text-sky-300">{t("itdrActionPage.takenBy", { name: a.takenByName })}</p>}
      {a.assignedToMe && !handled && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-200">{t("itdrActionPage.assignedToYou")}</p>}
      {resolved && <p className="text-sm text-muted-foreground">{t("itdrActionPage.statusResolved")}</p>}
      {handled && !resolved && !a.takenByName && <p className="text-sm text-muted-foreground">{t("itdrActionPage.statusTaken")}</p>}
      {doneText && (
        <p role="status" className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
          <CheckCircle2 className="size-4" />
          {doneText}
        </p>
      )}
      {!resolved && !done && (want === "ack" || want === "take" || want === "assign") && (
        <p className="text-xs text-muted-foreground">{t("itdrActionPage.suggested", { action: t(want === "ack" ? "itdrActionPage.doAck" : want === "take" ? "itdrActionPage.doTake" : "itdrActionPage.doAssign") })}</p>
      )}
      {!resolved && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className={cn(hl("ack"))} disabled={ack.isPending} onClick={() => ack.mutate()}>
            <Eye className="mr-1 size-4" />
            {t("itdrActionPage.doAck")}
          </Button>
          {!handled && (
            <Button size="sm" className={cn(a.assignedToMe && "bg-red-600 text-white hover:bg-red-700", hl("take"))} disabled={take.isPending} onClick={() => take.mutate()}>
              <UserCheck className="mr-1 size-4" />
              {a.assignedToMe ? t("itdrActionPage.doTakeMine") : t("itdrActionPage.doTake")}
            </Button>
          )}
          {a.ticketId && (
            <Button asChild size="sm" variant="link" className="ml-auto">
              <a href={`/tickets?t=${a.ticketId}`}>{t("itdrActionPage.ticket", { number: a.ticketNumber ?? a.ticketId })}</a>
            </Button>
          )}
        </div>
      )}
      {canAssign && !resolved && !handled && (
        <div className={cn("space-y-1.5 rounded-xl border p-3", hl("assign"))}>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={t("itdrActionPage.doAssign")} className="h-8 rounded-md border bg-background px-2 text-xs" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">{t("itdrActionPage.assignTo")}</option>
              {technicians.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <Button size="sm" variant="outline" disabled={!who || assign.isPending} onClick={() => assign.mutate()}>
              {t("itdrActionPage.assignButton")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("itdrActionPage.assignHelp")}</p>
        </div>
      )}
      <Button asChild size="sm" variant="ghost">
        <a href="/it/itdr">{t("itdrActionPage.back")}</a>
      </Button>
    </div>,
  );
}
