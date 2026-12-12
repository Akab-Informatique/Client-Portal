import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { decodeIo } from "../lib/fleet/ioMap.ts";
import { reconcileReceiver, receiverStatus } from "../lib/fleet/receiver.ts";
import { getFleetSettings, saveFleetSettings } from "../lib/fleet/settings.ts";
import { usersWith } from "../lib/notify.ts";
import { pipelineSettings } from "../lib/pipeline.ts";
import { nextWorkStart } from "../lib/fleet/workHours.ts";
import { body, zUuid } from "../lib/validate.ts";

/**
 * Flotte: vehicle tracking. Master administrators only (fleet.view / fleet.manage are MASTER_ONLY, never carried by an API key).
 * Routes that change things add requirePermission("fleet.manage"). Audit details carry ids and names, never positions.
 */
const manage = requirePermission("fleet.manage");
const MIN = 60_000;
const SILENT_MS = 10 * MIN;
const DAY_FMT = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });

const bad = (message: string, status: 400 | 404 | 409 = 400) => new HTTPException(status, { message });
const idOf = (c: Context<AppEnv>) => {
  const id = c.req.param("id") ?? "";
  if (!zUuid.safeParse(id).success) throw bad("not_found", 404);
  return id;
};
const actor = (c: Context<AppEnv>) => auth(c).realUser.id;

/** UTC instant of 00:00 Québec time on a YYYY-MM-DD day (the offset is read at 05:00 UTC, before the 02:00 change). */
function quebecDayStart(day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, d, 5));
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", timeZoneName: "longOffset" }).formatToParts(probe).find((p) => p.type === "timeZoneName")?.value ?? "GMT-05:00";
  const mm = /GMT([+-])(\d\d):(\d\d)/.exec(part);
  const offMin = mm ? (mm[1] === "-" ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3])) : -300;
  return new Date(Date.UTC(y, m - 1, d) - offMin * MIN);
}
const nextDay = (day: string) => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};
const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const zLat = z.number().min(-90).max(90);
const zLon = z.number().min(-180).max(180);
const vehicleBase = {
  name: z.string().trim().min(1).max(80),
  plate: z.string().trim().max(20),
  make: z.string().trim().max(60),
  model: z.string().trim().max(60),
  year: z.number().int().min(1950).max(2100).nullable(),
  ev: z.boolean(),
  driverUserId: zUuid.nullable(),
  homeLat: zLat.nullable(),
  homeLon: zLon.nullable(),
  homeRadiusM: z.number().int().min(30).max(2000),
  homeAddress: z.string().trim().max(200),
  notes: z.string().trim().max(2000),
  active: z.boolean(),
};
const zVehicleCreate = z.object(vehicleBase).partial().required({ name: true });
/** A home is a point: both coordinates or none. */
const homePair = (lat: number | null | undefined, lon: number | null | undefined) => {
  if ((lat == null) !== (lon == null)) throw bad("home_incomplete");
};
const zVehiclePatch = z.object(vehicleBase).partial();
const zTrackerBase = {
  vehicleId: zUuid,
  imei: z.string().regex(/^\d{15}$/, "imei_invalid"),
  model: z.string().trim().max(60),
  active: z.boolean(),
};
const zZoneBase = { name: z.string().trim().min(1).max(80), lat: zLat, lon: zLon, radiusM: z.number().int().min(20).max(20_000), active: z.boolean() };
const zPermit = z.object({
  kind: z.enum(["period", "place"]),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  lat: zLat.nullish(),
  lon: zLon.nullish(),
  radiusM: z.number().int().nullish(),
  reason: z.string().trim().max(300).optional().default(""),
});
const zSettings = z
  .object({
    receiverEnabled: z.boolean(),
    toleranceMin: z.number().int().min(0).max(240),
    offZoneMin: z.number().int().min(1).max(240),
    silenceHours: z.number().min(0.5).max(72),
    silenceGraceMin: z.number().int().min(0).max(120),
    socPct: z.number().min(1).max(100),
    v12Volts: z.number().min(8).max(14),
    unplugVolts: z.number().min(0).max(8),
    channels: z.object({ email: z.boolean(), teams: z.boolean(), bell: z.boolean() }).partial(),
    retentionDays: z.number().int().min(7).max(730),
    archiveDays: z.number().int().min(30).max(1825),
  })
  .partial();

/** A driver is an active staff member. */
async function checkDriver(id: string | null | undefined) {
  if (!id) return;
  const [u] = await db().select({ kind: schema.users.kind, active: schema.users.active }).from(schema.users).where(eq(schema.users.id, id));
  if (!u || u.kind !== "staff" || !u.active) throw bad("driver_invalid");
}
/** Field names only; every home* field is reported as "home" so no place ever reaches the audit log. */
const vehicleChanged = (p: Record<string, unknown>) => [...new Set(Object.keys(p).map((k) => (k.startsWith("home") ? "home" : k)))];
const isUnique = (e: unknown): boolean => {
  const x = e as { code?: unknown; cause?: unknown } | null;
  return x?.code === "23505" || (x?.cause != null && isUnique(x.cause));
};
const publicSettings = (s: Awaited<ReturnType<typeof getFleetSettings>>) => {
  const { lastPurgeDay: _skip, ...rest } = s;
  return rest;
};

export const fleetRoutes = new Hono<AppEnv>()
  .use("*", requireStaff, requirePermission("fleet.view"))

  .get("/status", (c) => c.json({ ok: true }))

  // ---- reads ----
  .get("/overview", async (c) => {
    const d = db();
    const now = Date.now();
    const [vehicles, states, openRows, zones, drivers, permits, settings] = await Promise.all([
      d.select().from(schema.fleetVehicles).orderBy(asc(schema.fleetVehicles.name)),
      d.select().from(schema.fleetState),
      d.select({ vehicleId: schema.fleetAlerts.vehicleId, n: sql<number>`count(*)::int` }).from(schema.fleetAlerts).where(isNull(schema.fleetAlerts.endedAt)).groupBy(schema.fleetAlerts.vehicleId),
      d.select().from(schema.fleetZones).orderBy(asc(schema.fleetZones.name)),
      d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.kind, "staff")),
      d
        .select()
        .from(schema.fleetPermits)
        .where(and(isNull(schema.fleetPermits.canceledAt), lt(schema.fleetPermits.startsAt, new Date(now)), gte(schema.fleetPermits.endsAt, new Date(now))))
        .orderBy(asc(schema.fleetPermits.endsAt)),
      getFleetSettings(),
    ]);
    const stateOf = new Map(states.map((s) => [s.vehicleId, s]));
    const openOf = new Map(openRows.map((r) => [r.vehicleId, r.n]));
    const driverOf = new Map(drivers.map((u) => [u.id, u.name]));
    const permitOf = new Map<string, (typeof permits)[number]>();
    for (const p of permits) if (!permitOf.has(p.vehicleId)) permitOf.set(p.vehicleId, p);
    return c.json({
      vehicles: vehicles.map((v) => {
        const s = stateOf.get(v.id);
        const soc = (s?.values as Record<string, { value?: unknown }> | undefined)?.socPct?.value;
        const p = permitOf.get(v.id);
        return {
          id: v.id,
          name: v.name,
          plate: v.plate,
          ev: v.ev,
          active: v.active,
          driver: v.driverUserId ? { id: v.driverUserId, name: driverOf.get(v.driverUserId) ?? "" } : null,
          hasHome: v.homeLat != null && v.homeLon != null,
          state: s
            ? { lat: s.lat, lon: s.lon, speedKmh: s.speedKmh, moving: s.moving, ignition: s.ignition, receivedAt: s.receivedAt.toISOString(), soc: typeof soc === "number" ? soc : null }
            : null,
          silentSince: s && now - s.receivedAt.getTime() > SILENT_MS ? s.receivedAt.toISOString() : null,
          openAlerts: openOf.get(v.id) ?? 0,
          permit: p ? { id: p.id, kind: p.kind, endsAt: p.endsAt.toISOString() } : null,
        };
      }),
      zones: [
        ...zones,
        // each active vehicle's home is drawn as a zone of its own kind
        ...vehicles
          .filter((v) => v.active && v.homeLat != null && v.homeLon != null)
          .map((v) => ({ id: `home:${v.id}`, name: v.name, lat: v.homeLat!, lon: v.homeLon!, radiusM: v.homeRadiusM, active: true, kind: "home" as const })),
      ],
      settings: publicSettings(settings),
    });
  })

  // active staff for the driver select (id + name only)
  .get("/staff", manage, async (c) => {
    const rows = await db().select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(and(eq(schema.users.kind, "staff"), eq(schema.users.active, true))).orderBy(asc(schema.users.name));
    return c.json(rows);
  })

  // full vehicle rows with their trackers (the admin forms)
  .get("/vehicles", async (c) => {
    const [vehicles, trackers] = await Promise.all([
      db().select().from(schema.fleetVehicles).orderBy(asc(schema.fleetVehicles.name)),
      db().select().from(schema.fleetTrackers).orderBy(asc(schema.fleetTrackers.imei)),
    ]);
    return c.json({ vehicles: vehicles.map((v) => ({ ...v, trackers: trackers.filter((t) => t.vehicleId === v.id) })) });
  })

  .get("/vehicles/:id/day", async (c) => {
    const id = idOf(c);
    const parsed = zDay.safeParse(c.req.query("day") ?? DAY_FMT.format(new Date()));
    if (!parsed.success) throw bad("day_invalid");
    const day = parsed.data;
    const from = quebecDayStart(day);
    const to = quebecDayStart(nextDay(day));
    const [trips, rows] = await Promise.all([
      db().select().from(schema.fleetTrips).where(and(eq(schema.fleetTrips.vehicleId, id), gte(schema.fleetTrips.startedAt, from), lt(schema.fleetTrips.startedAt, to))).orderBy(asc(schema.fleetTrips.startedAt)),
      db()
        .select({ ts: schema.fleetPositions.ts, lat: schema.fleetPositions.lat, lon: schema.fleetPositions.lon, speedKmh: schema.fleetPositions.speedKmh })
        .from(schema.fleetPositions)
        .where(and(eq(schema.fleetPositions.vehicleId, id), eq(schema.fleetPositions.gpsValid, true), gte(schema.fleetPositions.ts, from), lt(schema.fleetPositions.ts, to)))
        .orderBy(asc(schema.fleetPositions.ts)),
    ]);
    const MAX = 2000;
    const picked = rows.length <= MAX ? rows : Array.from({ length: MAX }, (_, i) => rows[Math.round((i * (rows.length - 1)) / (MAX - 1))]!);
    return c.json({
      trips,
      points: picked.map((p) => ({ ts: p.ts.toISOString(), lat: p.lat, lon: p.lon, speedKmh: p.speedKmh ?? 0 })),
    });
  })

  .get("/vehicles/:id/state", async (c) => {
    const id = idOf(c);
    const d = db();
    const [st] = await d.select().from(schema.fleetState).where(eq(schema.fleetState.vehicleId, id));
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [latest, soc, summaries] = await Promise.all([
      d.select({ io: schema.fleetPositions.io }).from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, id)).orderBy(desc(schema.fleetPositions.ts)).limit(1),
      d
        .select({ ts: schema.fleetPositions.ts, io: schema.fleetPositions.io })
        .from(schema.fleetPositions)
        .where(and(eq(schema.fleetPositions.vehicleId, id), gte(schema.fleetPositions.ts, since), sql`(${schema.fleetPositions.io} ->> '411') is not null`))
        .orderBy(asc(schema.fleetPositions.ts)),
      d.select().from(schema.fleetDaily).where(eq(schema.fleetDaily.vehicleId, id)).orderBy(desc(schema.fleetDaily.day)).limit(30),
    ]);
    const values = (st?.values ?? {}) as Record<string, { value?: unknown; unit?: string; at?: string }>;
    const buckets = new Map<number, { ts: string; soc: number }>();
    for (const r of soc) {
      const v = Number((r.io as Record<string, number>)["411"]);
      if (Number.isFinite(v)) buckets.set(Math.floor(r.ts.getTime() / (2 * 3_600_000)), { ts: r.ts.toISOString(), soc: v });
    }
    const dtc = values.dtcCodes?.value;
    return c.json({
      values,
      unknown: latest[0] ? decodeIo(latest[0].io as Record<string, number | string>).unknown : [],
      dtc: Array.isArray(dtc) ? dtc.map(String) : [],
      socSeries7d: [...buckets.values()],
      summaries,
    });
  })

  .get("/vehicles/:id/alerts", async (c) => {
    const id = idOf(c);
    const all = c.req.query("status") === "all";
    const rows = await db()
      .select()
      .from(schema.fleetAlerts)
      .where(and(eq(schema.fleetAlerts.vehicleId, id), all ? undefined : isNull(schema.fleetAlerts.endedAt)))
      .orderBy(desc(schema.fleetAlerts.startedAt))
      .limit(200);
    return c.json({ alerts: rows });
  })

  .get("/vehicles/:id/raw", async (c) => {
    const id = idOf(c);
    const limit = Math.min(200, Math.max(1, Math.floor(Number(c.req.query("limit") ?? 50)) || 50));
    const rows = await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, id)).orderBy(desc(schema.fleetPositions.ts)).limit(limit);
    return c.json({ positions: rows });
  })

  .get("/vehicles/:id/permits", async (c) => {
    const id = idOf(c);
    const rows = await db().select().from(schema.fleetPermits).where(eq(schema.fleetPermits.vehicleId, id)).orderBy(desc(schema.fleetPermits.startsAt)).limit(200);
    return c.json({ permits: rows });
  })

  // ---- alerts ----
  .post("/alerts/:id/ack", async (c) => {
    const id = idOf(c);
    const [a] = await db().select().from(schema.fleetAlerts).where(eq(schema.fleetAlerts.id, id));
    if (!a) throw bad("not_found", 404);
    if (!a.ackedAt) await db().update(schema.fleetAlerts).set({ ackedBy: actor(c), ackedAt: new Date() }).where(eq(schema.fleetAlerts.id, id));
    await audit(actor(c), "fleet.alert_acked", id, { vehicleId: a.vehicleId, type: a.type });
    return c.json({ ok: true });
  })

  .post("/alerts/:id/allow", manage, async (c) => {
    const id = idOf(c);
    const { reason } = await body(c, z.object({ reason: z.string().trim().min(1).max(300) }));
    const [a] = await db().select().from(schema.fleetAlerts).where(eq(schema.fleetAlerts.id, id));
    if (!a) throw bad("not_found", 404);
    if (a.type !== "off_zone" || a.endedAt) throw bad("alert_not_allowable", 409);
    const now = new Date();
    // closing alone would reopen within a minute: a period permit until the next work start goes with it
    const [fs, pipe] = await Promise.all([getFleetSettings(), pipelineSettings()]);
    const until = nextWorkStart(now, { workStart: pipe.workStart, workEnd: pipe.workEnd, toleranceMin: fs.toleranceMin });
    const [permit] = await db().transaction(async (tx) => {
      await tx
        .update(schema.fleetAlerts)
        .set({ endedAt: now, closeReason: `allowed:${reason}` })
        .where(and(eq(schema.fleetAlerts.id, id), isNull(schema.fleetAlerts.endedAt)));
      return tx.insert(schema.fleetPermits).values({ vehicleId: a.vehicleId, kind: "period", startsAt: now, endsAt: until, reason, createdBy: actor(c) }).returning();
    });
    await audit(actor(c), "fleet.alert_allowed", id, { vehicleId: a.vehicleId, reason });
    await audit(actor(c), "fleet.permit_created", permit!.id, { vehicleId: a.vehicleId, kind: "period", via: "alert_allowed" });
    return c.json({ ok: true });
  })

  // ---- vehicles ----
  .post("/vehicles", manage, async (c) => {
    const p = await body(c, zVehicleCreate);
    homePair(p.homeLat, p.homeLon);
    await checkDriver(p.driverUserId);
    const [row] = await db().insert(schema.fleetVehicles).values(p).returning();
    await audit(actor(c), "fleet.vehicle_created", row!.id, { name: row!.name });
    return c.json({ vehicle: row }, 201);
  })
  .patch("/vehicles/:id", manage, async (c) => {
    const id = idOf(c);
    const p = await body(c, zVehiclePatch);
    if (!Object.keys(p).length) throw bad("nothing_to_change");
    if (p.homeLat !== undefined || p.homeLon !== undefined) {
      const [cur] = await db().select({ lat: schema.fleetVehicles.homeLat, lon: schema.fleetVehicles.homeLon }).from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, id));
      if (!cur) throw bad("not_found", 404);
      homePair(p.homeLat !== undefined ? p.homeLat : cur.lat, p.homeLon !== undefined ? p.homeLon : cur.lon);
    }
    await checkDriver(p.driverUserId);
    const [row] = await db().update(schema.fleetVehicles).set(p).where(eq(schema.fleetVehicles.id, id)).returning();
    if (!row) throw bad("not_found", 404);
    await audit(actor(c), "fleet.vehicle_updated", id, { name: row.name, changed: vehicleChanged(p) });
    return c.json({ vehicle: row });
  })
  .delete("/vehicles/:id", manage, async (c) => {
    const id = idOf(c);
    const [row] = await db().delete(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, id)).returning();
    if (!row) throw bad("not_found", 404);
    await audit(actor(c), "fleet.vehicle_deleted", id, { name: row.name });
    return c.json({ ok: true });
  })

  // ---- trackers ----
  .post("/trackers", manage, async (c) => {
    const p = await body(c, z.object(zTrackerBase).partial().required({ vehicleId: true, imei: true }));
    const [v] = await db().select({ id: schema.fleetVehicles.id }).from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, p.vehicleId));
    if (!v) throw bad("vehicle_not_found", 404);
    try {
      const [row] = await db().insert(schema.fleetTrackers).values(p).returning();
      await audit(actor(c), "fleet.tracker_created", row!.id, { vehicleId: p.vehicleId });
      return c.json({ tracker: row }, 201);
    } catch (e) {
      if (isUnique(e)) throw bad("imei_taken", 409);
      throw e;
    }
  })
  .patch("/trackers/:id", manage, async (c) => {
    const id = idOf(c);
    const p = await body(c, z.object(zTrackerBase).partial());
    if (!Object.keys(p).length) throw bad("nothing_to_change");
    if (p.vehicleId) {
      const [v] = await db().select({ id: schema.fleetVehicles.id }).from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, p.vehicleId));
      if (!v) throw bad("vehicle_not_found", 404);
    }
    try {
      const [row] = await db().update(schema.fleetTrackers).set(p).where(eq(schema.fleetTrackers.id, id)).returning();
      if (!row) throw bad("not_found", 404);
      await audit(actor(c), "fleet.tracker_updated", id, { vehicleId: row.vehicleId, changed: Object.keys(p) });
      return c.json({ tracker: row });
    } catch (e) {
      if (isUnique(e)) throw bad("imei_taken", 409);
      throw e;
    }
  })
  .delete("/trackers/:id", manage, async (c) => {
    const id = idOf(c);
    const [row] = await db().delete(schema.fleetTrackers).where(eq(schema.fleetTrackers.id, id)).returning();
    if (!row) throw bad("not_found", 404);
    await audit(actor(c), "fleet.tracker_deleted", id, { vehicleId: row.vehicleId });
    return c.json({ ok: true });
  })

  // ---- zones ----
  .post("/zones", manage, async (c) => {
    const p = await body(c, z.object(zZoneBase).partial().required({ name: true, lat: true, lon: true, radiusM: true }));
    const [row] = await db().insert(schema.fleetZones).values(p).returning();
    await audit(actor(c), "fleet.zone_created", row!.id, { name: row!.name });
    return c.json({ zone: row }, 201);
  })
  .patch("/zones/:id", manage, async (c) => {
    const id = idOf(c);
    const p = await body(c, z.object(zZoneBase).partial());
    if (!Object.keys(p).length) throw bad("nothing_to_change");
    const [row] = await db().update(schema.fleetZones).set(p).where(eq(schema.fleetZones.id, id)).returning();
    if (!row) throw bad("not_found", 404);
    await audit(actor(c), "fleet.zone_updated", id, { name: row.name });
    return c.json({ zone: row });
  })
  .delete("/zones/:id", manage, async (c) => {
    const id = idOf(c);
    const [row] = await db().delete(schema.fleetZones).where(eq(schema.fleetZones.id, id)).returning();
    if (!row) throw bad("not_found", 404);
    await audit(actor(c), "fleet.zone_deleted", id, { name: row.name });
    return c.json({ ok: true });
  })

  // ---- permits ----
  .post("/vehicles/:id/permits", manage, async (c) => {
    const id = idOf(c);
    const p = await body(c, zPermit);
    if (!p.reason) throw bad("permit_reason_required");
    const startsAt = new Date(p.startsAt);
    const endsAt = new Date(p.endsAt);
    if (!(endsAt.getTime() > startsAt.getTime())) throw bad("permit_range");
    const place = p.kind === "place";
    if (place && (p.lat == null || p.lon == null || p.radiusM == null || p.radiusM < 20 || p.radiusM > 5000)) throw bad("permit_place_invalid");
    const [v] = await db().select({ id: schema.fleetVehicles.id }).from(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, id));
    if (!v) throw bad("not_found", 404);
    const [row] = await db()
      .insert(schema.fleetPermits)
      .values({ vehicleId: id, kind: p.kind, startsAt, endsAt, lat: place ? p.lat : null, lon: place ? p.lon : null, radiusM: place ? p.radiusM : null, reason: p.reason, createdBy: actor(c) })
      .returning();
    await audit(actor(c), "fleet.permit_created", row!.id, { vehicleId: id, kind: p.kind });
    return c.json({ permit: row }, 201);
  })
  .delete("/permits/:id", manage, async (c) => {
    const id = idOf(c);
    const [row] = await db().update(schema.fleetPermits).set({ canceledAt: new Date(), canceledBy: actor(c) }).where(and(eq(schema.fleetPermits.id, id), isNull(schema.fleetPermits.canceledAt))).returning();
    if (!row) throw bad("not_found", 404);
    await audit(actor(c), "fleet.permit_canceled", id, { vehicleId: row.vehicleId });
    return c.json({ ok: true });
  })

  // ---- settings and receiver ----
  .get("/settings", async (c) => c.json({ settings: publicSettings(await getFleetSettings()) }))
  .put("/settings", manage, async (c) => {
    const p = await body(c, zSettings);
    // the bell is never optional: only email and Teams can be switched, a bell value is ignored
    const { channels, ...rest } = p;
    const patch: Parameters<typeof saveFleetSettings>[0] = { ...rest };
    if (channels) {
      const cur = await getFleetSettings();
      patch.channels = { bell: true, email: channels.email ?? cur.channels.email, teams: channels.teams ?? cur.channels.teams };
    }
    const next = await saveFleetSettings(patch);
    if (p.receiverEnabled !== undefined) await reconcileReceiver(next.receiverEnabled);
    await audit(actor(c), "fleet.settings", null, { changed: Object.keys(p) });
    return c.json({ settings: publicSettings(next) });
  })
  .get("/receiver", async (c) => {
    const status = receiverStatus();
    const [trackers, ids] = await Promise.all([
      db().select({ imei: schema.fleetTrackers.imei, vehicleId: schema.fleetTrackers.vehicleId, lastSeenAt: schema.fleetTrackers.lastSeenAt, lastIp: schema.fleetTrackers.lastIp }).from(schema.fleetTrackers),
      usersWith("staff", "fleet.view"),
    ]);
    const withEmail = ids.length ? (await db().select({ email: schema.users.email }).from(schema.users).where(inArray(schema.users.id, ids))).filter((u) => u.email).length : 0;
    const everSeen = trackers.some((t) => t.lastSeenAt);
    return c.json({
      ...status,
      recipients: { total: ids.length, withEmail },
      perTracker: trackers.map((t) => ({ ...t, lastSeenAt: t.lastSeenAt?.toISOString() ?? null })),
      advice: !everSeen && status.trackers.length === 0 ? "no_connection" : null,
    });
  });
