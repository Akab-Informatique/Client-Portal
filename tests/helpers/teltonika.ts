// Frame builder for tests and the tracker simulator.
import { crc16Ibm, type AvlRecord } from "../../server/lib/fleet/codec8.ts";

type IoMap = Record<number | string, number | bigint>;
export type BuildRecord = Partial<Omit<AvlRecord, "io">> & {
  io1?: IoMap;
  io2?: IoMap;
  io4?: IoMap;
  io8?: IoMap;
  /** 8E only: variable-length IOs, value is a hex string. */
  ioX?: Record<number | string, string>;
};

function recordBytes(r: BuildRecord, ext: boolean): Buffer {
  const parts: Buffer[] = [];
  const put = (n: number, fn: (b: Buffer) => void) => {
    const b = Buffer.alloc(n);
    fn(b);
    parts.push(b);
  };
  const w1 = (v: number) => put(1, (b) => b.writeUInt8(v, 0));
  const w2 = (v: number) => put(2, (b) => b.writeUInt16BE(v, 0));
  const idW = ext ? w2 : w1;
  put(8, (b) => b.writeBigUInt64BE(BigInt((r.ts ?? new Date(1_700_000_000_000)).getTime()), 0));
  w1(r.priority ?? 0);
  put(4, (b) => b.writeInt32BE(Math.round((r.lon ?? 0) * 1e7), 0));
  put(4, (b) => b.writeInt32BE(Math.round((r.lat ?? 0) * 1e7), 0));
  put(2, (b) => b.writeInt16BE(r.altitude ?? 0, 0));
  w2(r.angle ?? 0);
  w1(r.satellites ?? 0);
  w2(r.speedKmh ?? 0);
  const groups: [number, IoMap | undefined][] = [
    [1, r.io1],
    [2, r.io2],
    [4, r.io4],
    [8, r.io8],
  ];
  const x = r.ioX ?? {};
  const total = groups.reduce((s, [, g]) => s + Object.keys(g ?? {}).length, 0) + (ext ? Object.keys(x).length : 0);
  idW(r.eventIoId ?? 0);
  idW(total);
  for (const [size, g] of groups) {
    const entries = Object.entries(g ?? {});
    idW(entries.length);
    for (const [id, v] of entries) {
      idW(Number(id));
      put(size, (b) => {
        const big = BigInt(v);
        if (size === 8) b.writeBigUInt64BE(big, 0);
        else b.writeUIntBE(Number(big), 0, size);
      });
    }
  }
  if (ext) {
    const entries = Object.entries(x);
    w2(entries.length);
    for (const [id, hex] of entries) {
      w2(Number(id));
      w2(hex.length / 2);
      parts.push(Buffer.from(hex, "hex"));
    }
  }
  return Buffer.concat(parts);
}

/** Wrap an already-built codec-id..count section into a full frame with a valid CRC. */
export function wrapFrame(data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc16Ibm(data), 0);
  return Buffer.concat([head, data, crc]);
}

export function buildFrame(records: BuildRecord[], opts: { codec: 0x08 | 0x8e }): Buffer {
  const ext = opts.codec === 0x8e;
  const data = Buffer.concat([
    Buffer.from([opts.codec, records.length]),
    ...records.map((r) => recordBytes(r, ext)),
    Buffer.from([records.length]),
  ]);
  return wrapFrame(data);
}

export function buildImei(imei: string): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(imei.length, 0);
  return Buffer.concat([b, Buffer.from(imei, "latin1")]);
}
