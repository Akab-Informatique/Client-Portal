import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { FleetMap } from "../FleetMap";
import { CheckRow, Confirm, Field, useAsk, useFleetMutation } from "../ui";
import type { LatLon, Overview, VehicleFull, Zone } from "../types";

type Draft = { id?: string; name: string; radiusM: number; active: boolean; point: LatLon | null };

function ZoneForm({ draft, others, onClose }: { draft: Draft; others: Zone[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [d, setD] = useState(draft);
  const save = useFleetMutation(
    () => {
      const body = { name: d.name.trim(), lat: d.point!.lat, lon: d.point!.lon, radiusM: d.radiusM, active: d.active };
      return d.id ? api.patch(`/fleet/zones/${d.id}`, body) : api.post("/fleet/zones", body);
    },
    { ok: "fleet.common.saved", after: onClose },
  );
  const zones = useMemo(() => [...others, ...(d.point ? [{ name: d.name, lat: d.point.lat, lon: d.point.lon, radiusM: d.radiusM, kind: "office" as const }] : [])], [others, d]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(d.id ? "fleet.set.zones.editTitle" : "fleet.set.zones.newTitle")}</DialogTitle>
          <DialogDescription>{t("fleet.set.zones.formDescription")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <Field label={t("fleet.set.zones.name")}>
            <Input value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} />
          </Field>
          <Field label={t("fleet.set.zones.radius")}>
            <Input type="number" min={20} max={20000} value={d.radiusM} onChange={(e) => setD({ ...d, radiusM: Number(e.target.value) })} />
          </Field>
        </div>
        <CheckRow checked={d.active} onChange={(v) => setD({ ...d, active: v })} label={t("fleet.set.zones.active")} />
        <p className="text-sm text-muted-foreground">{d.point ? t("fleet.set.zones.pointSet") : t("fleet.set.zones.pick")}</p>
        <FleetMap vehicles={[]} zones={zones} pickMode={{ radiusM: d.radiusM, onPick: (p) => setD((x) => ({ ...x, point: p })) }} className="h-[300px]" />
        <p className="text-xs text-muted-foreground">{t("fleet.set.zones.mapCaption")}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("fleet.common.cancel")}
          </Button>
          <Button disabled={!d.name.trim() || !d.point || d.radiusM < 20 || d.radiusM > 20000 || save.isPending} onClick={() => save.mutate(undefined)}>
            {t("fleet.common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Office zones: gold circles where vehicles may be. Homes show in blue on the map. */
export function ZonesPanel() {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const del = useAsk<Zone>();
  const ov = useQuery({ queryKey: ["fleet", "overview"], queryFn: () => api.get<Overview>("/fleet/overview") });
  const vs = useQuery({ queryKey: ["fleet", "vehicles"], queryFn: () => api.get<{ vehicles: VehicleFull[] }>("/fleet/vehicles") });
  const delM = useFleetMutation((id: string) => api.del(`/fleet/zones/${id}`), { ok: "fleet.common.deleted", after: () => del.close() });
  const zones = ov.data?.zones ?? [];
  const homes = useMemo(() => (vs.data?.vehicles ?? []).filter((v) => v.homeLat != null && v.homeLon != null).map((v) => ({ name: v.name, lat: v.homeLat!, lon: v.homeLon!, radiusM: v.homeRadiusM, kind: "home" as const })), [vs.data]);
  const shown = useMemo(() => [...zones.map((z) => ({ ...z, kind: "office" as const })), ...homes], [zones, homes]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold">{t("fleet.set.zones.title")}</h2>
          <p className="max-w-[65ch] text-sm text-muted-foreground">{t("fleet.set.zones.intro")}</p>
        </div>
        <Button size="sm" onClick={() => setDraft({ name: "", radiusM: 150, active: true, point: null })}>
          <Plus className="mr-1 size-4" />
          {t("fleet.set.zones.add")}
        </Button>
      </div>
      <FleetMap vehicles={[]} zones={shown} className="h-[320px]" />
      <p className="text-xs text-muted-foreground">{t("fleet.set.zones.mapCaption")}</p>
      {zones.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("fleet.set.zones.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {zones.map((z) => (
            <li key={z.id} className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{z.name}</p>
                <p className="text-xs text-muted-foreground">
                  {t("fleet.set.zones.radiusInfo", { radius: z.radiusM })}
                  {z.active === false && ` · ${t("fleet.set.zones.off")}`}
                </p>
              </div>
              <Button variant="ghost" size="icon" aria-label={t("fleet.common.edit")} onClick={() => setDraft({ id: z.id, name: z.name, radiusM: z.radiusM, active: z.active !== false, point: { lat: z.lat, lon: z.lon } })}>
                <Pencil className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={t("fleet.common.delete")} onClick={() => del.ask(z)}>
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {draft && <ZoneForm draft={draft} others={zones.filter((z) => z.id !== draft.id).map((z) => ({ ...z, kind: "office" as const }))} onClose={() => setDraft(null)} />}
      <Confirm open={!!del.current} title={t("fleet.set.zones.deleteTitle", { name: del.current?.name })} text={t("fleet.set.zones.deleteText")} confirmLabel={t("fleet.common.delete")} busy={delM.isPending} onConfirm={() => del.current?.id && delM.mutate(del.current.id)} onClose={del.close} />
    </div>
  );
}
