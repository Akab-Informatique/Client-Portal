import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Car, Loader2, MapPinOff, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FleetMap } from "./FleetMap";
import { VehicleList } from "./VehicleList";
import { VehicleSheet, type SheetTab } from "./VehicleSheet";
import { SettingsTab } from "./settings/SettingsTab";
import type { Overview } from "./types";

type Tab = "map" | "settings";

/** Centre de commande > Flotte: the live map (master administrators). Tabs and the chosen vehicle live in the address. */
export function FleetPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const canManage = can("fleet.manage");
  const tab: Tab = params.get("tab") === "settings" && canManage ? "settings" : "map";
  const vehicleId = params.get("vehicle") ?? undefined;

  const q = useQuery({ queryKey: ["fleet", "overview"], queryFn: () => api.get<Overview>("/fleet/overview"), refetchInterval: 15_000, retry: false });
  const vehicles = useMemo(() => q.data?.vehicles ?? [], [q.data]);
  const zones = useMemo(() => (q.data?.zones ?? []).map((z) => ({ ...z, kind: "office" as const })), [q.data]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v == null ? next.delete(k) : next.set(k, v);
    setParams(next, { replace: true });
  };
  const socThreshold = Number((q.data?.settings as { socPct?: number } | undefined)?.socPct ?? 20);
  const openVehicle = vehicles.find((v) => v.id === vehicleId);
  const counts = useMemo(() => {
    const active = vehicles.filter((v) => v.active);
    return {
      all: active.length,
      moving: active.filter((v) => v.state?.moving && !v.silentSince).length,
      stopped: active.filter((v) => v.state && !v.state.moving && !v.silentSince).length,
      alerts: vehicles.reduce((n, v) => n + v.openAlerts, 0),
    };
  }, [vehicles]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <Car className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold">{t("fleet.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("fleet.subtitle")}</p>
        </div>
        {q.dataUpdatedAt > 0 && <span className="text-xs text-muted-foreground">{t("fleet.updatedAt", { when: relativeTime(new Date(q.dataUpdatedAt)) })}</span>}
        <Button variant="outline" size="sm" disabled={q.isFetching} onClick={() => void q.refetch()}>
          <RefreshCw className={cn("mr-1 size-4", q.isFetching && "animate-spin")} />
          {t("fleet.refresh")}
        </Button>
      </div>

      {canManage && (
        <div role="tablist" className="flex gap-1 border-b border-border">
          {(["map", "settings"] as const).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => set({ tab: k === "map" ? null : k })}
              className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium transition", tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
            >
              {t(`fleet.tabs.${k}`)}
            </button>
          ))}
        </div>
      )}

      {tab === "settings" ? (
        <SettingsTab />
      ) : q.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("fleet.loading")}
        </div>
      ) : q.isError && !q.data ? (
        <p className="text-sm text-rose-400">{t("fleet.loadError", { code: q.error instanceof ApiError ? q.error.message : "?" })}</p>
      ) : vehicles.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-16 text-center">
          <MapPinOff className="size-8 text-muted-foreground" />
          <h2 className="mt-3 font-display text-lg font-semibold">{t("fleet.empty.title")}</h2>
          <p className="mt-1 max-w-[50ch] text-sm text-muted-foreground">{t("fleet.empty.text")}</p>
          {canManage && (
            <Button className="mt-4" size="sm" onClick={() => set({ tab: "settings" })}>
              {t("fleet.empty.goSettings")}
            </Button>
          )}
        </div>
      ) : (
        <>
          {q.isError && (
            <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
              {t("fleet.refreshFailed")}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {(["vehicles", "moving", "stopped", "alerts"] as const).map((k) => {
              const n = k === "vehicles" ? counts.all : counts[k];
              return (
                <div key={k} className="rounded-xl border border-border bg-card/60 px-4 py-3">
                  <div className={cn("font-display text-3xl font-semibold tabular-nums", k === "alerts" && n > 0 && "text-rose-400")}>{n}</div>
                  <div className="text-xs text-muted-foreground">{t(`fleet.tile.${k}`)}</div>
                </div>
              );
            })}
          </div>
          <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
            <div className="max-h-[70vh] overflow-y-auto pr-1 lg:order-1">
              <VehicleList vehicles={vehicles} selectedId={vehicleId} onSelect={(id) => set({ vehicle: id })} />
            </div>
            <div className="lg:order-2">
              <FleetMap vehicles={vehicles} zones={zones} selectedId={vehicleId} onSelect={(id) => set({ vehicle: id })} className="h-[60vh] lg:h-[70vh]" />
              <p className="mt-2 text-xs text-muted-foreground">{t("fleet.mapCaption")}</p>
            </div>
          </div>
        </>
      )}
      {tab === "map" && openVehicle && (
        <VehicleSheet vehicle={openVehicle} zones={zones} canManage={canManage} socThreshold={socThreshold} tab={params.get("vtab") as SheetTab | null} onTab={(v) => set({ vtab: v })} onClose={() => set({ vehicle: null, vtab: null })} />
      )}
    </div>
  );
}
