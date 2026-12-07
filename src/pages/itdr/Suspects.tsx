import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Search, ShieldAlert, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Suspect, SuspectsView } from "@shared/itdr";
import { ActionButton, SEVERITY_STYLE, useErrorText, useItdrRights } from "./shared";
import { UserDrawer } from "./UserDrawer";

const LEVELS = ["critical", "high", "medium", "low"] as const;
const RING: Record<Suspect["level"], string> = { critical: "#f87171", high: "#fb923c", medium: "#fbbf24", low: "#38bdf8" };

function ScoreRing({ score, level }: { score: number; level: Suspect["level"] }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 56 56" className="size-14 shrink-0" role="img" aria-label={String(score)}>
      <circle cx="28" cy="28" r={r} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="5" />
      <circle cx="28" cy="28" r={r} fill="none" stroke={RING[level]} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.min(100, score) / 100) * c} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="33" textAnchor="middle" className="fill-foreground font-mono text-[15px] font-semibold">{score}</text>
    </svg>
  );
}

/** Analyse tab: who looks suspicious right now, from the stored snapshot (no Microsoft call) */
export function SuspectsTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const { respond } = useItdrRights();
  const [level, setLevel] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const res = useQuery({ queryKey: ["itdr", "suspects", tenant], queryFn: () => api.get<SuspectsView>(`/itdr/tenants/${encodeURIComponent(tenant)}/suspects`), retry: false });
  const refresh = useMutation({
    mutationFn: async () => {
      await api.post(`/itdr/tenants/${encodeURIComponent(tenant)}/collect`);
      await qc.invalidateQueries({ queryKey: ["itdr"] });
    },
    onSuccess: () => toast.success(t("itdrSuspects.refreshed")),
    onError: (e) => toast.error(errText(e)),
  });

  if (res.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (res.isError || !res.data)
    return (
      <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
        <AlertTriangle className="size-4" />
        {t("itdrSuspects.loadFailed", { code: res.error instanceof ApiError ? res.error.code : "error" })}
      </div>
    );

  const v = res.data;
  const worst = v.items[0]?.level;
  const tone = v.items.length === 0 ? "good" : worst === "critical" || worst === "high" ? "bad" : "warn";
  const needle = q.trim().toLowerCase();
  const shown = v.items.filter((s) => (!level || s.level === level) && (!needle || s.upn.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle)));

  return (
    <div className="space-y-4">
      <div className={cn("flex flex-wrap items-center gap-4 rounded-2xl border p-5", tone === "good" ? "border-emerald-500/30 bg-emerald-500/5" : tone === "warn" ? "border-amber-500/30 bg-amber-500/5" : "border-red-500/30 bg-red-500/5")}>
        <span className={cn("flex size-12 items-center justify-center rounded-xl", tone === "good" ? "bg-emerald-500/15 text-emerald-300" : tone === "warn" ? "bg-amber-500/15 text-amber-300" : "bg-red-500/15 text-red-300")}>
          {tone === "good" ? <CheckCircle2 className="size-6" /> : <ShieldAlert className="size-6" />}
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <p className={cn("font-display text-xl font-semibold", tone === "good" ? "text-emerald-300" : tone === "warn" ? "text-amber-300" : "text-red-300")}>
            {v.items.length === 0 ? t("itdrSuspects.none") : t("itdrSuspects.some", { count: v.items.length })}
          </p>
          <p className="text-sm text-muted-foreground">{v.items.length === 0 ? t("itdrSuspects.noneHelp", { n: v.analysed }) : t("itdrSuspects.someHelp", { n: v.analysed, clean: v.clean })}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("itdrSuspects.intro")}</p>
        </div>
        {respond && (
          <Button disabled={refresh.isPending} onClick={() => refresh.mutate()}>
            {refresh.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <RefreshCw className="mr-1 size-4" />}
            {refresh.isPending ? t("itdrSuspects.running") : t("itdrSuspects.run")}
          </Button>
        )}
      </div>

      {v.unavailable.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-300">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p>{t("itdrSuspects.unavailable")}</p>
            <p className="text-xs text-muted-foreground">{v.unavailable.map((c) => t(`itdr.capabilities.${c}`)).join(" · ")}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("itdrSuspects.search")} className="pl-8" />
        </div>
        <select value={level} onChange={(e) => setLevel(e.target.value)} className="h-9 rounded-md border bg-transparent px-2 text-sm" aria-label={t("itdrSuspects.allLevels")}>
          <option value="" className="bg-background">{t("itdrSuspects.allLevels")}</option>
          {LEVELS.map((l) => (
            <option key={l} value={l} className="bg-background">{t(`itdrSuspects.level.${l}`)}</option>
          ))}
        </select>
      </div>

      {shown.length === 0 && v.items.length > 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t("itdrSuspects.empty")}</p>}

      <ul className="space-y-3">
        {shown.map((s) => (
          <li key={s.userId} className="rounded-xl border bg-background/40 p-4">
            <div className="flex flex-wrap items-start gap-4">
              <ScoreRing score={s.score} level={s.level} />
              <div className="min-w-0 flex-1 basis-64 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-medium">{s.name || s.upn}</p>
                  <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", SEVERITY_STYLE[s.level].pill)}>{t(`itdrSuspects.level.${s.level}`)}</span>
                  {s.openAlerts > 0 && <span className="rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[11px] text-red-300">{t("itdrSuspects.openAlerts", { count: s.openAlerts })}</span>}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {s.upn} · {s.lastSignInAt ? t("itdrSuspects.lastSignIn", { when: relativeTime(s.lastSignInAt) }) : t("itdrSuspects.neverSignedIn")}
                </p>
                {s.roles.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {s.roles.map((r) => (
                      <span key={r} className="rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground">{r}</span>
                    ))}
                  </div>
                )}
                <ul className="space-y-1">
                  {s.signals.map((g) => (
                    <li key={g.key} className="flex items-start gap-2 text-sm">
                      <span className="mt-0.5 shrink-0 rounded bg-accent px-1.5 font-mono text-[11px]" title={t("itdrSuspects.score")}>+{g.weight}</span>
                      <span>{g.text}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" onClick={() => setOpen(s.userId)}>
                    <User className="mr-1 size-4" />
                    {t("itdrSuspects.openUser")}
                  </Button>
                  {s.recommended.map((a) => (
                    <ActionButton key={a} tenant={tenant} userId={s.userId} action={a} who={s.name || s.upn} />
                  ))}
                </div>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <UserDrawer tenant={tenant} userId={open} onClose={() => setOpen(null)} />
    </div>
  );
}
