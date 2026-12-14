import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { MondaySyncMap } from "@/components/MondaySyncMap";
import { dateTime } from "@/lib/format";

type MondayStatus = { syncFrom?: string | null; pushPortal?: boolean; hasHandler: boolean; linked: number; lastRunAt: string | null; lastOk: boolean | null; lastError: string | null; counts: Record<string, number> };

/** What the coded Monday ↔ tickets sync did last, and a button to run it now (AKAB admin for a client, or the client itself). */
export function MondaySyncPanel({ base, canConfigure = false }: { base: string; canConfigure?: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ["monday-sync", base];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<MondayStatus>(base), retry: false });
  const run = useMutation({
    mutationFn: () => api.post<{ ok: boolean; error?: string }>(base, {}),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: key });
      if (!r.ok) toast.error(r.error ?? "error");
    },
    onError: () => toast.error(t("common.error", { defaultValue: "Error" })),
  });
  const [from, setFrom] = useState<string | null>(null);
  const [push, setPush] = useState<boolean | null>(null);
  const saveCfg = useMutation({
    mutationFn: () => api.put(`${base}-settings`, { syncFrom: (from ?? data?.syncFrom ?? "") || null, pushPortal: push ?? data?.pushPortal ?? false }),
    onSuccess: () => {
      setFrom(null);
      setPush(null);
      void qc.invalidateQueries({ queryKey: key });
      toast.success(t("crm.customUi.saved"));
    },
    onError: () => toast.error(t("clientIntegrations.admin.mondaySync.needsDay")),
  });
  if (!data) return null;
  const c = data.counts ?? {};
  const curFrom = from ?? data.syncFrom ?? "";
  const curPush = push ?? data.pushPortal ?? false;
  return (
    <div className="mt-3 rounded-lg border p-3 text-sm">
      <p className="font-medium">{t("clientIntegrations.admin.mondaySync.title")}</p>
      {!data.hasHandler ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("clientIntegrations.admin.mondaySync.none")}</p>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>{t("clientIntegrations.admin.mondaySync.linked", { count: data.linked })}</span>
          {data.lastRunAt && (
            <span>
              {t("clientIntegrations.admin.mondaySync.last")} : {dateTime(data.lastRunAt)} — {data.lastOk ? t("clientIntegrations.admin.mondaySync.ok") : `${t("clientIntegrations.admin.mondaySync.failed")} (${data.lastError ?? ""})`}
            </span>
          )}
          {data.lastOk && c.items !== undefined && <span>{t("clientIntegrations.admin.mondaySync.counts", { items: c.items ?? 0, created: c.created ?? 0, skipped: c.skipped ?? 0, errors: c.errors ?? 0 })}{(c.beforeStart ?? 0) > 0 && ` · ${t("clientIntegrations.admin.mondaySync.beforeStart", { count: c.beforeStart })}`} · {t("clientIntegrations.admin.mondaySync.boards", { count: c.boards ?? 0 })}</span>}
          {data.lastOk && (c.errors ?? 0) > 0 && data.lastError && <span className="w-full text-red-400">{data.lastError}</span>}
          <MondaySyncMap base={base} />
          <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("clientIntegrations.admin.mondaySync.run")}
          </Button>
        </div>
      )}
      {data.hasHandler && (
        <div className="mt-3 space-y-2 border-t pt-3 text-xs">
          <p className="font-medium text-foreground">{t("clientIntegrations.admin.mondaySync.startTitle")}</p>
          <p className="text-muted-foreground">{t("clientIntegrations.admin.mondaySync.startHelp")}</p>
          {canConfigure ? (
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                {t("clientIntegrations.admin.mondaySync.from")}
                <input type="date" value={curFrom} onChange={(e) => setFrom(e.target.value)} className="h-8 rounded-md border bg-transparent px-2" />
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={curPush} onChange={(e) => setPush(e.target.checked)} />
                {t("clientIntegrations.admin.mondaySync.push")}
              </label>
              <Button size="sm" disabled={saveCfg.isPending || (curPush && !curFrom)} onClick={() => saveCfg.mutate()}>
                {t("clientIntegrations.admin.mondaySync.save")}
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">{data.syncFrom ? `${t("clientIntegrations.admin.mondaySync.from")} ${data.syncFrom}` : t("clientIntegrations.admin.mondaySync.noStart")}</p>
          )}
          {!data.syncFrom && canConfigure && <p className="text-muted-foreground">{t("clientIntegrations.admin.mondaySync.noStart")}</p>}
          {c.pushed !== undefined && <p className="text-muted-foreground">{c.pushed} {t("clientIntegrations.admin.mondaySync.pushed")}</p>}
        </div>
      )}
    </div>
  );
}
