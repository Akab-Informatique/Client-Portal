import { describe, expect, it } from "vitest";
import { ackBuffer, crc16Ibm, MAX_FRAME_BYTES, parseAvlFrame, parseImeiHandshake } from "../server/lib/fleet/codec8.ts";
import { buildFrame, buildImei, wrapFrame } from "./helpers/teltonika.ts";

// Official examples from https://wiki.teltonika-gps.com/view/Codec
const CODEC8 =
  "000000000000003608010000016B40D8EA30010000000000000000000000000000000105021503010101425E0F01F10000601A014E0000000000000000010000C7CF";
const CODEC8E =
  "000000000000004A8E010000016B412CEE000100000000000000000000000000000000010005000100010100010011001D00010010015E2C880002000B000000003544C87A000E000000001DD7E06A00000100002994";

const hex = (s: string) => Buffer.from(s, "hex");

function expectErr(r: ReturnType<typeof parseAvlFrame>, reason: string, fatal: boolean) {
  expect(r.kind).toBe("error");
  if (r.kind === "error") {
    expect(r.reason).toBe(reason);
    expect(r.fatal).toBe(fatal);
  }
}

describe("fleet codec8", () => {
  it("decodes the official Codec 8 example", () => {
    const buf = hex(CODEC8);
    expect(crc16Ibm(buf.subarray(8, buf.length - 4))).toBe(0xc7cf);
    const r = parseAvlFrame(buf);
    expect(r.kind).toBe("frame");
    if (r.kind !== "frame") return;
    expect(r.codec).toBe(0x08);
    expect(r.consumed).toBe(66);
    expect(r.records).toHaveLength(1);
    const rec = r.records[0];
    expect(rec.ts.toISOString()).toBe("2019-06-10T10:04:46.000Z");
    expect(rec.priority).toBe(1);
    expect(rec.lat).toBe(0);
    expect(rec.lon).toBe(0);
    expect(rec.satellites).toBe(0);
    expect(rec.gpsValid).toBe(false);
    expect(rec.eventIoId).toBe(1);
    expect(rec.io).toEqual({ "21": 3, "1": 1, "66": 24079, "241": 24602, "78": 0 });
  });

  it("decodes the official Codec 8 Extended example", () => {
    const buf = hex(CODEC8E);
    expect(crc16Ibm(buf.subarray(8, buf.length - 4))).toBe(0x2994);
    const r = parseAvlFrame(buf);
    expect(r.kind).toBe("frame");
    if (r.kind !== "frame") return;
    expect(r.codec).toBe(0x8e);
    expect(r.consumed).toBe(buf.length);
    const rec = r.records[0];
    expect(rec.ts.getTime()).toBe(0x16b412cee00);
    expect(rec.eventIoId).toBe(1);
    expect(rec.io).toEqual({ "1": 1, "17": 29, "16": 22949000, "11": 893700218, "14": 500686954 });
  });

  it("decodes a variable-length (NX) IO and big 8-byte values", () => {
    const f = buildFrame(
      [{ ts: new Date(1_700_000_000_000), io8: { 5: 2n ** 60n, 6: 7 }, ioX: { 100: "deadbeef" } }],
      { codec: 0x8e },
    );
    const r = parseAvlFrame(f);
    expect(r.kind).toBe("frame");
    if (r.kind === "frame") expect(r.records[0].io).toEqual({ "5": (2n ** 60n).toString(), "6": 7, "100": "deadbeef" });
  });

  it("round-trips 3 records in both codecs", () => {
    const recs = [
      { ts: new Date(1_700_000_000_000), priority: 1, lat: 46.0412345, lon: -73.5512345, altitude: 120, angle: 270, satellites: 9, speedKmh: 88, eventIoId: 240, io1: { 240: 1 }, io2: { 66: 12500 }, io4: { 16: 123456 }, io8: { 78: 42 } },
      { ts: new Date(1_700_000_060_000), lat: -33.8688, lon: 151.2093, altitude: -5, satellites: 4, speedKmh: 0 },
      { ts: new Date(1_700_000_120_000), lat: 0, lon: 0, satellites: 0 },
    ];
    for (const codec of [0x08, 0x8e] as const) {
      const r = parseAvlFrame(buildFrame(recs, { codec }));
      expect(r.kind).toBe("frame");
      if (r.kind !== "frame") continue;
      expect(r.records).toHaveLength(3);
      expect(r.records[0]).toMatchObject({ lat: 46.0412345, lon: -73.5512345, altitude: 120, angle: 270, satellites: 9, speedKmh: 88, gpsValid: true, eventIoId: 240, priority: 1 });
      expect(r.records[0].io).toEqual({ "240": 1, "66": 12500, "16": 123456, "78": 42 });
      expect(r.records[1]).toMatchObject({ lat: -33.8688, lon: 151.2093, altitude: -5, gpsValid: true });
      expect(r.records[2].gpsValid).toBe(false);
      expect(r.records[1].ts.getTime()).toBe(1_700_000_060_000);
    }
  });

  it("flags bad CRC as non-fatal and consumes the frame", () => {
    const f = Buffer.from(buildFrame([{ satellites: 5 }], { codec: 0x08 }));
    f[12] ^= 0x01;
    const r = parseAvlFrame(f);
    expectErr(r, "bad_crc", false);
    if (r.kind === "error") expect(r.consumed).toBe(f.length);
  });

  it("rejects a non-zero preamble", () => {
    const f = Buffer.from(buildFrame([{}], { codec: 0x08 }));
    f[1] = 1;
    expectErr(parseAvlFrame(f), "bad_preamble", true);
  });

  it("rejects an oversize length from the header alone", () => {
    const h = Buffer.alloc(8);
    h.writeUInt32BE(MAX_FRAME_BYTES + 1, 4);
    expectErr(parseAvlFrame(h), "oversize", true);
  });

  it("flags a count mismatch as non-fatal", () => {
    const f = Buffer.from(buildFrame([{}, {}], { codec: 0x08 }));
    const data = Buffer.from(f.subarray(8, f.length - 4));
    data[data.length - 1] = 1;
    const r = parseAvlFrame(wrapFrame(data));
    expectErr(r, "count_mismatch", false);
    if (r.kind === "error") expect(r.consumed).toBe(f.length);
  });

  it("rejects an unknown codec", () => {
    const f = Buffer.from(buildFrame([{}], { codec: 0x08 }));
    f[8] = 0x10;
    expectErr(parseAvlFrame(f), "bad_codec", true);
  });

  it("reports a record cut short while the length says complete", () => {
    const f = buildFrame([{ io1: { 1: 1 } }], { codec: 0x08 });
    const data = f.subarray(8, f.length - 4);
    // drop 3 bytes from the record, keep codec, counts consistent
    const cut = Buffer.concat([data.subarray(0, data.length - 4), data.subarray(data.length - 1)]);
    expectErr(parseAvlFrame(wrapFrame(cut)), "truncated_record", true);
  });

  it("needs more when the buffer is shorter than the declared frame", () => {
    const f = buildFrame([{}], { codec: 0x08 });
    expect(parseAvlFrame(f.subarray(0, 5)).kind).toBe("need_more");
    expect(parseAvlFrame(f.subarray(0, f.length - 1)).kind).toBe("need_more");
  });

  it("parses two glued frames one after the other", () => {
    const a = buildFrame([{ satellites: 3 }], { codec: 0x08 });
    const b = buildFrame([{ satellites: 6 }, { satellites: 7 }], { codec: 0x8e });
    const glued = Buffer.concat([a, b]);
    const r1 = parseAvlFrame(glued);
    expect(r1.kind).toBe("frame");
    if (r1.kind !== "frame") return;
    expect(r1.consumed).toBe(a.length);
    const r2 = parseAvlFrame(glued.subarray(r1.consumed));
    expect(r2.kind === "frame" && r2.records.length).toBe(2);
  });

  it("handles the IMEI handshake", () => {
    expect(parseImeiHandshake(buildImei("352093086403655"))).toEqual({ kind: "imei", imei: "352093086403655", consumed: 17 });
    expect(parseImeiHandshake(buildImei("35209308640365"))).toEqual({ kind: "error", reason: "bad_length" });
    expect(parseImeiHandshake(buildImei("3520930864036555"))).toEqual({ kind: "error", reason: "bad_length" });
    expect(parseImeiHandshake(buildImei("35209308640365a"))).toEqual({ kind: "error", reason: "bad_imei" });
    expect(parseImeiHandshake(Buffer.from([0]))).toEqual({ kind: "need_more" });
    expect(parseImeiHandshake(buildImei("352093086403655").subarray(0, 10))).toEqual({ kind: "need_more" });
  });

  it("builds a 4-byte acknowledgement", () => {
    expect(ackBuffer(3)).toEqual(Buffer.from([0, 0, 0, 3]));
  });

  const patched = (f: Buffer, edit: (data: Buffer) => void) => {
    const data = Buffer.from(f.subarray(8, f.length - 4));
    edit(data);
    return wrapFrame(data);
  };

  it("turns an out-of-range timestamp into epoch instead of an Invalid Date", () => {
    const f = patched(buildFrame([{ satellites: 5 }], { codec: 0x08 }), (d) => d.writeBigUInt64BE(2n ** 63n - 1n, 2));
    const r = parseAvlFrame(f);
    expect(r.kind).toBe("frame");
    if (r.kind === "frame") expect(r.records[0].ts.getTime()).toBe(0);
  });

  it("reports a 0xFFFF IO group count as a truncated record", () => {
    const f = patched(buildFrame([{}], { codec: 0x8e }), (d) => d.writeUInt16BE(0xffff, 30));
    expectErr(parseAvlFrame(f), "truncated_record", true);
  });

  it("reports an NX length larger than the remaining bytes as a truncated record", () => {
    const f = patched(buildFrame([{ ioX: { 100: "dead" } }], { codec: 0x8e }), (d) => d.writeUInt16BE(0x00ff, d.length - 5));
    expectErr(parseAvlFrame(f), "truncated_record", true);
  });
});
