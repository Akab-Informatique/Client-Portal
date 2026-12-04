import { quickbooksSettings } from "./billing.ts";
import { errText, query } from "./quickbooks.ts";
import { forecastSettings, type ForecastSettings } from "./cashForecast.ts";

/**
 * "Cash now" of the cash flow page: the balance of the company's bank accounts as QuickBooks shows them (read only,
 * kept 10 minutes in memory). When QuickBooks is not connected, fails, or the person chose so, the balance typed by
 * hand in the settings is used instead.
 */
export type BankAccount = { id: string; name: string; balanceCents: number };
export type CashNow = {
  totalCents: number;
  accounts: BankAccount[];
  /** Where the total comes from */
  source: "quickbooks" | "manual";
  /** When it was read (QuickBooks) or typed (manual) */
  readAt: string | null;
  /** QuickBooks is connected, whatever source is used */
  connected: boolean;
  /** Why the hand-typed balance is used though QuickBooks was wanted: not_connected | no_accounts | failed */
  fallback: string | null;
  /** Every bank account found, ticked or not (for the settings) */
  allAccounts: BankAccount[];
};

const TTL = 10 * 60_000;
let cache: { at: number; realm: string; accounts: BankAccount[] } | null = null;
export const resetCashNowCache = () => {
  cache = null;
};

type RawAccount = { Id: string; Name?: string; FullyQualifiedName?: string; CurrentBalance?: number };

async function readAccounts(force: boolean, realm: string): Promise<{ accounts: BankAccount[]; at: number }> {
  if (!force && cache && cache.realm === realm && Date.now() - cache.at < TTL) return cache;
  const rows = await query<RawAccount>("Account", "AccountType = 'Bank' and Active = true");
  const accounts = rows.map((a) => ({ id: a.Id, name: (a.FullyQualifiedName || a.Name || a.Id).slice(0, 120), balanceCents: Math.round((a.CurrentBalance ?? 0) * 100) }));
  cache = { at: Date.now(), realm, accounts };
  return cache;
}

export async function cashNow(opts: { force?: boolean; settings?: ForecastSettings } = {}): Promise<CashNow> {
  const s = opts.settings ?? (await forecastSettings());
  const qb = await quickbooksSettings();
  const connected = Boolean(qb.enabled && qb.refreshToken && qb.realmId);
  const manual = (fallback: string | null, all: BankAccount[] = []): CashNow => ({ totalCents: s.balanceCents, accounts: [], source: "manual", readAt: s.balanceOn ?? null, connected, fallback, allAccounts: all });
  if (s.balanceSource === "manual") return manual(null);
  if (!connected) return manual("not_connected");
  try {
    const r = await readAccounts(Boolean(opts.force), qb.realmId!);
    const ticked = s.bankAccountIds.length ? r.accounts.filter((a) => s.bankAccountIds.includes(a.id)) : r.accounts;
    if (!ticked.length) return manual("no_accounts", r.accounts);
    return { totalCents: ticked.reduce((x, a) => x + a.balanceCents, 0), accounts: ticked, source: "quickbooks", readAt: new Date(r.at).toISOString(), connected, fallback: null, allAccounts: r.accounts };
  } catch (e) {
    console.error("[cashflow] bank accounts", errText(e));
    return manual("failed");
  }
}
