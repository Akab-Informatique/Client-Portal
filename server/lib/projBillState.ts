import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";

/**
 * Where each project's sale stands: its line in Approbation (`project:<id>`, or `hourbank:<contract>` for a prepaid hours bank
 * tied to it), the invoice it landed on and whether that invoice is paid. Invoice numbers and money only when `seeMoney`.
 */
export type BillStage = "none" | "pending" | "approved" | "posted";
export type PaidState = "paid" | "partial" | "unpaid" | "overdue";
export type ProjBillSummary = {
  status: BillStage;
  invoiceNumber?: string;
  paid?: PaidState;
  balanceCents?: number;
  bank: { hours: number; amountCents?: number } | null;
};

type P = { id: string; clientId: string | null; billingMode: string; contractId: string | null };

export async function billSummaries(rows: P[], seeMoney: boolean): Promise<Map<string, ProjBillSummary>> {
  const d = db();
  const out = new Map<string, ProjBillSummary>();
  if (!rows.length) return out;
  // prepaid banks tied to a project (scope, or the project's own contract)
  const clientIds = [...new Set(rows.map((r) => r.clientId).filter((x): x is string => Boolean(x)))];
  const banks = clientIds.length ? await d.select({ id: schema.clientContracts.id, clientId: schema.clientContracts.clientId, scope: schema.clientContracts.scopeProjId }).from(schema.clientContracts).where(and(eq(schema.clientContracts.bankPrepaid, true), inArray(schema.clientContracts.clientId, clientIds))) : [];
  const keyOf = new Map<string, string>(); // project id -> source id of its main line
  const bankLine = new Set<string>();
  for (const p of rows) {
    const k = banks.find((b) => b.clientId === p.clientId && (b.scope === p.id || (p.billingMode === "contract" && p.contractId === b.id)));
    if (k) {
      keyOf.set(p.id, `hourbank:${k.id}`);
      bankLine.add(p.id);
    } else keyOf.set(p.id, `project:${p.id}`);
  }
  // a project with a prepaid bank may also have its own sale line: the bank's line wins only when it exists
  const wanted = [...new Set([...keyOf.values(), ...rows.map((r) => `project:${r.id}`)])];
  const lines = await d
    .select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status, quantityX100: schema.billingItems.quantityX100, amountCents: schema.billingItems.amountCents, invoiceId: schema.billingItems.invoiceId })
    .from(schema.billingItems)
    .where(inArray(schema.billingItems.sourceId, wanted));
  const byKey = new Map(lines.map((l) => [l.sourceId ?? "", l]));
  const invIds = [...new Set(lines.map((l) => l.invoiceId).filter((x): x is string => Boolean(x)))];
  const invoices = invIds.length ? await d.select().from(schema.clientInvoices).where(inArray(schema.clientInvoices.id, invIds)) : [];
  const pays = invIds.length ? await d.select({ invoiceId: schema.invoicePayments.invoiceId, amountCents: schema.invoicePayments.amountCents }).from(schema.invoicePayments).where(inArray(schema.invoicePayments.invoiceId, invIds)) : [];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
  for (const p of rows) {
    const main = keyOf.get(p.id)!;
    const line = byKey.get(main) ?? byKey.get(`project:${p.id}`);
    const status = (!line ? "none" : line.status === "posted" ? "posted" : line.status === "approved" ? "approved" : "pending") as BillStage;
    const s: ProjBillSummary = { status, bank: null };
    const isBankLine = Boolean(line && (line.sourceId?.startsWith("hourbank:") || p.billingMode === "bank"));
    if (line && isBankLine) s.bank = { hours: line.quantityX100 / 100, ...(seeMoney ? { amountCents: line.amountCents } : {}) };
    const inv = line?.invoiceId ? invoices.find((i) => i.id === line.invoiceId) : null;
    if (inv && !inv.voided) {
      const received = pays.filter((x) => x.invoiceId === inv.id).reduce((n, x) => n + x.amountCents, 0);
      const paidCents = inv.paidOn && received < inv.totalCents ? inv.totalCents : received;
      const balance = Math.max(0, inv.totalCents - paidCents);
      s.paid = balance === 0 ? "paid" : paidCents > 0 ? "partial" : inv.dueOn && inv.dueOn < today ? "overdue" : "unpaid";
      if (seeMoney) {
        s.invoiceNumber = inv.number;
        s.balanceCents = balance;
      }
    }
    out.set(p.id, s);
  }
  return out;
}
