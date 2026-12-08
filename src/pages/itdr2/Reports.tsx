import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { TenantView } from "@shared/itdr";
import type { ReportingView } from "@shared/itdr2";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useErrorText } from "@/pages/itdr/shared";
import { TenantNeeded } from "./TenantNeeded";
import { ALL, Empty, IpTagPill, Panel, Pill, Scroll, TD, TH, useAnon, type Tone } from "./shared2";

type Sub = "failed" | "uncommon" | "risks";
const PERIODS = [7, 30, 90];
const RISK: Record<string, Tone> = { high: "red", medium: "orange", low: "yellow", none: "grey" };

function regionName(code: string, lang: string): string {
  try {
    return new Intl.DisplayNames([lang], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

export function ReportsTab({ tenant, tenants, onPick }: { tenant: string; tenants: TenantView[]; onPick: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const a = useAnon();
  const [sub, setSub] = useState<Sub>("failed");
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["itdr2", "reporting", tenant, days], queryFn: () => api.get<ReportingView>(`/itdr/v2/tenants/${encodeURIComponent(tenant)}/reporting?days=${days}`), enabled: tenant !== ALL });
  if (tenant === ALL) return <TenantNeeded tenants={tenants} onPick={onPick} />;

  const lang = i18n.language.slice(0, 2);
  const chip = (on: boolean) => cn("rounded-md px-2.5 py-1 text-xs", on ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" className="inline-flex rounded-lg border p-0.5">
          {(["failed", "uncommon", "risks"] as const).map((x) => (
            <button key={x} type="button" role="tab" aria-selected={sub === x} onClick={() => setSub(x)} className={chip(sub === x)}>
              {t(`itdr2.reports.tab.${x}`)}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-1 rounded-lg border p-0.5" aria-label={t("itdr2.reports.period")}>
          {PERIODS.map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={chip(days === d)}>
              {t("itdr2.days", { n: d })}
            </button>
          ))}
        </div>
      </div>

      {q.isLoading && <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />}
      {q.error != null && <Empty>{errText(q.error)}</Empty>}

      {q.data && sub === "failed" && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title={t("itdr2.reports.statsTitle")}>
              <p className="text-xs text-muted-foreground">{t("itdr2.reports.total")}</p>
              <p className="font-display text-4xl font-semibold tabular-nums">{new Intl.NumberFormat().format(q.data.failed.total)}</p>
              <h3 className="mb-2 mt-5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("itdr2.reports.tacticsTitle")}</h3>
              <div className="flex flex-wrap gap-2">
                {q.data.failed.tactics.filter((x) => x.count > 0).map((x) => (
                  <Pill key={x.key} tone="orange">
                    {t(`itdr2.reports.tactic.${x.key}`)} · {x.count}
                  </Pill>
                ))}
              </div>
            </Panel>
            <Panel title={t("itdr2.reports.byCountry")}>
              {q.data.failed.byCountry.length === 0 ? (
                <Empty>{t("itdr2.reports.noData")}</Empty>
              ) : (
                <ul className="space-y-2">
                  {q.data.failed.byCountry.slice(0, 10).map((c) => {
                    const max = q.data.failed.byCountry[0]?.count || 1;
                    return (
                      <li key={c.country} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-2 text-xs">
                        <span className="truncate">{c.country ? regionName(c.country, lang) : "?"}</span>
                        <span className="h-2 overflow-hidden rounded-full bg-muted">
                          <span className="block h-full rounded-full bg-orange-400" style={{ width: `${Math.max(3, (c.count / max) * 100)}%` }} />
                        </span>
                        <span className="text-right tabular-nums text-muted-foreground">{c.count}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>
          <Panel title={t("itdr2.reports.campaigns")}>
            {q.data.failed.daily.length === 0 ? (
              <Empty>{t("itdr2.reports.noData")}</Empty>
            ) : (
              <div className="flex h-40 items-end gap-px overflow-x-auto" role="img" aria-label={t("itdr2.reports.campaigns")}>
                {q.data.failed.daily.map((d) => {
                  const max = Math.max(1, ...q.data.failed.daily.map((x) => x.count));
                  return <span key={d.day} title={`${d.day}: ${d.count}`} className="min-w-1 flex-1 rounded-t bg-violet-400/80 hover:bg-violet-300" style={{ height: `${Math.max(2, (d.count / max) * 100)}%` }} />;
                })}
              </div>
            )}
          </Panel>
          <Panel title={t("itdr2.reports.targets")}>
            {q.data.failed.topTargets.length === 0 ? (
              <Empty>{t("itdr2.reports.noData")}</Empty>
            ) : (
              <ul className="grid gap-2 md:grid-cols-2">
                {q.data.failed.topTargets.map((x) => (
                  <li key={x.upn} className="rounded-lg border border-l-4 border-l-orange-400 bg-background/40 px-3 py-2">
                    <p className="break-all text-sm font-medium">{a.upn(x.upn)}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("itdr2.reports.targeted", { n: x.count })} · {x.countries.map((c) => regionName(c, lang)).join(", ")}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{t("itdr2.reports.range", { from: dateTime(x.from), to: dateTime(x.to) })}</p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}

      {q.data && sub === "uncommon" && (
        <Panel title={t("itdr2.reports.tab.uncommon")}>
          {q.data.uncommon.length === 0 ? (
            <Empty>{t("itdr2.reports.noData")}</Empty>
          ) : (
            <Scroll>
              <table className="w-full min-w-[820px]">
                <thead className="border-b">
                  <tr>
                    {["at", "user", "kind", "ip", "place", "app"].map((c) => (
                      <th key={c} className={TH}>
                        {t(`itdr2.reports.col.${c}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {q.data.uncommon.map((r, i) => (
                    <tr key={i}>
                      <td className={cn(TD, "whitespace-nowrap")}>{dateTime(r.at)}</td>
                      <td className={cn(TD, "break-all")}>{a.upn(r.upn)}</td>
                      <td className={TD}>
                        <Pill tone="yellow">{t(`itdr2.reports.uncommonKind.${r.kind}`)}</Pill>
                      </td>
                      <td className={TD}>
                        <span className="mr-1">{a.ip(r.ip)}</span>
                        <IpTagPill tag={r.ipTag} />
                      </td>
                      <td className={TD}>{[r.city, r.country].filter(Boolean).join(", ")}</td>
                      <td className={TD}>{r.app}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          )}
        </Panel>
      )}

      {q.data && sub === "risks" && (
        <Panel title={t("itdr2.reports.tab.risks")}>
          {q.data.risks.length === 0 ? (
            <Empty>{t("itdr2.reports.noData")}</Empty>
          ) : (
            <Scroll>
              <table className="w-full min-w-[760px]">
                <thead className="border-b">
                  <tr>
                    {["at", "user", "level", "state", "source", "detail"].map((c) => (
                      <th key={c} className={TH}>
                        {t(`itdr2.reports.col.${c}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {q.data.risks.map((r, i) => (
                    <tr key={i}>
                      <td className={cn(TD, "whitespace-nowrap")}>{dateTime(r.at)}</td>
                      <td className={cn(TD, "break-all")}>{a.upn(r.upn)}</td>
                      <td className={TD}>
                        <Pill tone={RISK[r.level] ?? "grey"}>{r.level}</Pill>
                      </td>
                      <td className={TD}>{r.state}</td>
                      <td className={TD}>{t(`itdr2.reports.riskSource.${r.source}`)}</td>
                      <td className={TD}>{r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          )}
        </Panel>
      )}
    </div>
  );
}
