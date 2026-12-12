import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { CheckRow, Field, useFleetMutation } from "../ui";
import type { FleetSettings } from "../types";

type Num = "toleranceMin" | "offZoneMin" | "silenceHours" | "socPct" | "v12Volts" | "retentionDays" | "archiveDays";
const NUMS: { key: Num; step: number; min: number; max: number }[] = [
  { key: "toleranceMin", step: 5, min: 0, max: 240 },
  { key: "offZoneMin", step: 1, min: 1, max: 240 },
  { key: "silenceHours", step: 0.5, min: 0.5, max: 72 },
  { key: "socPct", step: 1, min: 1, max: 100 },
  { key: "v12Volts", step: 0.1, min: 8, max: 14 },
];
const KEEP: { key: Num; min: number; max: number }[] = [
  { key: "retentionDays", min: 7, max: 730 },
  { key: "archiveDays", min: 30, max: 1825 },
];

/** Alert thresholds and delays, channels (the bell is always on) and retention. */
export function ThresholdsPanel() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["fleet", "settings"], queryFn: () => api.get<{ settings: FleetSettings }>("/fleet/settings") });
  const [s, setS] = useState<FleetSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  const edit = (n: FleetSettings) => {
    setDirty(true);
    setS(n);
  };
  // follow the saved values until the user starts editing
  useEffect(() => {
    if (q.data && !dirty) setS(q.data.settings);
  }, [q.data, dirty]);
  const save = useFleetMutation(
    () => {
      const { receiverEnabled: _r, ...rest } = s!;
      void _r;
      return api.put<{ settings: FleetSettings }>("/fleet/settings", { toleranceMin: rest.toleranceMin, offZoneMin: rest.offZoneMin, silenceHours: rest.silenceHours, socPct: rest.socPct, v12Volts: rest.v12Volts, retentionDays: rest.retentionDays, archiveDays: rest.archiveDays, channels: { email: rest.channels.email, teams: rest.channels.teams } });
    },
    { ok: "fleet.set.thresholds.saved", after: (r) => {
        setDirty(false);
        setS(r.settings);
      },
    },
  );
  if (!s)
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("fleet.set.loading")}
      </div>
    );
  const num = (k: Num, min: number, max: number, step?: number) => (
    <Field key={k} label={t(`fleet.set.thresholds.${k}`)} help={t(`fleet.set.thresholds.${k === "toleranceMin" ? "toleranceHelp" : k === "offZoneMin" ? "offZoneHelp" : k === "silenceHours" ? "silenceHelp" : k === "socPct" ? "socHelp" : k === "v12Volts" ? "v12Help" : k === "retentionDays" ? "retentionHelp" : "archiveHelp"}`)}>
      <Input type="number" min={min} max={max} step={step} value={s[k]} onChange={(e) => edit({ ...s, [k]: Number(e.target.value) })} className="max-w-40" />
    </Field>
  );
  const bad = [...NUMS, ...KEEP].some(({ key, min, max }) => !(s[key] >= min && s[key] <= max));
  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="font-display text-lg font-semibold">{t("fleet.set.thresholds.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("fleet.set.thresholds.intro")}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">{NUMS.map((n) => num(n.key, n.min, n.max, n.step))}</div>
      <section className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
        <div>
          <h3 className="font-display font-semibold">{t("fleet.set.thresholds.channelsTitle")}</h3>
          <p className="text-xs text-muted-foreground">{t("fleet.set.thresholds.channelsHelp")}</p>
        </div>
        <CheckRow checked disabled onChange={() => undefined} label={t("fleet.set.thresholds.bellAlways")} />
        <CheckRow checked={s.channels.email} onChange={(v) => edit({ ...s, channels: { ...s.channels, email: v } })} label={t("fleet.set.thresholds.email")} />
        <CheckRow checked={s.channels.teams} onChange={(v) => edit({ ...s, channels: { ...s.channels, teams: v } })} label={t("fleet.set.thresholds.teams")} />
      </section>
      <section className="space-y-4">
        <h3 className="font-display font-semibold">{t("fleet.set.thresholds.retentionTitle")}</h3>
        <div className="grid gap-5 sm:grid-cols-2">{KEEP.map((n) => num(n.key, n.min, n.max))}</div>
      </section>
      <Button disabled={bad || save.isPending} onClick={() => save.mutate(undefined)}>
        {t("fleet.set.thresholds.save")}
      </Button>
    </div>
  );
}
