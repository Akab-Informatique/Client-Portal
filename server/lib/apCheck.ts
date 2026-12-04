import { quickbooksSettings } from "./billing.ts";
import { errText, query } from "./quickbooks.ts";

/**
 * Accounts Payable check: the QuickBooks balance of the active Accounts Payable account(s) (read only, kept 10 minutes
 * in memory), to compare with the portal's own open bills less open vendor credits. Null when QuickBooks is not
 * connected or fails: the screen then shows nothing.
 */
const TTL = 10 * 60_000;
let cache: { at: number; realm: string; cents: number } | null = null;
export const resetApCache = () => {
  cache = null;
};

type RawAccount = { Id: string; CurrentBalance?: number };

export async function quickbooksPayable(force = false): Promise<{ cents: number; readAt: string } | null> {
  const qb = await quickbooksSettings();
  if (!(qb.enabled && qb.refreshToken && qb.realmId)) return null;
  if (!force && cache && cache.realm === qb.realmId && Date.now() - cache.at < TTL) return { cents: cache.cents, readAt: new Date(cache.at).toISOString() };
  try {
    const rows = await query<RawAccount>("Account", "AccountType = 'Accounts Payable' and Active = true");
    cache = { at: Date.now(), realm: qb.realmId, cents: rows.reduce((x, a) => x + Math.round((a.CurrentBalance ?? 0) * 100), 0) };
    return { cents: cache.cents, readAt: new Date(cache.at).toISOString() };
  } catch (e) {
    console.error("[cashflow] accounts payable", errText(e));
    return null;
  }
}

export async function apCheck(portalCents: number, force = false) {
  const qb = await quickbooksPayable(force);
  if (!qb) return null;
  return { quickbooksCents: qb.cents, portalCents, differenceCents: qb.cents - portalCents, readAt: qb.readAt, ok: Math.abs(qb.cents - portalCents) <= 100 };
}
