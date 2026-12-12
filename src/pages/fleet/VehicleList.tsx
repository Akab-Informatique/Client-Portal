import { useTranslation } from "react-i18next";
import { BatteryCharging, ShieldAlert, UserRound } from "lucide-react";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toneOf, type MapVehicle } from "./types";

const DOT: Record<string, string> = { moving: "bg-emerald-400", stopped: "bg-zinc-500", alert: "bg-rose-500" };

/** The vehicles beside the map: name, driver, state, speed, last news and battery when known. */
export function VehicleList({ vehicles, selectedId, onSelect }: { vehicles: MapVehicle[]; selectedId?: string; onSelect: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <div>
      <ul className="space-y-2">
        {vehicles.map((v) => {
          const tone = toneOf(v);
          const s = v.state;
          const stateLabel = !s ? t("fleet.state.never") : v.silentSince ? t("fleet.state.silent") : s.moving ? t("fleet.state.moving") : t("fleet.state.stopped");
          return (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => onSelect(v.id)}
                aria-pressed={v.id === selectedId}
                className={cn(
                  "w-full rounded-xl border bg-card/60 p-3 text-left transition active:scale-[0.99]",
                  v.id === selectedId ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/50",
                  !v.active && "opacity-60",
                )}
              >
                <div className="flex items-center gap-2">
                  <span className={cn("size-2.5 shrink-0 rounded-full", DOT[tone], v.silentSince && "ring-2 ring-dashed ring-zinc-400 ring-offset-1 ring-offset-background")} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium">{v.name}</span>
                  {v.openAlerts > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-xs font-medium text-rose-400">
                      <ShieldAlert className="size-3" />
                      {t("fleet.list.alerts", { count: v.openAlerts })}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                  <UserRound className="size-3" />
                  <span className="truncate">{v.driver ? t("fleet.list.driver", { name: v.driver.name }) : t("fleet.list.noDriver")}</span>
                  {v.plate && <span className="ml-auto shrink-0">{v.plate}</span>}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                  <span className="font-medium">{stateLabel}</span>
                  {s?.moving && !v.silentSince && <span className="tabular-nums">{t("fleet.list.speed", { speed: Math.round(s.speedKmh ?? 0) })}</span>}
                  {s && <span className="text-muted-foreground">{t("fleet.list.lastNews", { when: relativeTime(s.receivedAt) })}</span>}
                  {s?.soc != null && (
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <BatteryCharging className="size-3" />
                      {t("fleet.list.soc", { pct: Math.round(s.soc) })}
                    </span>
                  )}
                </div>
                {s && s.lat == null && <p className="mt-1 text-xs text-muted-foreground">{t("fleet.noPosition")}</p>}
                {v.permit && <p className="mt-1 text-xs text-muted-foreground">{t("fleet.list.permit", { when: relativeTime(v.permit.endsAt) })}</p>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">{t("fleet.listCaption")}</p>
    </div>
  );
}
