import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { unitLabel } from "./ui";
import type { StateData, StateValue } from "./types";

const ORDER = ["vehicleVoltageV", "externalVoltageV", "batteryVoltageV", "ignition", "movement", "obdSpeedKmh", "odometerKm", "socPct", "chargeState", "sohPct", "hvBatteryVoltageV", "dtcCount", "gsmSignal", "unplugged"];

function SocChart({ series, threshold }: { series: StateData["socSeries7d"]; threshold: number }) {
  const { t } = useTranslation();
  const W = 600;
  const H = 180;
  const L = 34;
  const B = 22;
  const end = Date.now();
  const start = end - 7 * 86_400_000;
  const x = (ts: number) => L + ((ts - start) / (end - start)) * (W - L - 6);
  const y = (v: number) => 8 + (1 - Math.min(100, Math.max(0, v)) / 100) * (H - B - 8);
  const pts = series.map((p) => `${x(new Date(p.ts).getTime()).toFixed(1)},${y(p.soc).toFixed(1)}`).join(" ");
  const vals = series.map((p) => p.soc);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("fleet.stateTab.socTitle")} className="h-auto w-full rounded-xl border border-border bg-card/60">
        {[0, 50, 100].map((g) => (
          <g key={g}>
            <line x1={L} x2={W - 6} y1={y(g)} y2={y(g)} stroke="currentColor" strokeOpacity="0.12" />
            <text x={L - 6} y={y(g) + 4} textAnchor="end" className="fill-muted-foreground" fontSize="10">
              {t("fleet.units.pctValue", { n: g })}
            </text>
          </g>
        ))}
        <line x1={L} x2={W - 6} y1={y(threshold)} y2={y(threshold)} stroke="#f43f5e" strokeDasharray="5 4" strokeWidth="1.5" />
        <text x={W - 8} y={y(threshold) - 4} textAnchor="end" fill="#f43f5e" fontSize="10">
          {t("fleet.stateTab.socThreshold", { pct: threshold })}
        </text>
        {Array.from({ length: 8 }, (_, i) => start + i * 86_400_000).map((d) => (
          <text key={d} x={x(d)} y={H - 6} textAnchor="middle" className="fill-muted-foreground" fontSize="10">
            {new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(d))}
          </text>
        ))}
        {series.length > 1 && <polyline points={pts} fill="none" stroke="#ffce1a" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        {series.map((p) => (
          <circle key={p.ts} cx={x(new Date(p.ts).getTime())} cy={y(p.soc)} r={series.length > 60 ? 1.5 : 3} fill="#ffce1a" />
        ))}
      </svg>
      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
        {t("fleet.stateTab.socMin", { pct: Math.round(Math.min(...vals)) })} · {t("fleet.stateTab.socMax", { pct: Math.round(Math.max(...vals)) })}
      </p>
    </div>
  );
}

function show(v: StateValue, t: (k: string) => string): string {
  const x = v.value;
  if (typeof x === "boolean") return x ? t("fleet.common.yes") : t("fleet.common.no");
  if (Array.isArray(x)) return x.join(", ");
  if (typeof x === "number") return `${Number.isInteger(x) ? x : x.toFixed(2)}${v.unit ? ` ${unitLabel(t, v.unit)}` : ""}`;
  return String(x ?? "");
}

/** Latest OBD values, error codes and the 7-day battery charge chart. */
export function StateTab({ vehicleId, ev, socThreshold }: { vehicleId: string; ev: boolean; socThreshold: number }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["fleet", "state", vehicleId], queryFn: () => api.get<StateData>(`/fleet/vehicles/${vehicleId}/state`), refetchInterval: 30_000 });
  if (q.isLoading)
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("fleet.loading")}
      </div>
    );
  const d = q.data;
  if (!d) return <p className="text-sm text-rose-400">{t("fleet.trips.loadError")}</p>;
  const rows = ORDER.filter((k) => d.values[k] && d.values[k]!.value !== undefined && k !== "dtcCodes");
  return (
    <div className="space-y-6">
      <section>
        <h3 className="font-display text-base font-semibold">{t("fleet.stateTab.valuesTitle")}</h3>
        {rows.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("fleet.stateTab.never")}</p>
        ) : (
          <dl className="mt-3 grid gap-2 sm:grid-cols-2">
            {rows.map((k) => (
              <div key={k} className="rounded-xl border border-border bg-card/60 px-3 py-2">
                <dt className="text-xs text-muted-foreground">{t(`fleet.stateTab.keys.${k}`)}</dt>
                <dd className="font-display text-lg font-semibold tabular-nums">{show(d.values[k]!, t)}</dd>
                {d.values[k]!.at && <dd className="text-xs text-muted-foreground">{t("fleet.stateTab.readAt", { when: relativeTime(d.values[k]!.at!) })}</dd>}
              </div>
            ))}
          </dl>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{t("fleet.stateTab.valuesCaption")}</p>
        {d.unknown.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{t("fleet.stateTab.unknown", { count: d.unknown.length })}</p>}
      </section>

      <section>
        <h3 className="font-display text-base font-semibold">{t("fleet.stateTab.dtcTitle")}</h3>
        {d.dtc.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t("fleet.stateTab.dtcNone")}</p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-2">
            {d.dtc.map((c) => (
              <span key={c} className="rounded-md bg-rose-500/15 px-2 py-1 font-mono text-sm text-rose-300">
                {c}
              </span>
            ))}
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{t("fleet.stateTab.dtcCaption")}</p>
      </section>

      <section>
        <h3 className="font-display text-base font-semibold">{t("fleet.stateTab.socTitle")}</h3>
        {!ev && <p className="mt-1 text-sm text-muted-foreground">{t("fleet.stateTab.notEv")}</p>}
        {d.socSeries7d.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("fleet.stateTab.socEmpty")}</p>
        ) : (
          <div className="mt-2">
            <SocChart series={d.socSeries7d} threshold={socThreshold} />
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">{t("fleet.stateTab.socCaption")}</p>
      </section>
    </div>
  );
}
