// Teltonika Codec 8 / 8 Extended decoder. Pure: no I/O, no database, never throws on bad input.

export const MAX_FRAME_BYTES = 65536;
export const MAX_RECORDS = 255;

export type IoValue = number | string;

export type AvlRecord = {
  ts: Date;
  priority: number;
  lat: number;
  lon: number;
  altitude: number;
  angle: number;
  satellites: number;
  speedKmh: number;
  gpsValid: boolean;
  eventIoId: number;
  io: Record<string, IoValue>;
};

export type ParseError =
  | "oversize"
  | "bad_preamble"
  | "bad_length"
  | "bad_codec"
  | "bad_crc"
  | "count_mismatch"
  | "truncated_record";

export type ParseResult =
  | { kind: "need_more" }
  | { kind: "frame"; codec: 0x08 | 0x8e; records: AvlRecord[]; consumed: number }
  | { kind: "error"; reason: ParseError; fatal: boolean; consumed: number };

/** CRC-16/IBM (poly 0xA001 reflected, init 0). */
export function crc16Ibm(data: Buffer): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc & 0xffff;
}

/** Acknowledgement: the record count as 4 bytes big-endian. */
export function ackBuffer(count: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(count >>> 0, 0);
  return b;
}

export function parseImeiHandshake(
  buf: Buffer,
):
  | { kind: "need_more" }
  | { kind: "imei"; imei: string; consumed: number }
  | { kind: "error"; reason: "bad_length" | "bad_imei" } {
  if (buf.length < 2) return { kind: "need_more" };
  if (buf.readUInt16BE(0) !== 15) return { kind: "error", reason: "bad_length" };
  if (buf.length < 17) return { kind: "need_more" };
  const imei = buf.subarray(2, 17).toString("latin1");
  if (!/^[0-9]{15}$/.test(imei)) return { kind: "error", reason: "bad_imei" };
  return { kind: "imei", imei, consumed: 17 };
}

class Short extends Error {}

class Reader {
  pos: number;
  constructor(
    private buf: Buffer,
    start: number,
    private end: number,
  ) {
    this.pos = start;
  }
  left() {
    return this.end - this.pos;
  }
  private take(n: number): number {
    if (this.pos + n > this.end) throw new Short();
    const p = this.pos;
    this.pos += n;
    return p;
  }
  u8() {
    return this.buf.readUInt8(this.take(1));
  }
  u16() {
    return this.buf.readUInt16BE(this.take(2));
  }
  i16() {
    return this.buf.readInt16BE(this.take(2));
  }
  u32() {
    return this.buf.readUInt32BE(this.take(4));
  }
  i32() {
    return this.buf.readInt32BE(this.take(4));
  }
  u64(): IoValue {
    const v = this.buf.readBigUInt64BE(this.take(8));
    return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  }
  ms(): number {
    return Number(this.buf.readBigUInt64BE(this.take(8)));
  }
  hex(n: number): string {
    const p = this.take(n);
    return this.buf.subarray(p, p + n).toString("hex");
  }
}

function readRecord(r: Reader, ext: boolean): AvlRecord {
  let ts = new Date(r.ms());
  // A 64-bit value above 8.64e15 ms gives an Invalid Date; epoch is replaced by the ingest's received_at rule.
  if (!Number.isFinite(ts.getTime())) ts = new Date(0);
  const priority = r.u8();
  const lon = r.i32() / 1e7;
  const lat = r.i32() / 1e7;
  const altitude = r.i16();
  const angle = r.u16();
  const satellites = r.u8();
  const speedKmh = r.u16();
  const eventIoId = ext ? r.u16() : r.u8();
  if (ext) r.u16();
  else r.u8(); // total IO count (groups are authoritative)
  const io: Record<string, IoValue> = {};
  const id = () => String(ext ? r.u16() : r.u8());
  const groupCount = () => (ext ? r.u16() : r.u8());
  for (const size of [1, 2, 4, 8] as const) {
    const n = groupCount();
    for (let i = 0; i < n; i++) {
      const k = id();
      io[k] = size === 1 ? r.u8() : size === 2 ? r.u16() : size === 4 ? r.u32() : r.u64();
    }
  }
  if (ext) {
    const n = r.u16();
    for (let i = 0; i < n; i++) {
      const k = id();
      io[k] = r.hex(r.u16());
    }
  }
  return {
    ts,
    priority,
    lat,
    lon,
    altitude,
    angle,
    satellites,
    speedKmh,
    gpsValid: satellites > 0 && !(lat === 0 && lon === 0),
    eventIoId,
    io,
  };
}

export function parseAvlFrame(buf: Buffer): ParseResult {
  const pre = Math.min(4, buf.length);
  for (let i = 0; i < pre; i++) {
    if (buf[i] !== 0) return { kind: "error", reason: "bad_preamble", fatal: true, consumed: buf.length };
  }
  if (buf.length < 8) return { kind: "need_more" };
  const dataLen = buf.readUInt32BE(4);
  if (dataLen > MAX_FRAME_BYTES) return { kind: "error", reason: "oversize", fatal: true, consumed: buf.length };
  const total = 8 + dataLen + 4;
  if (buf.length < total) return { kind: "need_more" };
  const fatal = (reason: ParseError): ParseResult => ({ kind: "error", reason, fatal: true, consumed: total });
  if (dataLen < 3) return fatal("bad_length");
  const codec = buf[8];
  if (codec !== 0x08 && codec !== 0x8e) return fatal("bad_codec");
  const data = buf.subarray(8, 8 + dataLen);
  if ((buf.readUInt32BE(8 + dataLen) & 0xffff) !== crc16Ibm(data)) {
    return { kind: "error", reason: "bad_crc", fatal: false, consumed: total };
  }
  const count = buf[9];
  if (count !== buf[8 + dataLen - 1]) {
    return { kind: "error", reason: "count_mismatch", fatal: false, consumed: total };
  }
  const r = new Reader(buf, 10, 8 + dataLen - 1);
  const records: AvlRecord[] = [];
  try {
    for (let i = 0; i < count; i++) records.push(readRecord(r, codec === 0x8e));
  } catch (e) {
    if (e instanceof Short) return fatal("truncated_record");
    throw e;
  }
  if (r.left() !== 0) return fatal("bad_length");
  return { kind: "frame", codec, records, consumed: total };
}
