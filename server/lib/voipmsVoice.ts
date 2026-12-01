import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";
import { call, SmsError } from "./voipms.ts";

/**
 * VoIP.ms, the voice side (Admin › Intégrations › VoIP.ms (voix)): the account the FreePBX trunks come from. Its own
 * integration, apart from the text messages (provider `voipms`): the account email and API password, sealed. The portal only
 * reads (balance, numbers); it never changes anything at VoIP.ms. VoIP.ms must allow the server's IP address (Main menu ›
 * SOAP and REST/JSON API › Enable IP Addresses).
 */
export const VOIPMS_VOICE_PROVIDER = "voipms.voice";

export type VoiceTest = { ok: boolean; at: string; error?: string; detail?: string; balance?: string; dids?: number };
export type VoiceSettings = { enabled: boolean; username: string; password: string | null; lastTest?: VoiceTest };

export async function voiceSettings(): Promise<VoiceSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, VOIPMS_VOICE_PROVIDER));
  const c = (row?.config ?? {}) as { username?: string; lastTest?: VoiceTest };
  return { enabled: row?.enabled ?? false, username: c.username ?? "", password: unseal(row?.secret), lastTest: c.lastTest };
}

export async function saveVoiceSettings(actorId: string | null, p: Partial<VoiceSettings>) {
  const next = { ...(await voiceSettings()), ...p };
  const values = { enabled: next.enabled, config: { username: next.username, lastTest: next.lastTest } as Record<string, unknown>, secret: next.password ? seal(next.password) : null, updatedBy: actorId, updatedAt: new Date() };
  await db()
    .insert(schema.integrations)
    .values({ provider: VOIPMS_VOICE_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
}

export const voiceReady = (s: VoiceSettings) => s.enabled && Boolean(s.username && s.password);

/** Asks the account for its balance and its numbers: proves the credentials and the allowed IP address */
export async function testVoice(s: Pick<VoiceSettings, "username" | "password">): Promise<Omit<VoiceTest, "at">> {
  try {
    const bal = await call<{ status: string; balance?: { current_balance?: string } }>(s, "getBalance", {});
    let dids: number | undefined;
    try {
      const d = await call<{ status: string; dids?: unknown[] }>(s, "getDIDsInfo", {});
      dids = Array.isArray(d.dids) ? d.dids.length : 0;
    } catch (e) {
      // an account with no number answers "no_did": that is zero, not a failure
      if (e instanceof SmsError && e.detail === "no_did") dids = 0;
    }
    return { ok: true, ...(bal.balance?.current_balance ? { balance: String(bal.balance.current_balance) } : {}), ...(dids !== undefined ? { dids } : {}) };
  } catch (e) {
    return { ok: false, error: e instanceof SmsError ? e.code : "api", ...(e instanceof SmsError && e.detail ? { detail: e.detail } : {}) };
  }
}
