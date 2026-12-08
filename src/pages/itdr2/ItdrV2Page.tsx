import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronRight, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SettingsTab } from "@/pages/itdr/Settings";
import { TenantsTab } from "@/pages/itdr/Tenants";
import { useErrorText, useItdrRights, useTenants } from "@/pages/itdr/shared";
import type { IncidentDetail } from "@shared/itdr2";
import { FixTab } from "./Fix";
import { HomeTab } from "./Home";
import { IncidentPage } from "./IncidentPage";
import { IncidentsTab } from "./Incidents";
import { PoliciesTab } from "./Policies";
import { ReportsTab } from "./Reports";
import { TenantNeeded } from "./TenantNeeded";
import { ALL, V2_TABS, useV2Params, type V2Tab } from "./shared2";

/** AKAB ITDR V2: the Petra layout (top bar with tenant and tabs, breadcrumb, dense cards) on our brand */
export function ItdrV2Page() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const rights = useItdrRights();
  const tenants = useTenants();
  const list = tenants.data?.tenants ?? [];
  const { tenant: rawTenant, tab: rawTab, incident, go } = useV2Params();
  const tenant = rawTenant === ALL || list.some((x) => x.id === rawTenant) ? rawTenant : ALL;
  const tabs = V2_TABS.filter((x) => (x !== "tenants" || rights.manage) && (x !== "settings" || rights.respond));
  const tab: V2Tab = tabs.includes(rawTab) ? rawTab : "home";
  const cur = list.find((x) => x.id === tenant);

  // The address always says where we are
  useEffect(() => {
    if (tenants.isLoading) return;
    if (rawTab !== tab || rawTenant !== tenant) go({ v2tab: tab, tenant });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, tenant, tenants.isLoading]);

  const collect = useMutation({
    mutationFn: async () => {
      const ids = tenant === ALL ? list.map((x) => x.id) : [tenant];
      for (const id of ids) await api.post(`/itdr/tenants/${encodeURIComponent(id)}/collect`);
    },
    onSuccess: () => {
      toast.success(t("itdr2.refreshed"));
      void qc.invalidateQueries({ queryKey: ["itdr"] });
      void qc.invalidateQueries({ queryKey: ["itdr2"] });
    },
    onError: (e) => toast.error(errText(e)),
  });

  // Breadcrumb name: read from the cache the incident page fills (never fetches by itself)
  const open = useQuery<IncidentDetail>({ queryKey: ["itdr2", "incident", tenant, incident], queryFn: () => Promise.reject(new Error("cache only")), enabled: false });
  const who = open.data?.name || open.data?.upn || incident;

  const pickTenant = (id: string) => go({ tenant: id, incident: null });
  const setTab = (x: V2Tab) => go({ v2tab: x, incident: null });

  return (
    <div className="min-w-0 space-y-4">
      <div className="rounded-xl border bg-[#0a0a0b] p-2 text-[#f4f4f1]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-grad-gold text-[#1a1204]">
            <ShieldAlert className="size-4" />
          </span>
          <Select value={tenant} onValueChange={pickTenant}>
            <SelectTrigger className="h-9 w-56 border-white/15 bg-white/5" aria-label={t("itdr2.tenantLabel")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("itdr2.allTenants")}</SelectItem>
              {list.map((x) => (
                <SelectItem key={x.id} value={x.id}>
                  {x.clientName ? `${x.name} · ${x.clientName}` : x.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <nav role="tablist" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto">
            {tabs.map((x) => (
              <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={cn("shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors", tab === x ? "bg-white/10 font-medium text-[color:var(--gold)]" : "text-white/60 hover:text-white")}>
                {t(`itdr2.tabs.${x}`)}
              </button>
            ))}
          </nav>
          {rights.respond && (
            <Button variant="outline" size="sm" className="h-9 border-white/15 bg-transparent text-inherit hover:bg-white/10" disabled={list.length === 0 || collect.isPending} onClick={() => collect.mutate()}>
              {collect.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <RefreshCw className="mr-1 size-4" />}
              {collect.isPending ? t("itdr2.refreshing") : t("itdr2.refresh")}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        <button type="button" className="hover:text-foreground" onClick={() => go({ tenant: ALL, incident: null })}>
          {t("itdr2.breadcrumbRoot")}
        </button>
        <ChevronRight className="size-3" />
        <button type="button" className="hover:text-foreground" onClick={() => setTab(tab)}>
          {tenant === ALL ? t("itdr2.allTenants") : cur?.name}
        </button>
        <ChevronRight className="size-3" />
        <span className={incident ? "" : "text-foreground"}>{t(`itdr2.tabs.${tab}`)}</span>
        {tab === "incidents" && incident && (
          <>
            <ChevronRight className="size-3" />
            <span className="text-foreground">{who}</span>
          </>
        )}
        {cur?.lastCollectAt && <span className="ml-auto">{relativeTime(cur.lastCollectAt)}</span>}
      </div>

      {tenants.isLoading && <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />}
      {!tenants.isLoading && tab === "home" && <HomeTab tenants={list} onPick={(id) => go({ tenant: id, v2tab: "incidents", incident: null })} onGo={(x) => go({ v2tab: x, incident: null })} />}
      {!tenants.isLoading && tab === "incidents" && (incident && tenant !== ALL ? <IncidentPage tenant={tenant} incidentKey={incident} onBack={() => go({ incident: null })} /> : <IncidentsTab tenant={tenant} tenants={list} onOpen={(i) => go({ tenant: i.tenant, incident: i.key })} />)}
      {!tenants.isLoading && tab === "reports" && <ReportsTab tenant={tenant} tenants={list} onPick={pickTenant} />}
      {!tenants.isLoading && tab === "posture" && <FixTab tenant={tenant} tenants={list} onPick={pickTenant} />}
      {!tenants.isLoading && tab === "policies" && <PoliciesTab tenant={tenant} tenants={list} onPick={pickTenant} />}
      {tab === "tenants" && <TenantsTab onPick={(id) => go({ tenant: id, v2tab: "home" })} />}
      {tab === "settings" && (tenant === ALL ? <TenantNeeded tenants={list} onPick={pickTenant} /> : <SettingsTab tenant={tenant} />)}
    </div>
  );
}
