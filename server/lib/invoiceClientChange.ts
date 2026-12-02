import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { DraftError, withNextNumber } from "./billables.ts";
import { billingSettings } from "./billing.ts";
import { dueAfterSent } from "../../shared/invoiceDue.ts";
import { taxesOfLines } from "../../shared/invoiceTax.ts";
import { autoSync, voidInvoiceInQb } from "./quickbooks.ts";
import { sendInvoiceMail } from "./invoiceMail.ts";
import { audit } from "./audit.ts";

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });

export type ClientChangeResult = {
  oldInvoiceId: string;
  newInvoiceId: string;
  newNumber: string;
  quickbooks: { voided: boolean; sent: boolean; error?: string };
  emailed: boolean;
  emailError?: string;
};

/**
 * An invoice made for the wrong client: it is voided (in QuickBooks first, then here: number kept, never reused) and
 * the same lines are invoiced to the right client under a new number. The work to bill follows the new invoice.
 * Refused with payments (a credit included) or a credit note on it.
 */
export async function changeInvoiceClient(actorId: string, invoiceId: string, p: { clientId: string; issuedOn?: string; sendEmail?: boolean }): Promise<ClientChangeResult> {
  const d = db();
  let voidedInQb = false;
  const made = await withNextNumber(actorId, async (number) => {
    const [inv] = await d.select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, invoiceId));
    if (!inv) throw new DraftError("not_found");
    if (inv.voided) throw new DraftError("invoice_voided");
    const [{ n: pays }] = await d.select({ n: sql<number>`count(*)::int` }).from(schema.invoicePayments).where(eq(schema.invoicePayments.invoiceId, invoiceId));
    if (pays > 0) throw new DraftError("invoice_has_payments");
    const [{ n: credits }] = await d.select({ n: sql<number>`count(*)::int` }).from(schema.creditNotes).where(eq(schema.creditNotes.invoiceId, invoiceId));
    if (credits > 0) throw new DraftError("invoice_has_credit_notes");
    const [target] = await d.select().from(schema.clients).where(eq(schema.clients.id, p.clientId));
    if (!target) throw new DraftError("client_invalid");
    if (target.id === inv.clientId) throw new DraftError("same_client");
    if (!target.active) throw new DraftError("client_invalid");
    const lines = await d.select().from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoiceId)).orderBy(schema.invoiceLines.position);
    if (!lines.length) throw new DraftError("invoice_no_lines");
    const s = await billingSettings();
    // QuickBooks first: when it refuses, nothing changes here
    if (inv.quickbooksId) {
      try {
        await voidInvoiceInQb(inv.quickbooksId);
        voidedInQb = true;
      } catch {
        throw new DraftError("quickbooks_void_failed");
      }
    }
    // the taxes again, line by line, with the new client's exemption
    const exempt = target.invoice?.taxes === false;
    const t = exempt ? { gst: 0, qst: 0 } : taxesOfLines(lines.filter((l) => l.taxable).map((l) => Number(l.amountCents)), s.taxes.gstRate, s.taxes.qstRate);
    const subtotal = lines.reduce((x, l) => x + Number(l.amountCents), 0);
    const termsDays = target.invoice?.termsDays ?? s.template.termsDays;
    const now = new Date();
    const noteTop = `Remplace la facture N° ${inv.number} (client changé).`;
    const notes = [noteTop, inv.notes].filter(Boolean).join("\n");
    return d.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.clientInvoices)
        .values({
          clientId: target.id,
          number,
          issuedOn: p.issuedOn ?? todayQc(),
          dueOn: dueAfterSent(todayQc(), termsDays),
          totalCents: subtotal + t.gst + t.qst,
          taxCents: t.gst + t.qst,
          source: "portal",
          notes,
          poNumber: inv.poNumber,
          qbItemId: inv.qbItemId,
          qbTaxCodeId: inv.qbTaxCodeId,
          payOnline: inv.payOnline,
          replacesInvoiceId: inv.id,
        })
        .returning();
      await tx.insert(schema.invoiceLines).values(
        lines.map((l, n) => {
          // a parent / child section means nothing for another client; a project's section (it has its note) stays
          const keep = l.sectionClientId == null || l.sectionNote != null;
          return {
            invoiceId: row.id,
            billingItemId: l.billingItemId,
            kind: l.kind,
            description: l.description,
            quantityX100: l.quantityX100,
            unitPriceCents: l.unitPriceCents,
            amountCents: l.amountCents,
            taxable: l.taxable,
            ledgerAccountId: l.ledgerAccountId,
            qbItemId: l.qbItemId,
            qbTaxCodeId: l.qbTaxCodeId,
            sectionClientId: null,
            sectionName: keep ? l.sectionName : null,
            sectionNote: keep ? l.sectionNote : null,
            position: n,
          };
        }),
      );
      // the work to bill follows: same lines, new invoice and client, still posted (never billed twice, never back in Approbation)
      await tx.update(schema.billingItems).set({ invoiceId: row.id, clientId: target.id, payerClientId: null, updatedAt: now }).where(and(eq(schema.billingItems.invoiceId, inv.id)));
      await tx.update(schema.clientInvoices).set({ voided: true, quickbooksError: null, quickbooksSyncedAt: inv.quickbooksId ? now : null, replacedByInvoiceId: row.id, updatedAt: now }).where(eq(schema.clientInvoices.id, inv.id));
      return { row, old: inv };
    });
  });
  const newId = made.row.id;
  await audit(actorId, "billing.invoice_client_changed", newId, { oldInvoiceId: made.old.id, oldNumber: made.old.number, newInvoiceId: newId, newNumber: made.row.number, fromClientId: made.old.clientId, toClientId: p.clientId });
  // the new invoice goes to QuickBooks like any other (its customer is tied or made); a failure shows on the invoice, nothing is undone
  const quickbooks: ClientChangeResult["quickbooks"] = { voided: voidedInQb, sent: false };
  await autoSync("invoices", newId);
  const [after] = await d.select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, newId));
  quickbooks.sent = Boolean(after?.quickbooksId);
  if (after?.quickbooksError) quickbooks.error = after.quickbooksError;
  let emailed = false;
  let emailError: string | undefined;
  if (p.sendEmail) {
    try {
      await sendInvoiceMail(newId, "sent", actorId);
      emailed = true;
    } catch (e) {
      emailError = e instanceof Error ? e.message : "mail_failed";
    }
  }
  return { oldInvoiceId: made.old.id, newInvoiceId: newId, newNumber: made.row.number, quickbooks, emailed, ...(emailError ? { emailError } : {}) };
}
