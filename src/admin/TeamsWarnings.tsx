import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Save, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

type Settings = { enabled: boolean; hours: number; businessHoursOnly: boolean; repeatEveryHours: number; includeItdr: boolean };
type Data = { settings: Settings; teamsReady: boolean; publicUrl: boolean; pendingNow: number };
const KEY = ["admin", "teams-warnings"];
const REPEATS = [0, 6, 12, 24, 48, 72];

function Chip({ ok, children }: { ok: boolean; children: string }) {
  return <span className={cn("rounded-full border px-2.5 py-0.5 text-xs", ok ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-amber-500/40 bg-amber-500/10 text-amber-300")}>{children}</span>;
}

/** Admin › Billets: the single Teams digest for new tickets nobody touched. */
export function TeamsWarnings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const code = (e: unknown) => (e instanceof ApiError ? e.code : t("common.error"));
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<Data>("/admin/ticket-setup/teams-warnings") });
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data.settings);
  }, [q.data]);
  const save = useMutation({
    mutationFn: (v: Settings) => api.put<Data>("/admin/ticket-setup/teams-warnings", v),
    onSuccess: () => {
      toast.success(t("teamsWarn.saved"));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast.error(t("teamsWarn.saveFailed", { code: code(e) })),
  });
  const test = useMutation({
    mutationFn: () => api.post("/admin/ticket-setup/teams-warnings/test", {}),
    onSuccess: () => toast.success(t("teamsWarn.tested")),
    onError: (e) => toast.error(t("teamsWarn.testFailed", { code: code(e) })),
  });

  return (
    <section className="mb-8 rounded-2xl border bg-card/60 p-4">
      <h3 className="font-display text-base font-semibold">{t("teamsWarn.title")}</h3>
      <p className="mb-4 mt-1 text-xs text-muted-foreground">{t("teamsWarn.hint")}</p>
      {q.isLoading && <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />}
      {q.isError && <p className="text-sm text-red-400">{t("teamsWarn.loadFailed", { code: code(q.error) })}</p>}
      {q.data && s && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip ok={q.data.teamsReady}>{q.data.teamsReady ? t("teamsWarn.teamsOn") : t("teamsWarn.teamsOff")}</Chip>
            <Chip ok={q.data.publicUrl}>{q.data.publicUrl ? t("teamsWarn.urlOn") : t("teamsWarn.urlOff")}</Chip>
            <span className="ml-auto text-xs text-muted-foreground">{t("teamsWarn.pending", { count: q.data.pendingNow })}</span>
          </div>
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={s.enabled} onCheckedChange={(v) => setS({ ...s, enabled: v })} />
            {t("teamsWarn.enabled")}
          </label>
          <div className={cn("space-y-4", !s.enabled && "opacity-50")}>
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="tw-hours" className="text-sm">{t("teamsWarn.hours")}</label>
              <Input id="tw-hours" type="number" min={1} max={48} value={s.hours} onChange={(e) => setS({ ...s, hours: Math.min(48, Math.max(1, Number(e.target.value) || 1)) })} className="h-9 w-20" />
              <span className="text-xs text-muted-foreground">{t("teamsWarn.hoursHelp")}</span>
            </div>
            <div>
              <label className="flex items-center gap-3 text-sm">
                <Switch checked={s.businessHoursOnly} onCheckedChange={(v) => setS({ ...s, businessHoursOnly: v })} />
                {t("teamsWarn.businessOnly")}
              </label>
              <p className="ml-12 mt-1 text-xs text-muted-foreground">{t("teamsWarn.businessHelp")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="tw-repeat" className="text-sm">{t("teamsWarn.repeat")}</label>
              <select id="tw-repeat" value={s.repeatEveryHours} onChange={(e) => setS({ ...s, repeatEveryHours: Number(e.target.value) })} className="h-9 rounded-md border bg-transparent px-2 text-sm">
                {(REPEATS.includes(s.repeatEveryHours) ? REPEATS : [...REPEATS, s.repeatEveryHours].sort((a, b) => a - b)).map((h) => (
                  <option key={h} value={h} className="bg-background">
                    {h === 0 ? t("teamsWarn.repeatNever") : t("teamsWarn.repeatEvery", { count: h })}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={s.includeItdr} onCheckedChange={(v) => setS({ ...s, includeItdr: v })} />
              {t("teamsWarn.includeItdr")}
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => save.mutate(s)} disabled={save.isPending}>
              {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {t("teamsWarn.save")}
            </Button>
            <Button type="button" variant="outline" onClick={() => test.mutate()} disabled={test.isPending || !q.data.teamsReady}>
              {test.isPending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t("teamsWarn.test")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
