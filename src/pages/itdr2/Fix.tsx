import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import type { TenantView } from "@shared/itdr";
import type { FixView } from "@shared/itdr2";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useErrorText } from "@/pages/itdr/shared";
import { TenantNeeded } from "./TenantNeeded";
import { ALL, Empty, Panel, Pill, type Tone } from "./shared2";

type Filter = "all" | "quick" | "critical";
const SEV: Record<string, string> = { critical: "text-red-300", high: "text-orange-300", medium: "text-amber-300", low: "text-sky-300" };
const STATUS: Record<string, Tone> = { pass: "green", warn: "yellow", fail: "red", unknown: "grey" };
const GRADE: Record<string, string> = { A: "text-emerald-300", B: "text-emerald-300", C: "text-amber-300", D: "text-orange-300", F: "text-red-300" };
const GROUPS = ["accounts", "admins", "access", "apps", "mail"] as const;

/** Petra's "Fix posture": score, grade, rows by group with severity, facts, status and a Review button (opens V1's posture tab) */
export function FixTab({ tenant, tenants, onPick }: { tenant: string; tenants: TenantView[]; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [, setSp] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("all");
  const q = useQuery({ queryKey: ["itdr2", "fix", tenant], queryFn: () => api.get<FixView>(`/itdr/v2/tenants/${encodeURIComponent(tenant)}/fix`), enabled: tenant !== ALL });
  if (tenant === ALL) return <TenantNeeded tenants={tenants} onPick={onPick} />;
  if (q.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (q.error || !q.data) return <Empty>{errText(q.error)}</Empty>;
  const f = q.data;
  const rows = f.rows.filter((r) => (filter === "quick" ? r.quickWin : filter === "critical" ? r.severity === "critical" : true));
  const review = () => setSp((p) => {
    const n = new URLSearchParams(p);
    n.set("v", "1");
    n.set("tab", "posture");
    n.set("tenant", tenant);
    return n;
  });

  return (
    <div className="space-y-4">
      <Panel title={t("itdr2.fix.title")} right={<span className="text-xs text-muted-foreground">{t("itdr2.fix.help")}</span>}>
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-baseline gap-3">
            <span className={cn("font-display text-6xl font-semibold", f.grade ? GRADE[f.grade] : "text-muted-foreground")}>{f.grade ?? "?"}</span>
            <div>
              <p className="text-xs text-muted-foreground">{t("itdr2.fix.score")}</p>
              <p className="font-display text-2xl font-semibold tabular-nums">{f.score ?? "-"}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Pill tone="green">{t("itdr2.fix.secure", { n: f.secure })}</Pill>
            <Pill tone="red">{t("itdr2.fix.open", { n: f.open })}</Pill>
          </div>
          <div className="ml-auto inline-flex rounded-lg border p-0.5 text-xs">
            {(["all", "quick", "critical"] as const).map((x) => (
              <button key={x} type="button" aria-pressed={filter === x} onClick={() => setFilter(x)} className={cn("rounded-md px-2.5 py-1", filter === x ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground")}>
                {t(`itdr2.fix.filter.${x}`)}
              </button>
            ))}
          </div>
        </div>
      </Panel>

      {rows.length === 0 && <Empty>{t("itdr2.fix.empty")}</Empty>}
      {GROUPS.map((g) => {
        const gr = rows.filter((r) => r.group === g);
        if (gr.length === 0) return null;
        return (
          <Panel key={g} title={t(`itdr2.fix.group.${g}`)}>
            <ul className="divide-y">
              {gr.map((r) => (
                <li key={r.key} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 basis-72">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn("text-[11px] font-semibold tracking-wide", SEV[r.severity])}>{t(`itdr2.fix.severity.${r.severity}`)}</span>
                      {r.quickWin && <Pill tone="blue">{t("itdr2.fix.quick")}</Pill>}
                    </div>
                    <h3 className="mt-0.5 text-sm font-medium">{t(`itdrId.posture.${r.key}.title`, { defaultValue: r.key })}</h3>
                    <p className="mt-1 text-xs text-muted-foreground">{t(`itdrId.posture.${r.key}.help`, { defaultValue: "" })}</p>
                    {Object.keys(r.facts).length > 0 && (
                      <p className="mt-1.5 flex flex-wrap gap-1.5">
                        {Object.entries(r.facts).map(([k, v]) => (
                          <span key={k} className="rounded border bg-background/40 px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                            {k}: {v}
                          </span>
                        ))}
                      </p>
                    )}
                  </div>
                  <Pill tone={STATUS[r.status] ?? "grey"}>{t(`itdr2.fix.status.${r.status}`)}</Pill>
                  <Button size="sm" variant="outline" onClick={review}>
                    {t("itdr2.fix.review")}
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
    </div>
  );
}
