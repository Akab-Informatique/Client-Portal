import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, MapPin, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { AlertsTab } from "./AlertsTab";
import { PermitDialog } from "./PermitDialog";
import { RawTab } from "./RawTab";
import { StateTab } from "./StateTab";
import { TripsTab } from "./TripsTab";
import { Confirm, useAsk, useFleetMutation } from "./ui";
import type { MapVehicle, Permit, Zone } from "./types";

export type SheetTab = "trips" | "state" | "alerts" | "raw";
const TABS: SheetTab[] = ["trips", "state", "alerts", "raw"];

/** The vehicle sheet, opened by `?vehicle=`: header with driver and permits, then Trajets / État / Alertes / Données brutes. */
export function VehicleSheet({ vehicle, zones, canManage, socThreshold, tab, onTab, onClose }: { vehicle: MapVehicle; zones: Zone[]; canManage: boolean; socThreshold: number; tab: SheetTab | null; onTab: (t: SheetTab) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [permitOpen, setPermitOpen] = useState(false);
  const cancel = useAsk<Permit>();
  const current: SheetTab = tab && TABS.includes(tab) ? tab : vehicle.openAlerts > 0 ? "alerts" : "trips";
  const permits = useQuery({ queryKey: ["fleet", "permits", vehicle.id], queryFn: () => api.get<{ permits: Permit[] }>(`/fleet/vehicles/${vehicle.id}/permits`), refetchInterval: 30_000 });
  const live = (permits.data?.permits ?? []).filter((p) => !p.canceledAt && new Date(p.endsAt) > new Date());
  const cancelM = useFleetMutation((id: string) => api.del(`/fleet/permits/${id}`), { ok: "fleet.sheet.permitCanceled", after: () => cancel.close() });

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-2xl" showCloseButton={false}>
        <SheetHeader className="space-y-3 border-b border-border p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <SheetTitle className="truncate font-display text-xl">{vehicle.name}</SheetTitle>
              <SheetDescription className="sr-only">{t("fleet.sheet.description")}</SheetDescription>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <UserRound className="size-4" />
                  {vehicle.driver ? t("fleet.list.driver", { name: vehicle.driver.name }) : t("fleet.list.noDriver")}
                </span>
                {vehicle.plate && <span>{t("fleet.list.plate", { plate: vehicle.plate })}</span>}
                {!vehicle.active && <span>{t("fleet.sheet.inactive")}</span>}
              </p>
              {vehicle.state && (
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                  <MapPin className="size-3.5" />
                  {vehicle.silentSince ? t("fleet.state.silent") : vehicle.state.moving ? t("fleet.state.moving") : t("fleet.state.stopped")} · {t("fleet.list.lastNews", { when: relativeTime(vehicle.state.receivedAt) })}
                </p>
              )}
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("fleet.common.close")}>
              <X className="size-4" />
            </Button>
          </div>
          {canManage && (
            <div>
              <Button size="sm" onClick={() => setPermitOpen(true)}>
                <CalendarClock className="mr-1 size-4" />
                {t("fleet.sheet.authorize")}
              </Button>
            </div>
          )}
          {live.length > 0 && (
            <div className="space-y-2">
              {live.map((p) => (
                <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{t(p.kind === "period" ? "fleet.sheet.permitPeriod" : "fleet.sheet.permitPlace", { when: dateTime(p.endsAt) })}</p>
                    <p className="text-xs text-muted-foreground">{t("fleet.sheet.permitReason", { reason: p.reason })}</p>
                  </div>
                  {canManage && (
                    <Button size="sm" variant="outline" onClick={() => cancel.ask(p)}>
                      {t("fleet.sheet.permitCancel")}
                    </Button>
                  )}
                </div>
              ))}
              <p className="text-xs text-muted-foreground">{t("fleet.sheet.permitsCaption")}</p>
            </div>
          )}
        </SheetHeader>
        <Tabs value={current} onValueChange={(v) => onTab(v as SheetTab)} className="gap-0 p-5">
          <TabsList className="mb-4 h-auto w-full flex-wrap justify-start">
            {TABS.map((k) => (
              <TabsTrigger key={k} value={k}>
                {t(`fleet.sheet.tabs.${k}`)}
                {k === "alerts" && vehicle.openAlerts > 0 && <span className="ml-1.5 rounded-full bg-rose-500 px-1.5 text-xs text-white">{vehicle.openAlerts}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="trips">{current === "trips" && <TripsTab vehicleId={vehicle.id} zones={zones} />}</TabsContent>
          <TabsContent value="state">{current === "state" && <StateTab vehicleId={vehicle.id} ev={vehicle.ev} receivedAt={vehicle.state?.receivedAt ?? null} socThreshold={socThreshold} />}</TabsContent>
          <TabsContent value="alerts">{current === "alerts" && <AlertsTab vehicleId={vehicle.id} canManage={canManage} />}</TabsContent>
          <TabsContent value="raw">{current === "raw" && <RawTab vehicleId={vehicle.id} />}</TabsContent>
        </Tabs>
      </SheetContent>
      {permitOpen && <PermitDialog vehicleId={vehicle.id} vehicleName={vehicle.name} onClose={() => setPermitOpen(false)} />}
      <Confirm open={!!cancel.current} title={t("fleet.sheet.permitCancelTitle")} text={t("fleet.sheet.permitCancelText")} confirmLabel={t("fleet.sheet.permitCancel")} busy={cancelM.isPending} onConfirm={() => cancel.current && cancelM.mutate(cancel.current.id)} onClose={cancel.close} />
    </Sheet>
  );
}
