import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, HelpCircle, Loader2, XCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { PostureCheck } from "../../../shared/itdr";

const TONE = {
  pass: { icon: CheckCircle2, cls: "text-emerald-300", border: "border-emerald-500/20" },
  warn: { icon: AlertTriangle, cls: "text-amber-300", border: "border-amber-500/30" },
  fail: { icon: XCircle, cls: "text-red-300", border: "border-red-500/30" },
  unknown: { icon: HelpCircle, cls: "text-slate-400", border: "border-border" },
} as const;

function Ring({ score }: { score: number | null }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = score ?? 0;
  const color = score === null ? "#64748b" : score >= 80 ? "#34d399" : score >= 55 ? "#fbbf24" : "#f87171";
  return (
    <svg viewBox="0 0 120 120" className="size-32 shrink-0" role="img" aria-label={score === null ? "—" : String(score)}>
      <circle cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="10" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 60 60)" />
      <text x="60" y="66" textAnchor="middle" className="fill-current font-mono text-3xl font-semibold">{score === null ? "—" : score}</text>
    </svg>
  );
}

/** Posture tab: score and one card per check, with what it means and how to fix it */
export function PostureTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const res = useQuery({ queryKey: ["itdr", "posture", tenant], queryFn: () => api.get<{ score: number | null; checks: PostureCheck[] }>(`/itdr/tenants/${tenant}/posture`), retry: false });
  if (res.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (res.isError)
    return (
      <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
        <AlertTriangle className="size-4 shrink-0" />
        {t("itdrId.loadFailed", { code: res.error instanceof ApiError ? res.error.code : "error" })}
      </div>
    );
  const { score, checks } = res.data!;
  const verdict = score === null ? "unknown" : score >= 80 ? "good" : score >= 55 ? "fair" : "poor";
  const order = { fail: 0, warn: 1, unknown: 2, pass: 3 } as const;
  const sorted = [...checks].sort((a, b) => order[a.status] - order[b.status]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-5 rounded-xl border bg-background/40 p-5">
        <Ring score={score} />
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t("itdrId.posture.score")}</p>
          <p className="font-display text-xl font-semibold">{t(`itdrId.posture.verdict_${verdict}`)}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {(["pass", "warn", "fail", "unknown"] as const).map((s) => `${checks.filter((c) => c.status === s).length} ${t(`itdrId.posture.status_${s}`).toLowerCase()}`).join(" · ")}
          </p>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {sorted.map((c) => {
          const tone = TONE[c.status];
          const Icon = tone.icon;
          const facts = Object.entries(c.facts);
          return (
            <article key={c.key} className={cn("rounded-xl border bg-background/40 p-4", tone.border)}>
              <div className="flex items-start gap-2">
                <Icon className={cn("mt-0.5 size-5 shrink-0", tone.cls)} />
                <div className="min-w-0 flex-1">
                  <h3 className="font-medium">{t(`itdrId.posture.${c.key}.title`, { defaultValue: c.key })}</h3>
                  <p className={cn("text-xs", tone.cls)}>{t(`itdrId.posture.status_${c.status}`)}</p>
                </div>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{t(`itdrId.posture.${c.key}.help`, { defaultValue: "" })}</p>
              {c.status === "unknown" && <p className="mt-2 text-xs text-slate-400">{t("itdrId.unavailable")}</p>}
              {facts.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {facts.map(([k, v]) => (
                    <span key={k} className="rounded-md border bg-background/60 px-2 py-0.5 font-mono text-[11px]">
                      {k}: {String(v)}
                    </span>
                  ))}
                </div>
              )}
              {(c.status === "fail" || c.status === "warn") && (
                <div className="mt-3 rounded-lg border border-[color:var(--gold)]/25 bg-[color:var(--gold)]/[0.05] p-3 text-sm">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--gold)]">{t("itdrId.posture.howToFix")}</p>
                  <p className="mt-1">{t(`itdrId.posture.${c.key}.fix`, { defaultValue: "" })}</p>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
