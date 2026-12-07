import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";

type MondayStatus = { hasHandler: boolean; linked: number; lastRunAt: string | null; lastOk: boolean | null; lastError: string | null; counts: Record<string, number> };

/** What the coded Monday ↔ tickets sync did last, and a button to run it now (AKAB admin for a client, or the client itself). */
export function MondaySyncPanel({ base }: { base: string }) {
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
  if (!data) return null;
  const c = data.counts ?? {};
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
          {data.lastOk && c.items !== undefined && <span>{t("clientIntegrations.admin.mondaySync.counts", { items: c.items ?? 0, created: c.created ?? 0, skipped: c.skipped ?? 0, errors: c.errors ?? 0 })} · {t("clientIntegrations.admin.mondaySync.boards", { count: c.boards ?? 0 })}</span>}
          <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("clientIntegrations.admin.mondaySync.run")}
          </Button>
        </div>
      )}
    </div>
  );
}
