import type { IoValue } from "./codec8";

export type DecodedKey =
  | "externalVoltageV" | "batteryVoltageV" | "ignition" | "movement" | "odometerKm"
  | "socPct" | "chargeState" | "sohPct" | "dtcCount" | "dtcCodes" | "obdSpeedKmh" | "gsmSignal";
export type Decoded = Partial<Record<DecodedKey, { value: number | string | boolean | string[]; unit?: string }>>;

// Ids confirmed on the Teltonika wiki (FMM00A):
// https://wiki.teltonika-gps.com/view/FMM00A_Teltonika_Data_Sending_Parameters_ID  (66, 67, 239, 240, 21, 16; 30 = Number of DTC)
// https://wiki.teltonika-gps.com/view/FMM00A_Speed_Elements  (37 = speed from OBDII)
// The OBD / OEM EV section of that page could not be read when this was written, so
// DTC codes, SOC, charge state and SOH ids are NOT mapped: they stay in `unknown`, shown raw.
const num = (v: IoValue): number | null => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const RULES: { id: number; key: DecodedKey; map: (n: number) => { value: number | boolean; unit?: string } }[] = [
  { id: 66, key: "externalVoltageV", map: (n) => ({ value: n / 1000, unit: "V" }) },
  { id: 67, key: "batteryVoltageV", map: (n) => ({ value: n / 1000, unit: "V" }) },
  { id: 239, key: "ignition", map: (n) => ({ value: n === 1 }) },
  { id: 240, key: "movement", map: (n) => ({ value: n === 1 }) },
  { id: 21, key: "gsmSignal", map: (n) => ({ value: n }) },
  { id: 16, key: "odometerKm", map: (n) => ({ value: n / 1000, unit: "km" }) },
  { id: 30, key: "dtcCount", map: (n) => ({ value: n }) },
  { id: 37, key: "obdSpeedKmh", map: (n) => ({ value: n, unit: "km/h" }) },
];
const BY_ID = new Map(RULES.map((r) => [r.id, r]));

export function decodeIo(io: Record<string, IoValue>): { values: Decoded; unknown: { id: number; value: IoValue }[] } {
  const values: Decoded = {};
  const unknown: { id: number; value: IoValue }[] = [];
  for (const [k, raw] of Object.entries(io)) {
    const id = Number(k);
    const rule = BY_ID.get(id);
    const n = rule ? num(raw) : null;
    if (rule && n !== null) values[rule.key] = rule.map(n);
    else unknown.push({ id, value: raw });
  }
  return { values, unknown };
}
