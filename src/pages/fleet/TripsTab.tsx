import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { FleetMap } from "./FleetMap";
import { quebecToday } from "./ui";
import type { DayData, Zone } from "./types";

const hhmm = (iso: string) => new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** A day's trips and its path on the map (Québec day, today by default). */
export function TripsTab({ vehicleId, zones }: { vehicleId: string; zones: Zone[] }) {
  const { t } = useTranslation();
  const [day, setDay] = useState(quebecToday);
  const q = useQuery({ queryKey: ["fleet", "day", vehicleId, day], queryFn: () => api.get<DayData>(`/fleet/vehicles/${vehicleId}/day?day=${day}`), refetchInterval: day === quebecToday() ? 30_000 : false });
  const path = useMemo(() => (q.data?.points ?? []).map((p) => ({ lat: p.lat, lon: p.lon })), [q.data]);
  const trips = q.data?.trips ?? [];
  const km = trips.reduce((n, x) => n + x.km, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1.5 text-sm font-medium">
          {t("fleet.trips.day")}
          <Input type="date" value={day} max={quebecToday()} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-44" />
        </label>
        {trips.length > 0 && <p className="pb-2 text-sm text-muted-foreground">{t("fleet.trips.summary", { count: trips.length, km: km.toFixed(1) })}</p>}
      </div>
      {q.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("fleet.loading")}
        </div>
      ) : q.isError ? (
        <p className="text-sm text-rose-400">{t("fleet.trips.loadError")}</p>
      ) : (
        <>
          <FleetMap vehicles={[]} zones={zones} path={path} className="h-[40vh] min-h-[260px]" />
          {path.length === 0 && <p className="text-sm text-muted-foreground">{t("fleet.trips.noTrack")}</p>}
          <p className="text-xs text-muted-foreground">{t("fleet.trips.caption")}</p>
          {trips.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("fleet.trips.none")}</p>
          ) : (
            <ul className="space-y-2">
              {trips.map((x) => (
                <li key={x.id} className="rounded-xl border border-border bg-card/60 px-3 py-2.5">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="font-medium tabular-nums">
                      {hhmm(x.startedAt)} - {x.endedAt ? hhmm(x.endedAt) : t("fleet.trips.inProgress")}
                    </span>
                    <span className="font-display text-lg font-semibold tabular-nums">{t("fleet.trips.km", { km: x.km.toFixed(1) })}</span>
                    <span className="text-sm text-muted-foreground tabular-nums">{t("fleet.trips.duration", { min: Math.max(1, Math.round(x.durationS / 60)) })}</span>
                    <span className="text-sm text-muted-foreground tabular-nums">{t("fleet.trips.maxSpeed", { speed: x.maxSpeedKmh })}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
