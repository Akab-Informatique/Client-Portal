import { beforeAll, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq, and, like } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { ingestRecords, ingestHooks } = await import("../server/lib/fleet/ingest.ts");
const { evaluateVehicle } = await import("../server/lib/fleet/alerts.ts");
ingestHooks.afterIngest = null; // evaluation is driven by hand here

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

async function call(method: string, path: string, opts: { cookie?: string; body?: unknown; bearer?: string } = {}) {
  const res = await app.request(path, {
    method,
    headers: { host: "localhost", origin: "http://localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, text, json };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}

let admin = "";
let tech = "";
let client = "";
let techId = "";
let clientUserId = "";
const ID = "00000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  client = await signIn("responsable1@client.example");
  techId = (await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local")))[0]!.id;
  clientUserId = (await db().select().from(schema.users).where(eq(schema.users.email, "responsable1@client.example")))[0]!.id;
});

const ROUTES: [string, string][] = [
  ["GET", "/overview"],
  ["GET", "/vehicles"],
  ["POST", "/vehicles"],
  ["PATCH", `/vehicles/${ID}`],
  ["DELETE", `/vehicles/${ID}`],
  ["GET", `/vehicles/${ID}/day`],
  ["GET", `/vehicles/${ID}/state`],
  ["GET", `/vehicles/${ID}/alerts`],
  ["GET", `/vehicles/${ID}/raw`],
  ["GET", `/vehicles/${ID}/permits`],
  ["POST", `/vehicles/${ID}/permits`],
  ["DELETE", `/permits/${ID}`],
  ["POST", `/alerts/${ID}/ack`],
  ["POST", `/alerts/${ID}/allow`],
  ["POST", "/trackers"],
  ["PATCH", `/trackers/${ID}`],
  ["DELETE", `/trackers/${ID}`],
  ["POST", "/zones"],
  ["PATCH", `/zones/${ID}`],
  ["DELETE", `/zones/${ID}`],
  ["GET", "/settings"],
  ["PUT", "/settings"],
  ["GET", "/receiver"],
];

describe("Flotte API: rights", () => {
  it("every route: technician, global admin, client 403; anonymous 401; master never 403", async () => {
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "global-admin"));
    const [techRole] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "technician"));
    await db().update(schema.users).set({ roleId: role!.id }).where(eq(schema.users.id, techId));
    let global = "";
    try {
      global = await signIn("tech@akab.local");
      for (const [m, p] of ROUTES) {
        const url = `/api/fleet${p}`;
        const body = m === "GET" || m === "DELETE" ? undefined : {};
        expect((await call(m, url, { cookie: global, body })).status, `global ${m} ${p}`).toBe(403);
      }
    } finally {
      await db().update(schema.users).set({ roleId: techRole!.id }).where(eq(schema.users.id, techId));
    }
    for (const [m, p] of ROUTES) {
      const url = `/api/fleet${p}`;
      const body = m === "GET" || m === "DELETE" ? undefined : {};
      expect((await call(m, url, { cookie: tech, body })).status, `tech ${m} ${p}`).toBe(403);
      expect((await call(m, url, { cookie: client, body })).status, `client ${m} ${p}`).toBe(403);
      expect((await call(m, url, { body })).status, `anon ${m} ${p}`).toBe(401);
      expect((await call(m, url, { cookie: admin, body })).status, `master ${m} ${p}`).not.toBe(403);
    }
  });

  it("an API key without fleet rights is refused on state-changing routes", async () => {
    const made = await call("POST", "/api/admin/api-keys", { cookie: admin, body: { name: "fleet-probe-8", permissions: ["tickets.view"], write: true } });
    expect(made.status).toBe(201);
    for (const [m, p] of ROUTES.filter(([m]) => m !== "GET")) {
      expect((await call(m, `/api/fleet${p}`, { bearer: made.json.key, body: {} })).status, `key ${m} ${p}`).toBe(403);
    }
  });

  it("the master's session lists fleet.view, the technician's does not", async () => {
    const a = await call("GET", "/api/me", { cookie: admin });
    expect(JSON.stringify(a.json)).toContain("fleet.view");
    const t = await call("GET", "/api/me", { cookie: tech });
    expect(JSON.stringify(t.json)).not.toContain("fleet.view");
  });
});

let n = 0;
async function newVehicle(extra: Record<string, unknown> = {}) {
  const r = await call("POST", "/api/fleet/vehicles", { cookie: admin, body: { name: `Auto ${++n}`, plate: `AB${n}`, ...extra } });
  expect(r.status).toBe(201);
  return r.json.vehicle as { id: string; name: string };
}
async function newTracker(vehicleId: string) {
  const imei = String(200000000000000 + ++n);
  const r = await call("POST", "/api/fleet/trackers", { cookie: admin, body: { vehicleId, imei } });
  expect(r.status).toBe(201);
  return { imei, id: r.json.tracker.id as string };
}
const rec = (ts: Date, o: Record<string, unknown> = {}) => ({
  ts, priority: 0, lat: 46.0, lon: -73.0, altitude: 0, angle: 90, satellites: 9, speedKmh: 0, gpsValid: true, eventIoId: 0, io: {} as Record<string, number | string>, ...o,
});

describe("Flotte API: CRUD", () => {
  it("vehicle create, patch, delete, with audit", async () => {
    const v = await newVehicle({ driverUserId: techId, homeLat: 46.1, homeLon: -73.2, homeRadiusM: 200, ev: true });
    const p = await call("PATCH", `/api/fleet/vehicles/${v.id}`, { cookie: admin, body: { name: "Renommé", homeRadiusM: 300 } });
    expect(p.status).toBe(200);
    expect(p.json.vehicle.name).toBe("Renommé");
    const list = await call("GET", "/api/fleet/vehicles", { cookie: admin });
    expect(list.json.vehicles.find((x: any) => x.id === v.id).homeRadiusM).toBe(300);
    expect((await call("DELETE", `/api/fleet/vehicles/${v.id}`, { cookie: admin })).status).toBe(200);
    expect((await call("DELETE", `/api/fleet/vehicles/${v.id}`, { cookie: admin })).status).toBe(404);
    const rows = await db().select().from(schema.auditLog).where(like(schema.auditLog.action, "fleet.vehicle_%"));
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["fleet.vehicle_created", "fleet.vehicle_updated", "fleet.vehicle_deleted"]));
  });

  it("vehicle validation: driver must be active staff, home ranges, radius", async () => {
    const post = (b: unknown) => call("POST", "/api/fleet/vehicles", { cookie: admin, body: b });
    expect((await post({ name: "x", driverUserId: clientUserId })).json.error).toBe("driver_invalid");
    expect((await post({ name: "x", driverUserId: ID })).json.error).toBe("driver_invalid");
    await db().update(schema.users).set({ active: false }).where(eq(schema.users.id, techId));
    try {
      expect((await post({ name: "x", driverUserId: techId })).json.error).toBe("driver_invalid");
    } finally {
      await db().update(schema.users).set({ active: true }).where(eq(schema.users.id, techId));
    }
    expect((await post({ name: "x", homeLat: 91, homeLon: 0 })).status).toBe(400);
    expect((await post({ name: "x", homeLat: 46, homeLon: -181 })).status).toBe(400);
    expect((await post({ name: "x", homeRadiusM: 29 })).status).toBe(400);
    expect((await post({ name: "x", homeRadiusM: 2001 })).status).toBe(400);
    expect((await post({ name: "x", homeRadiusM: 30 })).status).toBe(201);
  });

  it("trackers: IMEI format, duplicates, patch, delete", async () => {
    const v = await newVehicle();
    const post = (b: unknown) => call("POST", "/api/fleet/trackers", { cookie: admin, body: b });
    expect((await post({ vehicleId: v.id, imei: "12345" })).status).toBe(400);
    expect((await post({ vehicleId: v.id, imei: "12345678901234a" })).status).toBe(400);
    const t = await newTracker(v.id);
    expect((await post({ vehicleId: v.id, imei: t.imei })).json.error).toBe("imei_taken");
    expect((await post({ vehicleId: ID, imei: "300000000000001" })).status).toBe(404);
    const other = await newTracker(v.id);
    expect((await call("PATCH", `/api/fleet/trackers/${other.id}`, { cookie: admin, body: { imei: t.imei } })).json.error).toBe("imei_taken");
    expect((await call("PATCH", `/api/fleet/trackers/${t.id}`, { cookie: admin, body: { model: "FMC130", active: false } })).json.tracker.active).toBe(false);
    expect((await call("DELETE", `/api/fleet/trackers/${t.id}`, { cookie: admin })).status).toBe(200);
  });

  it("zones: create, patch, delete", async () => {
    const z = await call("POST", "/api/fleet/zones", { cookie: admin, body: { name: "Bureau", lat: 46, lon: -73, radiusM: 150 } });
    expect(z.status).toBe(201);
    expect((await call("POST", "/api/fleet/zones", { cookie: admin, body: { name: "x", lat: 46, lon: -73 } })).status).toBe(400);
    expect((await call("PATCH", `/api/fleet/zones/${z.json.zone.id}`, { cookie: admin, body: { radiusM: 250 } })).json.zone.radiusM).toBe(250);
    expect((await call("DELETE", `/api/fleet/zones/${z.json.zone.id}`, { cookie: admin })).status).toBe(200);
  });

  it("permits: validation, creation, cancel, listing; deleting a vehicle removes its permits and data", async () => {
    const v = await newVehicle();
    const t = await newTracker(v.id);
    const day = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const post = (b: Record<string, unknown>) => call("POST", `/api/fleet/vehicles/${v.id}/permits`, { cookie: admin, body: b });
    expect((await post({ kind: "period", startsAt: day(-1), endsAt: day(5) })).json.error).toBe("permit_reason_required");
    expect((await post({ kind: "period", startsAt: day(5), endsAt: day(5), reason: "x" })).json.error).toBe("permit_range");
    expect((await post({ kind: "period", startsAt: day(5), endsAt: day(1), reason: "x" })).json.error).toBe("permit_range");
    expect((await post({ kind: "place", startsAt: day(-1), endsAt: day(5), reason: "x" })).json.error).toBe("permit_place_invalid");
    expect((await post({ kind: "place", startsAt: day(-1), endsAt: day(5), reason: "x", lat: 46, lon: -73, radiusM: 10 })).json.error).toBe("permit_place_invalid");
    const ok = await post({ kind: "place", startsAt: day(-1), endsAt: day(5), reason: "Chantier", lat: 46, lon: -73, radiusM: 500 });
    expect(ok.status).toBe(201);
    const list = await call("GET", `/api/fleet/vehicles/${v.id}/permits`, { cookie: admin });
    expect(list.json.permits).toHaveLength(1);
    await ingestRecords({ id: t.id, vehicleId: v.id, imei: t.imei }, [rec(new Date())], { ip: "10.0.0.1" });
    expect((await call("DELETE", `/api/fleet/permits/${ok.json.permit.id}`, { cookie: admin })).status).toBe(200);
    expect((await call("GET", `/api/fleet/vehicles/${v.id}/permits`, { cookie: admin })).json.permits[0].canceledAt).toBeTruthy();
    expect((await call("DELETE", `/api/fleet/permits/${ok.json.permit.id}`, { cookie: admin })).status).toBe(404);
    await post({ kind: "period", startsAt: day(-1), endsAt: day(5), reason: "Vacances" });
    expect((await call("DELETE", `/api/fleet/vehicles/${v.id}`, { cookie: admin })).status).toBe(200);
    const left = async (tbl: any) => (await db().select().from(tbl).where(eq(tbl.vehicleId, v.id))).length;
    expect(await left(schema.fleetPermits)).toBe(0);
    expect(await left(schema.fleetPositions)).toBe(0);
    expect(await left(schema.fleetTrackers)).toBe(0);
    expect(await left(schema.fleetState)).toBe(0);
    expect(await left(schema.fleetDaily)).toBe(0);
  });
});

describe("Flotte API: reads", () => {
  it("overview shows the state after ingest, silentSince for an old receivedAt, and the active permit", async () => {
    const v = await newVehicle({ driverUserId: techId, homeLat: 46, homeLon: -73 });
    const t = await newTracker(v.id);
    const ref = { id: t.id, vehicleId: v.id, imei: t.imei };
    const find = async () => (await call("GET", "/api/fleet/overview", { cookie: admin })).json.vehicles.find((x: any) => x.id === v.id);
    expect((await find()).state).toBeNull();
    await ingestRecords(ref, [rec(new Date(), { speedKmh: 40, io: { "239": 1, "411": 61 } })], { ip: "10.0.0.2" });
    const a = await find();
    expect(a.state.lat).toBe(46);
    expect(a.state.speedKmh).toBe(40);
    expect(a.state.soc).toBe(61);
    expect(a.silentSince).toBeNull();
    expect(a.hasHome).toBe(true);
    expect(a.driver.id).toBe(techId);
    expect(a.permit).toBeNull();
    const old = new Date(Date.now() - 30 * 60_000);
    await db().update(schema.fleetState).set({ receivedAt: old }).where(eq(schema.fleetState.vehicleId, v.id));
    expect((await find()).silentSince).toBe(old.toISOString());
    const p = await call("POST", `/api/fleet/vehicles/${v.id}/permits`, { cookie: admin, body: { kind: "period", startsAt: new Date(Date.now() - 3600_000).toISOString(), endsAt: new Date(Date.now() + 3600_000).toISOString(), reason: "Congé" } });
    expect((await find()).permit).toMatchObject({ id: p.json.permit.id, kind: "period" });
    const ov = await call("GET", "/api/fleet/overview", { cookie: admin });
    expect(ov.json.settings.toleranceMin).toBe(45);
    expect(Array.isArray(ov.json.zones)).toBe(true);
  });

  it("day: Québec day bounds, thinned points, valid fixes only, trip across midnight on its start day", async () => {
    const v = await newVehicle();
    const t = await newTracker(v.id);
    const ref = { id: t.id, vehicleId: v.id, imei: t.imei };
    // 2026-03-10, Québec (EDT, UTC-4): midnight local = 04:00Z
    const start = Date.UTC(2026, 2, 10, 4, 0, 0);
    const recs = [];
    for (let i = 0; i < 2600; i++) recs.push(rec(new Date(start + 60_000 + i * 20_000), { lat: 46 + i * 0.00001, lon: -73, speedKmh: 30, io: { "240": 1 } }));
    recs.push(rec(new Date(start + 5 * 60_000), { lat: 0, lon: 0, satellites: 0, gpsValid: false }));
    recs.push(rec(new Date(start - 30 * 60_000), { lat: 47, lon: -73 })); // 23:30 the day before
    const rcv = new Date(start + 15 * 3_600_000);
    for (let i = 0; i < recs.length; i += 250) await ingestRecords(ref, recs.slice(i, i + 250), { ip: "10.0.0.3", receivedAt: rcv });
    const day = await call("GET", `/api/fleet/vehicles/${v.id}/day?day=2026-03-10`, { cookie: admin });
    expect(day.status).toBe(200);
    expect(day.json.points.length).toBeLessThanOrEqual(2000);
    expect(day.json.points.length).toBeGreaterThan(1500);
    expect(day.json.points.some((p: any) => p.lat === 0 && p.lon === 0)).toBe(false);
    expect(day.json.points.some((p: any) => p.lat === 47)).toBe(false);
    const ts = day.json.points.map((p: any) => p.ts);
    expect([...ts].sort()).toEqual(ts);
    const prev = await call("GET", `/api/fleet/vehicles/${v.id}/day?day=2026-03-09`, { cookie: admin });
    expect(prev.json.points.some((p: any) => p.lat === 47)).toBe(true);
    expect((await call("GET", `/api/fleet/vehicles/${v.id}/day?day=nope`, { cookie: admin })).status).toBe(400);

    // a trip starting 23:30 and ending 00:30 appears on its start day only
    await db().insert(schema.fleetTrips).values({ vehicleId: v.id, startedAt: new Date(start + 86_400_000 - 30 * 60_000), endedAt: new Date(start + 86_400_000 + 30 * 60_000), km: 12 });
    const d1 = await call("GET", `/api/fleet/vehicles/${v.id}/day?day=2026-03-10`, { cookie: admin });
    const d2 = await call("GET", `/api/fleet/vehicles/${v.id}/day?day=2026-03-11`, { cookie: admin });
    expect(d1.json.trips.some((x: any) => x.km === 12)).toBe(true);
    expect(d2.json.trips.some((x: any) => x.km === 12)).toBe(false);
  });

  it("staff list for the driver select: active staff, id and name only, manage only", async () => {
    const r = await call("GET", "/api/fleet/staff", { cookie: admin });
    expect(r.status).toBe(200);
    expect(r.json.length).toBeGreaterThan(0);
    for (const u of r.json) expect(Object.keys(u).sort()).toEqual(["id", "name"]);
    expect(r.json.some((u: any) => u.id === techId)).toBe(true);
    expect((await call("GET", "/api/fleet/staff", { cookie: tech })).status).toBe(403);
  });

  it("state, alerts and raw", async () => {
    const v = await newVehicle({ ev: true });
    const t = await newTracker(v.id);
    const ref = { id: t.id, vehicleId: v.id, imei: t.imei };
    const now = Date.now();
    for (let i = 0; i < 6; i++) await ingestRecords(ref, [rec(new Date(now - (5 - i) * 3_600_000), { io: { "411": 50 + i, "999": 7, "281": "50333031" } })], { ip: "10.0.0.4", receivedAt: new Date(now) });
    const st = await call("GET", `/api/fleet/vehicles/${v.id}/state`, { cookie: admin });
    expect(st.status).toBe(200);
    expect(st.json.values.socPct.value).toBe(55);
    expect(new Date(st.json.values.socPct.at).getTime()).not.toBeNaN();
    expect(st.json.unknown).toEqual(expect.arrayContaining([{ id: 999, value: 7 }]));
    expect(Array.isArray(st.json.dtc)).toBe(true);
    expect(st.json.socSeries7d.length).toBeGreaterThanOrEqual(3);
    expect(st.json.socSeries7d.length).toBeLessThanOrEqual(6);
    expect(st.json.summaries.length).toBeGreaterThanOrEqual(1);
    const [open] = await db().insert(schema.fleetAlerts).values({ vehicleId: v.id, type: "soc_low", severity: "warning", startedAt: new Date() }).returning();
    await db().insert(schema.fleetAlerts).values({ vehicleId: v.id, type: "dtc", key: "P0300", severity: "warning", startedAt: new Date(now - 9e6), endedAt: new Date(now - 8e6) });
    expect((await call("GET", `/api/fleet/vehicles/${v.id}/alerts`, { cookie: admin })).json.alerts.map((a: any) => a.id)).toEqual([open!.id]);
    expect((await call("GET", `/api/fleet/vehicles/${v.id}/alerts?status=all`, { cookie: admin })).json.alerts).toHaveLength(2);
    const raw = await call("GET", `/api/fleet/vehicles/${v.id}/raw?limit=3`, { cookie: admin });
    expect(raw.json.positions).toHaveLength(3);
    expect(raw.json.positions[0].io).toBeTruthy();
    expect((await call("GET", `/api/fleet/vehicles/${v.id}/raw?limit=9999`, { cookie: admin })).json.positions.length).toBeLessThanOrEqual(200);
  });
});

describe("Flotte API: alerts, settings, receiver, audit", () => {
  it("allow closes an off-zone alert, refuses other types; ack sets ackedBy", async () => {
    const v = await newVehicle();
    const [off] = await db().insert(schema.fleetAlerts).values({ vehicleId: v.id, type: "off_zone", severity: "warning", startedAt: new Date() }).returning();
    const [soc] = await db().insert(schema.fleetAlerts).values({ vehicleId: v.id, type: "soc_low", severity: "warning", startedAt: new Date() }).returning();
    expect((await call("POST", `/api/fleet/alerts/${soc!.id}/allow`, { cookie: admin, body: { reason: "ok" } })).json.error).toBe("alert_not_allowable");
    expect((await call("POST", `/api/fleet/alerts/${off!.id}/allow`, { cookie: admin, body: {} })).status).toBe(400);
    expect((await call("POST", `/api/fleet/alerts/${off!.id}/allow`, { cookie: admin, body: { reason: "Livraison" } })).status).toBe(200);
    const [closed] = await db().select().from(schema.fleetAlerts).where(eq(schema.fleetAlerts.id, off!.id));
    expect(closed!.endedAt).toBeTruthy();
    expect(closed!.closeReason).toBe("allowed:Livraison");
    expect((await call("POST", `/api/fleet/alerts/${off!.id}/allow`, { cookie: admin, body: { reason: "x" } })).json.error).toBe("alert_not_allowable");
    expect((await call("POST", `/api/fleet/alerts/${soc!.id}/ack`, { cookie: admin, body: {} })).status).toBe(200);
    const [acked] = await db().select().from(schema.fleetAlerts).where(eq(schema.fleetAlerts.id, soc!.id));
    const [me] = await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local"));
    expect(acked!.ackedBy).toBe(me!.id);
    expect(acked!.ackedAt).toBeTruthy();
    expect((await call("POST", `/api/fleet/alerts/${ID}/ack`, { cookie: admin, body: {} })).status).toBe(404);
  });

  it("settings persist and are validated; the bell cannot be switched off", async () => {
    const put = (b: unknown) => call("PUT", "/api/fleet/settings", { cookie: admin, body: b });
    expect((await put({ silenceHours: 0 })).status).toBe(400);
    expect((await put({ toleranceMin: -1 })).status).toBe(400);
    const r = await put({ toleranceMin: 30, silenceHours: 3, channels: { email: false, bell: false } });
    expect(r.status).toBe(200);
    const g = await call("GET", "/api/fleet/settings", { cookie: admin });
    expect(g.json.settings.toleranceMin).toBe(30);
    expect(g.json.settings.silenceHours).toBe(3);
    expect(g.json.settings.channels).toMatchObject({ email: false, bell: true });
    expect(g.json.settings.lastPurgeDay).toBeUndefined();
    await put({ toleranceMin: 45, silenceHours: 2, channels: { email: true } });
  });

  it("receiver says no_connection before any tracker has connected", async () => {
    await db().update(schema.fleetTrackers).set({ lastSeenAt: null, lastIp: null });
    const r = await call("GET", "/api/fleet/receiver", { cookie: admin });
    expect(r.status).toBe(200);
    expect(r.json.advice).toBe("no_connection");
    expect(r.json.recipients.total).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(r.json.perTracker)).toBe(true);
    expect(r.json.listening).toBe(false);
  });

  it("audit rows exist and never carry positions", async () => {
    const z = await call("POST", "/api/fleet/zones", { cookie: admin, body: { name: "Audit", lat: 46.5, lon: -73.5, radiusM: 100 } });
    await call("PATCH", `/api/fleet/zones/${z.json.zone.id}`, { cookie: admin, body: { lat: 46.6, lon: -73.6 } });
    const v = await newVehicle({ homeLat: 46.7, homeLon: -73.7 });
    await call("PATCH", `/api/fleet/vehicles/${v.id}`, { cookie: admin, body: { homeLat: 46.8, homeLon: -73.8 } });
    await call("PUT", "/api/fleet/settings", { cookie: admin, body: { offZoneMin: 12 } });
    await call("POST", `/api/fleet/vehicles/${v.id}/permits`, { cookie: admin, body: { kind: "place", startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3600_000).toISOString(), reason: "x", lat: 46.9, lon: -73.9, radiusM: 100 } });
    const rows = await db().select().from(schema.auditLog).where(like(schema.auditLog.action, "fleet.%"));
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["fleet.vehicle_created", "fleet.vehicle_updated", "fleet.zone_created", "fleet.zone_updated", "fleet.settings", "fleet.permit_created", "fleet.alert_acked"]));
    for (const r of rows) {
      const s = JSON.stringify(r.details ?? {});
      expect(s, r.action).not.toMatch(/"(lat|lon|homeLat|homeLon|radiusM)"/);
      expect(s, r.action).not.toMatch(/46\.\d|73\.\d/);
    }
  });

  it("a vehicle whose records have no fix has a null position in the overview; a home is drawn as a zone", async () => {
    const v = await newVehicle({ homeLat: 46.3, homeLon: -73.3, homeRadiusM: 120 });
    const t = await newTracker(v.id);
    await ingestRecords({ id: t.id, vehicleId: v.id, imei: t.imei }, [rec(new Date(), { lat: 0, lon: 0, satellites: 0, gpsValid: false })], { ip: "10.0.0.9" });
    const ov = (await call("GET", "/api/fleet/overview", { cookie: admin })).json;
    const row = ov.vehicles.find((x: any) => x.id === v.id);
    expect(row.state).not.toBeNull();
    expect(row.state.lat).toBeNull();
    expect(row.state.lon).toBeNull();
    expect(ov.zones.find((z: any) => z.id === `home:${v.id}`)).toMatchObject({ kind: "home", lat: 46.3, lon: -73.3, radiusM: 120 });
    const off = await newVehicle({ homeLat: 46.4, homeLon: -73.4 });
    await call("PATCH", `/api/fleet/vehicles/${off.id}`, { cookie: admin, body: { active: false } });
    expect((await call("GET", "/api/fleet/overview", { cookie: admin })).json.zones.some((z: any) => z.id === `home:${off.id}`)).toBe(false);
  });

  it("a home needs both coordinates or none (create and patch, against the stored row)", async () => {
    const mk = (body: Record<string, unknown>) => call("POST", "/api/fleet/vehicles", { cookie: admin, body: { name: `H${++n}`, ...body } });
    expect((await mk({ homeLat: 46 })).json.error).toBe("home_incomplete");
    expect((await mk({ homeLon: -73 })).status).toBe(400);
    expect((await mk({ homeLat: 46, homeLon: -73 })).status).toBe(201);
    expect((await mk({ homeLat: null, homeLon: null })).status).toBe(201);
    const none = await newVehicle();
    expect((await call("PATCH", `/api/fleet/vehicles/${none.id}`, { cookie: admin, body: { homeLat: 46 } })).json.error).toBe("home_incomplete");
    const full = await newVehicle({ homeLat: 46, homeLon: -73 });
    expect((await call("PATCH", `/api/fleet/vehicles/${full.id}`, { cookie: admin, body: { homeLat: null } })).status).toBe(400);
    expect((await call("PATCH", `/api/fleet/vehicles/${full.id}`, { cookie: admin, body: { homeLat: 47 } })).status).toBe(200);
    expect((await call("PATCH", `/api/fleet/vehicles/${full.id}`, { cookie: admin, body: { homeLat: null, homeLon: null } })).status).toBe(200);
  });

  it("allowing an off-zone alert after the fact also creates a period permit until the next work start, so it does not come back", async () => {
    const v = await newVehicle();
    await newTracker(v.id);
    const t0 = new Date();
    await db().insert(schema.fleetState).values({ vehicleId: v.id, ts: t0, receivedAt: t0, lat: 46.5, lon: -73.5, outsideSince: new Date("2020-01-01T00:00:00Z") });
    const [off] = await db().insert(schema.fleetAlerts).values({ vehicleId: v.id, type: "off_zone", severity: "high", startedAt: t0 }).returning();
    expect((await call("POST", `/api/fleet/alerts/${off!.id}/allow`, { cookie: admin, body: { reason: "Livraison" } })).status).toBe(200);
    const permits = await db().select().from(schema.fleetPermits).where(eq(schema.fleetPermits.vehicleId, v.id));
    expect(permits).toHaveLength(1);
    const p = permits[0]!;
    const [me] = await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local"));
    expect(p).toMatchObject({ kind: "period", reason: "Livraison", createdBy: me!.id, canceledAt: null });
    expect(p.endsAt.getTime()).toBeGreaterThan(Date.now());
    const audits = await db().select().from(schema.auditLog).where(eq(schema.auditLog.target, p.id));
    expect(audits.some((a) => a.action === "fleet.permit_created")).toBe(true);
    const setState = (at: Date) => db().update(schema.fleetState).set({ receivedAt: at, ts: at }).where(eq(schema.fleetState.vehicleId, v.id));
    const offZone = async () => (await db().select().from(schema.fleetAlerts).where(and(eq(schema.fleetAlerts.vehicleId, v.id), eq(schema.fleetAlerts.type, "off_zone"))));
    // just before the permit ends: still off hours, still outside, no new alert
    const before = new Date(p.endsAt.getTime() - 60_000);
    await setState(before);
    await evaluateVehicle(v.id, before);
    expect(await offZone()).toHaveLength(1);
    // that evening, the vehicle still outside: the alert comes back
    const evening = new Date(p.endsAt.getTime() + 12 * 3_600_000);
    await setState(evening);
    await evaluateVehicle(v.id, evening);
    const rows = await offZone();
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => !r.endedAt)).toHaveLength(1);
  });
});
