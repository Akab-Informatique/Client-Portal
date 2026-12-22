import { and, asc, eq, inArray, isNull, like, lt, or } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { billingSettings } from "./billing.ts";
import { amountRequired, ruled, setBillableStatus, lastSkipped, syncBillablesNow, variableLineIds } from "./billables.ts";
import { contractBillables, todayQc } from "./contractBills.ts";

/**
 * "Facturer d'avance": the recurring charges of contracts come out before their day (January invoiced in December).
 * The lines are the ones `contractBillables` would make (same ids, so a month billed early never comes out twice).
 */
export class BillAheadError extends Error {}

export const MAX_MONTHS_AHEAD = 12;
const monthsOf = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
const monthAt = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

/** The month billed up to (next month when none): after this month, 12 months at most. `through` = its last day */
export function aheadMonth(month: string | undefined, today = todayQc()) {
  const now = monthsOf(today);
  const m = month ?? monthAt(now + 1);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || monthsOf(m) <= now || monthsOf(m) > now + MAX_MONTHS_AHEAD) throw new BillAheadError("invalid_month");
  const through = `${m}-${new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate()}`;
  return { month: m, through };
}

export type AheadReason = "topup_bank" | "no_dates" | "already_billed" | "nothing_due";

export async function billAheadPreview(clientId: string, monthAsked?: string) {
  const d = db();
  const today = todayQc();
  const { month, through } = aheadMonth(monthAsked, today);
  const [client] = await d.select().from(schema.clients).where(eq(schema.clients.id, clientId));
  if (!client) throw new BillAheadError("not_found");
  // a prepaid hours bank is bought once: it is never billed ahead
  const contracts = (await d.select().from(schema.clientContracts).where(and(eq(schema.clientContracts.clientId, clientId), eq(schema.clientContracts.active, true))).orderBy(asc(schema.clientContracts.name))).filter((k) => !k.bankPrepaid);
  const ids = contracts.map((k) => k.id);
  const since = (await billingSettings()).autotask.itemsSince;
  const lines = ids.length ? (await contractBillables(since, { today, ahead: { contractIds: ids, through } })).filter((l) => l.date > today) : [];
  const have = new Set(lines.length ? (await d.select({ sourceId: schema.billingItems.sourceId }).from(schema.billingItems).where(inArray(schema.billingItems.sourceId, lines.map((l) => l.id)))).map((r) => r.sourceId) : []);
  const vars = await variableLineIds();
  const onCard = new Set(ids.length ? (await d.select({ contractId: schema.contractAutopay.contractId }).from(schema.contractAutopay).where(and(inArray(schema.contractAutopay.contractId, ids), eq(schema.contractAutopay.status, "active")))).map((r) => r.contractId) : []);
  const out = contracts.map((k) => {
    const mine = lines.filter((l) => l.id.split(":")[1] === k.id);
    const fresh = mine.filter((l) => !have.has(l.id));
    const reason: AheadReason | null =
      k.billingMode === "banked" && k.bankRollover === "topup"
        ? "topup_bank"
        : !k.startDate || !k.endDate
          ? "no_dates"
          : fresh.length
            ? null
            : mine.length || (k.billedThrough && k.billedThrough >= through)
              ? "already_billed"
              : "nothing_due";
    const items = (reason ? [] : fresh).map((l) => ({
      id: l.id,
      date: l.date,
      description: l.description,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents ?? 0,
      amountCents: Math.round(l.quantity * (l.unitPriceCents ?? 0)),
      amountRequired: amountRequired({ sourceId: l.id, unitPriceCents: l.unitPriceCents ?? 0, amountSetAt: null }, vars),
    }));
    return {
      id: k.id,
      name: k.name,
      reason,
      billAheadThrough: k.billAheadThrough,
      /** A rule approves these lines by itself */
      autoApproved: ruled({ kind: "contract", contractId: k.id }, client, new Set(k.autoApprove ? [k.id] : [])),
      /** Approved lines of this contract are charged to the client's card at once */
      autopay: onCard.has(k.id),
      lines: items,
      totalCents: items.reduce((n, l) => n + (l.amountRequired ? 0 : l.amountCents), 0),
    };
  });
  return { month, through, contracts: out };
}

/** Bill the picked contracts up to the end of the month: their lines go to Approbation now, approved when asked */
export async function billAhead(actorId: string, p: { clientId: string; month?: string; contractIds: string[]; approve: boolean }) {
  const preview = await billAheadPreview(p.clientId, p.month);
  const picked = [...new Set(p.contractIds)].map((id) => {
    const k = preview.contracts.find((x) => x.id === id);
    if (!k) throw new BillAheadError("contract_invalid");
    if (k.reason === "topup_bank") throw new BillAheadError("topup_bank");
    return k;
  });
  const billable = picked.filter((k) => !k.reason);
  if (!billable.length) throw new BillAheadError("nothing_due");
  const t = schema.clientContracts;
  // never lowers a later day already there
  await db()
    .update(t)
    .set({ billAheadThrough: preview.through, updatedAt: new Date() })
    .where(and(inArray(t.id, billable.map((k) => k.id)), or(isNull(t.billAheadThrough), lt(t.billAheadThrough, preview.through))));
  await syncBillablesNow();
  const sourceIds = billable.flatMap((k) => k.lines.map((l) => l.id));
  const read = () => db().select().from(schema.billingItems).where(inArray(schema.billingItems.sourceId, sourceIds));
  let rows = await read();
  let skipped = 0;
  if (p.approve) {
    await setBillableStatus(actorId, rows.filter((r) => r.status === "pending").map((r) => r.id), "approved");
    skipped = lastSkipped;
    rows = await read();
  }
  const dates = rows.map((r) => r.date).sort();
  return {
    month: preview.month,
    through: preview.through,
    contractIds: billable.map((k) => k.id),
    lines: rows.length,
    totalCents: rows.reduce((n, r) => n + r.amountCents, 0),
    approved: rows.filter((r) => r.status === "approved" || r.status === "posted").length,
    skipped,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
  };
}

/** Stop billing a contract ahead: its future lines still waiting (not edited) leave; approved and invoiced ones stay */
export async function cancelBillAhead(clientId: string, contractId: string) {
  const d = db();
  const t = schema.clientContracts;
  const [k] = await d.select().from(t).where(and(eq(t.id, contractId), eq(t.clientId, clientId)));
  if (!k) throw new BillAheadError("not_found");
  const today = todayQc();
  const count = async () =>
    (await d.select({ date: schema.billingItems.date }).from(schema.billingItems).where(like(schema.billingItems.sourceId, `contract:${k.id}:%`))).filter((r) => r.date > today).length;
  const before = await count();
  await d.update(t).set({ billAheadThrough: null, updatedAt: new Date() }).where(eq(t.id, k.id));
  await syncBillablesNow();
  return { was: k.billAheadThrough, removed: before - (await count()) };
}
