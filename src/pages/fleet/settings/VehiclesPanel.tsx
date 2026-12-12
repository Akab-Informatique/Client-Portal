import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MapPinOff, Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { FleetMap } from "../FleetMap";
import { CheckRow, Confirm, Field, selectClass, useAsk, useFleetMutation, useStaff } from "../ui";
import type { LatLon, Tracker, VehicleFull } from "../types";

type Draft = {
  id?: string;
  name: string;
  plate: string;
  make: string;
  model: string;
  year: string;
  ev: boolean;
  driverUserId: string;
  home: LatLon | null;
  homeRadiusM: number;
  homeAddress: string;
  notes: string;
  active: boolean;
  imei: string;
};
const blank: Draft = { name: "", plate: "", make: "", model: "", year: "", ev: false, driverUserId: "", home: null, homeRadiusM: 150, homeAddress: "", notes: "", active: true, imei: "" };
const draftOf = (v: VehicleFull): Draft => ({ id: v.id, name: v.name, plate: v.plate, make: v.make, model: v.model, year: v.year ? String(v.year) : "", ev: v.ev, driverUserId: v.driverUserId ?? "", home: v.homeLat != null && v.homeLon != null ? { lat: v.homeLat, lon: v.homeLon } : null, homeRadiusM: v.homeRadiusM, homeAddress: v.homeAddress, notes: v.notes, active: v.active, imei: "" });

function Trackers({ vehicleId, trackers }: { vehicleId: string; trackers: Tracker[] }) {
  const { t } = useTranslation();
  const [imei, setImei] = useState("");
  const del = useAsk<Tracker>();
  const add = useFleetMutation(() => api.post("/fleet/trackers", { vehicleId, imei }), { ok: "fleet.common.saved", after: () => setImei("") });
  const toggle = useFleetMutation((x: { id: string; active: boolean }) => api.patch(`/fleet/trackers/${x.id}`, { active: x.active }));
  const rm = useFleetMutation((id: string) => api.del(`/fleet/trackers/${id}`), { ok: "fleet.common.deleted", after: () => del.close() });
  return (
    <section className="space-y-2">
      <h3 className="font-display font-semibold">{t("fleet.set.vehicles.trackersTitle")}</h3>
      <p className="text-xs text-muted-foreground">{t("fleet.set.vehicles.trackersHelp")}</p>
      {trackers.map((tr) => (
        <div key={tr.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-1.5">
          <span className="font-mono text-sm">{tr.imei}</span>
          <div className="ml-auto flex items-center gap-3">
            <CheckRow checked={tr.active} onChange={(v) => toggle.mutate({ id: tr.id, active: v })} label={t("fleet.set.vehicles.trackerOn")} />
            <Button variant="ghost" size="icon" aria-label={t("fleet.set.vehicles.trackerDelete")} onClick={() => del.ask(tr)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        </div>
      ))}
      <div className="flex items-end gap-2">
        <Field label={t("fleet.set.vehicles.imei")} className="flex-1">
          <Input inputMode="numeric" maxLength={15} value={imei} onChange={(e) => setImei(e.target.value.replace(/\D/g, ""))} placeholder="000000000000000" className="font-mono" />
        </Field>
        <Button variant="outline" disabled={imei.length !== 15 || add.isPending} onClick={() => add.mutate(undefined)}>
          {t("fleet.set.vehicles.imeiAdd")}
        </Button>
      </div>
      <Confirm open={!!del.current} title={t("fleet.set.vehicles.deleteTrackerTitle", { imei: del.current?.imei })} text={t("fleet.set.vehicles.deleteTrackerText")} confirmLabel={t("fleet.common.delete")} busy={rm.isPending} onConfirm={() => del.current && rm.mutate(del.current.id)} onClose={del.close} />
    </section>
  );
}

function VehicleForm({ vehicle, onClose }: { vehicle: VehicleFull | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [d, setD] = useState<Draft>(vehicle ? draftOf(vehicle) : blank);
  const staff = useStaff();
  const qc = useQueryClient();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const save = useFleetMutation(
    async () => {
      const body = {
        name: d.name.trim(),
        plate: d.plate.trim(),
        make: d.make.trim(),
        model: d.model.trim(),
        year: d.year ? Number(d.year) : null,
        ev: d.ev,
        driverUserId: d.driverUserId || null,
        homeLat: d.home?.lat ?? null,
        homeLon: d.home?.lon ?? null,
        homeRadiusM: d.homeRadiusM,
        homeAddress: d.homeAddress.trim(),
        notes: d.notes.trim(),
        active: d.active,
      };
      let id = d.id;
      if (id) await api.patch(`/fleet/vehicles/${id}`, body);
      else {
        id = (await api.post<{ vehicle: { id: string } }>("/fleet/vehicles", body)).vehicle.id;
        // keep the new id: if the tracker fails below, a retry only adds the tracker
        setD((x) => ({ ...x, id }));
        void qc.invalidateQueries({ queryKey: ["fleet"] });
      }
      if (!vehicle && d.imei) await api.post("/fleet/trackers", { vehicleId: id, imei: d.imei });
    },
    { ok: vehicle ? "fleet.common.saved" : "fleet.set.vehicles.created", after: onClose },
  );
  const zones = useMemo(() => (d.home ? [{ name: d.name, lat: d.home.lat, lon: d.home.lon, radiusM: d.homeRadiusM, kind: "home" as const }] : []), [d.home, d.homeRadiusM, d.name]);
  const valid = d.name.trim() && (!d.year || (Number(d.year) >= 1950 && Number(d.year) <= 2100)) && d.homeRadiusM >= 30 && d.homeRadiusM <= 2000 && (!d.imei || d.imei.length === 15);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t(vehicle ? "fleet.set.vehicles.editTitle" : "fleet.set.vehicles.newTitle")}</DialogTitle>
          <DialogDescription>{t("fleet.set.vehicles.formDescription")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("fleet.set.vehicles.name")}>
            <Input value={d.name} maxLength={80} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label={t("fleet.set.vehicles.plate")}>
            <Input value={d.plate} maxLength={20} onChange={(e) => set("plate", e.target.value)} />
          </Field>
          <Field label={t("fleet.set.vehicles.make")}>
            <Input value={d.make} maxLength={60} onChange={(e) => set("make", e.target.value)} />
          </Field>
          <Field label={t("fleet.set.vehicles.model")}>
            <Input value={d.model} maxLength={60} onChange={(e) => set("model", e.target.value)} />
          </Field>
          <Field label={t("fleet.set.vehicles.year")}>
            <Input type="number" min={1950} max={2100} value={d.year} onChange={(e) => set("year", e.target.value)} className="max-w-32" />
          </Field>
          <Field label={t("fleet.set.vehicles.driver")} help={t("fleet.set.vehicles.driverHelp")}>
            <select className={selectClass} value={d.driverUserId} onChange={(e) => set("driverUserId", e.target.value)}>
              <option value="">{t("fleet.set.vehicles.driverNone")}</option>
              {d.driverUserId && !(staff.data ?? []).some((u) => u.id === d.driverUserId) && <option value={d.driverUserId}>{t("fleet.set.vehicles.driverInactive")}</option>}
              {(staff.data ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <CheckRow checked={d.ev} onChange={(v) => set("ev", v)} label={t("fleet.set.vehicles.ev")} help={t("fleet.set.vehicles.evHelp")} />
        {vehicle && <CheckRow checked={d.active} onChange={(v) => set("active", v)} label={t("fleet.set.vehicles.active")} />}

        <section className="space-y-2">
          <h3 className="font-display font-semibold">{t("fleet.set.vehicles.homeTitle")}</h3>
          <p className="text-xs text-muted-foreground">{t("fleet.set.vehicles.homeHelp")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("fleet.set.vehicles.homeRadius")} className="w-40">
              <Input type="number" min={30} max={2000} value={d.homeRadiusM} onChange={(e) => set("homeRadiusM", Number(e.target.value))} />
            </Field>
            <Field label={t("fleet.set.vehicles.homeAddress")} className="min-w-48 flex-1">
              <Input value={d.homeAddress} maxLength={200} onChange={(e) => set("homeAddress", e.target.value)} />
            </Field>
            {d.home && (
              <Button variant="outline" size="sm" onClick={() => set("home", null)}>
                {t("fleet.set.vehicles.homeClear")}
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{d.home ? t("fleet.set.zones.pointSet") : t("fleet.set.vehicles.homeNone")}</p>
          <FleetMap vehicles={[]} zones={zones} pickMode={{ radiusM: d.homeRadiusM, onPick: (p) => set("home", p) }} className="h-[280px]" />
          <p className="text-xs text-muted-foreground">{t("fleet.set.vehicles.homeMapCaption")}</p>
        </section>

        {vehicle ? (
          <Trackers vehicleId={vehicle.id} trackers={vehicle.trackers} />
        ) : (
          <Field label={t("fleet.set.vehicles.imeiFirst")} help={t("fleet.set.vehicles.trackersHelp")}>
            <Input inputMode="numeric" maxLength={15} value={d.imei} onChange={(e) => set("imei", e.target.value.replace(/\D/g, ""))} placeholder="000000000000000" className="max-w-64 font-mono" />
          </Field>
        )}
        <Field label={t("fleet.set.vehicles.notes")}>
          <Textarea rows={2} maxLength={2000} value={d.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("fleet.common.cancel")}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate(undefined)}>
            {t("fleet.common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Réglages › Véhicules: the list with flags for a missing driver or home, and the form with the home picked on the map. */
export function VehiclesPanel() {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<VehicleFull | "new" | null>(null);
  const del = useAsk<VehicleFull>();
  const staff = useStaff();
  const q = useQuery({ queryKey: ["fleet", "vehicles"], queryFn: () => api.get<{ vehicles: VehicleFull[] }>("/fleet/vehicles") });
  const rm = useFleetMutation((id: string) => api.del(`/fleet/vehicles/${id}`), { ok: "fleet.common.deleted", after: () => del.close() });
  const vehicles = q.data?.vehicles ?? [];
  const nameOf = new Map((staff.data ?? []).map((u) => [u.id, u.name]));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold">{t("fleet.set.vehicles.title")}</h2>
          <p className="max-w-[65ch] text-sm text-muted-foreground">{t("fleet.set.vehicles.intro")}</p>
        </div>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus className="mr-1 size-4" />
          {t("fleet.set.vehicles.add")}
        </Button>
      </div>
      {q.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("fleet.set.loading")}
        </div>
      ) : vehicles.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <MapPinOff className="size-7 text-muted-foreground" />
          <p className="mt-2 max-w-[50ch] text-sm text-muted-foreground">{t("fleet.set.vehicles.empty")}</p>
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {vehicles.map((v) => (
            <li key={v.id} className="space-y-2 rounded-xl border border-border bg-card/60 p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{v.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{[v.plate, v.make, v.model, v.year].filter(Boolean).join(" · ")}</p>
                </div>
                <Button variant="ghost" size="icon" aria-label={t("fleet.common.edit")} onClick={() => setEditing(v)}>
                  <Pencil className="size-4" />
                </Button>
                <Button variant="ghost" size="icon" aria-label={t("fleet.set.vehicles.deleteVehicle")} onClick={() => del.ask(v)}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <p className="flex items-center gap-1 text-sm">
                <UserRound className="size-4 text-muted-foreground" />
                {v.driverUserId ? nameOf.get(v.driverUserId) ?? t("fleet.set.vehicles.driverInactive") : t("fleet.set.vehicles.noDriver")}
              </p>
              <p className="text-xs text-muted-foreground">{v.homeLat != null ? t("fleet.set.vehicles.homeSet", { radius: v.homeRadiusM }) : t("fleet.set.vehicles.noHome")}</p>
              <p className="font-mono text-xs text-muted-foreground">{v.trackers.length ? v.trackers.map((x) => x.imei).join(", ") : t("fleet.set.vehicles.noTracker")}</p>
              {(!v.driverUserId || v.homeLat == null || !v.active) && (
                <div className="flex flex-wrap gap-1.5">
                  {!v.driverUserId && <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300">{t("fleet.set.vehicles.flagNoDriver")}</span>}
                  {v.homeLat == null && <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300">{t("fleet.set.vehicles.flagNoHome")}</span>}
                  {!v.active && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{t("fleet.list.inactive")}</span>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <VehicleForm key={editing === "new" ? "new" : editing.id} vehicle={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <Confirm open={!!del.current} title={t("fleet.set.vehicles.deleteVehicleTitle", { name: del.current?.name })} text={t("fleet.set.vehicles.deleteVehicleText")} confirmLabel={t("fleet.common.delete")} busy={rm.isPending} onConfirm={() => del.current && rm.mutate(del.current.id)} onClose={del.close} />
    </div>
  );
}
