import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import type { TenantView } from "@shared/itdr";
import type { HomeView } from "@shared/itdr2";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useErrorText } from "@/pages/itdr/shared";
import { Empty, Panel, Pill, Scroll, TD, TH, type Tone, type V2Tab } from "./shared2";

const STATUS: Record<string, { tone: Tone; filled: number }> = { monitoring: { tone: "green", filled: 4 }, partial: { tone: "yellow", filled: 2 }, error: { tone: "red", filled: 1 }, off: { tone: "grey", filled: 0 } };
const SEG: Record<Tone, string> = { green: "bg-emerald-400", yellow: "bg-amber-400", red: "bg-red-400", grey: "bg-slate-500", orange: "bg-orange-400", blue: "bg-sky-400", violet: "bg-violet-400" };

export function HomeTab({ onPick, onGo }: { tenants: TenantView[]; onPick: (id: string) => void; onGo: (tab: V2Tab) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [q, setQ] = useState("");
  const home = useQuery({ queryKey: ["itdr2", "home"], queryFn: () => api.get<HomeView>("/itdr/v2/home"), refetchInterval: 60_000 });
  if (home.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (home.error || !home.data) return <Empty>{errText(home.error)}</Empty>;
  const h = home.data;
  const nf = new Intl.NumberFormat();
  const rows = h.tenants.filter((x) => `${x.name} ${x.clientName ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const tiles = [
    { k: "signIns", v: h.stats.signIns30d },
    { k: "failed", v: h.stats.failedAttacks30d },
    { k: "uncommon", v: h.stats.uncommon30d },
    { k: "incidents", v: h.stats.openIncidents, accent: true },
  ];
  const channels = ["email", "sms", "teams", "ticket"] as const;

  return (
    <div className="space-y-4">
      <Panel title={t("itdr2.home.statsTitle")} right={<span className="text-xs text-muted-foreground">{t("itdr2.home.period")}</span>}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((x) => (
            <div key={x.k} className={cn("rounded-lg border p-4", x.accent && h.stats.openIncidents > 0 ? "border-[color:var(--gold)]/50 bg-[color:var(--gold)]/10" : "bg-background/40")}>
              <p className="text-xs text-muted-foreground">{t(`itdr2.home.stat.${x.k}`)}</p>
              <p className={cn("mt-1 font-display text-3xl font-semibold tabular-nums", x.accent && h.stats.openIncidents > 0 && "text-[color:var(--gold)]")}>{nf.format(x.v)}</p>
            </div>
          ))}
        </div>
        <h3 className="mb-2 mt-5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("itdr2.home.sourcesTitle")}</h3>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {h.sources.map((s) => (
            <div key={s.key} className="rounded-lg border bg-background/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{t(`itdr2.home.source.${s.key}`)}</span>
                <span className={cn("size-2 rounded-full", s.live ? "bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/70" : "bg-slate-500")} title={s.live ? t("itdr2.home.live") : t("itdr2.home.notLive")} />
              </div>
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">{t("itdr2.home.events", { n: nf.format(s.count) })}</p>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t("itdr2.home.responseTitle")}>
          <p className="text-sm">{t("itdr2.home.playbooks", { n: h.response.tenantsWithPlaybooks, total: h.response.tenants })}</p>
          <p className="mb-2 mt-4 text-xs text-muted-foreground">{t("itdr2.home.channels")}</p>
          <div className="flex flex-wrap gap-2">
            {channels.map((c) => (
              <Pill key={c} tone={h.response.channels[c] ? "green" : "grey"}>
                {t(`itdr2.home.channel.${c}`)}
              </Pill>
            ))}
          </div>
        </Panel>
        <Panel title={t("itdr2.home.crossTitle")}>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["incidents", "incidents"],
                ["posture", "posture"],
                ["policies", "policies"],
                ["reports", "reports"],
              ] as const
            ).map(([k, tab]) => (
              <button key={k} type="button" onClick={() => onGo(tab)} className="rounded-lg border bg-background/40 px-3 py-2 text-sm transition-colors hover:border-[color:var(--gold)]/50 hover:text-[color:var(--gold)]">
                {t(`itdr2.home.cross.${k}`)}
              </button>
            ))}
          </div>
        </Panel>
      </div>

      <Panel
        title={t("itdr2.home.tenantsTitle")}
        right={
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("itdr2.home.searchTenants")} className="h-8 w-56 pl-8 text-xs" />
          </div>
        }
      >
        <Scroll>
          <table className="w-full min-w-[760px]">
            <thead className="border-b">
              <tr>
                {["name", "users", "env", "status", "incidents", "playbooks"].map((c) => (
                  <th key={c} className={TH}>
                    {t(`itdr2.home.col.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((x) => {
                const st = STATUS[x.status] ?? STATUS.off;
                return (
                  <tr key={x.id} onClick={() => onPick(x.id)} className="cursor-pointer hover:bg-accent/40">
                    <td className={cn(TD, "text-sm font-medium")}>{x.clientName ? `${x.name} · ${x.clientName}` : x.name}</td>
                    <td className={cn(TD, "tabular-nums")}>{x.users}</td>
                    <td className={TD}>{t(`itdr2.home.env.${x.kind}`)}</td>
                    <td className={TD}>
                      <div className="flex items-center gap-2">
                        <span className="flex gap-0.5" aria-hidden>
                          {[0, 1, 2, 3].map((i) => (
                            <span key={i} className={cn("h-1.5 w-4 rounded-sm", i < st.filled ? SEG[st.tone] : "bg-muted")} />
                          ))}
                        </span>
                        <span>{t(`itdr2.home.status.${x.status}`)}</span>
                      </div>
                    </td>
                    <td className={cn(TD, "tabular-nums")}>{x.openIncidents > 0 ? <Pill tone="red">{x.openIncidents}</Pill> : 0}</td>
                    <td className={TD}>
                      <Pill tone={x.playbooksOn ? "green" : "grey"}>{x.playbooksOn ? t("itdr2.home.pbOn") : t("itdr2.home.pbOff")}</Pill>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <Empty>{t("itdr2.none")}</Empty>}
        </Scroll>
      </Panel>
    </div>
  );
}
