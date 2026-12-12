import type { schema } from "../../db/index.ts";
import { inAnyZone, inZone, type Zone } from "./geo.ts";
import { isWorkTime, offHoursSince } from "./workHours.ts";
import type { FleetSettings } from "./settings.ts";

export type AlertType = "off_zone" | "unplugged" | "silence" | "dtc" | "soc_low" | "v12_low";
export type PermitRow = typeof schema.fleetPermits.$inferSelect;
export type StateRow = typeof schema.fleetState.$inferSelect;

export type RuleInput = {
  now: Date;
  /** When the receiver last started listening: the silence grace counts from here */
  processStartedAt: Date;
  /** The receiver is listening and enabled; while it is not, silence means nothing (default true) */
  receiverOn?: boolean;
  settings: FleetSettings;
  work: { workStart: string; workEnd: string };
  vehicle: { id: string; ev: boolean; home: Zone | null; driverId: string | null };
  /** The offices (active fleet zones) */
  zones: Zone[];
  permits: PermitRow[];
  state: StateRow | null;
  open: { id: string; type: AlertType; key: string }[];
};

export type Action =
  | { op: "open"; type: AlertType; key: string; severity: "critical" | "high" | "medium"; lat: number | null; lon: number | null; details: Record<string, unknown> }
  | { op: "close"; alertId: string; reason: string };

type Pos = { lat: number; lon: number };
const permitZone = (p: PermitRow): Zone | null =>
  p.kind === "place" && p.lat != null && p.lon != null && p.radiusM != null
    ? { id: `permit:${p.id}`, name: "permit", lat: p.lat, lon: p.lon, radiusM: p.radiusM }
    : null;
const covers = (p: PermitRow, now: Date) => !p.canceledAt && p.startsAt.getTime() <= now.getTime() && now.getTime() <= p.endsAt.getTime();

/** A permit in force now: a period covering now, or a place permit (covering now) that contains the position. */
export function activePermit(permits: PermitRow[], now: Date, pos: Pos | null): PermitRow | null {
  for (const p of permits) {
    if (!covers(p, now)) continue;
    if (p.kind === "period") return p;
    const z = permitZone(p);
    if (z && pos && inZone(pos, z)) return p;
  }
  return null;
}

/** Offices + the vehicle's home (none: offices only) + the place permits in force. */
export function allowedZones(vehicle: RuleInput["vehicle"], zones: Zone[], permits: PermitRow[], now: Date): Zone[] {
  const out = [...zones];
  if (vehicle.home) out.push(vehicle.home);
  for (const p of permits) {
    if (!covers(p, now)) continue;
    const z = permitZone(p);
    if (z) out.push(z);
  }
  return out;
}

const num = (v: unknown): number | null => {
  const x = typeof v === "object" && v !== null && "value" in v ? (v as { value: unknown }).value : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
};
const bool = (v: unknown): boolean | null => {
  const x = typeof v === "object" && v !== null && "value" in v ? (v as { value: unknown }).value : v;
  return typeof x === "boolean" ? x : null;
};

export function evaluate(i: RuleInput): Action[] {
  const { now, state, settings: s } = i;
  if (!state) return [];
  const out: Action[] = [];
  const values = (state.values ?? {}) as Record<string, unknown>;
  const pos: Pos | null = state.lat != null && state.lon != null ? { lat: state.lat, lon: state.lon } : null;
  const lat = pos?.lat ?? null;
  const lon = pos?.lon ?? null;
  const openOf = (type: AlertType, key = "") => i.open.find((o) => o.type === type && o.key === key);
  const MIN = 60_000;

  const allowed = allowedZones(i.vehicle, i.zones, i.permits, now);
  const outside = pos ? !inAnyZone(pos, allowed) : false;
  const permit = activePermit(i.permits, now, pos);

  // --- off_zone ---
  {
    const cfg = { workStart: i.work.workStart, workEnd: i.work.workEnd, toleranceMin: s.toleranceMin };
    const open = openOf("off_zone");
    if (isWorkTime(now, cfg)) {
      if (open) out.push({ op: "close", alertId: open.id, reason: "work_hours" });
    } else if (permit) {
      if (open) out.push({ op: "close", alertId: open.id, reason: "permit" });
    } else if (pos) {
      if (!outside) {
        if (open) out.push({ op: "close", alertId: open.id, reason: "returned" });
      } else if (!open) {
        const exit = state.outsideSince ?? state.ts;
        const since = Math.max(exit.getTime(), offHoursSince(now, cfg)?.getTime() ?? 0);
        if (now.getTime() - since > s.offZoneMin * MIN) {
          out.push({
            op: "open", type: "off_zone", key: "", severity: "high", lat, lon,
            details: { sinceTs: new Date(since).toISOString(), ...(i.vehicle.home ? {} : { noHome: true }) },
          });
        }
      }
    }
  }

  // --- unplugged (permits never suppress it) ---
  {
    const volts = num(values.externalVoltageV);
    const flag = bool(values.unplugged) === true;
    const open = openOf("unplugged");
    const low = (volts !== null && volts < s.unplugVolts) || flag;
    if (low) {
      const moving = (state.moving ?? bool(values.movement)) === true;
      const ign = (state.ignition ?? bool(values.ignition)) === true;
      const outsideNoPermit = pos ? !inAnyZone(pos, allowedZones(i.vehicle, i.zones, [], now)) : false;
      if (!open && (moving || ign || outsideNoPermit)) {
        out.push({ op: "open", type: "unplugged", key: "", severity: "critical", lat, lon, details: { volts } });
      }
    } else if (open && (volts === null ? bool(values.unplugged) === false : volts >= s.unplugVolts)) {
      out.push({ op: "close", alertId: open.id, reason: "restored" });
    }
  }

  // --- silence ---
  {
    const open = openOf("silence");
    const silent = now.getTime() - state.receivedAt.getTime() > s.silenceHours * 3600_000;
    if (!silent) {
      if (open) out.push({ op: "close", alertId: open.id, reason: "message" });
    } else if (!open && i.receiverOn !== false && pos && outside && !permit && now.getTime() - i.processStartedAt.getTime() > s.silenceGraceMin * MIN) {
      out.push({ op: "open", type: "silence", key: "", severity: "high", lat, lon, details: { lastMessageAt: state.receivedAt.toISOString() } });
    }
  }

  // --- dtc ---
  {
    const raw = (values.dtcCodes as { value?: unknown } | undefined)?.value;
    if (Array.isArray(raw)) {
      const codes = raw.map(String);
      for (const code of codes) {
        if (!state.dtcKnown.includes(code) && !openOf("dtc", code)) {
          out.push({ op: "open", type: "dtc", key: code, severity: "medium", lat, lon, details: { code } });
        }
      }
      for (const o of i.open) if (o.type === "dtc" && !codes.includes(o.key)) out.push({ op: "close", alertId: o.id, reason: "cleared" });
    }
  }

  // --- soc_low (EV only) ---
  if (i.vehicle.ev) {
    const soc = num(values.socPct);
    const open = openOf("soc_low");
    if (soc !== null) {
      if (!open && soc < s.socPct) out.push({ op: "open", type: "soc_low", key: "", severity: "medium", lat, lon, details: { socPct: soc } });
      else if (open && soc >= s.socPct + 5) out.push({ op: "close", alertId: open.id, reason: "recovered" });
    }
  }

  // --- v12_low (a tracker unplugged also reads ~0 V: that is the unplugged alert, not a weak battery) ---
  {
    const v = num(values.vehicleVoltageV);
    const open = openOf("v12_low");
    if (v !== null) {
      if (!open && v >= s.unplugVolts && v < s.v12Volts) out.push({ op: "open", type: "v12_low", key: "", severity: "high", lat, lon, details: { volts: v } });
      else if (open && v >= s.v12Volts + 0.3) out.push({ op: "close", alertId: open.id, reason: "recovered" });
    }
  }

  return out;
}
