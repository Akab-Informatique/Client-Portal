import { and, asc, eq, gte } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { AvlRecord } from "./codec8.ts";
import { decodeIo, type Decoded } from "./ioMap.ts";
import { haversineM, inAnyZone, type Zone } from "./geo.ts";
import { segmentTrips, type Pt } from "./trips.ts";

export type TrackerRef = { id: string; vehicleId: string; imei: string };

/** Task 7 sets this; a failing hook never fails the ingest. */
export const ingestHooks: { afterIngest: ((vehicleId: string, now: Date) => Promise<void>) | null } = { afterIngest: null };

const DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
const quebecDay = (d: Date) => DAY.format(d);
const H = 3600_000;

export async function findActiveTracker(imei: string): Promise<TrackerRef | null> {
  const [row] = await db()
    .select({ id: schema.fleetTrackers.id, vehicleId: schema.fleetTrackers.vehicleId, imei: schema.fleetTrackers.imei })
    .from(schema.fleetTrackers)
    .innerJoin(schema.fleetVehicles, eq(schema.fleetVehicles.id, schema.fleetTrackers.vehicleId))
    .where(and(eq(schema.fleetTrackers.imei, imei), eq(schema.fleetTrackers.active, true), eq(schema.fleetVehicles.active, true)))
    .limit(1);
  return row ?? null;
}

type Norm = {
  ts: Date; tsFixed: boolean; lat: number; lon: number; altitude: number; angle: number; satellites: number;
  speedKmh: number; valid: boolean; decoded: Decoded; io: Record<string, number | string>;
};

function normalize(r: AvlRecord, receivedAt: Date, index: number): Norm {
  const t = r.ts.getTime();
  const bad = !Number.isFinite(t) || Math.abs(t - receivedAt.getTime()) > 24 * H;
  const valid =
    r.gpsValid && r.satellites > 0 && Number.isFinite(r.lat) && Number.isFinite(r.lon) && !(r.lat === 0 && r.lon === 0);
  return {
    // a fixed time is receivedAt + index ms so records of one batch never collide on (tracker, ts); the raw time is kept in io
    ts: bad ? new Date(receivedAt.getTime() + index) : r.ts, tsFixed: bad, lat: r.lat, lon: r.lon, altitude: r.altitude, angle: r.angle,
    satellites: r.satellites, speedKmh: r.speedKmh, valid, decoded: decodeIo(r.io).values,
    io: bad ? { ...r.io, _tsRaw: Number.isFinite(t) ? r.ts.toISOString() : "invalid" } : r.io,
  };
}

type Stored = { value: unknown; unit?: string; at: string };

export async function ingestRecords(
  t: TrackerRef,
  records: AvlRecord[],
  meta: { ip: string; receivedAt?: Date },
): Promise<{ stored: number }> {
  const receivedAt = meta.receivedAt ?? new Date();
  const norm = records.map((r, i) => normalize(r, receivedAt, i));
  const d = db();

  // Read what the transaction needs first (PGlite has one connection).
  const [vehicle] = await d.select().from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, t.vehicleId)).limit(1);
  const zoneRows = await d.select().from(schema.fleetZones).where(eq(schema.fleetZones.active, true));
  const zones: Zone[] = zoneRows.map((z) => ({ id: z.id, name: z.name, lat: z.lat, lon: z.lon, radiusM: z.radiusM }));
  if (vehicle?.homeLat != null && vehicle.homeLon != null) {
    zones.push({ id: "home", name: "home", lat: vehicle.homeLat, lon: vehicle.homeLon, radiusM: vehicle.homeRadiusM });
  }

  await d.transaction(async (tx) => {
    if (norm.length) {
      for (let i = 0; i < norm.length; i += 200) {
        await tx
          .insert(schema.fleetPositions)
          .values(
            norm.slice(i, i + 200).map((n) => ({
              vehicleId: t.vehicleId, trackerId: t.id, ts: n.ts, receivedAt, lat: n.lat, lon: n.lon,
              altitude: n.altitude, angle: n.angle, satellites: n.satellites, speedKmh: Math.round(n.speedKmh),
              gpsValid: n.valid,
              ignition: typeof n.decoded.ignition?.value === "boolean" ? n.decoded.ignition.value : null,
              moving: typeof n.decoded.movement?.value === "boolean" ? n.decoded.movement.value : null,
              tsFixed: n.tsFixed, io: n.io as Record<string, number>,
            })),
          )
          .onConflictDoNothing();
      }
    }

    if (norm.length) {
      const minTs = new Date(Math.min(...norm.map((n) => n.ts.getTime())));
      const maxTs = new Date(Math.max(...norm.map((n) => n.ts.getTime())));

      // --- state ---
      const [st] = await tx.select().from(schema.fleetState).where(eq(schema.fleetState.vehicleId, t.vehicleId)).limit(1);
      const values: Record<string, Stored> = { ...((st?.values ?? {}) as Record<string, Stored>) };
      for (const n of [...norm].sort((a, b) => a.ts.getTime() - b.ts.getTime())) {
        for (const [k, v] of Object.entries(n.decoded)) {
          if (!v) continue;
          const prev = values[k];
          if (prev && new Date(prev.at).getTime() > n.ts.getTime()) continue;
          values[k] = { value: v.value, ...(v.unit ? { unit: v.unit } : {}), at: n.ts.toISOString() };
        }
      }
      const valid = norm.filter((n) => n.valid);
      const newest = valid.length ? valid.reduce((a, b) => (b.ts.getTime() > a.ts.getTime() ? b : a)) : null;
      const moves = newest && (!st || st.lat == null || newest.ts.getTime() > st.ts.getTime());
      const stateReceived = st && st.receivedAt.getTime() > receivedAt.getTime() ? st.receivedAt : receivedAt;
      const patch: Partial<typeof schema.fleetState.$inferInsert> = { values, receivedAt: stateReceived };
      if (moves && newest) {
        const outside = !inAnyZone(newest, zones);
        patch.ts = newest.ts;
        patch.lat = newest.lat;
        patch.lon = newest.lon;
        patch.speedKmh = Math.round(newest.speedKmh);
        patch.angle = newest.angle;
        patch.moving = typeof newest.decoded.movement?.value === "boolean" ? newest.decoded.movement.value : null;
        patch.ignition = typeof newest.decoded.ignition?.value === "boolean" ? newest.decoded.ignition.value : null;
        patch.outsideSince = outside ? (st?.outsideSince ?? newest.ts) : null;
      }
      if (st) {
        await tx.update(schema.fleetState).set({ ...patch, updatedAt: new Date() }).where(eq(schema.fleetState.vehicleId, t.vehicleId));
      } else {
        await tx.insert(schema.fleetState).values({ vehicleId: t.vehicleId, ts: patch.ts ?? maxTs, receivedAt: stateReceived, ...patch });
      }

      // --- trips (rebuilt from valid positions in the window) ---
      const from = new Date(minTs.getTime() - 6 * H);
      const rows = await tx
        .select()
        .from(schema.fleetPositions)
        .where(and(eq(schema.fleetPositions.vehicleId, t.vehicleId), gte(schema.fleetPositions.ts, from)))
        .orderBy(asc(schema.fleetPositions.ts));
      const pts: Pt[] = rows
        .filter((r) => r.gpsValid)
        .map((r) => ({ ts: r.ts, lat: r.lat, lon: r.lon, speedKmh: r.speedKmh ?? 0, moving: r.moving }));
      const trips = segmentTrips(pts);
      await tx.delete(schema.fleetTrips).where(and(eq(schema.fleetTrips.vehicleId, t.vehicleId), gte(schema.fleetTrips.startedAt, from)));
      if (trips.length) await tx.insert(schema.fleetTrips).values(trips.map((tr) => ({ vehicleId: t.vehicleId, ...tr })));

      // --- daily summaries, recomputed from the rows of each affected Québec day ---
      const days = new Set(norm.map((n) => quebecDay(n.ts)));
      const dayRows = rows.filter((r) => days.has(quebecDay(r.ts)));
      // rows above only start 6 h before the batch; days may begin earlier, so load them whole
      const dayStart = new Date(Math.min(...[...days].map((x) => new Date(`${x}T00:00:00Z`).getTime())) - 6 * H);
      const full =
        dayStart.getTime() < from.getTime()
          ? await tx
              .select()
              .from(schema.fleetPositions)
              .where(and(eq(schema.fleetPositions.vehicleId, t.vehicleId), gte(schema.fleetPositions.ts, dayStart)))
              .orderBy(asc(schema.fleetPositions.ts))
          : dayRows;
      for (const day of days) {
        const rs = full.filter((r) => quebecDay(r.ts) === day);
        if (!rs.length) continue;
        let odoMin: number | null = null, odoMax: number | null = null, soc: number[] = [], v12: number[] = [];
        let km = 0, max = 0, prev: { lat: number; lon: number } | null = null;
        for (const r of rs) {
          const dv = decodeIo(r.io as Record<string, number | string>).values;
          const o = dv.odometerKm?.value;
          if (typeof o === "number") { odoMin = odoMin === null ? o : Math.min(odoMin, o); odoMax = odoMax === null ? o : Math.max(odoMax, o); }
          if (typeof dv.socPct?.value === "number") soc.push(dv.socPct.value);
          if (typeof dv.vehicleVoltageV?.value === "number") v12.push(dv.vehicleVoltageV.value);
          if (r.gpsValid) {
            max = Math.max(max, r.speedKmh ?? 0);
            if (prev) km += haversineM(prev, r) / 1000;
            prev = r;
          }
        }
        const dayKm = odoMax !== null && odoMin !== null && odoMax > odoMin ? odoMax - odoMin : km;
        const row = {
          vehicleId: t.vehicleId, day, odometerKm: odoMax, km: dayKm, maxSpeedKmh: max,
          socMin: soc.length ? Math.min(...soc) : null, socMax: soc.length ? Math.max(...soc) : null,
          v12Min: v12.length ? Math.min(...v12) : null, v12Max: v12.length ? Math.max(...v12) : null,
          positions: rs.length,
        };
        await tx
          .insert(schema.fleetDaily)
          .values(row)
          .onConflictDoUpdate({ target: [schema.fleetDaily.vehicleId, schema.fleetDaily.day], set: row });
      }
    }

    await tx
      .update(schema.fleetTrackers)
      .set({ lastSeenAt: receivedAt, lastIp: meta.ip })
      .where(eq(schema.fleetTrackers.id, t.id));
  });

  if (ingestHooks.afterIngest) {
    try {
      await ingestHooks.afterIngest(t.vehicleId, receivedAt);
    } catch {
      // never fails the ingest (no positions in logs)
      console.error("[fleet] afterIngest hook failed");
    }
  }
  return { stored: records.length };
}
