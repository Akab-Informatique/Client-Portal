import type { IoValue } from "./codec8";

export type DecodedKey =
  | "externalVoltageV" | "batteryVoltageV" | "ignition" | "movement" | "odometerKm"
  | "socPct" | "chargeState" | "sohPct" | "dtcCount" | "dtcCodes" | "obdSpeedKmh" | "gsmSignal"
  | "hvBatteryVoltageV" | "unplugged" | "vehicleVoltageV";
export type Decoded = Partial<Record<DecodedKey, { value: number | string | boolean | string[]; unit?: string }>>;

// Ids from the Teltonika wiki, FMM00A "Teltonika Data Sending Parameters ID":
// https://wiki.teltonika-gps.com/view/FMM00A_Teltonika_Data_Sending_Parameters_ID
// Rules are applied in order and a key is set only once: 51 (control module voltage) wins over
// 66 for vehicleVoltageV, 389 (OEM total mileage, km) over 16 (odometer, m).
const num = (v: IoValue): number | null => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

type Out = { value: number | string | boolean | string[]; unit?: string };
const hexToAscii = (v: IoValue): string[] => {
  const t = String(v);
  const text = /^([0-9a-f]{2})+$/i.test(t) ? Buffer.from(t, "hex").toString("latin1") : t;
  return text.split(",").map((x) => x.replace(/\0/g, "").trim()).filter(Boolean);
};

const RULES: { id: number; key: DecodedKey; map: (raw: IoValue, n: number | null) => Out | null }[] = [
  // externalVoltageV = IO 66 only (the unplug source); vehicleVoltageV = IO 51, else 66 (the 12 V-low source)
  { id: 51, key: "vehicleVoltageV", map: (_, n) => (n === null ? null : { value: n / 1000, unit: "V" }) },
  { id: 66, key: "externalVoltageV", map: (_, n) => (n === null ? null : { value: n / 1000, unit: "V" }) },
  { id: 66, key: "vehicleVoltageV", map: (_, n) => (n === null ? null : { value: n / 1000, unit: "V" }) },
  { id: 67, key: "batteryVoltageV", map: (_, n) => (n === null ? null : { value: n / 1000, unit: "V" }) },
  { id: 239, key: "ignition", map: (_, n) => (n === null ? null : { value: n === 1 }) },
  { id: 240, key: "movement", map: (_, n) => (n === null ? null : { value: n === 1 }) },
  { id: 21, key: "gsmSignal", map: (_, n) => (n === null ? null : { value: n }) },
  { id: 389, key: "odometerKm", map: (_, n) => (n === null ? null : { value: n, unit: "km" }) },
  { id: 16, key: "odometerKm", map: (_, n) => (n === null ? null : { value: n / 1000, unit: "km" }) },
  { id: 30, key: "dtcCount", map: (_, n) => (n === null ? null : { value: n }) },
  { id: 281, key: "dtcCodes", map: (raw) => ({ value: hexToAscii(raw) }) },
  { id: 37, key: "obdSpeedKmh", map: (_, n) => (n === null ? null : { value: n, unit: "km/h" }) },
  { id: 410, key: "chargeState", map: (_, n) => (n === null ? null : { value: n === 1 }) },
  { id: 411, key: "socPct", map: (_, n) => (n === null ? null : { value: n, unit: "%" }) },
  { id: 1151, key: "sohPct", map: (_, n) => (n === null ? null : { value: n, unit: "%" }) },
  { id: 1381, key: "hvBatteryVoltageV", map: (_, n) => (n === null ? null : { value: n / 10, unit: "V" }) },
  { id: 252, key: "unplugged", map: (_, n) => (n === null ? null : { value: n === 1 }) },
];
const KNOWN = new Set(RULES.map((r) => r.id));

export function decodeIo(io: Record<string, IoValue>): { values: Decoded; unknown: { id: number; value: IoValue }[] } {
  const values: Decoded = {};
  for (const r of RULES) {
    const raw = io[String(r.id)];
    if (raw === undefined || values[r.key]) continue;
    const out = r.map(raw, num(raw));
    if (out) values[r.key] = out;
  }
  const unknown = Object.entries(io)
    .filter(([k]) => !k.startsWith("_") && !KNOWN.has(Number(k)))
    .map(([k, value]) => ({ id: Number(k), value }));
  return { values, unknown };
}
