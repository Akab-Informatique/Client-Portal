import net from "node:net";
import { MAX_RECORDS, ackBuffer, parseAvlFrame, parseImeiHandshake } from "./codec8.ts";
import { findActiveTracker, ingestRecords } from "./ingest.ts";
import { getFleetSettings } from "./settings.ts";

/** Defense limits (see the Flotte spec). */
export const MAX_CONNECTIONS = 20;
export const MAX_PER_IMEI = 2;
export const MAX_PRE_HANDSHAKE_PER_IP = 4;
export const IDLE_MS = 15 * 60_000;
export const HANDSHAKE_MS = 30_000;
export const FAIL_LIMIT = 10;
export const FAIL_WINDOW_MS = 60_000;
export const BLOCK_MS = 10 * 60_000;

export type ReceiverOptions = {
  port: number;
  host?: string;
  idleMs?: number;
  handshakeMs?: number;
  failWindowMs?: number;
  blockMs?: number;
  now?: () => number;
  ingest?: typeof ingestRecords;
  find?: typeof findActiveTracker;
  parseHandshake?: typeof parseImeiHandshake;
};

export type ReceiverStatus = {
  listening: boolean;
  port: number | null;
  connections: number;
  trackers: { imei: string; ip: string; lastFrameAt: string }[];
  rejected: { imei: string; ip: string; at: string }[];
};

type Conn = { socket: net.Socket; ip: string; imei: string | null; lastFrameAt: number | null; openedAt: number };
type Running = { port: number; startedAt: number; close(): Promise<void>; status(): ReceiverStatus };

let current: Running | null = null;

/** Only the last 4 digits of an IMEI ever reach a log. */
const mask = (imei: string) => (/^[0-9]{15}$/.test(imei) ? `***********${imei.slice(-4)}` : "invalide");
const log = (msg: string) => console.log(`[fleet] ${msg}`);

// One chain of promises per vehicle: two connections of the same tracker never write its state at once.
const chains = new Map<string, Promise<unknown>>();
function serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tail = next.catch(() => undefined);
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return next;
}

export function startReceiver(o: ReceiverOptions): Promise<Running | null> {
  const idleMs = o.idleMs ?? IDLE_MS;
  const handshakeMs = o.handshakeMs ?? HANDSHAKE_MS;
  const failWindowMs = o.failWindowMs ?? FAIL_WINDOW_MS;
  const blockMs = o.blockMs ?? BLOCK_MS;
  const now = o.now ?? Date.now;
  const ingest = o.ingest ?? ingestRecords;
  const find = o.find ?? findActiveTracker;
  const parseHandshake = o.parseHandshake ?? parseImeiHandshake;

  const conns = new Set<Conn>();
  const rejected: { imei: string; ip: string; at: string }[] = [];
  const fails = new Map<string, number[]>();
  const blocked = new Map<string, number>();

  const isBlocked = (ip: string) => {
    const until = blocked.get(ip);
    if (until === undefined) return false;
    if (until <= now()) {
      blocked.delete(ip);
      return false;
    }
    return true;
  };
  const fail = (ip: string) => {
    const t = now();
    for (const [k, until] of blocked) if (until <= t) blocked.delete(k);
    for (const [k, l] of fails) if (!l.some((x) => t - x < failWindowMs)) fails.delete(k);
    const list = (fails.get(ip) ?? []).filter((x) => t - x < failWindowMs);
    list.push(t);
    fails.set(ip, list);
    if (list.length >= FAIL_LIMIT) {
      blocked.set(ip, t + blockMs);
      fails.delete(ip);
      log(`ip refused for ${Math.round(blockMs / 60000)} min after ${FAIL_LIMIT} failures`);
    }
  };
  const reject = (c: Conn, imei: string, reason: string) => {
    fail(c.ip);
    rejected.push({ imei: /^[0-9]{15}$/.test(imei) ? imei : "invalide", ip: c.ip, at: new Date(now()).toISOString() });
    if (rejected.length > 20) rejected.shift();
    log(`handshake refused (${reason}) imei=${mask(imei)}`);
    c.socket.end(Buffer.from([0x00]));
  };

  const server = net.createServer((socket) => {
    const ip = (socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    socket.on("error", () => undefined);
    if (isBlocked(ip)) {
      socket.destroy();
      return;
    }
    if (conns.size >= MAX_CONNECTIONS) {
      fail(ip);
      socket.destroy();
      return;
    }
    if ([...conns].filter((x) => x.ip === ip && !x.imei).length >= MAX_PRE_HANDSHAKE_PER_IP) {
      fail(ip);
      socket.destroy();
      return;
    }
    const c: Conn = { socket, ip, imei: null, lastFrameAt: null, openedAt: now() };
    conns.add(c);
    socket.on("close", () => {
      conns.delete(c);
      clearTimeout(hs);
    });
    socket.setTimeout(idleMs, () => socket.destroy());
    const hs = setTimeout(() => {
      if (!c.imei) {
        fail(c.ip);
        socket.destroy();
      }
    }, handshakeMs);
    hs.unref();

    let buf = Buffer.alloc(0);
    let busy = false;
    let pending = false;

    const pump = async () => {
      if (busy) return;
      busy = true;
      socket.pause();
      try {
        for (;;) {
          if (socket.destroyed || socket.writableEnded) return;
          if (!c.imei) {
            const h = parseHandshake(buf);
            if (h.kind === "need_more") return;
            if (h.kind === "error") return reject(c, "", h.reason);
            buf = buf.subarray(h.consumed);
            let found: Awaited<ReturnType<typeof findActiveTracker>>;
            try {
              found = await find(h.imei);
            } catch {
              // our own database failed: not the tracker's fault, no refusal and no failure count
              log(`lookup failed imei=${mask(h.imei)}`);
              socket.destroy();
              return;
            }
            if (!found) return reject(c, h.imei, "unknown_or_inactive");
            if (isBlocked(c.ip)) return socket.destroy();
            const same = [...conns].filter((x) => x !== c && x.imei === h.imei).sort((a, b) => a.openedAt - b.openedAt);
            while (same.length >= MAX_PER_IMEI) same.shift()!.socket.destroy();
            c.imei = h.imei;
            clearTimeout(hs);
            socket.write(Buffer.from([0x01]));
            continue;
          }
          const r = parseAvlFrame(buf);
          if (r.kind === "need_more") return;
          if (r.kind === "error") {
            log(`frame refused (${r.reason}) imei=${mask(c.imei)}`);
            if (r.fatal) {
              socket.destroy();
              return;
            }
            buf = buf.subarray(r.consumed);
            continue; // bad CRC / count: no ack, the tracker resends
          }
          if (r.records.length > MAX_RECORDS) {
            log(`frame refused (too_many_records) imei=${mask(c.imei)}`);
            socket.destroy();
            return;
          }
          buf = buf.subarray(r.consumed);
          try {
            // the tracker may have been turned off or removed since the handshake: re-check before storing
            const cur = await find(c.imei);
            if (!cur) {
              log(`tracker no longer active imei=${mask(c.imei)}`);
              socket.destroy();
              return;
            }
            await serialized(cur.vehicleId, () => ingest(cur, r.records, { ip: c.ip }));
          } catch {
            log(`ingest failed imei=${mask(c.imei)} (no ack)`);
            continue;
          }
          c.lastFrameAt = now();
          if (!socket.destroyed) socket.write(ackBuffer(r.records.length));
        }
      } catch {
        socket.destroy();
      } finally {
        busy = false;
        if (!socket.destroyed && !socket.writableEnded) {
          socket.resume();
          // only when bytes arrived while a frame was being stored
          if (pending) {
            pending = false;
            setImmediate(() => void pump());
          }
        }
      }
    };

    socket.on("data", (d) => {
      buf = Buffer.concat([buf, d as Buffer]);
      if (busy) pending = true;
      void pump();
    });
  });

  return new Promise((resolve) => {
    let listening = false;
    server.on("error", (e: NodeJS.ErrnoException) => {
      log(`${listening ? "server error" : `cannot listen on ${o.port}`}: ${e.code ?? "error"}`);
      if (!listening) resolve(null);
    });
    server.listen(o.port, o.host ?? "127.0.0.1", () => {
      listening = true;
      const port = (server.address() as net.AddressInfo).port;
      const running: Running = {
        port,
        startedAt: Date.now(),
        status: () => ({
          listening: true,
          port,
          connections: conns.size,
          trackers: [...conns]
            .filter((c) => c.imei)
            .map((c) => ({ imei: c.imei!, ip: c.ip, lastFrameAt: c.lastFrameAt ? new Date(c.lastFrameAt).toISOString() : "" })),
          rejected: [...rejected],
        }),
        close: () =>
          new Promise<void>((res) => {
            if (current === running) current = null;
            for (const c of conns) c.socket.destroy();
            server.close(() => res());
          }),
      };
      current = running;
      log(`receiver listening on ${port}`);
      resolve(running);
    });
  });
}

/** When the listener last started (null while it is not listening). */
export function receiverStartedAt(): Date | null {
  return current ? new Date(current.startedAt) : null;
}

export function receiverStatus(): ReceiverStatus {
  return current?.status() ?? { listening: false, port: null, connections: 0, trackers: [], rejected: [] };
}

// --- life cycle driven by server/index.ts and (Task 8) the settings route ---
let managedPort: number | null = null;
let managedHost = "127.0.0.1";
let starting: Promise<unknown> | null = null;

async function startManaged() {
  if (current || starting || managedPort === null) return;
  starting = startReceiver({ port: managedPort, host: managedHost }).finally(() => (starting = null));
  await starting;
}

/** Called once by server/index.ts. Tests and routes never open a port unless this ran. */
export function manageReceiver(port: number | null, host = "127.0.0.1"): void {
  managedPort = port;
  managedHost = host;
  // the on / off switch of the settings survives a restart: start only when it is on
  if (port !== null) {
    void getFleetSettings()
      .then((s) => (s.receiverEnabled ? startManaged() : undefined))
      .catch(() => undefined);
  }
}

export async function reconcileReceiver(enabled: boolean): Promise<void> {
  if (managedPort === null) return;
  if (enabled) await startManaged();
  else if (current) await current.close();
}

export async function stopReceiver(): Promise<void> {
  managedPort = null;
  if (starting) await starting;
  if (current) await current.close();
}
