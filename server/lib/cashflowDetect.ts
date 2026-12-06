import { asc, eq, isNull, and } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { quickbooksSettings } from "./billing.ts";
import { QuickBooksError, query } from "./quickbooks.ts";
import { saveForecastSettings, forecastSettings } from "./cashForecast.ts";
import { addDays, detectRecurring, type Cadence, type SpendTxn } from "./recurringDetect.ts";
import type { Frequency } from "./recurringPayments.ts";
import { notify, usersWith } from "./notify.ts";

/**
 * Recurring spending found in QuickBooks' history (read only). The last 13 months of bills, purchases and bill payments
 * are grouped by vendor (`detectRecurring`); each find is kept in `cashflow_detections` as `pending` (projected in the
 * forecast as an estimate), `confirmed` (it became a recurring payment) or `ignored` (never projected).
 */
type Ref = { value?: string; name?: string; type?: string };
type RawTxn = { Id: string; TxnDate: string; TotalAmt?: number; VendorRef?: Ref; EntityRef?: Ref };

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
export const STALE_AFTER_MS = 6 * 3_600_000;

async function txnsOf(entity: "Bill" | "Purchase" | "BillPayment", since: string): Promise<SpendTxn[]> {
  const rows = await query<RawTxn>(entity, `TxnDate >= '${since}'`);
  const kind = entity === "Bill" ? "bill" : entity === "Purchase" ? "purchase" : "payment";
  const out: SpendTxn[] = [];
  for (const r of rows) {
    const ref = r.VendorRef ?? r.EntityRef;
    // a purchase paid to a customer or an employee is not a vendor's recurring payment
    if (!ref?.name || (ref.type && ref.type !== "Vendor")) continue;
    out.push({ vendorId: ref.value ?? null, vendorName: ref.name, date: r.TxnDate, cents: Math.round((r.TotalAmt ?? 0) * 100), kind });
  }
  return out;
}

export async function refreshDetections(actorId: string | null) {
  const qb = await quickbooksSettings();
  if (!(qb.enabled && qb.refreshToken && qb.realmId)) throw new QuickBooksError("not_connected");
  const today = todayQc();
  const since = addDays(today, -400);
  const txns = [...(await txnsOf("Bill", since)), ...(await txnsOf("Purchase", since)), ...(await txnsOf("BillPayment", since))];
  const found = detectRecurring(txns, today);

  const d = db();
  const have = new Map((await d.select().from(schema.cashflowDetections)).filter((r) => r.source !== "statements").map((r) => [r.vendorKey, r]));
  const now = new Date();
  let added = 0;
  let updated = 0;
  for (const f of found) {
    const hit = have.get(f.vendorKey);
    const stats = { vendorName: f.vendorName, qbVendorId: f.vendorId, lastDate: f.lastDate, occurrences: f.occurrences, lastSeenAt: now, updatedAt: now };
    if (!hit) {
      await d.insert(schema.cashflowDetections).values({ vendorKey: f.vendorKey, cadence: f.cadence, amountCents: f.amountCents, day: f.day, month: f.month, ...stats }).onConflictDoNothing();
      added++;
    } else if (hit.status === "pending") {
      await d.update(schema.cashflowDetections).set({ cadence: f.cadence, amountCents: f.amountCents, day: f.day, month: f.month, ...stats }).where(eq(schema.cashflowDetections.id, hit.id));
      updated++;
    } else {
      // confirmed or ignored: the decision stays, only what was seen moves
      await d.update(schema.cashflowDetections).set({ lastDate: f.lastDate, occurrences: f.occurrences, lastSeenAt: now, updatedAt: now }).where(eq(schema.cashflowDetections.id, hit.id));
    }
  }
  // a pending one that is not found any more (stopped, or no longer regular) is dropped
  const keys = new Set(found.map((f) => f.vendorKey));
  let removed = 0;
  for (const r of have.values()) {
    if (r.status === "pending" && !keys.has(r.vendorKey)) {
      await d.delete(schema.cashflowDetections).where(eq(schema.cashflowDetections.id, r.id));
      removed++;
    }
  }
  await saveForecastSettings(actorId, { detectedAt: now.toISOString() });
  const notified = await tellAboutNew();
  return { at: now.toISOString(), added, updated, removed, found: found.length, notified };
}

/**
 * ONE bell to everyone who can manage accounting for the pending detections nobody was told about yet; each is marked
 * (`notified_at`) when told, so it is never announced twice. Never throws.
 */
export async function tellAboutNew(): Promise<number> {
  try {
    const d = db();
    const fresh = await d.select({ id: schema.cashflowDetections.id }).from(schema.cashflowDetections).where(and(eq(schema.cashflowDetections.status, "pending"), isNull(schema.cashflowDetections.notifiedAt)));
    if (!fresh.length) return 0;
    // claim them first, so two runs never tell twice
    for (const f of fresh) await d.update(schema.cashflowDetections).set({ notifiedAt: new Date() }).where(and(eq(schema.cashflowDetections.id, f.id), isNull(schema.cashflowDetections.notifiedAt)));
    await notify(await usersWith("staff", "accounting.manage"), { type: "cashflow.detected", data: { count: fresh.length }, link: "/accounting/cash-flow?tab=detected" });
    return fresh.length;
  } catch (e) {
    console.error("[cashflow] detection notice", e instanceof Error ? e.message : e);
    return 0;
  }
}

/** Refreshes when the last pass is older than 6 hours (and QuickBooks is connected); a failure is never raised */
export async function refreshDetectionsIfStale(actorId: string | null) {
  try {
    const s = await forecastSettings();
    if (s.detectedAt && Date.now() - Date.parse(s.detectedAt) < STALE_AFTER_MS) return null;
    return await refreshDetections(actorId);
  } catch (e) {
    if (!(e instanceof QuickBooksError && e.code === "not_connected")) console.error("[cashflow] detection", e instanceof Error ? e.message : e);
    return null;
  }
}

export const listDetections = () => db().select().from(schema.cashflowDetections).orderBy(asc(schema.cashflowDetections.status), asc(schema.cashflowDetections.vendorName));

/** What a detection becomes as a recurring payment: a fortnightly one is a weekly one of half the amount, a quarterly one keeps its month */
export function asRecurring(d: { cadence: string; amountCents: number; day: number | null; month: number | null; lastDate: string }): { frequency: Frequency; amountCents: number; dayOfMonth: number | null; weekday: number | null; month: number | null } {
  const c = d.cadence as Cadence;
  if (c === "weekly") return { frequency: "weekly", amountCents: d.amountCents, dayOfMonth: null, weekday: d.day ?? 5, month: null };
  if (c === "biweekly") return { frequency: "weekly", amountCents: Math.round(d.amountCents / 2), dayOfMonth: null, weekday: d.day ?? 5, month: null };
  if (c === "quarterly") return { frequency: "quarterly", amountCents: d.amountCents, dayOfMonth: d.day ?? 1, weekday: null, month: Number(d.lastDate.slice(5, 7)) };
  if (c === "yearly") return { frequency: "yearly", amountCents: d.amountCents, dayOfMonth: d.day ?? 1, weekday: null, month: d.month ?? Number(d.lastDate.slice(5, 7)) };
  return { frequency: "monthly", amountCents: d.amountCents, dayOfMonth: d.day ?? 1, weekday: null, month: null };
}
