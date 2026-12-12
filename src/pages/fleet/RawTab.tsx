import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import type { RawPosition } from "./types";

/** The tracker's own messages, newest first, with every IO as "IO n : value". */
export function RawTab({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(50);
  const q = useQuery({ queryKey: ["fleet", "raw", vehicleId, limit], queryFn: () => api.get<{ positions: RawPosition[] }>(`/fleet/vehicles/${vehicleId}/raw?limit=${limit}`), refetchInterval: 30_000 });
  if (q.isLoading)
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("fleet.loading")}
      </div>
    );
  const rows = q.data?.positions ?? [];
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t("fleet.raw.caption")}</p>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("fleet.raw.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => {
            const io = Object.entries(r.io).sort((a, b) => Number(a[0]) - Number(b[0]));
            return (
              <li key={r.id} className="rounded-xl border border-border bg-card/60 px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-3 text-xs">
                  <span className="font-medium tabular-nums">{dateTime(r.ts)}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {r.lat.toFixed(5)}, {r.lon.toFixed(5)}
                  </span>
                  {r.speedKmh != null && <span className="tabular-nums text-muted-foreground">{t("fleet.list.speed", { speed: r.speedKmh })}</span>}
                  {!r.gpsValid && <span className="text-amber-400">{t("fleet.raw.gpsInvalid")}</span>}
                  {r.tsFixed && <span className="text-amber-400">{t("fleet.raw.fixedTime")}</span>}
                </div>
                {io.length === 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">{t("fleet.raw.noIo")}</p>
                ) : (
                  <pre className="mt-1.5 overflow-x-auto font-mono text-xs leading-5 text-muted-foreground">{io.map(([k, v]) => `IO ${k} : ${v}`).join("\n")}</pre>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(rows.length >= limit || limit > 50) && (
        <Button variant="outline" size="sm" onClick={() => setLimit(limit === 50 ? 200 : 50)}>
          {limit === 50 ? t("fleet.raw.more") : t("fleet.raw.less")}
        </Button>
      )}
    </div>
  );
}
