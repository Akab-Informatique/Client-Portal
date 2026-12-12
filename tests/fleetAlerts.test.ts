import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";

const teams = vi.hoisted(() => ({ ready: false, cards: [] as unknown[] }));
vi.mock("../server/lib/teams.ts", async (orig) => {
  const real = await orig<typeof import("../server/lib/teams.ts")>();
  return { ...real, teamsReady: async () => teams.ready, sendTeamsCard: async (c: unknown) => void teams.cards.push(c) };
});

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { eq, and, isNull } = await import("drizzle-orm");
const { ingestRecords, ingestHooks } = await import("../server/lib/fleet/ingest.ts");
const alerts = await import("../server/lib/fleet/alerts.ts");
const { saveFleetSettings, getFleetSettings } = await import("../server/lib/fleet/settings.ts");
const { usersWith } = await import("../server/lib/notify.ts");
const { devOutbox } = await import("../server/lib/mail.ts");

// The hook is exercised by the code path of the tracker; here evaluation is driven by hand.
const hookSet = ingestHooks.afterIngest !== null;
ingestHooks.afterIngest = null;

await initDb({ memory: true });
await seed();

const NOW = new Date("2026-12-12T20:00:00Z"); // Saturday 15:00 Québec
const OFFICE = { id: "11111111-1111-4111-8111-111111111111", name: "Bureau", lat: 46.0, lon: -73.0, radiusM: 200 };
let seq = 0;

async function vehicle(o: { active?: boolean; tracker?: boolean } = {}) {
  const [v] = await db().insert(schema.fleetVehicles).values({ name: `Auto ${++seq}`, active: o.active ?? true }).returning();
  let ref = null as { id: string; vehicleId: string; imei: string } | null;
  if (o.tracker !== false) {
    const imei = String(200000000000000 + seq);
    const [tr] = await db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei }).returning();
    ref = { id: tr.id, vehicleId: v.id, imei };
  }
  return { v, ref };
}
/** A state with one engine code: the cheapest way to make an alert open */
async function dtcState(vehicleId: string, code: string) {
  await db().insert(schema.fleetState).values({
    vehicleId, ts: NOW, receivedAt: NOW, lat: OFFICE.lat, lon: OFFICE.lon,
    values: { dtcCodes: { value: [code], at: NOW.toISOString() } },
  });
}
const openAlerts = (vid: string) => db().select().from(schema.fleetAlerts).where(and(eq(schema.fleetAlerts.vehicleId, vid), isNull(schema.fleetAlerts.endedAt)));
const allAlerts = (vid: string) => db().select().from(schema.fleetAlerts).where(eq(schema.fleetAlerts.vehicleId, vid));
const notes = async () => (await db().select().from(schema.notifications)).filter((n) => n.type === "fleet.alert");

describe("fleet alerts (database)", () => {
  beforeAll(() => {
    expect(hookSet).toBe(true);
  });

  it("ingest then evaluate opens one off-zone alert, never a duplicate, and closes it on return", async () => {
    const { v, ref } = await vehicle();
    const rec = (min: number) => ({
      ts: new Date(NOW.getTime() + min * 60000), priority: 0, lat: 46.5, lon: -73.5, altitude: 0, angle: 0, satellites: 9, speedKmh: 0,
      gpsValid: true, eventIoId: 0, io: {} as Record<string, number | string>,
    });
    await ingestRecords(ref!, [rec(-60), rec(-50)], { ip: "10.0.0.1", receivedAt: NOW });
    await alerts.evaluateVehicle(v.id, NOW);
    await alerts.evaluateVehicle(v.id, new Date(NOW.getTime() + 60000));
    const rows = await allAlerts(v.id);
    expect(rows.map((r) => r.type)).toEqual(["off_zone"]);
    expect(rows[0].endedAt).toBeNull();

    await db().update(schema.fleetState).set({ lat: 46.2, lon: -73.2, outsideSince: null }).where(eq(schema.fleetState.vehicleId, v.id));
    await db().update(schema.fleetVehicles).set({ homeLat: 46.2, homeLon: -73.2 }).where(eq(schema.fleetVehicles.id, v.id));
    await alerts.evaluateVehicle(v.id, new Date(NOW.getTime() + 120000));
    const after = await allAlerts(v.id);
    expect(after).toHaveLength(1);
    expect(after[0].endedAt).not.toBeNull();
    expect(after[0].closeReason).toBe("returned");
  });

  it("the bell goes to exactly the holders of fleet.view, with no position in it, and the email too", async () => {
    await saveFleetSettings({ channels: { bell: true, email: true, teams: false } });
    const { v } = await vehicle();
    await dtcState(v.id, "P0420");
    const before = (await notes()).length;
    devOutbox.length = 0;
    await alerts.evaluateVehicle(v.id, NOW);
    const holders = (await usersWith("staff", "fleet.view")).sort();
    expect(holders.length).toBeGreaterThan(0);
    const fresh = (await notes()).slice(before);
    expect(fresh.map((n) => n.userId).sort()).toEqual(holders);
    expect(fresh[0].link).toBe(`/fleet?vehicle=${v.id}&tab=alerts`);
    const [tech] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    expect(fresh.some((n) => n.userId === tech.id)).toBe(false);
    expect(JSON.stringify(fresh.map((n) => n.data))).not.toMatch(/46\.|73\./);
    expect(devOutbox.length).toBe(holders.length);
    expect(devOutbox[0].text).toContain("P0420");
    expect(devOutbox[0].text + devOutbox[0].html).not.toMatch(/46\.0|73\.0/);
  });

  it("the bell is sent even when the bell and email channels are off", async () => {
    await saveFleetSettings({ channels: { bell: false, email: false, teams: false } });
    const { v } = await vehicle();
    await dtcState(v.id, "P0777");
    const n = (await notes()).length;
    await alerts.evaluateVehicle(v.id, NOW);
    expect((await notes()).length - n).toBe((await usersWith("staff", "fleet.view")).length);
  });

  it("turning a vehicle off closes its open alerts as inactive (evaluate and tick)", async () => {
    const a = await vehicle();
    const b = await vehicle();
    for (const x of [a, b]) {
      await dtcState(x.v.id, "P0888");
      await alerts.evaluateVehicle(x.v.id, NOW);
      expect(await openAlerts(x.v.id)).toHaveLength(1);
      await db().update(schema.fleetVehicles).set({ active: false }).where(eq(schema.fleetVehicles.id, x.v.id));
    }
    await alerts.evaluateVehicle(a.v.id, NOW);
    expect((await allAlerts(a.v.id))[0].closeReason).toBe("inactive");
    await alerts.fleetTick(NOW);
    expect((await allAlerts(b.v.id))[0].closeReason).toBe("inactive");
  });

  it("email only when the channel is on; Teams only when on and ready; bell only without an address", async () => {
    const run = async (code: string) => {
      const { v } = await vehicle();
      await dtcState(v.id, code);
      devOutbox.length = 0;
      teams.cards.length = 0;
      const n = (await notes()).length;
      await alerts.evaluateVehicle(v.id, NOW);
      return { mails: devOutbox.length, cards: teams.cards.length, bells: (await notes()).length - n };
    };
    await saveFleetSettings({ channels: { bell: true, email: false, teams: false } });
    teams.ready = true;
    expect(await run("P0001")).toMatchObject({ mails: 0, cards: 0 });
    await saveFleetSettings({ channels: { bell: true, email: false, teams: true } });
    expect(await run("P0002")).toMatchObject({ mails: 0, cards: 1 });
    teams.ready = false;
    expect(await run("P0003")).toMatchObject({ cards: 0 });
    // no address at all: bell only
    await saveFleetSettings({ channels: { bell: true, email: true, teams: false } });
    const holders = await usersWith("staff", "fleet.view");
    const saved = await db().select({ id: schema.users.id, email: schema.users.email }).from(schema.users);
    for (const id of holders) await db().update(schema.users).set({ email: "" }).where(eq(schema.users.id, id));
    const r = await run("P0004");
    for (const u of saved.filter((s) => holders.includes(s.id))) await db().update(schema.users).set({ email: u.email }).where(eq(schema.users.id, u.id));
    expect(r.mails).toBe(0);
    expect(r.bells).toBe(holders.length);
  });

  it("fleetTick evaluates active vehicles with an active tracker only", async () => {
    const a = await vehicle();
    const inactive = await vehicle({ active: false });
    const noTracker = await vehicle({ tracker: false });
    for (const x of [a, inactive, noTracker]) await dtcState(x.v.id, "P0500");
    await alerts.fleetTick(NOW);
    expect(await openAlerts(a.v.id)).toHaveLength(1);
    expect(await openAlerts(inactive.v.id)).toHaveLength(0);
    expect(await openAlerts(noTracker.v.id)).toHaveLength(0);
  });

  it("an open alert of a vehicle left with no active tracker is closed by the tick as no_tracker", async () => {
    const { v, ref } = await vehicle();
    await dtcState(v.id, "P0600");
    await alerts.evaluateVehicle(v.id, NOW);
    expect(await openAlerts(v.id)).toHaveLength(1);
    await db().update(schema.fleetTrackers).set({ active: false }).where(eq(schema.fleetTrackers.id, ref!.id));
    await alerts.fleetTick(NOW);
    const rows = await allAlerts(v.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].closeReason).toBe("no_tracker");
    expect(rows[0].endedAt).not.toBeNull();
  });

  it("purge keeps what is within retention / archive and drops the rest; once a day after 03:00", async () => {
    const { v, ref } = await vehicle();
    const day = (n: number) => new Date(NOW.getTime() - n * 86400000);
    const pos = (n: number) => ({ vehicleId: v.id, trackerId: ref!.id, ts: day(n), receivedAt: day(n), lat: 46, lon: -73 });
    await db().insert(schema.fleetPositions).values([pos(100), pos(80)]);
    const trip = (n: number) => ({ vehicleId: v.id, startedAt: day(n) });
    await db().insert(schema.fleetTrips).values([trip(100), trip(1100)]);
    const al = (n: number, key: string) => ({ vehicleId: v.id, type: "dtc", key, severity: "medium", startedAt: day(n), endedAt: day(n), closeReason: "cleared" });
    await db().insert(schema.fleetAlerts).values([al(100, "A"), al(1100, "B")]);

    await saveFleetSettings({ lastPurgeDay: null });
    await alerts.fleetTick(new Date("2026-12-12T07:00:00Z")); // 02:00 Québec: too early
    expect(await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, v.id))).toHaveLength(2);

    await alerts.fleetTick(NOW); // 15:00 Québec
    const positions = await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, v.id));
    expect(positions).toHaveLength(1);
    const trips = await db().select().from(schema.fleetTrips).where(eq(schema.fleetTrips.vehicleId, v.id));
    expect(trips).toHaveLength(1);
    expect(trips[0].startedAt.getTime()).toBe(day(100).getTime());
    expect((await allAlerts(v.id)).map((a) => a.key)).toEqual(["A"]);
    expect((await getFleetSettings()).lastPurgeDay).toBe("2026-12-12");

    await db().insert(schema.fleetPositions).values(pos(95));
    await alerts.fleetTick(new Date(NOW.getTime() + 3600000)); // same day: no second purge
    expect(await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, v.id))).toHaveLength(2);
  });
});
