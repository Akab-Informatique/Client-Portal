import net from "node:net";
import { afterAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { eq } = await import("drizzle-orm");
const { startReceiver, receiverStatus, manageReceiver, reconcileReceiver, stopReceiver } = await import("../server/lib/fleet/receiver.ts");
const { parseImeiHandshake } = await import("../server/lib/fleet/codec8.ts");
const { ingestRecords } = await import("../server/lib/fleet/ingest.ts");
const { saveFleetSettings } = await import("../server/lib/fleet/settings.ts");
const { buildFrame, buildImei } = await import("./helpers/teltonika.ts");

vi.spyOn(console, "log").mockImplementation(() => undefined);
await initDb({ memory: true });

const IMEI = "860000000000001";
const [veh] = await db().insert(schema.fleetVehicles).values({ name: "Recv" }).returning();
await db().insert(schema.fleetTrackers).values({ vehicleId: veh.id, imei: IMEI });
const [veh2] = await db().insert(schema.fleetVehicles).values({ name: "Recv2" }).returning();
await db().insert(schema.fleetTrackers).values({ vehicleId: veh2.id, imei: "860000000000002", active: false });

const rec = (min: number) => ({
  ts: new Date(Date.now() - min * 60000), priority: 0, lat: 46.0, lon: -73.0, altitude: 0, angle: 0, satellites: 9,
  speedKmh: 0, gpsValid: true, eventIoId: 0, io: {} as Record<string, number | string>,
});
const frame = (n = 2, base = 0) => buildFrame(Array.from({ length: n }, (_, i) => rec(base + i)), { codec: 0x08 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const sockets: net.Socket[] = [];
function connect(port: number) {
  return new Promise<{ s: net.Socket; got: Buffer[]; closed: () => boolean; wait: (n: number, ms?: number) => Promise<Buffer> }>((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => {
      const got: Buffer[] = [];
      let closed = false;
      s.on("data", (d) => got.push(d));
      s.on("close", () => (closed = true));
      s.on("error", () => undefined);
      sockets.push(s);
      const wait = async (n: number, ms = 2000) => {
        const t = Date.now();
        while (Buffer.concat(got).length < n && Date.now() - t < ms) await sleep(10);
        return Buffer.concat(got);
      };
      resolve({ s, got, closed: () => closed, wait });
    });
  });
}
async function untilClosed(c: { closed: () => boolean }, ms = 2000) {
  const t = Date.now();
  while (!c.closed() && Date.now() - t < ms) await sleep(10);
  return c.closed();
}
const count = async () => (await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, veh.id))).length;

const toClose: { close(): Promise<void> }[] = [];
const start = async (o: Parameters<typeof startReceiver>[0] = { port: 0 }) => {
  const r = await startReceiver(o);
  expect(r).not.toBeNull();
  toClose.push(r!);
  return r!;
};
afterAll(async () => {
  for (const s of sockets) s.destroy();
  for (const r of toClose) await r.close();
});

describe("fleet receiver", () => {
  it("acks the handshake, then acks the frame only after the rows exist", async () => {
    let released = false;
    const slow: typeof ingestRecords = async (t, rs, m) => {
      await sleep(100);
      const r = await ingestRecords(t, rs, m);
      released = true;
      return r;
    };
    const r = await start({ port: 0, ingest: slow });
    const c = await connect(r.port);
    const before = await count();
    c.s.write(buildImei(IMEI));
    expect((await c.wait(1)).equals(Buffer.from([1]))).toBe(true);
    c.s.write(frame(2));
    await sleep(40);
    expect(Buffer.concat(c.got).length).toBe(1); // no ack yet
    const all = await c.wait(5);
    expect(released).toBe(true);
    expect(all.subarray(1).equals(Buffer.from([0, 0, 0, 2]))).toBe(true);
    expect((await count()) - before).toBe(2);
    expect(receiverStatus().trackers.map((t) => t.imei)).toContain(IMEI);
  });

  it("refuses unknown, inactive and malformed IMEIs with 0x00 and closes", async () => {
    const r = await start();
    for (const hs of [
      buildImei("860000000000999"),
      buildImei("860000000000002"),
      buildImei("86000000000000"),
      buildImei("8600000000000011"),
      buildImei("86000000000000a"),
    ]) {
      const c = await connect(r.port);
      c.s.write(hs);
      const got = await c.wait(1);
      expect(got.equals(Buffer.from([0]))).toBe(true);
      expect(await untilClosed(c)).toBe(true);
    }
    const rej = receiverStatus().rejected;
    expect(rej.length).toBe(5);
    expect(rej.map((x) => x.imei)).toContain("860000000000999");
    expect(rej.filter((x) => x.imei === "invalide").length).toBe(3);
  });

  it("garbage before the handshake closes the socket", async () => {
    const r = await start();
    const c = await connect(r.port);
    c.s.write(Buffer.from("GET / HTTP/1.1\r\n\r\n"));
    expect(await untilClosed(c)).toBe(true);
  });

  it("bad CRC: no ack, connection stays, a good frame afterwards is acked", async () => {
    const r = await start();
    const c = await connect(r.port);
    c.s.write(buildImei(IMEI));
    await c.wait(1);
    const bad = Buffer.from(frame(1, 10));
    bad[bad.length - 1] ^= 0xff;
    c.s.write(bad);
    await sleep(150);
    expect(Buffer.concat(c.got).length).toBe(1);
    expect(c.closed()).toBe(false);
    c.s.write(frame(1, 20));
    const all = await c.wait(5);
    expect(all.subarray(1).equals(Buffer.from([0, 0, 0, 1]))).toBe(true);
  });

  it("ingest failure: no ack, connection kept, next frame works", async () => {
    let fail = true;
    const flaky: typeof ingestRecords = async (t, rs, m) => {
      if (fail) throw new Error("db down");
      return ingestRecords(t, rs, m);
    };
    const r = await start({ port: 0, ingest: flaky });
    const c = await connect(r.port);
    c.s.write(buildImei(IMEI));
    await c.wait(1);
    c.s.write(frame(1, 30));
    await sleep(150);
    expect(Buffer.concat(c.got).length).toBe(1);
    expect(c.closed()).toBe(false);
    fail = false;
    c.s.write(frame(1, 31));
    const all = await c.wait(5);
    expect(all.subarray(1).equals(Buffer.from([0, 0, 0, 1]))).toBe(true);
  });

  it("handles fragmentation and glued frames", async () => {
    const r = await start();
    const c = await connect(r.port);
    const hs = buildImei(IMEI);
    for (const b of hs) {
      c.s.write(Buffer.from([b]));
      await sleep(2);
    }
    expect((await c.wait(1)).equals(Buffer.from([1]))).toBe(true);
    const f = frame(2, 40);
    c.s.write(f.subarray(0, 2));
    await sleep(30);
    c.s.write(f.subarray(2, f.length - 2));
    await sleep(30);
    c.s.write(f.subarray(f.length - 2));
    let all = await c.wait(5);
    expect(all.subarray(1, 5).equals(Buffer.from([0, 0, 0, 2]))).toBe(true);
    c.s.write(Buffer.concat([frame(1, 50), frame(3, 60)]));
    all = await c.wait(13);
    expect(all.subarray(5).equals(Buffer.from([0, 0, 0, 1, 0, 0, 0, 3]))).toBe(true);
  });

  it("closes on an oversize header without waiting for the body", async () => {
    const r = await start();
    const c = await connect(r.port);
    c.s.write(buildImei(IMEI));
    await c.wait(1);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(70000, 4);
    c.s.write(head);
    expect(await untilClosed(c)).toBe(true);
  });

  it("idle and handshake timeouts close the connection", async () => {
    const r = await start({ port: 0, idleMs: 150, handshakeMs: 150 });
    const a = await connect(r.port);
    expect(await untilClosed(a)).toBe(true); // no handshake
    const b = await connect(r.port);
    b.s.write(buildImei(IMEI));
    await b.wait(1);
    expect(await untilClosed(b)).toBe(true); // idle
  });

  it("limits: 20 connections, 2 per IMEI, 10 failures per IP", async () => {
    const r = await start({ port: 0 });
    const many = [];
    for (let i = 0; i < 20; i++) {
      const [v] = await db().insert(schema.fleetVehicles).values({ name: `Bulk${i}` }).returning();
      const imei = String(870000000000000 + i);
      await db().insert(schema.fleetTrackers).values({ vehicleId: v.id, imei });
      const c = await connect(r.port);
      c.s.write(buildImei(imei));
      await c.wait(1);
      many.push(c);
    }
    const extra = await connect(r.port);
    expect(await untilClosed(extra)).toBe(true);
    for (const c of many) c.s.destroy();
    await sleep(100);

    const a = await connect(r.port);
    const b = await connect(r.port);
    for (const c of [a, b]) {
      c.s.write(buildImei(IMEI));
      await c.wait(1);
    }
    const c3 = await connect(r.port);
    c3.s.write(buildImei(IMEI));
    await c3.wait(1);
    expect(await untilClosed(a)).toBe(true);
    expect(b.closed()).toBe(false);
    for (const c of [b, c3]) c.s.destroy();
    await sleep(50);

    let t = 1_000_000;
    const r2 = await start({ port: 0, now: () => t });
    for (let i = 0; i < 10; i++) {
      const c = await connect(r2.port);
      c.s.write(buildImei("860000000000999"));
      await untilClosed(c);
    }
    const ok = await connect(r2.port);
    ok.s.write(buildImei(IMEI));
    expect(await untilClosed(ok)).toBe(true);
    expect(ok.got.length).toBe(0);
    t += 11 * 60_000; // block expires
    const again = await connect(r2.port);
    again.s.write(buildImei(IMEI));
    expect((await again.wait(1)).equals(Buffer.from([1]))).toBe(true);
  });

  it("a partial handshake does not spin the parser", async () => {
    let calls = 0;
    const counting: typeof parseImeiHandshake = (b) => {
      calls++;
      return parseImeiHandshake(b);
    };
    const r = await start({ port: 0, parseHandshake: counting });
    const c = await connect(r.port);
    c.s.write(buildImei(IMEI).subarray(0, 5));
    await sleep(200);
    expect(calls).toBeLessThanOrEqual(3);
  });

  it("a database error on the IMEI lookup closes quietly: no 0x00, no failure, no rejected entry", async () => {
    const before = receiverStatus().rejected.length;
    const r = await start({ port: 0, find: async () => { throw new Error("db down"); } });
    const c = await connect(r.port);
    c.s.write(buildImei(IMEI));
    expect(await untilClosed(c)).toBe(true);
    expect(Buffer.concat(c.got).length).toBe(0);
    expect(receiverStatus().rejected.length).toBe(before);
    // many of them never ban the IP
    for (let i = 0; i < 12; i++) {
      const x = await connect(r.port);
      x.s.write(buildImei(IMEI));
      await untilClosed(x);
    }
    const y = await connect(r.port);
    y.s.write(buildImei(IMEI));
    expect(await untilClosed(y)).toBe(true);
    expect(y.got.length).toBe(0);
  });

  it("silent connections count as failures: the limit drop and the handshake timeout ban a flooder, 4 pre-handshake per IP", async () => {
    // pre-handshake cap: the 5th silent connection is dropped and counted
    const r = await start({ port: 0, handshakeMs: 60_000 });
    const silent = [];
    for (let i = 0; i < 4; i++) silent.push(await connect(r.port));
    const fifth = await connect(r.port);
    expect(await untilClosed(fifth)).toBe(true);
    for (const c of silent) c.s.destroy();

    // handshake timeouts are failures: 10 of them ban the address
    let t = 5_000_000;
    const r2 = await start({ port: 0, handshakeMs: 40, now: () => t });
    for (let i = 0; i < 10; i++) {
      const c = await connect(r2.port);
      await untilClosed(c);
    }
    const ok = await connect(r2.port);
    ok.s.write(buildImei(IMEI));
    expect(await untilClosed(ok)).toBe(true);
    expect(ok.got.length).toBe(0);
  });

  it("close() ends open sockets; EADDRINUSE resolves to null", async () => {
    const r = await start();
    const c = await connect(r.port);
    expect(await startReceiver({ port: r.port })).toBeNull();
    await r.close();
    expect(await untilClosed(c)).toBe(true);
  });

  it("closes the connection with no ack when the tracker was turned off after the handshake", async () => {
    const [v] = await db().insert(schema.fleetVehicles).values({ name: "Recv3" }).returning();
    const [tr] = await db().insert(schema.fleetTrackers).values({ vehicleId: v!.id, imei: "860000000000003" }).returning();
    const r = await start();
    const c = await connect(r.port);
    c.s.write(buildImei("860000000000003"));
    expect((await c.wait(1)).equals(Buffer.from([1]))).toBe(true);
    await db().update(schema.fleetTrackers).set({ active: false }).where(eq(schema.fleetTrackers.id, tr!.id));
    c.s.write(frame(2));
    expect(await untilClosed(c)).toBe(true);
    expect(Buffer.concat(c.got).length).toBe(1); // only the handshake byte
    expect((await db().select().from(schema.fleetPositions).where(eq(schema.fleetPositions.vehicleId, v!.id))).length).toBe(0);
  });

  it("a receiver switched off in the settings does not start at boot; switching it on starts it", async () => {
    for (const r of toClose) await r.close();
    await saveFleetSettings({ receiverEnabled: false });
    manageReceiver(0);
    await sleep(150);
    expect(receiverStatus().listening).toBe(false);
    await saveFleetSettings({ receiverEnabled: true });
    await reconcileReceiver(true);
    expect(receiverStatus().listening).toBe(true);
    await stopReceiver();
    expect(receiverStatus().listening).toBe(false);
    manageReceiver(0); // on at boot
    for (let i = 0; i < 50 && !receiverStatus().listening; i++) await sleep(20);
    expect(receiverStatus().listening).toBe(true);
    await stopReceiver();
  });
});
