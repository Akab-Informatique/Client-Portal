import { haversineM } from "./geo";

export type Pt = { ts: Date; lat: number; lon: number; speedKmh: number; moving: boolean | null };
export type Trip = {
  startedAt: Date; endedAt: Date | null; startLat: number; startLon: number; endLat: number; endLon: number;
  km: number; durationS: number; maxSpeedKmh: number; points: number;
};
export const STOP_GAP_MIN = 5;
export const MOVING_KMH = 3;
export const MIN_TRIP_M = 100;

const isMoving = (p: Pt) => p.speedKmh > MOVING_KMH || p.moving === true;

export function segmentTrips(points: Pt[]): Trip[] {
  const trips: Trip[] = [];
  let cur: Pt[] = [];
  let lastMoving: Pt | null = null;
  const close = (open: boolean) => {
    if (cur.length) {
      const trip = build(cur, open);
      if (trip.km * 1000 >= MIN_TRIP_M) trips.push(trip);
    }
    cur = [];
    lastMoving = null;
  };
  for (const p of points) {
    if (isMoving(p)) {
      if (cur.length && lastMoving && p.ts.getTime() - lastMoving.ts.getTime() > STOP_GAP_MIN * 60000) close(false);
      cur.push(p);
      lastMoving = p;
    } else if (cur.length) {
      if (p.ts.getTime() - lastMoving!.ts.getTime() > STOP_GAP_MIN * 60000) close(false);
      else cur.push(p);
    }
  }
  if (cur.length) close(true);
  return trips;
}

function build(pts: Pt[], open: boolean): Trip {
  // a closed trip ends at its last moving point: trim trailing stationary points
  let end = pts.length;
  if (!open) while (end > 1 && !isMoving(pts[end - 1])) end--;
  const used = open ? pts : pts.slice(0, end);
  let km = 0;
  let max = 0;
  for (let i = 0; i < used.length; i++) {
    if (i) km += haversineM(used[i - 1], used[i]) / 1000;
    max = Math.max(max, used[i].speedKmh);
  }
  const first = used[0];
  const last = used[used.length - 1];
  return {
    startedAt: first.ts, endedAt: open ? null : last.ts,
    startLat: first.lat, startLon: first.lon, endLat: last.lat, endLon: last.lon,
    km, durationS: Math.round((last.ts.getTime() - first.ts.getTime()) / 1000), maxSpeedKmh: max, points: used.length,
  };
}
