import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

/**
 * Phone: the browser softphone on the company's FreePBX (Asterisk). Each technician has their own WebRTC extension (an
 * endpoint made for the browser: DTLS-SRTP, ICE, rtcp-mux, AVPF), and the browser registers to it over a secure WebSocket
 * (SIP over WSS, SIP.js). The portal never carries the audio: it only keeps the settings and each person's extension,
 * hands a technician their own credentials, and looks up who is calling.
 *
 * Settings live in `integrations` provider `freepbx`: the WSS address, the SIP domain, STUN / TURN, a dial prefix. The TURN
 * credential and every extension secret are sealed and only ever given back to their owner.
 */
export const PHONE_PROVIDER = "freepbx";

export type PhoneSettings = {
  enabled: boolean;
  /** wss://pbx.example.com:8089/ws */
  wssUrl: string;
  /** The SIP domain the extensions register on (often the PBX's name or address) */
  domain: string;
  stun: string[];
  turnUrl: string;
  turnUser: string;
  turnCredential: string | null;
  /** Put before a number to get an outside line, "9" for example (none by default) */
  dialPrefix: string;
  lastTest?: { ok: boolean; at: string; error?: string };
};

const DEFAULTS: PhoneSettings = { enabled: false, wssUrl: "", domain: "", stun: ["stun:stun.l.google.com:19302"], turnUrl: "", turnUser: "", turnCredential: null, dialPrefix: "", lastTest: undefined };

/** A secure WebSocket address, nothing else: no credentials, no query, no fragment */
export function validWss(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "wss:" && !u.username && !u.password && !u.search && !u.hash && u.hostname.length > 0;
  } catch {
    return false;
  }
}
/** stun: / stuns: / turn: / turns: followed by host[:port] (and ?transport= for turn) */
export const validIce = (v: string) => /^(stuns?|turns?):[A-Za-z0-9.\-[\]:]+(\?transport=(udp|tcp))?$/.test(v);
export const validDomain = (v: string) => /^[A-Za-z0-9.\-:]{1,200}$/.test(v);
export const validExtension = (v: string) => /^[A-Za-z0-9_\-]{1,40}$/.test(v);

export async function phoneSettings(): Promise<PhoneSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, PHONE_PROVIDER));
  const c = (row?.config ?? {}) as Partial<PhoneSettings>;
  let turnCredential: string | null = null;
  try {
    turnCredential = row?.secret ? unseal(row.secret) : null;
  } catch {
    turnCredential = null;
  }
  return {
    enabled: row?.enabled ?? false,
    wssUrl: c.wssUrl ?? DEFAULTS.wssUrl,
    domain: c.domain ?? DEFAULTS.domain,
    stun: Array.isArray(c.stun) ? c.stun : DEFAULTS.stun,
    turnUrl: c.turnUrl ?? "",
    turnUser: c.turnUser ?? "",
    turnCredential,
    dialPrefix: c.dialPrefix ?? "",
    lastTest: c.lastTest,
  };
}

/** The origin of the WSS address, for the page's Content-Security-Policy (connect-src); null until it is set */
let cspOrigin: string | null = null;
export const phoneCspOrigin = () => cspOrigin;
const originOf = (s: PhoneSettings) => (s.enabled && validWss(s.wssUrl) ? new URL(s.wssUrl).origin : null);
export async function loadPhoneCsp() {
  try {
    cspOrigin = originOf(await phoneSettings());
  } catch {
    cspOrigin = null;
  }
}

export async function savePhoneSettings(actorId: string | null, p: Partial<PhoneSettings>) {
  const next = { ...(await phoneSettings()), ...p };
  const { turnCredential, enabled, ...config } = next;
  const values = { enabled, config: config as Record<string, unknown>, secret: turnCredential ? seal(turnCredential) : null, updatedBy: actorId, updatedAt: new Date() };
  await db()
    .insert(schema.integrations)
    .values({ provider: PHONE_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
  cspOrigin = originOf(next);
}

export const phoneReady = (s: PhoneSettings) => s.enabled && validWss(s.wssUrl) && Boolean(s.domain);

export async function extensionOf(userId: string): Promise<{ extension: string; secret: string } | null> {
  const [row] = await db().select().from(schema.phoneExtensions).where(eq(schema.phoneExtensions.userId, userId));
  if (!row) return null;
  const secret = unseal(row.secret);
  return secret ? { extension: row.extension, secret } : null;
}

/** The digits of a phone number as the PBX should dial it: 10 digits (North America) or the full international number */
export function dialable(raw: string, prefix = ""): string {
  const d = raw.replace(/[^\d+*#]/g, "");
  if (!d) return "";
  // an extension or a short code is dialed as is
  if (d.replace(/\D/g, "").length <= 6 || /^[*#]/.test(d)) return d;
  const digits = d.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return `${prefix}${national.length === 10 ? national : d.startsWith("+") ? digits : national}`;
}

/** The last 10 digits of a number, to compare a caller with the numbers we know */
export const lastTen = (raw: string) => raw.replace(/\D/g, "").slice(-10);
