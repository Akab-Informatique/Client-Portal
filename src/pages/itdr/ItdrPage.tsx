import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AlertsTab } from "./Alerts";
import { IdentitiesTab } from "./Identities";
import { OverviewTab } from "./Overview";
import { PostureTab } from "./Posture";
import { RetroTab } from "./Retro";
import { SettingsTab } from "./Settings";
import { SignInsTab } from "./SignIns";
import { SuspectsTab } from "./Suspects";
import { TenantsTab } from "./Tenants";
import { TenantSwitcher } from "./TenantSwitcher";
import { OWN_TENANT, TABS, useErrorText, useItdrRights, useTenants, type Tab } from "./shared";

/** My IT tools > AKAB ITDR: identity threat detection and response on Microsoft 365 tenants */
export function ItdrPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const errText = useErrorText();
  const rights = useItdrRights();
  const tenants = useTenants();
  const list = tenants.data?.tenants ?? [];

  const wanted = sp.get("tenant");
  const tenant = list.find((x) => x.id === wanted)?.id ?? list.find((x) => x.id === OWN_TENANT)?.id ?? list[0]?.id ?? "";
  const tabs = TABS.filter((x) => (x !== "tenants" || rights.manage) && (x !== "settings" || rights.respond) && (x !== "retro" || rights.respond));
  const rawTab = sp.get("tab") as Tab | null;
  const tab: Tab = rawTab && tabs.includes(rawTab) ? rawTab : "overview";
  const cur = list.find((x) => x.id === tenant);

  // Keep the address complete so a link always says which tenant and tab
  useEffect(() => {
    if (!tenant) return;
    if (sp.get("tenant") !== tenant || sp.get("tab") !== tab) {
      const n = new URLSearchParams(sp);
      n.set("tenant", tenant);
      n.set("tab", tab);
      setSp(n, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant, tab]);

  const go = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v === null ? n.delete(k) : n.set(k, v);
    setSp(n);
  };
  const setTab = (x: Tab) => go({ tab: x, alert: null, user: null });
  const setTenant = (id: string) => go({ tenant: id, alert: null, user: null });

  const collect = useMutation({
    mutationFn: () => api.post(`/itdr/tenants/${encodeURIComponent(tenant)}/collect`),
    onSuccess: () => {
      toast.success(t("itdr.refreshed"));
      void qc.invalidateQueries({ queryKey: ["itdr"] });
    },
    onError: (e) => toast.error(errText(e)),
  });

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <ShieldAlert className="size-5" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="font-display text-2xl font-semibold">{t("itdr.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("itdr.subtitle")}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <TenantSwitcher tenants={list} value={tenant} onChange={setTenant} canManage={rights.manage} onLink={() => setTab("tenants")} />
          {rights.respond && (
            <Button variant="outline" size="sm" className="h-10" disabled={!tenant || collect.isPending} onClick={() => collect.mutate()}>
              {collect.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <RefreshCw className="mr-1 size-4" />}
              {collect.isPending ? t("itdr.refreshing") : t("itdr.refresh")}
            </Button>
          )}
        </div>
        <p className="w-full text-xs text-muted-foreground">{cur?.lastCollectAt ? t("itdr.lastCollected", { when: relativeTime(cur.lastCollectAt) }) : t("itdr.never")}</p>
      </div>

      <div role="tablist" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1">
        {tabs.map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={cn("shrink-0 border-b-2 px-3 py-2 text-sm transition-colors", tab === x ? "border-[color:var(--gold)] font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {x === "settings" ? t("itdrAlert.settingsTab") : t(`itdr.tabs.${x}`)}
          </button>
        ))}
      </div>

      {tenants.isLoading && <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />}
      {tenant && tab === "overview" && <OverviewTab tenant={tenant} />}
      {tenant && tab === "alerts" && <AlertsTab tenant={tenant} />}
      {tenant && tab === "identities" && <IdentitiesTab tenant={tenant} />}
      {tenant && tab === "signins" && <SignInsTab tenant={tenant} />}
      {tenant && tab === "posture" && <PostureTab tenant={tenant} />}
      {tenant && tab === "suspects" && <SuspectsTab tenant={tenant} />}
      {tenant && tab === "retro" && <RetroTab tenant={tenant} />}
      {tenant && tab === "settings" && <SettingsTab tenant={tenant} />}
      {tab === "tenants" && <TenantsTab onPick={(id) => go({ tenant: id, tab: "overview" })} />}
    </div>
  );
}
