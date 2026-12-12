/** Shapes of GET /api/fleet/overview used by the fleet screens. */
export type MapVehicle = {
  id: string;
  name: string;
  plate: string;
  ev: boolean;
  active: boolean;
  driver: { id: string; name: string } | null;
  hasHome: boolean;
  state: { lat: number | null; lon: number | null; speedKmh: number | null; moving: boolean; ignition: boolean | null; receivedAt: string; soc: number | null } | null;
  silentSince: string | null;
  openAlerts: number;
  permit: { id: string; kind: string; endsAt: string } | null;
};
export type Zone = { id?: string; name: string; lat: number; lon: number; radiusM: number; active?: boolean; kind?: "office" | "home" };
export type Overview = { vehicles: MapVehicle[]; zones: Zone[]; settings: Partial<FleetSettings> };
export type LatLon = { lat: number; lon: number };

export type VehicleTone = "moving" | "stopped" | "alert";
export const toneOf = (v: MapVehicle): VehicleTone => (v.openAlerts > 0 ? "alert" : v.state?.moving ? "moving" : "stopped");

export type FleetSettings = {
  receiverEnabled: boolean;
  toleranceMin: number;
  offZoneMin: number;
  silenceHours: number;
  silenceGraceMin: number;
  socPct: number;
  v12Volts: number;
  unplugVolts: number;
  channels: { bell: boolean; email: boolean; teams: boolean };
  retentionDays: number;
  archiveDays: number;
};
export type Tracker = { id: string; vehicleId: string; imei: string; model: string; active: boolean; lastSeenAt: string | null; lastIp: string | null };
export type VehicleFull = {
  id: string;
  name: string;
  plate: string;
  make: string;
  model: string;
  year: number | null;
  ev: boolean;
  driverUserId: string | null;
  homeLat: number | null;
  homeLon: number | null;
  homeRadiusM: number;
  homeAddress: string;
  notes: string;
  active: boolean;
  trackers: Tracker[];
};
export type Trip = { id: string; startedAt: string; endedAt: string | null; km: number; durationS: number; maxSpeedKmh: number };
export type DayData = { trips: Trip[]; points: { ts: string; lat: number; lon: number; speedKmh: number }[] };
export type StateValue = { value?: number | string | boolean | string[]; unit?: string; at?: string };
export type StateData = { values: Record<string, StateValue>; unknown: { id: number; value: number | string }[]; dtc: string[]; socSeries7d: { ts: string; soc: number }[] };
export type FleetAlert = {
  id: string;
  type: string;
  severity: string;
  startedAt: string;
  endedAt: string | null;
  ackedAt: string | null;
  closeReason: string | null;
  details: Record<string, unknown>;
};
export type Permit = { id: string; kind: "period" | "place"; startsAt: string; endsAt: string; lat: number | null; lon: number | null; radiusM: number | null; reason: string; canceledAt: string | null };
export type RawPosition = { id: number; ts: string; receivedAt: string; lat: number; lon: number; speedKmh: number | null; gpsValid: boolean; tsFixed: boolean; io: Record<string, number | string> };
export type ReceiverInfo = {
  listening: boolean;
  port: number | null;
  connections: number;
  trackers: { imei: string; ip: string; lastFrameAt: string }[];
  rejected: { imei: string; ip: string; at: string }[];
  recipients: { total: number; withEmail: number };
  perTracker: { imei: string; vehicleId: string; lastSeenAt: string | null; lastIp: string | null }[];
  advice: "no_connection" | null;
};
export type Staff = { id: string; name: string };
