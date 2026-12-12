/** Shapes of GET /api/fleet/overview used by the fleet screens. */
export type MapVehicle = {
  id: string;
  name: string;
  plate: string;
  ev: boolean;
  active: boolean;
  driver: { id: string; name: string } | null;
  hasHome: boolean;
  state: { lat: number; lon: number; speedKmh: number | null; moving: boolean; ignition: boolean | null; receivedAt: string; soc: number | null } | null;
  silentSince: string | null;
  openAlerts: number;
  permit: { id: string; kind: string; endsAt: string } | null;
};
export type Zone = { id?: string; name: string; lat: number; lon: number; radiusM: number; active?: boolean; kind?: "office" | "home" };
export type Overview = { vehicles: MapVehicle[]; zones: Zone[]; settings: Record<string, unknown> };
export type LatLon = { lat: number; lon: number };

export type VehicleTone = "moving" | "stopped" | "alert";
export const toneOf = (v: MapVehicle): VehicleTone => (v.openAlerts > 0 ? "alert" : v.state?.moving ? "moving" : "stopped");
