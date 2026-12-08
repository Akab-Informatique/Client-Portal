import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueries } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import type { TenantView } from "@shared/itdr";
import type { IncidentSummary } from "@shared/itdr2";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useErrorText } from "@/pages/itdr/shared";
import { ALL, Empty, Panel, Pill, Scroll, StatusPill, TagPill, TD, TH, listOf, useAnon } from "./shared2";

type Filter = "open" | "closed" | "all";

/** Incidents of one tenant, or of every tenant merged (one request per tenant) */
export function useIncidents(tenant: string, tenants: TenantView[]) {
  const ids = tenant === ALL ? tenants.map((x) => x.id) : [tenant];
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: ["itdr2", "incidents", id], queryFn: () => api.get<unknown>(`/itdr/v2/tenants/${encodeURIComponent(id)}/incidents`), refetchInterval: 60_000 })) });
  const data = qs.flatMap((q) => listOf<IncidentSummary>(q.data, "incidents"));
  return { data, loading: qs.some((q) => q.isLoading), error: qs.find((q) => q.error)?.error };
}

export function IncidentsTab({ tenant, tenants, onOpen }: { tenant: string; tenants: TenantView[]; onOpen: (i: IncidentSummary) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const a = useAnon();
  const [filter, setFilter] = useState<Filter>("open");
  const [q, setQ] = useState("");
  const inc = useIncidents(tenant, tenants);

  const { confirmed, watch } = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const ok = (i: IncidentSummary) => {
      if (filter === "open" && i.status !== "open") return false;
      if (filter === "closed" && i.status === "open") return false;
      return !needle || `${i.upn ?? ""} ${i.name ?? ""} ${i.tenantName}`.toLowerCase().includes(needle);
    };
    const sorted = inc.data.filter(ok).sort((x, y) => y.raisedAt.localeCompare(x.raisedAt));
    return { confirmed: sorted.filter((i) => i.confirmed), watch: sorted.filter((i) => !i.confirmed) };
  }, [inc.data, filter, q]);

  const table = (rows: IncidentSummary[], muted?: boolean) => (
    <Scroll>
      <table className="w-full min-w-[900px]">
        <thead className="border-b">
          <tr>
            {["user", "tenant", "raised", "status", "type", "summary"].map((c) => (
              <th key={c} className={TH}>
                {t(`itdr2.incidents.col.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((i) => (
            <tr key={`${i.tenant}:${i.key}`} onClick={() => onOpen(i)} className={cn("cursor-pointer hover:bg-accent/40", muted && "opacity-80")}>
              <td className={TD}>
                <span className="block text-sm font-medium">{a.name(i.name) || a.upn(i.upn)}</span>
                {i.name && <span className="block text-muted-foreground">{a.upn(i.upn)}</span>}
              </td>
              <td className={TD}>{i.tenantName}</td>
              <td className={cn(TD, "whitespace-nowrap")}>{dateTime(i.raisedAt)}</td>
              <td className={TD}>
                <StatusPill status={i.status} />
              </td>
              <td className={TD}>
                <Pill tone={i.type === "live" ? "orange" : "grey"}>{t(`itdr2.incidents.type.${i.type}`)}</Pill>
              </td>
              <td className={TD}>
                <div className="flex max-w-md flex-wrap gap-1">
                  {i.tags.length === 0 ? <span className="text-muted-foreground">{t("itdr2.incidents.noTags")}</span> : i.tags.map((x) => <TagPill key={x} tag={x} />)}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );

  return (
    <div className="space-y-4">
      <Panel
        title={t("itdr2.incidents.title")}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border p-0.5 text-xs">
              {(["open", "closed", "all"] as const).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={cn("rounded-md px-2.5 py-1", filter === f ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground")}>
                  {t(`itdr2.incidents.filter.${f}`)}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("itdr2.incidents.search")} className="h-8 w-64 pl-8 text-xs" />
            </div>
          </div>
        }
      >
        {inc.loading && <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />}
        {!inc.loading && inc.error != null && <Empty>{errText(inc.error)}</Empty>}
        {!inc.loading && inc.error == null && (confirmed.length === 0 ? <Empty>{t("itdr2.incidents.empty")}</Empty> : table(confirmed))}
      </Panel>
      {!inc.loading && watch.length > 0 && (
        <Panel title={t("itdr2.incidents.watchTitle")} className="border-dashed bg-transparent">
          <p className="mb-3 text-xs text-muted-foreground">{t("itdr2.incidents.watchHelp")}</p>
          {table(watch, true)}
        </Panel>
      )}
    </div>
  );
}
