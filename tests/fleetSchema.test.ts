import { describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { eq } = await import("drizzle-orm");

await initDb({ memory: true });

const t0 = new Date("2026-12-01T12:00:00Z");

async function makeVehicle(name = "Camionnette") {
  const [v] = await db().insert(schema.fleetVehicles).values({ name }).returning();
  return v;
}

describe("fleet schema", () => {
  it("makes a vehicle and a tracker; the IMEI is unique", async () => {
    const v = await makeVehicle();
    expect(v.homeRadiusM).toBe(150);
    expect(v.active).toBe(true);
    await db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei: "123456789012345" });
    await expect(db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei: "123456789012345" })).rejects.toThrow();
  });

  it("refuses a second position with the same (tracker, ts) unless told to ignore it", async () => {
    const v = await makeVehicle("A");
    const [tr] = await db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei: "111111111111111" }).returning();
    const row = { vehicleId: v.id, trackerId: tr.id, ts: t0, lat: 46, lon: -73, io: { "239": 1 } };
    await db().insert(schema.fleetPositions).values(row);
    await expect(db().insert(schema.fleetPositions).values(row)).rejects.toThrow();
    await db().insert(schema.fleetPositions).values(row).onConflictDoNothing();
    const rows = await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.trackerId, tr.id));
    expect(rows).toHaveLength(1);
    expect(typeof rows[0].id).toBe("number");
  });

  it("allows one open alert per (vehicle, type, key); a closed one does not count", async () => {
    const v = await makeVehicle("B");
    const a = { vehicleId: v.id, type: "dtc", key: "P0420", severity: "warning", startedAt: t0 };
    const [first] = await db().insert(schema.fleetAlerts).values(a).returning();
    await expect(db().insert(schema.fleetAlerts).values(a)).rejects.toThrow();
    await db().insert(schema.fleetAlerts).values({ ...a, key: "P0300" });
    await db().update(schema.fleetAlerts).set({ endedAt: t0 }).where(eq(schema.fleetAlerts.id, first.id));
    await db().insert(schema.fleetAlerts).values(a);
  });

  it("deleting the vehicle cascades everything", async () => {
    const v = await makeVehicle("C");
    const [tr] = await db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei: "222222222222222" }).returning();
    await db().insert(schema.fleetPositions).values({ vehicleId: v.id, trackerId: tr.id, ts: t0, lat: 1, lon: 1 });
    await db().insert(schema.fleetState).values({ vehicleId: v.id, ts: t0, receivedAt: t0 });
    await db().insert(schema.fleetTrips).values({ vehicleId: v.id, startedAt: t0 });
    await db().insert(schema.fleetAlerts).values({ vehicleId: v.id, type: "silence", severity: "warning", startedAt: t0 });
    await db().insert(schema.fleetDaily).values({ vehicleId: v.id, day: "2026-12-01" });
    await db().delete(schema.fleetVehicles).where(eq(schema.fleetVehicles.id, v.id));
    for (const table of [schema.fleetTrackers, schema.fleetPositions, schema.fleetState, schema.fleetTrips, schema.fleetAlerts, schema.fleetDaily]) {
      expect(await db().select().from(table).where(eq(table.vehicleId, v.id))).toHaveLength(0);
    }
  });
});
