import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Radio } from "lucide-react";
import { api } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CheckRow, useFleetMutation } from "../ui";
import type { FleetSettings, ReceiverInfo, VehicleFull } from "../types";

/** Receiver status: listening, port, connections, last frame per tracker, rejected IMEIs and what to check. */
export function ReceiverPanel() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["fleet", "receiver"], queryFn: () => api.get<ReceiverInfo>("/fleet/receiver"), refetchInterval: 10_000 });
  const vs = useQuery({ queryKey: ["fleet", "vehicles"], queryFn: () => api.get<{ vehicles: VehicleFull[] }>("/fleet/vehicles") });
  const st = useQuery({ queryKey: ["fleet", "settings"], queryFn: () => api.get<{ settings: FleetSettings }>("/fleet/settings") });
  const toggle = useFleetMutation((on: boolean) => api.put("/fleet/settings", { receiverEnabled: on }), { ok: "fleet.set.receiver.toggled" });
  const r = q.data;
  if (!r)
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("fleet.set.loading")}
      </div>
    );
  const vehicles = vs.data?.vehicles ?? [];
  const connected = new Set(r.trackers.map((x) => x.imei));
  const trackers = vehicles.flatMap((v) => v.trackers.map((tr) => ({ ...tr, vehicle: v.name })));
  const frame = new Map(r.perTracker.map((x) => [x.imei, x]));
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="font-display text-lg font-semibold">{t("fleet.set.receiver.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("fleet.set.receiver.intro")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-card/60 px-4 py-3">
        <span className={cn("inline-flex items-center gap-2 font-medium", r.listening ? "text-emerald-400" : "text-muted-foreground")}>
          <Radio className="size-4" />
          {t(r.listening ? "fleet.set.receiver.listening" : "fleet.set.receiver.notListening")}
        </span>
        {r.port != null && <span className="text-sm tabular-nums">{t("fleet.set.receiver.port", { port: r.port })}</span>}
        <span className="text-sm tabular-nums">{t("fleet.set.receiver.connections", { count: r.connections })}</span>
        <div className="ml-auto">
          {st.data && <CheckRow checked={st.data.settings.receiverEnabled} disabled={toggle.isPending} onChange={(v) => toggle.mutate(v)} label={t("fleet.set.receiver.enable")} help={t("fleet.set.receiver.enableHelp")} />}
        </div>
      </div>
      {r.advice === "no_connection" && <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">{t("fleet.set.receiver.adviceNoConnection")}</p>}
      {r.recipients.withEmail === 0 && <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">{t("fleet.set.receiver.adviceNoEmail")}</p>}
      <p className="text-xs text-muted-foreground">{t("fleet.set.receiver.recipients", { total: r.recipients.total, withEmail: r.recipients.withEmail })}</p>

      <section className="space-y-2">
        <h3 className="font-display font-semibold">{t("fleet.set.receiver.trackersTitle")}</h3>
        {trackers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("fleet.set.vehicles.noTracker")}</p>
        ) : (
          <ul className="space-y-2">
            {trackers.map((tr) => {
              const f = frame.get(tr.imei);
              const last = f?.lastSeenAt ?? tr.lastSeenAt;
              return (
                <li key={tr.id} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 rounded-xl border border-border bg-card/60 px-3 py-2 text-sm">
                  <span className="font-mono">{tr.imei}</span>
                  <span className="text-muted-foreground">{tr.vehicle}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {connected.has(tr.imei) && <span className="mr-2 text-emerald-400">{t("fleet.set.receiver.connected")}</span>}
                    {last ? t("fleet.set.receiver.lastFrame", { when: relativeTime(last) }) : t("fleet.set.receiver.neverSeen")}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t("fleet.set.receiver.trackersCaption")}</p>
      </section>

      <section className="space-y-2">
        <h3 className="font-display font-semibold">{t("fleet.set.receiver.rejectedTitle")}</h3>
        {r.rejected.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("fleet.set.receiver.rejectedNone")}</p>
        ) : (
          <ul className="space-y-1.5">
            {r.rejected.map((x, i) => (
              <li key={`${x.imei}-${x.at}-${i}`} className="flex flex-wrap items-center gap-x-4 rounded-lg border border-border px-3 py-1.5 text-sm">
                <span className="font-mono">{x.imei}</span>
                <span className="text-xs text-muted-foreground">{x.ip}</span>
                <span className="ml-auto text-xs text-muted-foreground">{dateTime(x.at)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t("fleet.set.receiver.rejectedCaption")}</p>
      </section>
    </div>
  );
}
