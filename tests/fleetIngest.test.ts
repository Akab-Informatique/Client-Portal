import { describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { eq, and } = await import("drizzle-orm");
const { ingestRecords, findActiveTracker, ingestHooks } = await import("../server/lib/fleet/ingest.ts");

await initDb({ memory: true });

let seq = 0;
async function setup(opts: { home?: boolean } = {}) {
  const [v] = await db()
    .insert(schema.fleetVehicles)
    .values({ name: `V${++seq}`, ...(opts.home ? { homeLat: 46.0, homeLon: -73.0, homeRadiusM: 150 } : {}) })
    .returning();
  const imei = String(100000000000000 + seq);
  const [tr] = await db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei }).returning();
  return { v, ref: { id: tr.id, vehicleId: v.id, imei } };
}

const T0 = new Date("2026-12-01T15:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60000);
const rec = (min: number, o: Record<string, unknown> = {}) => ({
  ts: at(min), priority: 0, lat: 46.0, lon: -73.0, altitude: 0, angle: 90, satellites: 9, speedKmh: 0,
  gpsValid: true, eventIoId: 0, io: {} as Record<string, number | string>, ...o,
});
const NOW = at(60);
const meta = { ip: "10.0.0.1", receivedAt: NOW };
const positions = (vid: string) => db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, vid));
const state = async (vid: string) => (await db().select().from(schema.fleetState).where(eq(schema.fleetState.vehicleId, vid)))[0];

describe("fleet ingest, out-of-range times", () => {
  it("two records with a bad time in one batch are both kept (receivedAt + index) and keep their raw time", async () => {
    const { v, ref } = await setup();
    const bad = (i: number) => rec(0, { ts: new Date("2001-01-01T00:00:00Z"), lat: 46 + i * 0.001, io: { "239": 1 } });
    await ingestRecords(ref, [bad(0), bad(1)], meta);
    const ps = (await positions(v.id)).sort((a, b) => a.ts.getTime() - b.ts.getTime());
    expect(ps).toHaveLength(2);
    expect(ps.map((p) => p.ts.getTime())).toEqual([NOW.getTime(), NOW.getTime() + 1]);
    expect(ps.every((p) => p.tsFixed)).toBe(true);
    expect((ps[0].io as Record<string, unknown>)._tsRaw).toBe("2001-01-01T00:00:00.000Z");
    expect((ps[0].io as Record<string, unknown>)["239"]).toBe(1);
  });
});

describe("fleet ingest", () => {
  it("stores positions, the state with decoded values, and the tracker's last seen", async () => {
    const { v, ref } = await setup();
    const r = await ingestRecords(ref, [rec(0, { io: { "239": 1, "411": 55, "66": 12400 } }), rec(5, { lat: 46.01, io: { "239": 1, "411": 54 } })], meta);
    expect(r.stored).toBe(2);
    const ps = await positions(v.id);
    expect(ps).toHaveLength(2);
    expect(ps.find((p) => p.lat === 46)?.io).toEqual({ "239": 1, "411": 55, "66": 12400 });
    const st = await state(v.id);
    expect(st.ts.getTime()).toBe(at(5).getTime());
    expect(st.lat).toBe(46.01);
    const vals = st.values as Record<string, { value: unknown }>;
    expect(vals.socPct.value).toBe(54);
    expect(vals.externalVoltageV.value).toBe(12.4);
    const [tr] = await db().select().from(schema.fleetTrackers).where(eq(schema.fleetTrackers.id, ref.id));
    expect(tr.lastIp).toBe("10.0.0.1");
    expect(tr.lastSeenAt?.getTime()).toBe(NOW.getTime());
  });

  it("the same batch twice: stored is the batch size, no duplicates", async () => {
    const { v, ref } = await setup();
    const batch = [rec(0), rec(1), rec(2)];
    expect((await ingestRecords(ref, batch, meta)).stored).toBe(3);
    expect((await ingestRecords(ref, batch, meta)).stored).toBe(3);
    expect(await positions(v.id)).toHaveLength(3);
  });

  it("old records after new ones never move the state back, but join the trips", async () => {
    const { v, ref } = await setup();
    await ingestRecords(ref, [rec(30, { lat: 46.1 }), rec(31, { lat: 46.1 })], meta);
    await ingestRecords(ref, [rec(0, { lat: 46.0, speedKmh: 30 }), rec(1, { lat: 46.01, speedKmh: 30 }), rec(2, { lat: 46.02, speedKmh: 30 })], meta);
    const st = await state(v.id);
    expect(st.ts.getTime()).toBe(at(31).getTime());
    expect(st.lat).toBe(46.1);
    expect(await positions(v.id)).toHaveLength(5);
    const trips = await db().select().from(schema.fleetTrips).where(eq(schema.fleetTrips.vehicleId, v.id));
    expect(trips).toHaveLength(1);
    expect(trips[0].startedAt.getTime()).toBe(at(0).getTime());
  });

  it("a no-fix record is stored invalid, never the position, but its IO values merge", async () => {
    const { v, ref } = await setup();
    await ingestRecords(ref, [rec(0, { lat: 46.2, lon: -73.2 })], meta);
    const st0 = await state(v.id);
    await db().update(schema.fleetState).set({ outsideSince: at(-100) }).where(eq(schema.fleetState.vehicleId, v.id));
    await ingestRecords(ref, [rec(10, { lat: 0, lon: 0, satellites: 0, gpsValid: false, speedKmh: 50, io: { "411": 33, "66": 12000 } })], meta);
    const ps = await positions(v.id);
    const nofix = ps.find((p) => p.ts.getTime() === at(10).getTime())!;
    expect(nofix.gpsValid).toBe(false);
    expect(nofix.lat).toBe(0);
    const st = await state(v.id);
    expect(st.lat).toBe(46.2);
    expect(st.ts.getTime()).toBe(st0.ts.getTime());
    expect(st.outsideSince?.getTime()).toBe(at(-100).getTime());
    expect((st.values as any).socPct.value).toBe(33);
    expect(await db().select().from(schema.fleetTrips).where(eq(schema.fleetTrips.vehicleId, v.id))).toHaveLength(0);
  });

  it("a no-fix first record creates a state with no position", async () => {
    const { v, ref } = await setup();
    await ingestRecords(ref, [rec(0, { lat: 0, lon: 0, satellites: 0, gpsValid: false, io: { "411": 40 } })], meta);
    const st = await state(v.id);
    expect(st.lat).toBeNull();
    expect((st.values as any).socPct.value).toBe(40);
  });

  it("a timestamp more than 24 h from received_at is replaced and flagged; 23 h is kept", async () => {
    const { v, ref } = await setup();
    await ingestRecords(
      ref,
      [rec(0, { ts: new Date(NOW.getTime() - 3 * 86400_000) }), rec(0, { ts: new Date(NOW.getTime() - 23 * 3600_000) }), rec(0, { ts: new Date(0) })],
      meta,
    );
    const ps = await positions(v.id);
    const fixed = ps.filter((p) => p.tsFixed);
    expect(fixed).toHaveLength(2); // the two bad ones no longer collide: receivedAt + index ms
    expect(fixed.map((f) => f.ts.getTime()).sort()).toEqual([NOW.getTime(), NOW.getTime() + 2]);
    expect(ps.find((p) => !p.tsFixed)!.ts.getTime()).toBe(NOW.getTime() - 23 * 3600_000);
  });

  it("a moving sequence is one open trip; after a 10 min stop it closes, rows replaced", async () => {
    const { v, ref } = await setup();
    const move = (m: number) => rec(m, { lat: 46 + m * 0.001, speedKmh: 40 });
    await ingestRecords(ref, [move(0), move(1), move(2), move(3)], meta);
    let trips = await db().select().from(schema.fleetTrips).where(eq(schema.fleetTrips.vehicleId, v.id));
    expect(trips).toHaveLength(1);
    expect(trips[0].endedAt).toBeNull();
    await ingestRecords(ref, [rec(13, { lat: 46.003, speedKmh: 0 })], meta);
    trips = await db().select().from(schema.fleetTrips).where(eq(schema.fleetTrips.vehicleId, v.id));
    expect(trips).toHaveLength(1);
    expect(trips[0].endedAt).not.toBeNull();
    await ingestRecords(ref, [rec(13, { lat: 46.003, speedKmh: 0 })], meta);
    expect(await db().select().from(schema.fleetTrips).where(eq(schema.fleetTrips.vehicleId, v.id))).toHaveLength(1);
  });

  it("outsideSince: set outside, kept while outside, cleared inside a zone", async () => {
    const { v, ref } = await setup({ home: true });
    await db().insert(schema.fleetZones).values({ name: "Bureau", lat: 47.0, lon: -72.0, radiusM: 200 });
    await ingestRecords(ref, [rec(0, { lat: 46.5, lon: -73.5 })], meta);
    expect((await state(v.id)).outsideSince?.getTime()).toBe(at(0).getTime());
    await ingestRecords(ref, [rec(5, { lat: 46.6, lon: -73.6 })], meta);
    expect((await state(v.id)).outsideSince?.getTime()).toBe(at(0).getTime());
    await ingestRecords(ref, [rec(10, { lat: 47.0, lon: -72.0 })], meta);
    expect((await state(v.id)).outsideSince).toBeNull();
    await ingestRecords(ref, [rec(15, { lat: 46.5, lon: -73.5 })], meta);
    expect((await state(v.id)).outsideSince?.getTime()).toBe(at(15).getTime());
    await ingestRecords(ref, [rec(20, { lat: 46.0, lon: -73.0 })], meta); // vehicle home
    expect((await state(v.id)).outsideSince).toBeNull();
  });

  it("updates the Québec-day summary", async () => {
    const { v, ref } = await setup();
    await ingestRecords(
      ref,
      [rec(0, { speedKmh: 20, io: { "389": 1000, "411": 80, "66": 12600 } }), rec(10, { lat: 46.05, speedKmh: 70, io: { "389": 1012, "411": 60, "66": 12100 } })],
      meta,
    );
    const [d] = await db().select().from(schema.fleetDaily).where(and(eq(schema.fleetDaily.vehicleId, v.id), eq(schema.fleetDaily.day, "2026-12-01")));
    expect(d.odometerKm).toBe(1012);
    expect(d.km).toBeCloseTo(12, 3);
    expect(d.socMin).toBe(60);
    expect(d.socMax).toBe(80);
    expect(d.v12Min).toBeCloseTo(12.1);
    expect(d.v12Max).toBeCloseTo(12.6);
    expect(d.maxSpeedKmh).toBe(70);
    expect(d.positions).toBe(2);
    await ingestRecords(ref, [rec(0, { speedKmh: 20, io: { "389": 1000, "411": 80, "66": 12600 } })], meta);
    const [d2] = await db().select().from(schema.fleetDaily).where(eq(schema.fleetDaily.vehicleId, v.id));
    expect(d2.positions).toBe(2);
  });

  it("calls afterIngest once per batch; a throwing hook still resolves", async () => {
    const { v, ref } = await setup();
    const calls: string[] = [];
    ingestHooks.afterIngest = async (id) => { calls.push(id); };
    await ingestRecords(ref, [rec(0), rec(1)], meta);
    expect(calls).toEqual([v.id]);
    ingestHooks.afterIngest = async () => { throw new Error("boom"); };
    await expect(ingestRecords(ref, [rec(2)], meta)).resolves.toEqual({ stored: 1 });
    ingestHooks.afterIngest = null;
  });

  it("findActiveTracker: unknown, inactive tracker, inactive vehicle", async () => {
    const a = await setup();
    expect((await findActiveTracker(a.ref.imei))?.id).toBe(a.ref.id);
    expect(await findActiveTracker("999999999999999")).toBeNull();
    await db().update(schema.fleetTrackers).set({ active: false }).where(eq(schema.fleetTrackers.id, a.ref.id));
    expect(await findActiveTracker(a.ref.imei)).toBeNull();
    const b = await setup();
    await db().update(schema.fleetVehicles).set({ active: false }).where(eq(schema.fleetVehicles.id, b.v.id));
    expect(await findActiveTracker(b.ref.imei)).toBeNull();
  });
});
