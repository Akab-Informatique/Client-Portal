import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { FleetMap } from "./FleetMap";
import { Field, useFleetMutation } from "./ui";
import type { LatLon } from "./types";

/** `datetime-local` value (browser time) for a date. */
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** "Autoriser la sortie": a period (anywhere) or a temporary place (point + radius), with a required reason. */
export function PermitDialog({ vehicleId, vehicleName, onClose }: { vehicleId: string; vehicleName: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<"period" | "place">("period");
  const [from, setFrom] = useState(() => local(new Date()));
  const [to, setTo] = useState(() => local(new Date(Date.now() + 8 * 3_600_000)));
  const [reason, setReason] = useState("");
  const [radius, setRadius] = useState(150);
  const [point, setPoint] = useState<LatLon | null>(null);
  const m = useFleetMutation(
    () =>
      api.post(`/fleet/vehicles/${vehicleId}/permits`, {
        kind,
        startsAt: new Date(from).toISOString(),
        endsAt: new Date(to).toISOString(),
        reason: reason.trim(),
        ...(kind === "place" ? { lat: point!.lat, lon: point!.lon, radiusM: radius } : {}),
      }),
    { ok: "fleet.permit.created", after: onClose },
  );
  const zones = useMemo(() => (point ? [{ name: "", lat: point.lat, lon: point.lon, radiusM: radius, kind: "home" as const }] : []), [point, radius]);
  const valid = reason.trim() && from && to && new Date(to) > new Date(from) && (kind === "period" || (point && radius >= 20 && radius <= 5000));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("fleet.permit.title", { name: vehicleName })}</DialogTitle>
          <DialogDescription>{t("fleet.permit.description")}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" className="grid grid-cols-2 gap-2">
          {(["period", "place"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={cn("rounded-xl border px-3 py-2 text-left text-sm transition active:scale-[0.99]", kind === k ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/50")}
            >
              <span className="block font-medium">{t(k === "period" ? "fleet.permit.kindPeriod" : "fleet.permit.kindPlace")}</span>
              <span className="block text-xs text-muted-foreground">{t(k === "period" ? "fleet.permit.periodHelp" : "fleet.permit.placeHelp")}</span>
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("fleet.permit.from")}>
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t("fleet.permit.to")}>
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        {kind === "place" && (
          <div className="space-y-2">
            <Field label={t("fleet.permit.radius")} className="max-w-40">
              <Input type="number" min={20} max={5000} value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
            </Field>
            <p className="text-sm text-muted-foreground">{point ? t("fleet.permit.picked") : t("fleet.pickHint")}</p>
            <FleetMap vehicles={[]} zones={zones} pickMode={{ radiusM: radius, onPick: setPoint }} className="h-[260px]" />
            <p className="text-xs text-muted-foreground">{t("fleet.permit.mapCaption")}</p>
          </div>
        )}
        <Field label={t("fleet.permit.reason")}>
          <Textarea value={reason} maxLength={300} rows={2} placeholder={t("fleet.permit.reasonPlaceholder")} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("fleet.common.cancel")}
          </Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate(undefined)}>
            {t("fleet.permit.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
