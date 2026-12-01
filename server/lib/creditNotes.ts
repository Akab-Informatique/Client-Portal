import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { billingSettings, quickbooksSettings } from "./billing.ts";
import { withNextNumber } from "./billables.ts";
import { balanceOf } from "./stripe.ts";
import { todayQc } from "./timesheets.ts";
import { autoTaxCodes, ensureCustomer, fallbackItemId, preflight, pushInvoice, qb, QuickBooksError, requestId } from "./quickbooks.ts";
import { addLocalCredit, LOCAL, promoteLocalCredit } from "./qbCredits.ts";
import { taxesOfLines } from "../../shared/invoiceTax.ts";

/**
 * Credit notes (notes de crédit) on an invoice, made in the portal and sent to QuickBooks as a CreditMemo.
 * The credit is taken off the invoice's balance (an invoice payment, method "credit") up to what is still owed; the
 * rest stays a credit of the client in QuickBooks. Numbers come from the invoices' sequence.
 */
export class CreditNoteError extends Error {}

export type CreditLineInput = { invoiceLineId?: string | null; description: string; quantity: number; unitPriceCents: number; taxable?: boolean; qbItemId?: string | null };

/**
 * A credit note on an invoice (`invoiceId`), or a credit to a client not tied to any invoice (`clientId`: it stays a credit of
 * the client's account, used by the next invoice). With both, the invoice must be the client's.
 */
export async function createCreditNote(actorId: string, p: { invoiceId?: string | null; clientId?: string | null; issuedOn?: string; reason?: string | null; lines: CreditLineInput[] }) {
  const d = db();
  const [inv] = p.invoiceId ? await d.select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, p.invoiceId)) : [];
  if (p.invoiceId && !inv) throw new CreditNoteError("not_found");
  if (inv?.voided) throw new CreditNoteError("invoice_voided");
  if (!inv && !p.clientId) throw new CreditNoteError("not_found");
  if (inv && p.clientId && inv.clientId !== p.clientId) throw new CreditNoteError("credit_line_invalid");
  if (!p.lines.length) throw new CreditNoteError("credit_empty");
  const clientId = (inv?.clientId ?? p.clientId)!;
  const [client] = await d.select().from(schema.clients).where(eq(schema.clients.id, clientId));
  if (!client) throw new CreditNoteError("not_found");
  const own = inv ? await d.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, inv.id)) : [];
  const lines = p.lines.map((l, i) => {
    const from = l.invoiceLineId ? own.find((x) => x.id === l.invoiceLineId) : undefined;
    if (l.invoiceLineId && !from) throw new CreditNoteError("credit_line_invalid");
    const quantityX100 = Math.round(l.quantity * 100);
    const amountCents = Math.round((quantityX100 * l.unitPriceCents) / 100);
    if (quantityX100 <= 0 || l.unitPriceCents <= 0 || amountCents <= 0) throw new CreditNoteError("credit_amount_invalid");
    return {
      position: i,
      description: l.description.trim().slice(0, 2000),
      quantityX100,
      unitPriceCents: l.unitPriceCents,
      amountCents,
      // a line taken from the invoice keeps its tax treatment and QuickBooks codes
      taxable: from ? from.taxable : (l.taxable ?? true),
      qbItemId: from?.qbItemId ?? l.qbItemId ?? inv?.qbItemId ?? null,
      qbTaxCodeId: from?.qbTaxCodeId ?? null,
    };
  });
  const s = await billingSettings();
  const exempt = client?.invoice?.taxes === false;
  const subtotalCents = lines.reduce((n, l) => n + l.amountCents, 0);
  const tax = exempt ? { gst: 0, qst: 0 } : taxesOfLines(lines.filter((l) => l.taxable).map((l) => l.amountCents), s.taxes.gstRate, s.taxes.qstRate);
  const totalCents = subtotalCents + tax.gst + tax.qst;
  // never more than what the invoice still has to credit (its total less the credits already made)
  if (inv) {
    const before = await d.select({ t: schema.creditNotes.totalCents }).from(schema.creditNotes).where(eq(schema.creditNotes.invoiceId, inv.id));
    if (totalCents > inv.totalCents - before.reduce((n, x) => n + x.t, 0)) throw new CreditNoteError("credit_over_invoice");
  }
  const issuedOn = p.issuedOn ?? todayQc();
  const appliedCents = inv ? Math.min(totalCents, await balanceOf(inv)) : 0;

  const note = await withNextNumber(actorId, async (number) =>
    d.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.creditNotes)
        .values({ number, clientId, invoiceId: inv?.id ?? null, issuedOn, reason: p.reason?.trim() || null, subtotalCents, gstCents: tax.gst, qstCents: tax.qst, totalCents, appliedCents, createdBy: actorId })
        .returning();
      await tx.insert(schema.creditNoteLines).values(lines.map((l) => ({ ...l, creditNoteId: row.id })));
      // not on an invoice: a credit of the client's account from now on
      if (!inv) await addLocalCredit(tx, row.id, clientId, number, issuedOn, totalCents);
      if (inv && appliedCents > 0) {
        const [pay] = await tx
          .insert(schema.invoicePayments)
          .values({ invoiceId: inv.id, amountCents: appliedCents, paidOn: issuedOn, method: "credit", reference: number, note: p.reason?.trim()?.slice(0, 500) || null, source: "credit", createdBy: actorId })
          .returning({ id: schema.invoicePayments.id });
        await tx.update(schema.creditNotes).set({ paymentId: pay.id }).where(eq(schema.creditNotes.id, row.id));
        row.paymentId = pay.id;
      }
      return row;
    }),
  );
  return note;
}

/** Sent to QuickBooks right away when it is connected and on; a failure is kept on the credit note (sent again by hand or by the 15-minute run) */
export async function autoSyncCreditNote(id: string) {
  const s = await quickbooksSettings();
  if (!s.enabled || !s.refreshToken || !s.realmId) return;
  await pushCreditNote(id).catch((e) => console.warn(`[quickbooks] credit note ${id}:`, e instanceof Error ? e.message : e));
}

const dollars = (cents: number) => Math.round(cents) / 100;
const inFlight = new Set<string>();

/** The credit note as a CreditMemo of the client's customer, then applied to its invoice by a zero payment */
export async function pushCreditNote(id: string): Promise<{ quickbooksId: string; applyId: string | null }> {
  if (inFlight.has(id)) throw new QuickBooksError("api", "busy");
  inFlight.add(id);
  const d = db();
  const [cn] = await d.select().from(schema.creditNotes).where(eq(schema.creditNotes.id, id));
  if (!cn) throw new QuickBooksError("api", "credit_note");
  try {
    const [client] = await d.select().from(schema.clients).where(eq(schema.clients.id, cn.clientId));
    if (!client) throw new QuickBooksError("api", "client");
    client.quickbooksId = await ensureCustomer(client.id);
    const s = await quickbooksSettings();
    const exempt = client.invoice?.taxes === false;
    const auto = !s.invoice.taxCodeId || !s.invoice.exemptTaxCodeId ? await autoTaxCodes() : { taxable: null, exempt: null };
    const exemptCode = s.invoice.exemptTaxCodeId || auto.exempt;
    const taxCode = s.invoice.taxCodeId || auto.taxable;
    const lines = await d.select().from(schema.creditNoteLines).where(eq(schema.creditNoteLines.creditNoteId, cn.id)).orderBy(asc(schema.creditNoteLines.position));
    const defaultItem = s.invoice.itemId || (lines.some((l) => !l.qbItemId) ? await fallbackItemId().catch(() => null) : null);
    const noItem = lines.find((l) => !l.qbItemId && !defaultItem);
    if (noItem) throw new QuickBooksError("no_item", noItem.description.slice(0, 120));
    const codeOf = (l: (typeof lines)[number]) => (l.taxable && !exempt ? l.qbTaxCodeId || taxCode : exemptCode);
    const noCode = lines.find((l) => !codeOf(l));
    if (noCode) throw new QuickBooksError("no_tax_code", noCode.description.slice(0, 120));
    // its invoice is in QuickBooks first (a portal invoice not sent yet is sent now)
    const [inv] = cn.invoiceId ? await d.select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, cn.invoiceId)) : [];
    let invQb = inv?.quickbooksId ?? null;
    if (inv && !invQb && inv.source === "portal") invQb = (await pushInvoice(inv.id)).quickbooksId;

    let cmId = cn.quickbooksId;
    if (!cmId) {
      // a fresh look at the tax codes and items about to be used (same checks as an invoice)
      const known = await preflight([...new Set(lines.map((l) => codeOf(l)!))], [...new Set(lines.map((l) => (l.qbItemId || defaultItem)!))], [s.invoice.taxCodeId, s.invoice.exemptTaxCodeId].filter((x): x is string => !!x));
      const codeNow = (l: (typeof lines)[number]) => known.taxReplaced.get(codeOf(l)!) ?? codeOf(l)!;
      const itemNow = (l: (typeof lines)[number]) => known.replaced.get((l.qbItemId || defaultItem)!) ?? (l.qbItemId || defaultItem)!;
      const body = {
        DocNumber: cn.number.slice(0, 21),
        TxnDate: cn.issuedOn,
        CustomerRef: { value: client.quickbooksId },
        GlobalTaxCalculation: "TaxExcluded",
        ...(cn.reason ? { CustomerMemo: { value: cn.reason.slice(0, 1000) } } : {}),
        PrivateNote: `Note de crédit du portail AKAB${inv ? ` sur la facture ${inv.number}` : ""}`.slice(0, 4000),
        // Amount = Qty × UnitPrice exactly (a unit price that does not give the amount is sent as one unit of it)
        Line: lines.map((l) => {
          const qty = l.quantityX100 / 100;
          const unit = dollars(l.unitPriceCents);
          const amount = dollars(l.amountCents);
          const ok = Math.abs(qty * unit - amount) <= 0.005;
          return {
            DetailType: "SalesItemLineDetail",
            Amount: amount,
            Description: l.description.slice(0, 4000),
            SalesItemLineDetail: { ItemRef: { value: itemNow(l) }, Qty: ok ? qty : 1, UnitPrice: ok ? unit : amount, TaxCodeRef: { value: codeNow(l) } },
          };
        }),
      };
      const r = await qb<{ CreditMemo: { Id: string } }>("POST", `creditmemo?requestid=${requestId(`creditmemo:${cn.id}`, body)}`, body);
      cmId = r.CreditMemo.Id;
      await d.update(schema.creditNotes).set({ quickbooksId: cmId, quickbooksSyncedAt: new Date(), quickbooksError: null }).where(eq(schema.creditNotes.id, cn.id));
    }
    // a credit not on an invoice: the account's credit now carries the QuickBooks id (never counted twice by the next pull)
    if (!cn.invoiceId) await promoteLocalCredit(cn.id, cmId);
    // applied to the invoice there too: a payment of 0 that links the invoice and the credit memo
    let applyId = cn.quickbooksApplyId;
    if (!applyId && cn.appliedCents > 0 && invQb) {
      const amount = dollars(cn.appliedCents);
      const body = {
        CustomerRef: { value: client.quickbooksId },
        TotalAmt: 0,
        TxnDate: cn.issuedOn,
        PrivateNote: `Note de crédit ${cn.number} appliquée à la facture ${inv!.number} — portail AKAB`,
        Line: [
          { Amount: amount, LinkedTxn: [{ TxnId: invQb, TxnType: "Invoice" }] },
          { Amount: amount, LinkedTxn: [{ TxnId: cmId, TxnType: "CreditMemo" }] },
        ],
      };
      const r = await qb<{ Payment: { Id: string } }>("POST", `payment?requestid=${requestId(`creditapply:${cn.id}`, body)}`, body);
      applyId = r.Payment.Id;
      await d.update(schema.creditNotes).set({ quickbooksApplyId: applyId, quickbooksError: null }).where(eq(schema.creditNotes.id, cn.id));
      // the payment pull skips it (the portal already has the credit on the invoice)
      if (cn.paymentId) await d.update(schema.invoicePayments).set({ quickbooksId: applyId, quickbooksError: null }).where(eq(schema.invoicePayments.id, cn.paymentId));
    }
    return { quickbooksId: cmId, applyId };
  } catch (e) {
    const msg = e instanceof QuickBooksError ? (e.detail ? `${e.code}: ${e.detail}` : e.code) : e instanceof Error ? e.message : String(e);
    await d.update(schema.creditNotes).set({ quickbooksError: msg.slice(0, 300) }).where(eq(schema.creditNotes.id, cn.id));
    throw e;
  } finally {
    inFlight.delete(id);
  }
}

/** Credit notes for the screens: of one invoice, of one client, or all (newest first) */
export async function creditNotesOf(filter: { invoiceId?: string; clientId?: string }) {
  const d = db();
  const rows = await d
    .select({ cn: schema.creditNotes, invoiceNumber: schema.clientInvoices.number, client: schema.clients.name })
    .from(schema.creditNotes)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.creditNotes.clientId))
    .leftJoin(schema.clientInvoices, eq(schema.clientInvoices.id, schema.creditNotes.invoiceId))
    .where(and(filter.invoiceId ? eq(schema.creditNotes.invoiceId, filter.invoiceId) : undefined, filter.clientId ? eq(schema.creditNotes.clientId, filter.clientId) : undefined))
    .orderBy(desc(schema.creditNotes.createdAt))
    .limit(500);
  // a credit not on an invoice is a credit of the account: what is left of it is read from there (it follows the CreditMemo id once QuickBooks has it)
  const loose = rows.filter((r) => !r.cn.invoiceId);
  const left = new Map<string, number>();
  if (loose.length) {
    const keys = loose.flatMap((r) => [`${LOCAL}${r.cn.id}`, r.cn.quickbooksId].filter((x): x is string => !!x));
    for (const c of await d.select().from(schema.qbCredits).where(and(eq(schema.qbCredits.kind, "creditmemo"), inArray(schema.qbCredits.qbId, keys)))) left.set(c.qbId, c.remainingCents);
  }
  return rows.map(({ cn, invoiceNumber, client }) => {
    const remaining = cn.invoiceId ? null : (left.get(cn.quickbooksId ?? "") ?? left.get(`${LOCAL}${cn.id}`) ?? 0);
    return {
    id: cn.id,
    number: cn.number,
    clientId: cn.clientId,
    client,
    invoiceId: cn.invoiceId,
    invoiceNumber,
    issuedOn: cn.issuedOn,
    reason: cn.reason,
    subtotalCents: cn.subtotalCents,
    taxCents: cn.gstCents + cn.qstCents,
    totalCents: cn.totalCents,
    standalone: !cn.invoiceId,
    appliedCents: remaining == null ? cn.appliedCents : Math.max(0, cn.totalCents - remaining),
    remainingCents: remaining,
    quickbooks: { id: cn.quickbooksId, applied: Boolean(cn.quickbooksApplyId), error: cn.quickbooksError },
  };
  });
}
