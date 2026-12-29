import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  real,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** Invoice settings of a client (portal only, used by Accounting). */
export type ClientInvoiceSettings = {
  billingEmail?: string;
  /** The contact whose email is the billing email (kept in step with it) */
  billingContactId?: string;
  /** Payment terms, in days (0: on receipt) */
  termsDays?: number;
  delivery?: "email" | "mail";
  /** GST / QST charged (false: exempt) */
  taxes?: boolean;
  taxNumber?: string;
  poRequired?: boolean;
  /** "Pay online" link in the invoice email: its own choice (none: the default of the invoice template) */
  payOnline?: boolean | null;
  /** A person, not a business: no card fee is ever added (Québec forbids it to consumers) */
  consumer?: boolean;
  hourlyRate?: number | null;
  /** Kinds of work approved automatically when imported (labour, charge, contract, milestone, project) */
  autoApprove?: string[];
  /** When the client is billed: start of the month (default) or end of the month. A label and a grouping only. */
  billingTiming?: "start" | "end";
  notes?: string;
};

/**
 * Client companies served by AKAB â€” the CRM. The portal's own copy, kept in
 * step with Autotask (autotask_id) while it is linked; the portal keeps
 * everything when it is unlinked. A client can belong to a parent company.
 */
export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Self-managed: the client's own delegated technicians work its tickets, hidden from our team until they ask for help. null = follows the parent company, "on" / "off" = decided here (a child can opt out) */
    selfManaged: text("self_managed", { enum: ["on", "off"] }),
    /** Emails to this company's contacts: null = as its parent (else the general templates), custom = its own copies (its children follow), general = the general ones */
    emailTemplates: text("email_templates", { enum: ["custom", "general"] }),
    /** The new-ticket acknowledgement email (workflow): null = as its parent (else on), on / off */
    ticketReply: text("ticket_reply", { enum: ["on", "off"] }),
    /** The client portal shows this company (and, inherited, its children) the custom ticket grid instead of the usual Billets page. null = follows the parent, "on" / "off" = decided here */
    customTicketUi: text("custom_ticket_ui", { enum: ["on", "off"] }),
    code: text("code"),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    city: text("city"),
    province: text("province"),
    postalCode: text("postal_code"),
    website: text("website"),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    /**
     * Client portal open for the whole company. Every contact with an email has
     * a client account (made by `provisionPortalUsers`), but nobody of the
     * company can sign in until this is on (CRM › Contacts, `admin.clients`).
     */
    portalEnabled: boolean("portal_enabled").notNull().default(false),
    /** Autotask company id (null: only in the portal) */
    autotaskId: integer("autotask_id"),
    parentId: uuid("parent_id").references((): AnyPgColumn => clients.id, { onDelete: "set null" }),
    /** A child company's default support contract when it is one of its parent's shared contracts (none: its own default applies) */
    supportContractId: uuid("support_contract_id").references((): AnyPgColumn => clientContracts.id, { onDelete: "set null" }),
    invoice: jsonb("invoice").$type<ClientInvoiceSettings>().notNull().default({}),
    /** The matching QuickBooks customer (never two clients on the same one) */
    quickbooksId: text("quickbooks_id"),
    /** The client's classification (client_classes.key): break & fix, MSP, bronze, silver, gold… */
    classKey: text("class_key"),
    /** When the client and its QuickBooks customer were last known to match */
    qbSyncedAt: timestamp("qb_synced_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("clients_autotask_idx").on(t.autotaskId), index("clients_parent_idx").on(t.parentId), uniqueIndex("clients_quickbooks_idx").on(t.quickbooksId)],
);

/** Client classifications (Admin › Classifications): break & fix, MSP, bronze, silver, gold to start; admins add their own. */
export const clientClasses = pgTable("client_classes", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  /** A colour token the screens know: slate, blue, orange, zinc, yellow, green, red, violet */
  color: text("color").notNull().default("slate"),
  position: integer("position").notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
});

/** People at a client (Autotask Contacts). */
export const clientContacts = pgTable(
  "client_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Autotask id, as text (like contact ids elsewhere in the portal) */
    autotaskId: text("autotask_id"),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    mobile: text("mobile"),
    title: text("title"),
    active: boolean("active").notNull().default(true),
    /** The client's main contact (one at most per client) */
    isPrimary: boolean("is_primary").notNull().default(false),
    /** Their client portal account, once access was given */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("client_contacts_autotask_idx").on(t.autotaskId), index("client_contacts_client_idx").on(t.clientId), uniqueIndex("client_contacts_user_idx").on(t.userId), uniqueIndex("client_contacts_primary_idx").on(t.clientId).where(sql`${t.isPrimary}`)],
);

/** A client's contracts (Autotask Contracts). */
export const clientContracts = pgTable(
  "client_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** Autotask id, as text (like contact ids elsewhere in the portal) */
    autotaskId: text("autotask_id"),
    name: text("name").notNull(),
    /** Free text for internal follow-up (never on invoices, emails or the client portal) */
    description: text("description"),
    type: text("type"),
    active: boolean("active").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    /** Work done under this contract is approved automatically when imported */
    autoApprove: boolean("auto_approve").notNull().default(false),
    /**
     * How support under this contract is billed: hourly (rate below, else the usual
     * rate of Admin › Facturation), monthly (a flat monthly rate), per_ticket (a flat
     * rate per ticket) or none (included, never billed). Only hourly bills the hours.
     */
    billingMode: text("billing_mode").notNull().default("hourly"),
    /** Hourly rate in cents; none: the usual hourly rate */
    hourlyRateCents: integer("hourly_rate_cents"),
    monthlyRateCents: integer("monthly_rate_cents"),
    ticketRateCents: integer("ticket_rate_cents"),
    /** The contract type (contract_types.key) it was made from */
    typeKey: text("type_key"),
    /** Banked hours: the block of hours bought (x100) */
    bankedHoursX100: integer("banked_hours_x100"),
    /** Hours bank: what an hour of the bank costs (cents), and what happens to the hours not used in a month: carry (they add to next month) | topup (next month only buys what tops it off) | lose */
    bankRateCents: integer("bank_rate_cents"),
    bankRollover: text("bank_rollover").notNull().default("lose"),
    /** A rebate on everything the contract charges (hourly rate, bank, services): percent × 100, 0–10000 */
    rebateBps: integer("rebate_bps").notNull().default(0),
    /** Fixed price in cents */
    fixedPriceCents: integer("fixed_price_cents"),
    /** The client's default support contract, chosen in the portal (else the source's default) */
    supportDefault: boolean("support_default").notNull().default(false),
    /** YYYY-MM-DD */
    startDate: text("start_date"),
    endDate: text("end_date"),
    /** How a recurring services contract is charged: monthly | yearly */
    billingPeriod: text("billing_period").notNull().default("monthly"),
    /** The day charging was stopped (the contract made inactive after charges had started): its services are charged up to it */
    endedOn: text("ended_on"),
    /** YYYY-MM-DD: already invoiced in the old system up to this day (included): what falls on or before it is never billed here */
    billedThrough: text("billed_through"),
    /** "Facturer d'avance": charges dated up to this day (YYYY-MM-DD) come out before they are due */
    billAheadThrough: text("bill_ahead_through"),
    /** A recurring contract sold as a bundle: one price (per billing period) and a quantity, instead of the services' own prices (none: charged service by service) */
    bundlePriceCents: integer("bundle_price_cents"),
    bundleQuantity: integer("bundle_quantity").notNull().default(1),
    /** A parent company's contract its child companies can use: their work under it is billed to this client, in the child's own section of the invoice */
    sharedWithChildren: boolean("shared_with_children").notNull().default(false),
    /** A child company's own contract that its parent pays: its charges go on the parent's invoice, in the child's section */
    billedToParent: boolean("billed_to_parent").notNull().default(false),
    /** A prepaid hours bank: hours bought once (not by the month), drawn down by the time worked under it; it never makes recurring lines */
    bankPrepaid: boolean("bank_prepaid").notNull().default(false),
    /** A prepaid bank tied to one ticket (portal ticket id) or one new-format project: only offered there (never both) */
    scopeTicketId: bigint("scope_ticket_id", { mode: "number" }),
    scopeProjId: uuid("scope_proj_id").references((): AnyPgColumn => projProjects.id, { onDelete: "set null" }),
    /** The quote that sold this bank (once per quote line) */
    quoteId: uuid("quote_id").references((): AnyPgColumn => quotes.id, { onDelete: "set null" }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("client_contracts_autotask_idx").on(t.autotaskId), index("client_contracts_client_idx").on(t.clientId)],
);

/** Hours put on or taken off an hours bank by hand (+ or −), counted in the month of the day they were made */
export const contractBankAdjustments = pgTable(
  "contract_bank_adjustments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => clientContracts.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD */
    day: text("day").notNull(),
    /** Hours × 100, positive = added to the bank, negative = taken off */
    hoursX100: integer("hours_x100").notNull(),
    note: text("note").notNull().default(""),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("contract_bank_adjustments_contract_idx").on(t.contractId, t.day)],
);

/** What happened on a contract: made, changed, a service added / changed / removed, stopped, started again (also by the vendor sync) */
export const contractEvents = pgTable(
  "contract_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => clientContracts.id, { onDelete: "cascade" }),
    /** created | updated | service_added | service_changed | service_removed | stopped | resumed */
    kind: text("kind").notNull(),
    /** user | itcloud */
    source: text("source").notNull().default("user"),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: created(),
  },
  (t) => [index("contract_events_contract_idx").on(t.contractId, t.createdAt)],
);

/**
 * Recurring services added to a contract: the service as it was when added (name, price, cost), the day it
 * was added, and from them the prorata of the first period and of the rest of the term (shared/prorata.ts).
 */
export const contractServices = pgTable(
  "contract_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => clientContracts.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** recurring (monthly) | recurring_yearly */
    kind: text("kind").notNull(),
    priceCents: integer("price_cents").notNull(),
    costCents: integer("cost_cents").notNull().default(0),
    /** YYYY-MM-DD: when the service starts on the contract */
    addedOn: text("added_on").notNull(),
    /** YYYY-MM-DD: the last day this line is charged (units taken off from the next day); none = runs to the end of the contract */
    endedOn: text("ended_on"),
    /** How many (price is per unit): kept from the vendor for a vendor line */
    quantity: integer("quantity").notNull().default(1),
    /** A rebate on this line's price: percent × 100 */
    rebateBps: integer("rebate_bps").notNull().default(0),
    /** Where the line comes from when a vendor keeps it in step (itcloud), and its id there; none: added by hand */
    source: text("source"),
    externalId: text("external_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("contract_services_contract_idx").on(t.contractId), uniqueIndex("contract_services_external_idx").on(t.source, t.externalId)],
);

/** A client's invoices (Autotask Invoices while linked). Money in cents. */
export const clientInvoices = pgTable(
  "client_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    autotaskId: text("autotask_id"),
    number: text("number").notNull(),
    /** YYYY-MM-DD */
    issuedOn: text("issued_on").notNull(),
    dueOn: text("due_on"),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    taxCents: bigint("tax_cents", { mode: "number" }).notNull().default(0),
    /** Set once paid (YYYY-MM-DD) */
    paidOn: text("paid_on"),
    voided: boolean("voided").notNull().default(false),
    /** The invoice in QuickBooks, once sent; the last send and its error */
    quickbooksId: text("quickbooks_id"),
    quickbooksSyncedAt: timestamp("quickbooks_synced_at", { withTimezone: true }),
    quickbooksError: text("quickbooks_error"),
    /** What was last sent to QuickBooks and the fault it answered (diagnostics, never secrets) */
    quickbooksLastPayload: jsonb("quickbooks_last_payload"),
    /** autotask: copied from Autotask · portal: made here from posted items */
    source: text("source").notNull().default("autotask"),
    /** Shown on the invoice (made in the portal) */
    notes: text("notes"),
    poNumber: text("po_number"),
    /** The QuickBooks item and tax code sent on every line of this invoice (none: the defaults of Admin › Intégrations › QuickBooks) */
    qbItemId: text("qb_item_id"),
    qbTaxCodeId: text("qb_tax_code_id"),
    /** Sent to the client by email (marked by hand until the portal emails invoices) */
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    /** "Pay online" (Stripe) in this invoice's emails: chosen when it was made; null = the client's choice, else the template's */
    payOnline: boolean("pay_online"),
    /** Paid automatically by a contract's saved card: the authorization used, and how the charge went (charged | failed) */
    autopayId: uuid("autopay_id"),
    cardChargeStatus: text("card_charge_status"),
    cardChargeError: text("card_charge_error"),
    /** Client changed: the invoice this one replaces (voided), and the one that replaced this (voided) invoice */
    replacesInvoiceId: uuid("replaces_invoice_id"),
    replacedByInvoiceId: uuid("replaced_by_invoice_id"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("client_invoices_autotask_idx").on(t.autotaskId), uniqueIndex("client_invoices_quickbooks_idx").on(t.quickbooksId), index("client_invoices_client_idx").on(t.clientId, t.issuedOn)],
);

/**
 * Work to bill, waiting for approval and posting (Accounting › Approbation):
 * labour, charges, expenses, recurring contract periods, milestones. Copied
 * from Autotask (not yet posted there) or made in the portal. Posted items
 * become the lines of a new invoice. Money in cents, quantities ×100.
 */
export const billingItems = pgTable(
  "billing_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** labour | charge | expense | contract | milestone */
    kind: text("kind").notNull(),
    /** autotask | portal */
    source: text("source").notNull().default("autotask"),
    /** Id in the source (e.g. "time:123"): copied once */
    sourceId: text("source_id"),
    /** YYYY-MM-DD (work date, purchase date, period start…) */
    date: text("date").notNull(),
    /** End of a contract period (YYYY-MM-DD) */
    dateEnd: text("date_end"),
    description: text("description").notNull().default(""),
    ticketNumber: text("ticket_number"),
    contractName: text("contract_name"),
    /** The contract it was done under (for automatic approval) */
    contractId: uuid("contract_id").references(() => clientContracts.id, { onDelete: "set null" }),
    resourceName: text("resource_name"),
    /** Hours, units… ×100 */
    quantityX100: integer("quantity_x100").notNull().default(100),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull().default(0),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    taxable: boolean("taxable").notNull().default(true),
    /** pending | approved | posted | excluded */
    status: text("status").notNull().default("pending"),
    /** Changed in the portal: a sync does not overwrite it */
    edited: boolean("edited").notNull().default(false),
    /** When a person typed the unit price or the amount of this line (a variable-amount line waits for it) */
    amountSetAt: timestamp("amount_set_at", { withTimezone: true }),
    /** Why it is excluded: "billed" = already billed (e.g. in Autotask) */
    excludedReason: text("excluded_reason"),
    /** The QuickBooks item and tax code of this line (none: those of the invoice, then the defaults) */
    qbItemId: text("qb_item_id"),
    qbTaxCodeId: text("qb_tax_code_id"),
    /** Who is invoiced for it when that is not the client the work is for (the parent company paying for a child): none = the client */
    payerClientId: uuid("payer_client_id").references(() => clients.id, { onDelete: "set null" }),
    invoiceId: uuid("invoice_id").references(() => clientInvoices.id, { onDelete: "set null" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("billing_items_source_idx").on(t.sourceId), index("billing_items_status_idx").on(t.status, t.kind), index("billing_items_client_idx").on(t.clientId)],
);

/** The lines of an invoice made in the portal. Money in cents, quantities ×100. */
export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => clientInvoices.id, { onDelete: "cascade" }),
    billingItemId: uuid("billing_item_id").references(() => billingItems.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    description: text("description").notNull(),
    quantityX100: integer("quantity_x100").notNull(),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    taxable: boolean("taxable").notNull().default(true),
    ledgerAccountId: uuid("ledger_account_id").references(() => ledgerAccounts.id, { onDelete: "set null" }),
    /** Sent to QuickBooks on this line (none: those of the invoice, then the defaults) */
    qbItemId: text("qb_item_id"),
    qbTaxCodeId: text("qb_tax_code_id"),
    /** On an invoice with a parent company and its children: the company the line is for (the invoice's own client, or a child) */
    sectionClientId: uuid("section_client_id").references(() => clients.id, { onDelete: "set null" }),
    sectionName: text("section_name"),
    /** A second line under the section's heading (a project section: the quote it came from, else its short description) */
    sectionNote: text("section_note"),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId, t.position)],
);

/** A payment received on an invoice (several make a partial payment). Money in cents. */
export const invoicePayments = pgTable(
  "invoice_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => clientInvoices.id, { onDelete: "cascade" }),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** YYYY-MM-DD */
    paidOn: text("paid_on").notNull(),
    /** cheque | transfer | card | cash | stripe | other */
    method: text("method").notNull().default("other"),
    reference: text("reference"),
    note: text("note"),
    /** Where it was recorded: portal | quickbooks | stripe */
    source: text("source").notNull().default("portal"),
    /** Id in the source (QuickBooks: payment id + invoice id) */
    externalId: text("external_id"),
    /** An online payment sent to QuickBooks (its Payment id), or why it could not be */
    quickbooksId: text("quickbooks_id"),
    quickbooksError: text("quickbooks_error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("invoice_payments_invoice_idx").on(t.invoiceId), uniqueIndex("invoice_payments_external_idx").on(t.externalId)],
);

/**
 * A credit note (note de crédit) on an invoice: lines credited (taken from the invoice, or a free amount), its taxes,
 * the part put on the invoice's balance (an `invoice_payments` row, method "credit"), and its CreditMemo in QuickBooks
 * (applied to the invoice there by a zero payment). Numbers come from the invoices' sequence (QuickBooks shares it).
 */
export const creditNotes = pgTable(
  "credit_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: text("number").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    invoiceId: uuid("invoice_id").references(() => clientInvoices.id, { onDelete: "set null" }),
    /** YYYY-MM-DD */
    issuedOn: text("issued_on").notNull(),
    reason: text("reason"),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull(),
    gstCents: bigint("gst_cents", { mode: "number" }).notNull().default(0),
    qstCents: bigint("qst_cents", { mode: "number" }).notNull().default(0),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    /** What was taken off the invoice's balance (the rest stays a credit of the client) */
    appliedCents: bigint("applied_cents", { mode: "number" }).notNull().default(0),
    paymentId: uuid("payment_id"),
    quickbooksId: text("quickbooks_id"),
    /** The zero payment that applies it to the invoice in QuickBooks */
    quickbooksApplyId: text("quickbooks_apply_id"),
    quickbooksError: text("quickbooks_error"),
    quickbooksSyncedAt: timestamp("quickbooks_synced_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("credit_notes_number_unique").on(t.number), index("credit_notes_client_idx").on(t.clientId), index("credit_notes_invoice_idx").on(t.invoiceId)],
);

export const creditNoteLines = pgTable(
  "credit_note_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creditNoteId: uuid("credit_note_id")
      .notNull()
      .references(() => creditNotes.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    description: text("description").notNull(),
    quantityX100: integer("quantity_x100").notNull().default(100),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    taxable: boolean("taxable").notNull().default(true),
    qbItemId: text("qb_item_id"),
    qbTaxCodeId: text("qb_tax_code_id"),
  },
  (t) => [index("credit_note_lines_note_idx").on(t.creditNoteId, t.position)],
);

/** The chart of accounts (plan comptable), for invoices and the QuickBooks sync. */
export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: text("number").notNull(),
    name: text("name").notNull(),
    /** asset | liability | equity | revenue | expense */
    type: text("type").notNull(),
    active: boolean("active").notNull().default(true),
    /** The matching QuickBooks account, once linked */
    quickbooksId: text("quickbooks_id"),
    qbSyncedAt: timestamp("qb_synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("ledger_accounts_number_idx").on(t.number)],
);

/** QuickBooks products, services and categories (copied from QuickBooks, to match SKUs and invoice lines). */
export const quickbooksItems = pgTable(
  "quickbooks_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quickbooksId: text("quickbooks_id").notNull(),
    name: text("name").notNull(),
    sku: text("sku"),
    /** Service | Inventory | NonInventory | Category | Group */
    type: text("type").notNull(),
    /** Its category (QuickBooks id) */
    parentId: text("parent_id"),
    incomeAccountId: text("income_account_id"),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }),
    active: boolean("active").notNull().default(true),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("quickbooks_items_qb_idx").on(t.quickbooksId), index("quickbooks_items_sku_idx").on(t.sku)],
);

/** Where a sync stands (e.g. "autotask.crm"): last run, result, counts. */
export const syncState = pgTable("sync_state", {
  key: text("key").primaryKey(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  updatedAt: updated(),
});

/** Predefined (is_system) and custom roles; permissions are keys from shared/permissions.ts. */
export const roles = pgTable(
  "roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug"),
    audience: text("audience", { enum: ["staff", "client"] }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    permissions: jsonb("permissions").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    isSystem: boolean("is_system").notNull().default(false),
    locked: boolean("locked").notNull().default(false),
    /**
     * Client roles belong to one client: every client has its own copy of the
     * built-in ones (same `slug`) and its own custom ones, edited apart. Null:
     * a technician role.
     */
    clientId: uuid("client_id").references((): AnyPgColumn => clients.id, { onDelete: "cascade" }),
    /** Built-in roles: the default rights already given (new defaults are added once, removals kept) */
    defaultsApplied: jsonb("defaults_applied").$type<string[]>(),
    createdAt: created(),
    updatedAt: updated(),
  },
  // a slug is unique among the technician roles, and within one client for the client roles
  (t) => [uniqueIndex("roles_slug_unique").on(sql`coalesce(${t.clientId}::text, '')`, t.slug), index("roles_client_idx").on(t.clientId)],
);

/** Technicians (kind=staff) and client users (kind=client, with client_id). */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["staff", "client"] }).notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "cascade" }),
    roleId: uuid("role_id").references(() => roles.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    title: text("title"),
    phone: text("phone"),
    /** Mobile number (SMS alerts, later) */
    mobile: text("mobile"),
    /** Microsoft 365 mailbox for calendar sync, when different from the email (set by an admin only) */
    o365Email: text("o365_email"),
    locale: text("locale", { enum: ["fr", "en"] }).notNull().default("fr"),
    /** Receives email copies of board messages */
    notifyEmail: boolean("notify_email").notNull().default(true),
    passwordHash: text("password_hash").notNull(),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** TOTP secret, AES-256-GCM sealed with APP_SECRET */
    mfaSecret: text("mfa_secret"),
    mfaEnabled: boolean("mfa_enabled").notNull().default(false),
    mfaLastStep: bigint("mfa_last_step", { mode: "number" }),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** The matching QuickBooks employee (timesheets, expenses) */
    quickbooksEmployeeId: text("quickbooks_employee_id"),
    /** Must submit a weekly timesheet for approval (set by an admin) */
    timesheetRequired: boolean("timesheet_required").notNull().default(true),
    /** Staff only: the matching Autotask resource (actions are made on their behalf) */
    autotaskResourceId: integer("autotask_resource_id"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(sql`lower(${t.email})`),
    index("users_client_idx").on(t.clientId),
    uniqueIndex("users_autotask_resource_unique").on(t.autotaskResourceId),
  ],
);

/** Rights granted or denied directly to a user, on top of the role. */
export const userPermissions = pgTable(
  "user_permissions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    effect: text("effect", { enum: ["allow", "deny"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.permission] })],
);

/** Server-side sessions. id = SHA-256 of the cookie token (token never stored). */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mfaVerified: boolean("mfa_verified").notNull().default(false),
    /** A client user who entered another company they have a grant on: the session works as that company (see client_user_grants) */
    activeClientId: uuid("active_client_id").references(() => clients.id, { onDelete: "set null" }),
    /** Staff "view as client": this session shows the portal as that client (read only) */
    viewAsClientId: uuid("view_as_client_id").references(() => clients.id, { onDelete: "set null" }),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: created(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export type DashboardWidget = { id: string; type: string; size: "sm" | "md" | "lg" };

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  dashboard: jsonb("dashboard").$type<DashboardWidget[] | null>(),
  theme: text("theme", { enum: ["dark", "light", "system"] }),
  /** Dashboard opened first; null = the built-in "Akab" dashboard. */
  defaultDashboardId: uuid("default_dashboard_id").references((): AnyPgColumn => dashboards.id, { onDelete: "set null" }),
  /** The Outlook module, turned on by the technician in their profile (off by default) */
  outlook: boolean("outlook").notNull().default(false),
  /** Email signature (sanitized HTML), added to the emails they write in the Outlook module */
  emailSignature: text("email_signature"),
  /** Hours worked go to the hours bank by default (each entry can still say otherwise) */
  bankHoursDefault: boolean("bank_hours_default").notNull().default(false),
  /** The way the tickets list is shown by default: standard | kanban | compact (null: standard) */
  ticketLayout: text("ticket_layout"),
  /** The sort each list opens on, per view ({ "tickets": "due", "projects.list": "name" }): the technician picks it, the default is the checkpoint */
  sortDefaults: jsonb("sort_defaults").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  /** The channels ticked by default when notifying a technician from a ticket (the bell is always on) */
  /** The lock screen of the phone shows the detail of a notification (number, title, text); off = only its kind */
  pushDetails: boolean("push_details").notNull().default(false),
  /** Sidebar entries the person starred (module keys, in the order added): shown at the top of the sidebar */
  /** The newest "What's new" revision the person has read (shared/whatsnew.ts); it opens by itself at sign-in until they have */
  whatsNewSeen: text("whats_new_seen"),
  navFavorites: jsonb("nav_favorites").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** "Mes apps" of the new look's launcher: module keys, in order (apart from the sidebar favourites) */
  launcherPins: jsonb("launcher_pins").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** The look opened by default on this account (a computer's own choice wins): null = classic */
  look: text("look", { enum: ["classic", "launcher"] }),
  notifyDefaults: jsonb("notify_defaults").$type<{ email: boolean; sms: boolean; teams: boolean }>().notNull().default({ email: true, sms: false, teams: false }),
  updatedAt: updated(),
});

/** Message board posts from AKAB to clients. */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    audience: text("audience", { enum: ["all", "selected"] }).notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    emailCopy: boolean("email_copy").notNull().default(false),
    emailSent: integer("email_sent").notNull().default(0),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("messages_created_idx").on(t.createdAt)],
);

export const messageTargets = pgTable(
  "message_targets",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.clientId] })],
);

export const messageReads = pgTable(
  "message_reads",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);

/**
 * Extra dashboards (the personal one stays in user_preferences.dashboard).
 * visibility: private = owner only Â· team = every technician with
 * dashboard.view Â· admins = administrators only. Built-in ones have a slug.
 */
export const dashboards = pgTable(
  "dashboards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug"),
    name: text("name").notNull(),
    visibility: text("visibility", { enum: ["private", "team", "admins"] }).notNull(),
    /** "edit": the technicians who see it may personalize their own layout (the default stays) */
    teamAccess: text("team_access", { enum: ["view", "edit"] }).notNull().default("view"),
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
    layout: jsonb("layout").$type<DashboardWidget[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("dashboards_slug_unique").on(t.slug), index("dashboards_owner_idx").on(t.ownerId)],
);

/**
 * Email templates edited in admin settings (only the edited ones; defaults
 * live in server/lib/emailTemplates.ts).
 */
/** A company's own copy of an email template (used when its templates are « custom », and by its children that follow it) */
export const clientEmailTemplates = pgTable(
  "client_email_templates",
  {
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    locale: text("locale", { enum: ["fr", "en"] }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    action: text("action").notNull().default(""),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.key, t.locale] })],
);

export const emailTemplates = pgTable(
  "email_templates",
  {
    key: text("key").notNull(),
    locale: text("locale", { enum: ["fr", "en"] }).notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    action: text("action").notNull().default(""),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.key, t.locale] })],
);

/**
 * Portal-only data about an Autotask ticket (fields Autotask does not have),
 * keyed by the Autotask ticket id. E.g. the planned start date.
 */
/**
 * The portal's own tickets (once switched from Autotask: Admin › Intégrations).
 * Tickets copied from Autotask keep their id and number; new ones follow.
 * Company and contact are the CRM ids (Autotask ids as text for contacts),
 * with their names as they were; people are portal users, or "at-<resource>"
 * for Autotask resources never linked to an account.
 */
export const tickets = pgTable(
  "tickets",
  {
    id: bigint("id", { mode: "number" }).primaryKey(),
    number: text("number").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    companyId: bigint("company_id", { mode: "number" }).notNull(),
    companyName: text("company_name").notNull().default(""),
    contactId: text("contact_id"),
    contactName: text("contact_name").notNull().default(""),
    status: text("status").notNull(),
    priority: text("priority").notNull(),
    queue: text("queue").notNull().default(""),
    source: text("source").notNull().default("portal"),
    assigneeId: text("assignee_id"),
    assigneeName: text("assignee_name"),
    secondary: jsonb("secondary").$type<{ id: string; name: string }[]>().notNull().default(sql`'[]'::jsonb`),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    assetId: text("asset_id"),
    contractId: text("contract_id"),
    createdAt: created(),
    updatedAt: updated(),
    /** When it got a "complete" status (null while open) */
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** The ticket this one was merged into (its status is then "merged", a closed one) */
    mergedIntoId: bigint("merged_into_id", { mode: "number" }),
    /** Self-managed clients: null = the client's delegates have it (hidden from our team); set = AKAB took it (help asked, or made by us) and sees it. Sending it back sets it to null again. */
    akabTakenAt: timestamp("akab_taken_at", { withTimezone: true }),
    /** Custom ticket grid: the client escalated this ticket to AKAB (set by them, never cleared by them) */
    escalatedToAkabAt: timestamp("escalated_to_akab_at", { withTimezone: true }),
    /** The delegate who asked for AKAB's help */
    helpRequestedBy: uuid("help_requested_by"),
    /** Self-managed clients: the delegated technician (a client user) who has the ticket — shown as its main technician, AKAB's people are secondary */
    delegateUserId: uuid("delegate_user_id"),
    /** Self-managed clients: our staff hid this ticket from the client's delegates (an internal matter) — they neither see nor reach it */
    hiddenFromDelegates: boolean("hidden_from_delegates").notNull().default(false),
    /** When it was last written from Autotask (null: made in the portal). Edited in the portal since: an import keeps the portal's version. */
    autotaskSyncedAt: timestamp("autotask_synced_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("tickets_number_idx").on(t.number), index("tickets_company_idx").on(t.companyId), index("tickets_completed_idx").on(t.completedAt), index("tickets_created_idx").on(t.createdAt)],
);

/**
 * Tickets deleted in the portal: an import from Autotask never brings them
 * back (unless a ticket is imported by its number on purpose).
 */
export const deletedTickets = pgTable("deleted_tickets", {
  ticketId: bigint("ticket_id", { mode: "number" }).primaryKey(),
  number: text("number").notNull(),
  title: text("title").notNull().default(""),
  deletedBy: uuid("deleted_by").references(() => users.id, { onDelete: "set null" }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Replies and internal notes of a portal ticket */
export const ticketNotes = pgTable(
  "ticket_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: bigint("ticket_id", { mode: "number" })
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    /** Where it came from ("n123": an Autotask note) */
    externalId: text("external_id"),
    author: text("author").notNull().default(""),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    /** The same note written with formatting (bold, lists, colors…), sanitized; `text` stays its plain version (emails, search, AI) */
    html: text("html"),
    internal: boolean("internal").notNull().default(false),
    /** Written by a client's delegated technician: a note (internal, seen by delegates and by us) or a reply (public) */
    byDelegate: boolean("by_delegate").notNull().default(false),
    /** A delegated technician's note: the time he says he worked (minutes), only noted, never billed nor drawn from a bank */
    workedMinutes: integer("worked_minutes"),
    /** Written by the system (an Autotask workflow rule…), not by a person */
    system: boolean("system").notNull().default(false),
    /** The number of the ticket it was written on before that ticket was merged into this one */
    mergedFrom: text("merged_from"),
    createdAt: created(),
  },
  (t) => [index("ticket_notes_ticket_idx").on(t.ticketId, t.createdAt), uniqueIndex("ticket_notes_external_idx").on(t.externalId)],
);

/** Work done on a portal ticket (minutes; the billing uses what is not billed yet) */
export const ticketTimeEntries = pgTable(
  "ticket_time_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: bigint("ticket_id", { mode: "number" })
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    /** "time:123": an Autotask time entry (same id as its work to bill) */
    externalId: text("external_id"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    author: text("author").notNull().default(""),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    minutes: integer("minutes").notNull(),
    offsetMinutes: integer("offset_minutes").notNull().default(0),
    /** Minutes billed when they are not "worked minus the offset" (more can be billed than was worked) */
    billedMinutes: integer("billed_minutes"),
    /** Time on an hours bank that went past what was left: the minutes over, what became of them (bill | extra | free | debt) and the rate billed for bill / extra */
    bankOverMinutes: integer("bank_over_minutes").notNull().default(0),
    bankOverMode: text("bank_over_mode"),
    bankOverRateCents: integer("bank_over_rate_cents"),
    summary: text("summary").notNull().default(""),
    internalText: text("internal_text").notNull().default(""),
    billable: boolean("billable").notNull().default(true),
    workType: text("work_type"),
    contractId: text("contract_id"),
    /** The number of the ticket it was entered on before that ticket was merged into this one */
    mergedFrom: text("merged_from"),
    /** Already billed (posted in Autotask before the switch): never billed again */
    billed: boolean("billed").notNull().default(false),
    createdAt: created(),
  },
  (t) => [index("ticket_time_ticket_idx").on(t.ticketId), index("ticket_time_started_idx").on(t.startedAt), uniqueIndex("ticket_time_external_idx").on(t.externalId)],
);

/** Charges on a portal ticket (material, services…) */
export const ticketCharges = pgTable(
  "ticket_charges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The ticket it is on; none when it was moved onto a project (`projectId`) */
    ticketId: bigint("ticket_id", { mode: "number" }).references(() => tickets.id, { onDelete: "cascade" }),
    /** A charge moved onto a project (until it is approved, it can go to another ticket or project) */
    projectId: uuid("project_id").references((): AnyPgColumn => projects.id, { onDelete: "cascade" }),
    /** A charge put on a new-format project (proj_projects): a charge is on exactly one of ticket / archive project / proj */
    projId: uuid("proj_id").references((): AnyPgColumn => projProjects.id, { onDelete: "cascade" }),
    /** "charge:45": an Autotask charge */
    externalId: text("external_id"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    quantityX100: integer("quantity_x100").notNull().default(100),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }),
    /** A rebate on the price (the regular price stays in unit_price_cents): percent × 100 */
    rebateBps: integer("rebate_bps").notNull().default(0),
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }),
    billable: boolean("billable").notNull().default(true),
    type: text("type"),
    status: text("status"),
    materialCode: text("material_code"),
    productId: text("product_id"),
    contractId: text("contract_id"),
    date: text("date"),
    author: text("author"),
    billed: boolean("billed").notNull().default(false),
    /** Where the goods stand: ordered | received (at the office); none = not ordered yet */
    supply: text("supply"),
    /** The line of an equipment order (orders) this charge was made from: one charge per line, never doubled */
    orderLineId: uuid("order_line_id"),
    createdAt: created(),
  },
  (t) => [index("ticket_charges_ticket_idx").on(t.ticketId), index("ticket_charges_proj_idx").on(t.projId), uniqueIndex("ticket_charges_external_idx").on(t.externalId), uniqueIndex("ticket_charges_order_line_idx").on(t.orderLineId)],
);

/** Files of a portal ticket (base64, 5 MB each at most) */
export const ticketAttachments = pgTable(
  "ticket_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: bigint("ticket_id", { mode: "number" })
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    externalId: text("external_id"),
    name: text("name").notNull(),
    contentType: text("content_type").notNull().default("application/octet-stream"),
    size: integer("size").notNull().default(0),
    /** The file (null: Autotask could not give it when the tickets were copied) */
    data: text("data"),
    internal: boolean("internal").notNull().default(false),
    author: text("author").notNull().default(""),
    /** upload (added by a technician) | email_in (came with an email from the client) | email_out (sent with our reply) | portal (added by the client in the portal) */
    source: text("source").notNull().default("upload"),
    createdAt: created(),
  },
  (t) => [index("ticket_attachments_ticket_idx").on(t.ticketId), uniqueIndex("ticket_attachments_external_idx").on(t.externalId)],
);

export const ticketMeta = pgTable("ticket_meta", {
  ticketId: bigint("ticket_id", { mode: "number" }).primaryKey(),
  startDate: text("start_date"),
  /** HH:MM (Québec) on the start date, optional */
  startTime: text("start_time"),
  /** Restriction: no work on the ticket before its start date (off by default) */
  startLocked: boolean("start_locked").notNull().default(false),
  /** The goal date between the start and the final due date (YYYY-MM-DD): where the work should be done by; none = no milestone */
  milestoneDate: text("milestone_date"),
  /** HH:MM of the checkpoint (the goal date has a time too) */
  milestoneTime: text("milestone_time"),
  /** The project (Projets) this ticket's time counts in (support tickets of a project); none = on its own */
  projectId: uuid("project_id"),
  /** Labels added to the ticket to find it back (searched with the ticket) */
  tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** The portal's own queue (ticket_queues.key); none: worked out from the source, else the default queue */
  queue: text("queue"),
  /** A device of the portal's own (local_assets.id) linked to the ticket when the RMM / Autotask has none */
  localAsset: uuid("local_asset"),
  /** Where the ticket came from (ticket_sources.key); none: worked out from the source's own label, else phone */
  source: text("source"),
  /** The contract the ticket's work is billed on (client_contracts.id); none: the client's default support contract */
  contractId: uuid("contract_id"),
  /** Estimated time to resolve, in minutes (none: not estimated); set by a technician or by the AI */
  estimateMinutes: integer("estimate_minutes"),
  /** tech | ai */
  estimateSource: text("estimate_source"),
  /** Short term (the default) or long term: only the colour of the ticket's number changes */
  term: text("term", { enum: ["short", "long"] }).notNull().default("short"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updated(),
});

/**
 * The portal's own ticket queues (Admin › Files d'attente): not tied to Autotask. A ticket is in the one
 * stored on it (ticket_meta.queue), else the one its source suggests (an alert, a project), else the default.
 */
/**
 * Devices made in the portal for a client the RMM does not know (RMM / Autotask
 * devices stay the reference where they exist). Listed with the synced ones; id
 * on a ticket is "local:<id>".
 */
export const localAssets = pgTable("local_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: integer("company_id").notNull(),
  name: text("name").notNull(),
  type: text("type"),
  serial: text("serial"),
  hostname: text("hostname"),
  ip: text("ip"),
  os: text("os"),
  contactId: text("contact_id"),
  contactName: text("contact_name"),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});

/**
 * Emails read from the support mailbox (Admin › Courriel entrant): each one is
 * claimed here before anything is done with it, so it never makes two tickets.
 * status: ticket (a ticket was opened), reply (added to the ticket named in its
 * subject), pending (nobody to match: a technician decides), ignored, skipped
 * (an automatic or looping message), error.
 */
export const mailIntake = pgTable(
  "mail_intake",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Graph message id */
    messageId: text("message_id").notNull(),
    mailbox: text("mailbox").notNull(),
    fromAddress: text("from_address"),
    fromName: text("from_name"),
    subject: text("subject"),
    body: text("body"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    status: text("status").notNull().default("processing"),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    companyId: integer("company_id"),
    contactId: text("contact_id"),
    note: text("note"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("mail_intake_message_idx").on(t.messageId), index("mail_intake_status_idx").on(t.status)],
);

/**
 * Where a ticket comes from (Admin › Sources): phone, text, email, in person to
 * start. A ticket made from an email is "email", from a text "sms", by phone or
 * by hand "phone".
 */
export const ticketSources = pgTable("ticket_sources", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
});

/**
 * How the source's ticket statuses (Autotask's list) are shown and offered
 * (Admin › Statuts): a label, a kind (colours, tiles, open / closed), an order,
 * and whether the status can still be picked. Statuses without a row keep the
 * source's own label and kind.
 */
export const ticketStatuses = pgTable("ticket_statuses", {
  /** The status value in the source */
  value: text("value").primaryKey(),
  label: text("label"),
  kind: text("kind"),
  position: integer("position").notNull().default(0),
  /** Not offered when changing a ticket's status (tickets already in it keep it) */
  hidden: boolean("hidden").notNull().default(false),
  updatedAt: updated(),
});

/**
 * The order the AI planned for a technician's tickets, kept when they apply the plan
 * (Tickets › sort "Planifié par l'IA"). Applying a new plan replaces it.
 */
export const ticketAiPlan = pgTable(
  "ticket_ai_plan",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    /** 0 = first */
    position: integer("position").notNull(),
    plannedAt: timestamp("planned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.ticketId] })],
);

export const ticketQueues = pgTable("ticket_queues", {
  /** Stable id (a slug); the name can change */
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  /** Monitoring alerts: kept out of the gauges, the client portal and the automatic replies */
  alerts: boolean("alerts").notNull().default(false),
  /** Where a ticket goes when nothing says otherwise (one queue) */
  isDefault: boolean("is_default").notNull().default(false),
  position: integer("position").notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
});

/**
 * Ticket timers (like Autotask's). Kept on the server so they survive a
 * refresh; a running timer whose page stops answering (tab closed) becomes
 * "pending": a time entry the technician validates before it goes to Autotask.
 */
export const ticketTimers = pgTable(
  "ticket_timers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    ticketNumber: text("ticket_number").notNull(),
    ticketTitle: text("ticket_title").notNull(),
    state: text("state", { enum: ["running", "paused", "pending"] }).notNull(),
    /** Time counted before the current running stretch */
    accumulatedMs: bigint("accumulated_ms", { mode: "number" }).notNull().default(0),
    runningSince: timestamp("running_since", { withTimezone: true }),
    /** Last sign of life from a page showing this running timer */
    lastBeatAt: timestamp("last_beat_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("ticket_timers_user_ticket_unique").on(t.userId, t.ticketId), index("ticket_timers_state_idx").on(t.state)],
);

/** AI results kept in the portal for a ticket (summary, next stepsâ€¦), visible to the team. */
export const ticketAiNotes = pgTable(
  "ticket_ai_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    kind: text("kind", { enum: ["analysis"] }).notNull(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("ticket_ai_notes_ticket_idx").on(t.ticketId)],
);

/** A technician's saved ticket filters (the list's query string). */
export const ticketFilters = pgTable(
  "ticket_filters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    query: text("query").notNull(),
    /** Shown as a button (a tile with its count) above the list */
    pinned: boolean("pinned").notNull().default(false),
    createdAt: created(),
  },
  (t) => [index("ticket_filters_user_idx").on(t.userId)],
);

/** One-time links to choose a password (forgotten password, welcome). Only the SHA-256 is stored. */
export const passwordTokens = pgTable(
  "password_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    purpose: text("purpose", { enum: ["reset", "welcome"] }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("password_tokens_hash_unique").on(t.tokenHash), index("password_tokens_user_idx").on(t.userId)],
);

/**
 * Settings of external services, one row per provider ("autotask", "smtp").
 * `config` holds non-secret settings; `secret` is a JSON blob sealed with APP_SECRET.
 */
export const integrations = pgTable("integrations", {
  provider: text("provider").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  secret: text("secret"),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updated(),
});

/**
 * A person's own layout of a shared dashboard (when they may personalize it).
 * Without a row, they see the dashboard's default layout.
 */
export const dashboardUserLayouts = pgTable(
  "dashboard_user_layouts",
  {
    dashboardId: uuid("dashboard_id")
      .notNull()
      .references(() => dashboards.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    layout: jsonb("layout").$type<DashboardWidget[]>().notNull(),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.dashboardId, t.userId] })],
);

/** Access given to specific staff members on a dashboard, on top of its visibility. */
export const dashboardMembers = pgTable(
  "dashboard_members",
  {
    dashboardId: uuid("dashboard_id")
      .notNull()
      .references(() => dashboards.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    access: text("access", { enum: ["view", "edit"] }).notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.dashboardId, t.userId] }), index("dashboard_members_user_idx").on(t.userId)],
);

/**
 * Per-user notifications (bell). Text is rendered client-side from `type` +
 * `data` so it follows the reader's language; `link` is an in-app path.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    link: text("link"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

/** Who changed what in admin settings. */
export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  target: text("target"),
  details: jsonb("details"),
  createdAt: created(),
});

/**
 * Local copy of the Autotask tickets (open + recently completed), as shown in
 * the portal. Kept in sync in the background (only what changed), so lists and
 * searches never wait for Autotask nor use its hourly quota.
 */
export const autotaskTickets = pgTable(
  "autotask_tickets",
  {
    id: bigint("id", { mode: "number" }).primaryKey(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    lastActivity: timestamp("last_activity", { withTimezone: true }).notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("autotask_tickets_activity_idx").on(t.lastActivity)],
);

// â”€â”€ Store inventory (products sold by AKAB, kept in the portal) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
/** A product for sale. Money in cents. Optionally linked to an Autotask product. */
export const storeProducts = pgTable(
  "store_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Short product number (1001…), from a sequence: typed or scanned as P1042 */
    number: integer("number").notNull().default(sql`nextval('store_product_number_seq')`),
    sku: text("sku"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    manufacturer: text("manufacturer"),
    category: text("category"),
    priceCents: integer("price_cents").notNull().default(0),
    costCents: integer("cost_cents").notNull().default(0),
    /** Reorder point: total stock at or under it shows as low */
    minQuantity: integer("min_quantity").notNull().default(0),
    /** Autotask product and material code used when it is charged on a ticket */
    autotaskProductId: bigint("autotask_product_id", { mode: "number" }),
    autotaskProductName: text("autotask_product_name"),
    materialCodeId: text("material_code_id"),
    /** The QuickBooks item with the same SKU */
    quickbooksItemId: text("quickbooks_item_id"),
    /** Counted by serial number: each unit is a store_serials row */
    serialized: boolean("serialized").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("store_products_sku_unique").on(t.sku), uniqueIndex("store_products_number_unique").on(t.number), index("store_products_name_idx").on(t.name)],
);

/** Photos of a product (JPEG / PNG / WebP as base64). The first by position is the main picture. */
export const storeProductPhotos = pgTable(
  "store_product_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    data: text("data").notNull(),
    width: integer("width").notNull().default(0),
    height: integer("height").notNull().default(0),
    position: integer("position").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("store_product_photos_product_idx").on(t.productId, t.position)],
);

/** Where stock is kept (warehouse, a technician's truckâ€¦). */
export const storeLocations = pgTable(
  "store_locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: created(),
  },
  (t) => [uniqueIndex("store_locations_name_unique").on(t.name)],
);

/** Quantity on hand of a product at a location. */
export const storeStock = pgTable(
  "store_stock",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => storeLocations.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull().default(0),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.locationId] })],
);

/** Every stock change: received, adjusted (count), used on a ticket. */
export const storeMovements = pgTable(
  "store_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => storeLocations.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    kind: text("kind", { enum: ["receive", "adjust", "ticket"] }).notNull(),
    note: text("note").notNull().default(""),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    /** The purchase it came from (received stock) */
    receiptId: uuid("receipt_id").references((): AnyPgColumn => storeReceipts.id, { onDelete: "set null" }),
    /** Serial numbers moved (serialized products) */
    serials: jsonb("serials").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("store_movements_product_idx").on(t.productId, t.createdAt)],
);

/** A purchase received in stock: where it was bought, at what cost. */
export const storeReceipts = pgTable(
  "store_receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    locationId: uuid("location_id")
      .notNull()
      .references(() => storeLocations.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    unitCostCents: integer("unit_cost_cents").notNull().default(0),
    supplier: text("supplier"),
    /** Supplier invoice or purchase order number */
    reference: text("reference"),
    purchasedAt: text("purchased_at"),
    note: text("note").notNull().default(""),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("store_receipts_product_idx").on(t.productId, t.createdAt), index("store_receipts_supplier_idx").on(t.supplier)],
);

/** One unit of a serialized product: where it is, or which ticket it went to. */
export const storeSerials = pgTable(
  "store_serials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    serial: text("serial").notNull(),
    locationId: uuid("location_id")
      .notNull()
      .references(() => storeLocations.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["in_stock", "used", "removed"] }).notNull().default("in_stock"),
    receiptId: uuid("receipt_id").references(() => storeReceipts.id, { onDelete: "set null" }),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    note: text("note").notNull().default(""),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("store_serials_product_serial_unique").on(t.productId, t.serial), index("store_serials_stock_idx").on(t.productId, t.locationId, t.status)],
);

/**
 * Who wrote what in Autotask from the portal (notes, time entries): the
 * activity shows the technician even when Autotask records the portal's API
 * user as the author (impersonation refused).
 */
export const autotaskAuthors = pgTable(
  "autotask_authors",
  {
    entity: text("entity", { enum: ["note", "time"] }).notNull(),
    autotaskId: bigint("autotask_id", { mode: "number" }).notNull(),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.entity, t.autotaskId] }), index("autotask_authors_ticket_idx").on(t.ticketId)],
);

// â”€â”€ Planning: tickets pinned to a technician, time reserved on their calendar â”€â”€
/** A priority: a ticket an admin gives a technician for a day or a week, with a direction. */
export const ticketPins = pgTable(
  "ticket_pins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    ticketNumber: text("ticket_number").notNull(),
    ticketTitle: text("ticket_title").notNull(),
    technicianId: uuid("technician_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Direction for the technician (what to do, how, by when) */
    note: text("note").notNull().default(""),
    /** Daily or weekly priority, for that day / the week starting that Monday (YYYY-MM-DD) */
    horizon: text("horizon", { enum: ["day", "week"] }).notNull().default("week"),
    forDate: text("for_date").notNull(),
    /** Marked done by the technician */
    doneAt: timestamp("done_at", { withTimezone: true }),
    /** All-day event in the technician's Microsoft 365 calendar (priority of the day) */
    o365EventId: text("o365_event_id"),
    /** Order in the technician's list (1 = first) */
    rank: integer("rank").notNull().default(0),
    pinnedBy: uuid("pinned_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("ticket_pins_ticket_tech_unique").on(t.ticketId, t.technicianId), index("ticket_pins_tech_idx").on(t.technicianId)],
);

/**
 * A ticket a technician put on their own day (Ma journée), optionally with a time to do it before.
 * It changes nothing on the ticket (due date, checkpoint) and is only for that day: the next day it is gone.
 */
export const ticketDayAdds = pgTable(
  "ticket_day_adds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** A ticket or (the other one) a Pipeline task is put on the day */
    ticketId: bigint("ticket_id", { mode: "number" }),
    taskId: uuid("task_id").references(() => pipelineTasks.id, { onDelete: "cascade" }),
    /** Or a task of a project */
    projectTaskId: uuid("project_task_id").references(() => projectTasks.id, { onDelete: "cascade" }),
    /** Or a whole phase (milestone) of a project, or a whole project: one item of the day, opened as the folder */
    milestoneId: uuid("milestone_id").references(() => projectMilestones.id, { onDelete: "cascade" }),
    /** A project (archive `projects` or new format `proj_projects`: no foreign key, the day's list ignores one that is gone) */
    projectId: uuid("project_id"),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Who put it there (an administrator can do it for someone else) */
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    /** The day (YYYY-MM-DD, Québec) */
    forDate: text("for_date").notNull(),
    /** Do it before this time (HH:MM), none = any time that day */
    dueTime: text("due_time"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("ticket_day_adds_unique").on(t.ticketId, t.userId, t.forDate), uniqueIndex("ticket_day_adds_task_unique").on(t.taskId, t.userId, t.forDate), uniqueIndex("ticket_day_adds_ptask_unique").on(t.projectTaskId, t.userId, t.forDate), uniqueIndex("ticket_day_adds_milestone_unique").on(t.milestoneId, t.userId, t.forDate), uniqueIndex("ticket_day_adds_project_unique").on(t.projectId, t.userId, t.forDate), index("ticket_day_adds_user_idx").on(t.userId, t.forDate)],
);

/** The calls of the portal's softphone, one row per call, kept for the person who made or received it (and phone managers). */
export const phoneCalls = pgTable(
  "phone_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    /** The other party's number or extension, as the PBX gave it */
    number: text("number").notNull(),
    /** Name on the line or the contact / client found by the number */
    name: text("name").notNull().default(""),
    clientName: text("client_name"),
    companyId: bigint("company_id", { mode: "number" }),
    /** answered | missed | declined | busy | no_answer | failed | canceled | unknown */
    outcome: text("outcome").notNull().default("answered"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationSec: integer("duration_sec").notNull().default(0),
    /** The ticket made from this call, when there is one */
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    createdAt: created(),
  },
  (t) => [index("phone_calls_user_idx").on(t.userId, t.startedAt)],
);

/** Time reserved by an admin on a technician's calendar (for a pinned ticket, or a reserved slot). */
export const calendarBlocks = pgTable(
  "calendar_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    technicianId: uuid("technician_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    title: text("title").notNull(),
    note: text("note").notNull().default(""),
    /** work: on a ticket (remote / workshop); onsite: service call at the client; slot: reserved time */
    kind: text("kind", { enum: ["work", "onsite", "slot"] }).notNull().default("work"),
    /** Client, for on-site service calls */
    companyName: text("company_name"),
    /** Alert this many minutes before (0 = none) */
    reminderMinutes: integer("reminder_minutes").notNull().default(15),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /** The Autotask service call created for an on-site visit */
    autotaskServiceCallId: bigint("autotask_service_call_id", { mode: "number" }),
    /** The event created in the technician's Microsoft 365 calendar */
    o365EventId: text("o365_event_id"),
    /** Where the time is spent: at the office or on the road (an on-site call is on the road by default) */
    place: text("place", { enum: ["office", "road"] }).notNull().default("office"),
    /** Also put on the shared support calendar (support@akab.ca), when that is on */
    toSupport: boolean("to_support").notNull().default(true),
    /** The event created in the support calendar */
    supportEventId: text("support_event_id"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("calendar_blocks_tech_time_idx").on(t.technicianId, t.startsAt)],
);

// â”€â”€ SMS (VoIP.ms): conversations with clients, seen by every technician â”€â”€
/** One conversation per client number (a new one after it is closed). */
export const smsConversations = pgTable(
  "sms_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Client number, 10 digits (North America) */
    phone: text("phone").notNull(),
    /** Who it is, when the number matches a contact */
    contactName: text("contact_name"),
    contactId: text("contact_id"),
    companyId: bigint("company_id", { mode: "number" }),
    companyName: text("company_name"),
    /** waiting: the client waits for a technician (auto ticket at the deadline); details: the client asked for a ticket (1), we asked what it is about; open: being handled; ticket: linked to a ticket; closed */
    status: text("status", { enum: ["waiting", "details", "open", "ticket", "closed"] }).notNull().default("waiting"),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    /** When it becomes a ticket if no technician replies */
    autoTicketAt: timestamp("auto_ticket_at", { withTimezone: true }),
    /** When the automatic reply went to the client in this conversation (none: not sent, e.g. one went out to the number less than 24 h before) */
    autoRepliedAt: timestamp("auto_replied_at", { withTimezone: true }),
    unread: integer("unread").notNull().default(0),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    lastPreview: text("last_preview").notNull().default(""),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("sms_conversations_phone_idx").on(t.phone, t.status), index("sms_conversations_last_idx").on(t.lastMessageAt)],
);

export const smsMessages = pgTable(
  "sms_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => smsConversations.id, { onDelete: "cascade" }),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    body: text("body").notNull(),
    /** VoIP.ms message id (received) â€” a callback sent twice is kept once */
    providerId: text("provider_id"),
    /** Sent by a technician (null: the client, or an automatic message) */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    auto: boolean("auto").notNull().default(false),
    /** Sent to several people at once from a ticket: the same key on each person's copy */
    groupKey: text("group_key"),
    status: text("status", { enum: ["received", "sent", "failed"] }).notNull(),
    error: text("error"),
    createdAt: created(),
  },
  (t) => [index("sms_messages_conv_idx").on(t.conversationId, t.createdAt), uniqueIndex("sms_messages_provider_unique").on(t.providerId)],
);

/** Outlook module: a technician's own address book; everyone they write to is added automatically. */
export const mailContacts = pgTable(
  "mail_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Lower case */
    address: text("address").notNull(),
    name: text("name"),
    note: text("note"),
    /** Added by hand, or from a sent email */
    source: text("source", { enum: ["manual", "sent"] }).notNull().default("sent"),
    timesUsed: integer("times_used").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("mail_contacts_user_address_idx").on(t.userId, t.address)],
);

/** Outlook module: AKAB Microsoft 365 mailboxes a technician linked (only they see them). */
export const mailAccounts = pgTable(
  "mail_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    displayName: text("display_name"),
    /** "user": through the technician's own Microsoft sign-in; "app": the organisation access (admins, shared mailboxes) */
    via: text("via", { enum: ["user", "app"] }).notNull().default("app"),
    /** The technician's folder layout: favourites on top (in order) and hidden folders */
    folderPrefs: jsonb("folder_prefs").$type<{ pinned: { id: string; name: string }[]; hidden: string[]; order?: string[] }>(),
    createdAt: created(),
  },
  (t) => [uniqueIndex("mail_accounts_user_address_unique").on(t.userId, sql`lower(${t.address})`)],
);

/** Weekly meeting: projects in progress (e.g. a camera installation at a client). */
export const meetingProjects = pgTable("meeting_projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  /** Client or place, free text */
  client: text("client"),
  /** YYYY-MM-DD */
  dueDate: text("due_date"),
  doneAt: timestamp("done_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: updated(),
});

/** Notes taken on a project during the meetings, newest first. */
export const meetingProjectNotes = pgTable(
  "meeting_project_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => meetingProjects.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    createdAt: created(),
  },
  (t) => [index("meeting_project_notes_project_idx").on(t.projectId)],
);

/** Team members assigned to a meeting project. */
export const meetingProjectMembers = pgTable(
  "meeting_project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => meetingProjects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** Points to discuss with the team at the weekly meeting (pay due Tuesday, someone awayâ€¦). */
export const meetingPoints = pgTable("meeting_points", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** The point itself (its title) */
  text: text("text").notNull(),
  /** Optional details: a description, or bullet points (lines starting with "- ") */
  details: text("details"),
  doneAt: timestamp("done_at", { withTimezone: true }),
  /** Archived: gone from the list, kept in the archive at the bottom of the page */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /** Put off to a later meeting: hidden until this day (YYYY-MM-DD, Québec) */
  snoozeUntil: text("snooze_until"),
  authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
  authorName: text("author_name").notNull(),
  /** The order of the list, as the team arranged it (drag and drop) */
  position: integer("position").notNull().default(0),
  createdAt: created(),
});

/**
 * What the automatic workflows did (Admin › Flux de travail): one row per
 * workflow and ticket — the unique key is what keeps a ticket from being
 * answered twice.
 */
export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflow: text("workflow").notNull(),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    ticketNumber: text("ticket_number").notNull().default(""),
    ticketTitle: text("ticket_title").notNull().default(""),
    toEmail: text("to_email"),
    /** pending: being sent · sent · failed · skipped (see reason) */
    status: text("status").notNull().default("pending"),
    reason: text("reason"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("workflow_runs_ticket_idx").on(t.workflow, t.ticketId), index("workflow_runs_created_idx").on(t.workflow, t.createdAt)],
);

/** Notes taken on a point to discuss, oldest first. */
export const meetingPointNotes = pgTable(
  "meeting_point_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pointId: uuid("point_id")
      .notNull()
      .references(() => meetingPoints.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    createdAt: created(),
  },
  (t) => [index("meeting_point_notes_point_idx").on(t.pointId)],
);

/** Team absences (vacation, sick dayâ€¦), shown on the weekly meeting calendar. */
export const meetingAbsences = pgTable(
  "meeting_absences",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD, both days included */
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    kind: text("kind", { enum: ["vacation", "sick", "training", "personal", "other"] }).notNull().default("vacation"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("meeting_absences_dates_idx").on(t.startDate, t.endDate)],
);

/** Coffee break: a game of chess between two team members (the position as FEN, the moves as PGN) */
/**
 * Complots (coffee break): a table of 2 to 6 colleagues. The host invites,
 * those who accept play; the game itself is the engine's JSON state
 * (server/lib/complots.ts), each player seeing only their own cards.
 */
export const complotsGames = pgTable(
  "complots_games",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    hostId: uuid("host_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** lobby | playing | done | cancelled */
    status: text("status").notNull().default("lobby"),
    /** Everyone asked, the host first: their answer (null: not yet) */
    seats: jsonb("seats").$type<{ id: string; name: string; answer: "yes" | "no" | null }[]>().notNull(),
    /** The 5 characters of this game, one per clan */
    chars: jsonb("chars").$type<string[]>().notNull(),
    state: jsonb("state").$type<Record<string, unknown>>(),
    winnerId: uuid("winner_id").references(() => users.id, { onDelete: "set null" }),
    /** Changes counter: a write is refused when someone else wrote first */
    rev: integer("rev").notNull().default(0),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("complots_games_status_idx").on(t.status, t.updatedAt)],
);

export const chessGames = pgTable(
  "chess_games",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Who invited (plays white, moves first) */
    whiteId: uuid("white_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blackId: uuid("black_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** invited | playing | done | declined */
    status: text("status").notNull().default("invited"),
    fen: text("fen").notNull(),
    pgn: text("pgn").notNull().default(""),
    /** The last move, "e2e4" (shown on the board) */
    lastMove: text("last_move"),
    /** w | b | draw, once done */
    result: text("result"),
    /** checkmate | stalemate | draw | resign */
    endedBy: text("ended_by"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("chess_games_players_idx").on(t.whiteId, t.blackId)],
);

/** Coffee break time used per person and day (Québec), 30 minutes at most */
export const breakroomUsage = pgTable(
  "breakroom_usage",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD in Québec */
    day: text("day").notNull(),
    usedSeconds: integer("used_seconds").notNull().default(0),
    lastBeatAt: timestamp("last_beat_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** Weekly meeting: something on the team week (a team lunch, a client visit, a deadline…) */
export const meetingEvents = pgTable(
  "meeting_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** YYYY-MM-DD */
    date: text("date").notNull(),
    /** HH:MM, both empty for the whole day */
    startTime: text("start_time"),
    endTime: text("end_time"),
    title: text("title").notNull(),
    note: text("note"),
    /** Who it is for (none: the whole team) */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** The ticket it is about (optional; number and title as read from the ticket source) */
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    ticketTitle: text("ticket_title"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("meeting_events_date_idx").on(t.date)],
);

/**
 * A technician's own Microsoft 365 sign-in (delegated access): what they
 * linked themselves (Outlook mail, calendar, later To Do). The refresh token
 * is sealed with APP_SECRET and never leaves the server.
 */
export const msConnections = pgTable("ms_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Microsoft account (object id) and its address */
  msUserId: text("ms_user_id").notNull(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  refreshToken: text("refresh_token").notNull(),
  scopes: text("scopes").notNull().default(""),
  /** Set when Microsoft refused the token (sign in again) */
  lastError: text("last_error"),
  connectedAt: created(),
  updatedAt: updated(),
});

/**
 * Calendars shown in a technician's planning (tickets page), chosen by a
 * master admin: the technician's own, or anyone's, each with what it shows.
 * No row for a technician with the right: their own calendar, in detail.
 */
export const calendarLinks = pgTable(
  "calendar_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The planning it appears in */
    technicianId: uuid("technician_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** "user": the owner's Microsoft sign-in; "app": the organisation access to the mailbox */
    source: text("source", { enum: ["user", "app"] }).notNull(),
    /** Whose calendar (source "user"; also the name shown when busy) */
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "cascade" }),
    /** Source "app": the mailbox */
    mailbox: text("mailbox"),
    /** A calendar of that mailbox; null = the main one */
    calendarId: text("calendar_id"),
    calendarName: text("calendar_name"),
    /** Name shown on its events when only busy times are shown */
    label: text("label").notNull(),
    display: text("display", { enum: ["details", "busy"] }).notNull().default("details"),
    /** Receives the portal's blocks and priorities of the day (one per technician) */
    push: boolean("push").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("calendar_links_technician").on(t.technicianId)],
);

/** Each request to Claude: who, for which part of the portal, which model, tokens and cost. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** e.g. "ticket.analyze" (see AI_FEATURES) */
    feature: text("feature").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** Cost in millionths of a US dollar */
    costMicros: integer("cost_micros").notNull().default(0),
    createdAt: created(),
  },
  (t) => [index("ai_usage_user_time").on(t.userId, t.createdAt), index("ai_usage_time").on(t.createdAt)],
);

// ── Timesheets and expenses (My tools; approved in Accounting) ──────────────────

/** Kinds of time on a timesheet. "labour" is the built-in one: time logged on tickets. */
export const timesheetTypes = pgTable("timesheet_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** labour (built in, from tickets) | workday (built in: start, end and lunch of the day, not counted in the hours worked) | bankpay (built in: hours paid out of the hours bank, taken off the bank, not hours worked) | other (entered by hand) */
  kind: text("kind").notNull().default("other"),
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
  /** Counts as billable time in our stats (Admin › Temps et dépenses); ticket time is billable entry by entry */
  billable: boolean("billable").notNull().default(false),
  /** QuickBooks service item for its time activities */
  quickbooksItemId: text("quickbooks_item_id"),
  createdAt: created(),
  updatedAt: updated(),
});

/** Kinds of expenses, with their account (and a rate for those counted by unit, e.g. km). */
export const expenseTypes = pgTable("expense_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ledgerAccountId: uuid("ledger_account_id").references(() => ledgerAccounts.id, { onDelete: "set null" }),
  /** e.g. "km": counted by unit at the rate below */
  unit: text("unit"),
  unitPriceCents: bigint("unit_price_cents", { mode: "number" }),
  /** Billed to the client by default */
  billable: boolean("billable").notNull().default(false),
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
  createdAt: created(),
  updatedAt: updated(),
});

/**
 * A technician's expense kept as a favourite (the same trip, parking…):
 * one click fills a new expense with it.
 */
export const expenseFavorites = pgTable(
  "expense_favorites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    typeId: uuid("type_id")
      .notNull()
      .references(() => expenseTypes.id, { onDelete: "cascade" }),
    description: text("description").notNull().default(""),
    /** By unit (km…): the quantity; otherwise the amount */
    quantityX100: integer("quantity_x100"),
    amountCents: bigint("amount_cents", { mode: "number" }),
    /** A trip (mileage type): where from and where to */
    fromPlace: text("from_place"),
    toPlace: text("to_place"),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    billable: boolean("billable").notNull().default(false),
    createdAt: created(),
  },
  (t) => [index("expense_favorites_user_idx").on(t.userId)],
);

/**
 * Kanban boards of the Tickets page: columns the team makes to sort tickets
 * (shared by everyone). A ticket sits on at most one board, and only in the
 * Kanban view: the ticket itself is untouched (no field, no list column).
 */
export const ticketBoards = pgTable("ticket_boards", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Whose board it is: each technician has their own (nobody else sees or changes it) */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});

export const ticketBoardCards = pgTable(
  "ticket_board_cards",
  {
    /** Whose card: a ticket can sit on a different board for each technician */
    userId: uuid("user_id").notNull(),
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => ticketBoards.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.ticketId] }), index("ticket_board_cards_board_idx").on(t.boardId)],
);

/** A client user's saved filter on the portal's tickets page: the people of their company to show. */
export const clientTicketFilters = pgTable(
  "client_ticket_filters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Ticket-side contact ids */
    contactIds: jsonb("contact_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: created(),
  },
  (t) => [index("client_ticket_filters_user_idx").on(t.userId)],
);

/** A technician's week (Monday), submitted then approved. */
export const timesheets = pgTable(
  "timesheets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Monday, YYYY-MM-DD */
    weekStart: text("week_start").notNull(),
    /** draft | submitted | approved | rejected | paid */
    status: text("status").notNull().default("draft"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    comment: text("comment"),
    /** Paid by accounting (status "paid") */
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => users.id, { onDelete: "set null" }),
    quickbooksSyncedAt: timestamp("quickbooks_synced_at", { withTimezone: true }),
    quickbooksError: text("quickbooks_error"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("timesheets_user_week_idx").on(t.userId, t.weekStart)],
);

/** Time on a timesheet: from a ticket's time entry, or entered by hand. Hours ×100. */
export const timesheetEntries = pgTable(
  "timesheet_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD */
    date: text("date").notNull(),
    typeId: uuid("type_id")
      .notNull()
      .references(() => timesheetTypes.id, { onDelete: "restrict" }),
    hoursX100: integer("hours_x100").notNull(),
    note: text("note"),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    ticketTitle: text("ticket_title"),
    /** A work day (type workday): HH:MM, and the lunch in minutes (30 or 60) taken off */
    startTime: text("start_time"),
    endTime: text("end_time"),
    lunchMinutes: integer("lunch_minutes"),
    /** The hours of this entry that count as billable (ticket time: worked − offset, or 0 when not billed); none: by its type */
    billableX100: integer("billable_x100"),
    /** Banked instead of paid: the hours go to the person's hours bank */
    banked: boolean("banked").notNull().default(false),
    /** The contract the time was logged on (client_contracts.id) */
    contractId: uuid("contract_id"),
    /** The project (and its milestone) the time was logged on (Projets › Temps); no ticket then */
    projectId: uuid("project_id"),
    milestoneId: uuid("milestone_id"),
    taskId: uuid("task_id"),
    /** The to-do task (Opérations › À faire) this time was logged on: internal time, never billable, no client */
    pipelineTaskId: uuid("pipeline_task_id"),
    /** ticket | manual | project */
    source: text("source").notNull().default("manual"),
    /** The client this time was spent on (a ticket's, a project's, or picked on a trip): billable and non billable hours are kept per client */
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    /** The hours of this entry that are not billable (hours less billable, never below 0); kept per client for internal management */
    nonBillableX100: integer("non_billable_x100"),
    /** A work day: the hours of the day put in the hours bank instead of being paid this week */
    bankX100: integer("bank_x100").notNull().default(0),
    /** A trip billed to the client: the amount to bill; a holiday: the holiday pay worked out (1/20 of the last 4 weeks) */
    amountCents: bigint("amount_cents", { mode: "number" }),
    /** The ticket time entry (ticket_time_entries.id) this row mirrors, so a change on either follows on the other */
    ticketTimeId: uuid("ticket_time_id"),
    /** The new-format project (proj_projects) the time was logged on; the old `project_id` stays for the archive */
    projId: uuid("proj_id").references((): AnyPgColumn => projProjects.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("timesheet_entries_user_date_idx").on(t.userId, t.date), index("timesheet_entries_client_idx").on(t.clientId), index("timesheet_entries_proj_idx").on(t.projId)],
);

/** Human resources file of an employee (the RH tab): hourly wage, and the weekly hours after which time counts as overtime. */
export const hrProfiles = pgTable("hr_profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  hourlyWageCents: integer("hourly_wage_cents"),
  /** Hours a week after which paid hours are overtime (×100; 40 h by default): left out of the holiday pay base */
  overtimeAfterX100: integer("overtime_after_x100").notNull().default(4000),
  /** Does this technician get the pop-up warning of critical ITDR (identity threat) alerts? Set by an administrator only (RH tab) */
  alertPopup: boolean("alert_popup").notNull().default(true),
  /** "Banks all their hours" (not paid for now): from this day (YYYY-MM-DD) every work day is put in the hours bank in full; null = off */
  bankAllFrom: text("bank_all_from"),
  updatedAt: updated(),
});

/**
 * What goes in and out of an employee's three accounts: the hours bank (hours ×100, and cents when a wage is known), the
 * vacation bank (cents) and the sick days (hours ×100). A row tied to an entry (entry_id) goes away with it; manual rows and the weekly 4 % vacation accrual stay.
 */
export const hrLedger = pgTable(
  "hr_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** bank | vacation | sick */
    account: text("account").notNull(),
    cents: bigint("cents", { mode: "number" }),
    hoursX100: integer("hours_x100"),
    /** manual | banked | payout | used | accrual */
    kind: text("kind").notNull(),
    entryId: uuid("entry_id").references(() => timesheetEntries.id, { onDelete: "cascade" }),
    /** The Monday of the week (accrual rows, one a week; hours added to the bank by hand) */
    weekStart: text("week_start"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("hr_ledger_user_idx").on(t.userId, t.account), index("hr_ledger_entry_idx").on(t.entryId), uniqueIndex("hr_ledger_accrual_idx").on(t.userId, t.weekStart).where(sql`${t.kind} = 'accrual'`)],
);

/** An expense claim (with its receipt), approved then reimbursed; billable ones go on the client's invoice. */
/**
 * An expense report: items added one by one while it is open, then submitted
 * together. Each item is still approved (or refused) on its own; a refused
 * item opens the report again (submitted_at back to null).
 */
export const expenseReports = pgTable(
  "expense_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** The days it covers (YYYY-MM-DD, both included); every item's date is within */
    periodStart: text("period_start"),
    periodEnd: text("period_end"),
    /** null: open (items can be added, changed, removed) */
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    /** The Autotask expense report it was copied from (the final sync): a second pass updates it */
    autotaskId: bigint("autotask_id", { mode: "number" }),
    /** When it was last copied; changed in the portal since: a second pass keeps the portal's version */
    autotaskSyncedAt: timestamp("autotask_synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("expense_reports_user_idx").on(t.userId), uniqueIndex("expense_reports_autotask_idx").on(t.autotaskId)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The report it is part of (every expense has one; older ones got their own) */
    reportId: uuid("report_id").references(() => expenseReports.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    typeId: uuid("type_id")
      .notNull()
      .references(() => expenseTypes.id, { onDelete: "restrict" }),
    description: text("description").notNull().default(""),
    /** A trip (mileage type): where from and where to */
    fromPlace: text("from_place"),
    toPlace: text("to_place"),
    quantityX100: integer("quantity_x100").notNull().default(100),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull().default(0),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    billable: boolean("billable").notNull().default(false),
    /** draft | submitted | approved | rejected */
    status: text("status").notNull().default("draft"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    comment: text("comment"),
    /** Paid by accounting (status "paid") */
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => users.id, { onDelete: "set null" }),
    /** The work to bill made from it (billable ones) */
    billingItemId: uuid("billing_item_id").references(() => billingItems.id, { onDelete: "set null" }),
    receiptName: text("receipt_name"),
    receiptType: text("receipt_type"),
    /** The receipt file, base64 */
    receiptData: text("receipt_data"),
    quickbooksId: text("quickbooks_id"),
    quickbooksSyncedAt: timestamp("quickbooks_synced_at", { withTimezone: true }),
    quickbooksError: text("quickbooks_error"),
    /** The Autotask expense item it was copied from (the final sync) */
    autotaskId: bigint("autotask_id", { mode: "number" }),
    autotaskSyncedAt: timestamp("autotask_synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("expenses_user_idx").on(t.userId, t.date), index("expenses_status_idx").on(t.status), uniqueIndex("expenses_autotask_idx").on(t.autotaskId)],
);

/**
 * Files made from Autotask's data by the final sync (time sheets as CSV), kept
 * in the portal so they can still be downloaded once the connection is closed.
 */
export const autotaskExports = pgTable("autotask_exports", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** timesheets-detail | timesheets-weeks */
  kind: text("kind").notNull(),
  filename: text("filename").notNull(),
  /** The period it starts at (YYYY-MM-DD) */
  since: text("since").notNull(),
  content: text("content").notNull(),
  rows: integer("rows").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
});

/** Card payment links made for invoices (Accounting › Paiements, Stripe Checkout). Money in cents. */
export const stripeCheckouts = pgTable(
  "stripe_checkouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => clientInvoices.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    url: text("url").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** open | paid | expired | failed */
    status: text("status").notNull().default("open"),
    /** The credit card fee asked with it (before and with its taxes): put on the invoice once paid by a credit card, refunded otherwise */
    feeCents: integer("fee_cents").notNull().default(0),
    feeTaxCents: integer("fee_tax_cents").notNull().default(0),
    /** Made with a live key (real money) or a test key */
    live: boolean("live").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("stripe_checkouts_session_idx").on(t.sessionId), index("stripe_checkouts_invoice_idx").on(t.invoiceId)],
);

/**
 * A client contract paid automatically by card: the client accepted it through a signed link (name, day, IP, the text
 * agreed to) and saved a card with Stripe (only the customer / payment method ids and the card's brand, last 4 digits,
 * expiry and kind are kept here). Approving the contract's lines then makes its invoice and charges the card at once.
 */
export const contractAutopay = pgTable(
  "contract_autopay",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => clientContracts.id, { onDelete: "cascade" }),
    /** Several contracts of a client sent together share one link, one acceptance and one card */
    batchId: uuid("batch_id"),
    /** pending (link sent, not accepted) | active (card saved) | revoked */
    status: text("status").notNull().default("pending"),
    email: text("email"),
    requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedName: text("accepted_name"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedIp: text("accepted_ip"),
    acceptedText: text("accepted_text"),
    stripeCustomerId: text("stripe_customer_id"),
    stripePaymentMethodId: text("stripe_payment_method_id"),
    setupSessionId: text("setup_session_id"),
    cardBrand: text("card_brand"),
    cardLast4: text("card_last4"),
    cardExpMonth: integer("card_exp_month"),
    cardExpYear: integer("card_exp_year"),
    /** credit | debit | prepaid | unknown: the card fee only applies to credit cards */
    cardFunding: text("card_funding"),
    live: boolean("live").notNull().default(false),
    lastChargeAt: timestamp("last_charge_at", { withTimezone: true }),
    lastError: text("last_error"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [index("contract_autopay_contract_idx").on(t.contractId), index("contract_autopay_client_idx").on(t.clientId)],
);

/** Contract types set up in Admin › Types de contrats: a name over one of four ways to bill (kind) */
export const contractTypes = pgTable(
  "contract_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    /** recurring (monthly service) | hourly | banked (block of hours) | fixed (fixed price) */
    kind: text("kind").notNull(),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("contract_types_key_idx").on(t.key)],
);

/** Services the company sells (Services, under Inventory): the catalogue, with no stock */
export const services = pgTable(
  "services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** one_time | recurring (monthly) | recurring_yearly */
    kind: text("kind").notNull().default("one_time"),
    priceCents: integer("price_cents").notNull().default(0),
    costCents: integer("cost_cents").notNull().default(0),
    taxable: boolean("taxable").notNull().default(true),
    active: boolean("active").notNull().default(true),
    /** The amount changes every month and is typed in Approbation each time (its contract lines wait for it) */
    variableAmount: boolean("variable_amount").notNull().default(false),
    /** Our code for it (an ITCloud service is ITC-<its product id>) */
    sku: text("sku"),
    /** The vendor it is bought from, and the vendor's own code for it (ITCloud: its product id); the cost follows the vendor */
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    vendorSku: text("vendor_sku"),
    /** The QuickBooks item made for it (an item created from an invoice line) */
    quickbooksItemId: text("quickbooks_item_id"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("services_name_idx").on(t.name), uniqueIndex("services_sku_idx").on(t.sku), uniqueIndex("services_vendor_sku_idx").on(t.vendorId, t.vendorSku)],
);

/** ITCloud customers matched to the portal's clients (a client may have several there; a customer only one client) */
export const itcloudClients = pgTable("itcloud_clients", {
  itcloudId: integer("itcloud_id").primaryKey(),
  clientId: uuid("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  /** The contract that carries this customer's services; none: chosen by the portal (a monthly one, else the support default, else the first active) */
  contractId: uuid("contract_id").references(() => clientContracts.id, { onDelete: "set null" }),
  /** ITCloud bills this customer directly: its services are never put on a contract here */
  directBilled: boolean("direct_billed").notNull().default(false),
  createdAt: created(),
});

/** A contract picked by hand for one ITCloud service (over the one picked for its customer); kept across syncs, keyed by the ITCloud service id */
export const itcloudServiceContracts = pgTable("itcloud_service_contracts", {
  serviceId: integer("service_id").primaryKey(),
  contractId: uuid("contract_id")
    .notNull()
    .references(() => clientContracts.id, { onDelete: "cascade" }),
  createdAt: created(),
});

/** The last ITCloud services report (one row per service of a customer), kept to show what is matched and what is not */
export const itcloudServices = pgTable(
  "itcloud_services",
  {
    serviceId: integer("service_id").primaryKey(),
    itcloudClientId: integer("itcloud_client_id").notNull(),
    clientName: text("client_name").notNull().default(""),
    productGroup: text("product_group").notNull().default(""),
    product: text("product").notNull().default(""),
    status: text("status").notNull().default(""),
    billingCycle: text("billing_cycle").notNull().default(""),
    quantity: integer("quantity").notNull().default(1),
    /** What ITCloud bills us for the whole service, in cents */
    amountCents: integer("amount_cents").notNull().default(0),
    registrationDate: text("registration_date"),
    nextInvoiceDate: text("next_invoice_date"),
    /** inactive | synced | client_unlinked | product_unmatched | no_contract (unmapped: waits for a contract) */
    state: text("state").notNull().default("inactive"),
    /** The portal service (SKU ITC-…) of its product, when matched */
    portalServiceId: uuid("portal_service_id"),
    /** The contract carrying it, when synced */
    contractName: text("contract_name"),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("itcloud_services_client_idx").on(t.itcloudClientId)],
);

/** Vendors (Admin › PSA › Fournisseurs). Mapped by hand to QuickBooks vendors, never synced with them. */
export const vendors = pgTable(
  "vendors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    /** The QuickBooks vendor it is mapped to (never two vendors on the same one) */
    quickbooksId: text("quickbooks_id"),
    qbSyncedAt: timestamp("qb_synced_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("vendors_quickbooks_idx").on(t.quickbooksId), index("vendors_name_idx").on(t.name)],
);

/** The week ahead written for the Monday meeting (a few bullets and management suggestions), one per week */
export const meetingWeekBriefs = pgTable("meeting_week_briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** The Monday (YYYY-MM-DD) */
  weekStart: text("week_start").notNull().unique(),
  bullets: jsonb("bullets").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  suggestions: jsonb("suggestions").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  source: text("source", { enum: ["ai", "rules"] }).notNull().default("rules"),
  generatedBy: uuid("generated_by").references(() => users.id, { onDelete: "set null" }),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Pipeline: the team's to-do list and each technician's day ──
/** A to-do: shared by the team, assigned to someone (or nobody), with a checklist, notes, a parent and a task it waits for. */
/** A list of to-do tasks: shared (the whole team sees it) or personal (its owner only). Every task is on one. */
export const pipelineLists = pgTable("pipeline_lists", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  shared: boolean("shared").notNull().default(true),
  /** A shared list: everyone who sees Opérations (true), or only the people in pipeline_list_members (and its owner) */
  everyone: boolean("everyone").notNull().default(true),
  /** The person a personal list belongs to (the maker of a shared one) */
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  position: integer("position").notNull().default(0),
  createdAt: created(),
});

/** The people a shared list is shared with when it is not for everyone */
export const pipelineListMembers = pgTable(
  "pipeline_list_members",
  {
    listId: uuid("list_id")
      .notNull()
      .references(() => pipelineLists.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.listId, t.userId] })],
);

export const pipelineTasks = pgTable(
  "pipeline_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The list the task is on (a shared one, or its owner's personal one) */
    listId: uuid("list_id").references(() => pipelineLists.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    /** Instructions / notes written on the task */
    notes: text("notes").notNull().default(""),
    status: text("status", { enum: ["todo", "doing", "blocked", "done"] }).notNull().default("todo"),
    priority: text("priority", { enum: ["low", "normal", "high", "urgent"] }).notNull().default("normal"),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** A subtask of this task: the parent is done only when every subtask is */
    parentId: uuid("parent_id").references((): AnyPgColumn => pipelineTasks.id, { onDelete: "set null" }),
    /** This task cannot start or be finished before that one is done */
    blockedById: uuid("blocked_by_id").references((): AnyPgColumn => pipelineTasks.id, { onDelete: "set null" }),
    /** YYYY-MM-DD */
    dueDate: text("due_date"),
    /** HH:MM (Québec) on the due day, optional */
    dueTime: text("due_time"),
    /** Not to be started before this day (YYYY-MM-DD) and time (HH:MM), optional */
    startDate: text("start_date"),
    startTime: text("start_time"),
    /** The goal day (YYYY-MM-DD) and time (HH:MM, 17:00 when none is given) before the due day */
    checkpointDate: text("checkpoint_date"),
    checkpointTime: text("checkpoint_time"),
    /** normal | continuous (no due day, only a checkpoint, the checklist is the work) | daily (starts again every day) */
    kind: text("kind", { enum: ["normal", "continuous", "daily"] }).notNull().default("normal"),
    /** The day a daily task was last started again (YYYY-MM-DD) */
    lastResetOn: text("last_reset_on"),
    /** Replaced by kind (migration 0137 copied it); no longer read */
    continuous: boolean("continuous").notNull().default(false),
    /** A continuous task comes back on Ma journée every 1 / 2 / 5 / 10 days until it is checked (last_checked_on) */
    remindEveryDays: integer("remind_every_days"),
    lastCheckedOn: text("last_checked_on"),
    estimateMinutes: integer("estimate_minutes"),
    /** Free labels, to find and filter */
    tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** team: everyone who sees the Pipeline; private: the one who made it and the one it is assigned to; selected: those and the people chosen (pipeline_task_viewers) */
    visibility: text("visibility", { enum: ["team", "private", "selected"] }).notNull().default("team"),
    /** Comes back after it is done (see shared/recurrence.ts); the next one is made when this one is completed */
    recurrence: jsonb("recurrence").$type<{ freq: "daily" | "weekly" | "monthly" | "yearly"; interval: number; weekdays?: number[]; until?: string | null } | null>(),
    /** The first task of a recurring series (every occurrence points at it) */
    seriesId: uuid("series_id"),
    /** A ticket the task is about (only its id comes from the browser) */
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    ticketTitle: text("ticket_title"),
    position: integer("position").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("pipeline_tasks_assignee_idx").on(t.assigneeId, t.status), index("pipeline_tasks_parent_idx").on(t.parentId), index("pipeline_tasks_due_idx").on(t.dueDate)],
);

export const pipelineChecklist = pgTable(
  "pipeline_checklist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => pipelineTasks.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    done: boolean("done").notNull().default(false),
    /** A day (YYYY-MM-DD) and time (HH:MM) for this item, optional */
    dueDate: text("due_date"),
    dueTime: text("due_time"),
    priority: text("priority", { enum: ["low", "normal", "high", "urgent"] }).notNull().default("normal"),
    /** Who this item is for (they are told), and the subtask made from it, if any */
    /** A day before which the item cannot be ticked, and the item it waits for (same task) */
    startDate: text("start_date"),
    dependsOnId: uuid("depends_on_id").references((): AnyPgColumn => pipelineChecklist.id, { onDelete: "set null" }),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    childTaskId: uuid("child_task_id").references(() => pipelineTasks.id, { onDelete: "set null" }),
    position: integer("position").notNull().default(0),
    createdAt: created(),
  },
  (t) => [index("pipeline_checklist_task_idx").on(t.taskId, t.position)],
);

/** The people a "selected" task is shared with, besides who made it and who has it */
export const pipelineTaskViewers = pgTable(
  "pipeline_task_viewers",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => pipelineTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

/** Files attached to a task (base64, 5 MB each at most) */
export const pipelineTaskFiles = pgTable(
  "pipeline_task_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => pipelineTasks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull().default("application/octet-stream"),
    size: integer("size").notNull().default(0),
    data: text("data").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("pipeline_task_files_task_idx").on(t.taskId)],
);

/** Comments on a task (what was done, questions, instructions added later) */
export const pipelineTaskNotes = pgTable(
  "pipeline_task_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => pipelineTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    author: text("author").notNull().default(""),
    text: text("text").notNull(),
    createdAt: created(),
  },
  (t) => [index("pipeline_task_notes_task_idx").on(t.taskId, t.createdAt)],
);

/** One technician's day as planned (a suggestion, not a calendar): the AI's summary and the time blocks. */
export const pipelineDayPlans = pgTable(
  "pipeline_day_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD (Québec) */
    date: text("date").notNull(),
    summary: text("summary").notNull().default(""),
    blocks: jsonb("blocks").$type<PipelineBlock[]>().notNull().default(sql`'[]'::jsonb`),
    /** Minutes available that day (work hours less absences and events) and minutes of work to place */
    capacityMinutes: integer("capacity_minutes").notNull().default(0),
    plannedMinutes: integer("planned_minutes").notNull().default(0),
    /** The technician's Microsoft 365 calendar when the plan was made: ok (read), none (no calendar linked or Microsoft 365 off), or the error */
    calendar: text("calendar").notNull().default("none"),
    calendarEvents: integer("calendar_events").notNull().default(0),
    /** ai: written by the AI; rules: laid out by the portal's own rules (AI off or failed) */
    source: text("source", { enum: ["ai", "rules"] }).notNull().default("rules"),
    smsSentAt: timestamp("sms_sent_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("pipeline_day_plans_user_date_unique").on(t.userId, t.date)],
);

/**
 * The time given to an item of a day's plan (in minutes, a multiple of 15): by the person (manual, always wins) or by the AI
 * (with the order it chose and its reason). Less than what the item needs is fine: some time goes in, the checkpoint moves later.
 */
export const pipelineDayAlloc = pgTable(
  "pipeline_day_alloc",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    /** ticket:<id> or task:<uuid> */
    key: text("key").notNull(),
    minutes: integer("minutes").notNull(),
    source: text("source", { enum: ["manual", "ai", "order", "start"] }).notNull(),
    /** The AI's order (0 first); for source "order": the order the person gave the day by hand */
    position: integer("position"),
    note: text("note"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("pipeline_day_alloc_unique").on(t.userId, t.date, t.key, t.source)],
);

/** A slot of time a technician blocked in their day by hand (local work, an errand…): not a ticket, shown in its own color */
export const pipelineDayBlocks = pgTable(
  "pipeline_day_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    title: text("title").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("pipeline_day_blocks_user_date").on(t.userId, t.date)],
);

/** Work set aside for the rest of the day ("continue another day"): greyed in the plan, one row per person, day and item key (ticket:12, task:uuid…) */
export const pipelineDayContinued = pgTable(
  "pipeline_day_continued",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    key: text("key").notNull(),
    createdAt: created(),
  },
  (t) => [uniqueIndex("pipeline_day_continued_uq").on(t.userId, t.date, t.key)],
);

/** The order a technician put items in, by hand, in a list ("custom" sort): one row per person, list and item */
export const userSortOrders = pgTable(
  "user_sort_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Which list: project:<id>:ms:<milestone id>, day:tasks… */
    scope: text("scope").notNull(),
    itemKey: text("item_key").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [uniqueIndex("user_sort_orders_unique").on(t.userId, t.scope, t.itemKey), index("user_sort_orders_scope_idx").on(t.userId, t.scope, t.position)],
);

export type PipelineBlock = {
  start: string;
  end: string;
  title: string;
  kind: "task" | "ptask" | "pmilestone" | "pproject" | "ticket" | "event" | "break";
  /** For a project task: its project (the id opens it) */
  projectId?: string;
  /** The task id, or the ticket id */
  refId: string | null;
  ticketNumber?: string | null;
  priority?: string | null;
  /** The AI's reason, in a few words */
  note?: string | null;
  /** Did not fit in the day */
  overflow?: boolean;
  /** On the first block of an item: the time given today, and what it needs; partial when less is given */
  allocated?: number;
  need?: number;
  partial?: boolean;
  /** A priority pinned for the technician: of the day, or of the week */
  pinned?: "day" | "week";
  /** An event of the technician's Microsoft 365 calendar (not one the portal reserved) */
  o365?: boolean;
  moved?: boolean;
  /** A slot the person blocked by hand (refId is its id): own color, editable */
  local?: boolean;
  /** The note of a slot blocked by hand */
  detail?: string | null;
  /** An event that lasts the whole day (it does not take hours off) */
  allDay?: boolean;
  /** Not shown in detail to this viewer (a private event or task) */
  masked?: boolean;
};

// ── Quotes (soumissions) ──────────────────────────────────────────────────────
/**
 * A quote for a client (or a prospect not yet in the CRM). Lines are typed on
 * the spot or picked from the inventory; the totals are always computed from
 * the lines. Money in cents, quantities ×100.
 */
export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "S-1001": the next one is the highest + 1 */
    number: text("number").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    /** Who it is for when there is no client yet */
    prospectName: text("prospect_name"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    title: text("title").notNull().default(""),
    /** draft | sent | accepted | declined */
    status: text("status").notNull().default("draft"),
    /** standard | site_visit (a new client: the IT checklist is filled in during the visit) */
    kind: text("kind").notNull().default("standard"),
    /** How the work sold is billed: a fixed price (a deposit may be taken), a bank of hours (paid in full) or by the hour (nothing before the work) */
    saleType: text("sale_type", { enum: ["fixed", "bank", "hourly"] }).notNull().default("fixed"),
    /** The answers of the site visit checklist, by field key (shared/quoteSurvey.ts) */
    survey: jsonb("survey").$type<Record<string, string>>().notNull().default({}),
    /** YYYY-MM-DD */
    issuedOn: text("issued_on").notNull(),
    validUntil: text("valid_until"),
    /** GST / QST charged on the taxable lines (false: exempt) */
    taxes: boolean("taxes").notNull().default(true),
    /** Shown to the client */
    notes: text("notes"),
    /** Internal only */
    internalNotes: text("internal_notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** The technician who prepared it: shown on the sheet (starts as who created it) */
    preparedBy: uuid("prepared_by").references(() => users.id, { onDelete: "set null" }),
    /** The project ticket made from this quote (Vente › Dernières soumissions) and its point in the weekly meeting */
    projectTicketId: bigint("project_ticket_id", { mode: "number" }),
    projectTicketNumber: text("project_ticket_number"),
    meetingPointId: uuid("meeting_point_id").references(() => meetingPoints.id, { onDelete: "set null" }),
    projectAt: timestamp("project_at", { withTimezone: true }),
    /** The opportunity of the sales pipeline made from this quote (Vente › Ventes): follows the quote's status and amounts */
    opportunityId: uuid("opportunity_id").references(() => salesOpportunities.id, { onDelete: "set null" }),
    /** The project (Projets) made from this quote */
    projectId: uuid("project_id"),
    /** The long-term ticket made from this quote (projects are tickets now) */
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    /** The deposit invoice made when the quote was accepted (a share of the implementation), and that share in percent ×100 */
    depositInvoiceId: uuid("deposit_invoice_id").references(() => clientInvoices.id, { onDelete: "set null" }),
    depositPercentX100: integer("deposit_percent_x100"),
    /** The quote lines the deposit was taken on (null: every one-time line) */
    depositLineIds: jsonb("deposit_line_ids").$type<string[] | null>(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("quotes_number_unique").on(t.number), index("quotes_client_idx").on(t.clientId), index("quotes_status_idx").on(t.status, t.issuedOn)],
);

export const quoteLines = pgTable(
  "quote_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => quotes.id, { onDelete: "cascade" }),
    /** The inventory product it came from (null: typed on the spot) */
    productId: uuid("product_id").references(() => storeProducts.id, { onDelete: "set null" }),
    /** The service it came from (Inventory › Services; null: a product or typed on the spot) */
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    sku: text("sku"),
    description: text("description").notNull(),
    /** More about the line, under its name on the sheet (free text) */
    details: text("details"),
    quantityX100: integer("quantity_x100").notNull().default(100),
    unitPriceCents: bigint("unit_price_cents", { mode: "number" }).notNull().default(0),
    /** Discount on the line in percent ×100 (10 % = 1000), taken off quantity × price */
    discountX100: integer("discount_x100").notNull().default(0),
    /** once (implementation, paid now) | monthly | yearly: each has its own total */
    recurrence: text("recurrence").notNull().default("once"),
    /** What it costs AKAB, for the margin (internal) */
    unitCostCents: bigint("unit_cost_cents", { mode: "number" }).notNull().default(0),
    taxable: boolean("taxable").notNull().default(true),
    /** An option offered to the client: shown, but not in the total */
    optional: boolean("optional").notNull().default(false),
    /** A prepaid hours bank sold on this line (sku BANQUE-HEURES): quantity = hours, price = per hour; what it is tied to, when it expires, and the bank made when the quote was accepted */
    bankScopeTicketId: bigint("bank_scope_ticket_id", { mode: "number" }),
    bankScopeProjId: uuid("bank_scope_proj_id"),
    bankExpiresOn: text("bank_expires_on"),
    bankContractId: uuid("bank_contract_id").references((): AnyPgColumn => clientContracts.id, { onDelete: "set null" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [index("quote_lines_quote_idx").on(t.quoteId, t.position), index("quote_lines_product_idx").on(t.productId), index("quote_lines_service_idx").on(t.serviceId)],
);

/** The checklist of a ticket: tasks to complete before the ticket can be; an item can wait for another item of the same ticket */
export const ticketChecklist = pgTable(
  "ticket_checklist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: integer("ticket_id").notNull(),
    text: text("text").notNull(),
    position: integer("position").notNull().default(0),
    done: boolean("done").notNull().default(false),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: uuid("done_by").references(() => users.id, { onDelete: "set null" }),
    /** Another item of the same ticket that must be done first */
    dependsOnId: uuid("depends_on_id").references((): AnyPgColumn => ticketChecklist.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("ticket_checklist_ticket_idx").on(t.ticketId, t.position)],
);

// ── Sign-in approved on a phone (push notification + passkey) ──
/** A phone that approves sign-ins: its passkey (WebAuthn public key), its web push subscription (sealed), and a device token (hashed) */
export const pushDevices = pgTable(
  "push_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull().default(""),
    /** The passkey made on the phone (base64url id) and its public key (COSE, base64url); the private key never leaves the phone */
    credentialId: text("credential_id").notNull(),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    transports: jsonb("transports").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The web push subscription (endpoint and keys), sealed with APP_SECRET */
    subscription: text("subscription").notNull(),
    /** This phone also receives the portal's notifications (the bell) as push */
    notify: boolean("notify").notNull().default(true),
    /** SHA-256 of the random token the phone keeps: with the passkey, what proves it is that phone */
    tokenHash: text("token_hash").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: created(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("push_devices_credential_unique").on(t.credentialId), index("push_devices_user_idx").on(t.userId)],
);

/** One request to approve a sign-in: bound to the session of the browser that asked (after the password), single use, two minutes */
export const pushChallenges = pgTable(
  "push_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** sessions.id (hash) of the waiting browser: it is the only session an approval can unlock */
    sessionId: text("session_id").notNull(),
    /** What the phone's passkey signs (random, base64url) */
    nonce: text("nonce").notNull(),
    /** The number shown on the computer; the phone shows it among two others and the person picks it */
    number: integer("number").notNull(),
    decoys: jsonb("decoys").$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    status: text("status", { enum: ["pending", "approved", "denied", "failed"] }).notNull().default("pending"),
    wrongTries: integer("wrong_tries").notNull().default(0),
    ip: text("ip").notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    /** The phone that answered */
    deviceId: uuid("device_id").references(() => pushDevices.id, { onDelete: "set null" }),
    createdAt: created(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [index("push_challenges_user_idx").on(t.userId, t.createdAt), index("push_challenges_session_idx").on(t.sessionId)],
);

/** The temporary clean-up of the approval pages keeps what it set aside here, to find it back and delete it later */
export const cleanupLog = pgTable(
  "cleanup_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** One run of the clean-up */
    runId: uuid("run_id").notNull(),
    /** timesheet | expense */
    kind: text("kind").notNull(),
    refId: uuid("ref_id").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** What it was: week or date, type, amount… */
    label: text("label").notNull().default(""),
    /** The state it had (status, submitted / decided by and when, comment) */
    previous: jsonb("previous").notNull().default({}),
    createdAt: created(),
  },
  (t) => [index("cleanup_log_run_idx").on(t.runId), index("cleanup_log_kind_idx").on(t.kind, t.createdAt)],
);

/** The past due reminders sent: one per invoice and level (5, 15, 20, 30, 60, 90 days), never twice */
export const invoiceReminders = pgTable(
  "invoice_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => clientInvoices.id, { onDelete: "cascade" }),
    level: integer("level").notNull(),
    toEmail: text("to_email"),
    /** null: being sent; true: sent; false: it failed (not tried again at this level) */
    ok: boolean("ok"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("invoice_reminders_invoice_level_idx").on(t.invoiceId, t.level)],
);

// ── Projects (Centre de commande › Projets) ──
/** A project: a folder of milestones, tasks, time and notes, for a client or for ourselves. */
/** The kinds of project (computer order, installation, new client onboarding…): a list the team keeps */
export const projectTypes = pgTable(
  "project_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: created(),
  },
  (t) => [uniqueIndex("project_types_name_idx").on(sql`lower(${t.name})`)],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** P-1001… (highest + 1) */
    number: text("number").notNull().unique(),
    name: text("name").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["planning", "active", "on_hold", "done", "cancelled"] }).notNull().default("planning"),
    leadId: uuid("lead_id").references(() => users.id, { onDelete: "set null" }),
    /** YYYY-MM-DD (Québec) */
    startDate: text("start_date"),
    dueDate: text("due_date"),
    /** Hours planned for the whole project, in hundredths; none = no budget */
    budgetHoursX100: integer("budget_hours_x100"),
    /** How the project is billed: by the hour, or for a fixed price. It only sets whether time entries start billable (hourly) or included (fixed); each entry can be changed. */
    billingMode: text("billing_mode", { enum: ["hourly", "fixed", "bank", "contract", "special"] }).notNull().default("hourly"),
    /** billing_mode contract: the client contract the time is billed under */
    contractId: uuid("contract_id").references(() => clientContracts.id, { onDelete: "set null" }),
    /** Follow up on the project every N days; the next follow-up day, and the last one done */
    checkpointEveryDays: integer("checkpoint_every_days"),
    checkpointDate: text("checkpoint_date"),
    lastFollowupOn: text("last_followup_on"),
    /** The checkpoint day the team was already told about (so the bell rings once per follow-up) */
    checkpointNotifiedFor: text("checkpoint_notified_for"),
    /** The hourly rate of billable time on this project (none: the client's, else the usual one) */
    hourlyRateCents: integer("hourly_rate_cents"),
    /** The agreed price of a fixed-price project */
    fixedPriceCents: integer("fixed_price_cents"),
    /** The day a bank of hours project expires (YYYY-MM-DD) */
    bankExpiresOn: text("bank_expires_on"),
    /** The kind of project (Admin-free list: `project_types`) */
    typeId: uuid("type_id").references((): AnyPgColumn => projectTypes.id, { onDelete: "set null" }),
    /** The quote it was made from (Vente › Soumissions) */
    quoteId: uuid("quote_id"),
    /** When the sold price went to Approbation (once; "Facturer le projet") */
    invoicedAt: timestamp("invoiced_at", { withTimezone: true }),
    /** The long-term ticket this archive project was converted into */
    convertedTicketId: bigint("converted_ticket_id", { mode: "number" }),
    convertedAt: timestamp("converted_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("projects_status_idx").on(t.status), index("projects_lead_idx").on(t.leadId), index("projects_client_idx").on(t.clientId)],
);

/** The team of a project (the lead is one of them too) */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** Who follows a project ("À surveiller") */
export const projectFollowers = pgTable(
  "project_followers",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** A step of the project with its own date; tasks and time hang under it */
export const projectMilestones = pgTable(
  "project_milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    notes: text("notes").notNull().default(""),
    status: text("status", { enum: ["todo", "doing", "done"] }).notNull().default("todo"),
    /** YYYY-MM-DD */
    startDate: text("start_date"),
    dueDate: text("due_date"),
    budgetHoursX100: integer("budget_hours_x100"),
    position: integer("position").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    /** Sent to Accounting › Approbation (only once the milestone is done): its time becomes work to bill under "Jalons" */
    sentToApprovalAt: timestamp("sent_to_approval_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("project_milestones_project_idx").on(t.projectId, t.position)],
);

/** A task of a milestone: a line to tick, with a person and a day */
/** A simple group of tasks inside a milestone (a way to keep some together: not a task with subtasks) */
export const projectTaskGroups = pgTable(
  "project_task_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    milestoneId: uuid("milestone_id")
      .notNull()
      .references(() => projectMilestones.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("project_task_groups_milestone_idx").on(t.milestoneId, t.position)],
);

export const projectTasks = pgTable(
  "project_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    milestoneId: uuid("milestone_id")
      .notNull()
      .references(() => projectMilestones.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** What to do, how (the body of the task, like a ticket's description) */
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["todo", "doing", "blocked", "done"] }).notNull().default("todo"),
    priority: text("priority", { enum: ["low", "normal", "high", "urgent"] }).notNull().default("normal"),
    /** Kept equal to status = done */
    done: boolean("done").notNull().default(false),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    dueDate: text("due_date"),
    /** The contract the task's time is worked under (a bank of hours is drawn from like a ticket's); none: the project's */
    contractId: uuid("contract_id").references(() => clientContracts.id, { onDelete: "set null" }),
    /** The task that must be done first (same project): this one cannot be started or finished before */
    dependsOnId: uuid("depends_on_id"),
    /** The group of the milestone it sits in (none: loose) */
    groupId: uuid("group_id").references(() => projectTaskGroups.id, { onDelete: "set null" }),
    /** The goal day and time (17:00 when none is typed): the task is on Ma journée from then on, and lists sort by it */
    checkpointDate: text("checkpoint_date"),
    checkpointTime: text("checkpoint_time"),
    estimateMinutes: integer("estimate_minutes"),
    position: integer("position").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("project_tasks_milestone_idx").on(t.milestoneId, t.position)],
);

/** Files of a project (base64, 5 MB each): what a ticket brought when it became a project, and what the team adds */
export const projectFiles = pgTable(
  "project_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull().default("application/octet-stream"),
    size: integer("size").notNull().default(0),
    data: text("data").notNull(),
    /** Who added it (a name, kept when the ticket it came from is gone) */
    author: text("author").notNull().default(""),
    createdAt: created(),
  },
  (t) => [index("project_files_project_idx").on(t.projectId)],
);

/** The thread of a task: comments, newest first */
export const projectTaskNotes = pgTable(
  "project_task_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => projectTasks.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    /** internal: the team only; reply: also emailed to the client (emailed_to) */
    kind: text("kind", { enum: ["internal", "reply"] }).notNull().default("internal"),
    emailedTo: jsonb("emailed_to").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: created(),
  },
  (t) => [index("project_task_notes_task_idx").on(t.taskId, t.createdAt)],
);

/** A timer running on a task for a person (stopping it makes a time entry) */
export const projectTaskTimers = pgTable(
  "project_task_timers",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => projectTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** Seconds counted before the last start, and when it was paused (null = running): like a phase's timer */
    baseSeconds: integer("base_seconds").notNull().default(0),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

/** A note or a reply to the client on a PHASE (milestone) of a project, like a ticket's activity */
export const projectMilestoneNotes = pgTable(
  "project_milestone_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    milestoneId: uuid("milestone_id")
      .notNull()
      .references(() => projectMilestones.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    kind: text("kind", { enum: ["internal", "reply"] }).notNull().default("internal"),
    emailedTo: jsonb("emailed_to").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: created(),
  },
  (t) => [index("project_milestone_notes_ms_idx").on(t.milestoneId, t.createdAt)],
);

/** The timer of a phase for a person: started when the phase is opened, stopping it makes a time entry */
export const projectMilestoneTimers = pgTable(
  "project_milestone_timers",
  {
    milestoneId: uuid("milestone_id")
      .notNull()
      .references(() => projectMilestones.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** When it last started or was resumed */
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    /** Seconds counted before the last start (a paused timer keeps them) */
    baseSeconds: integer("base_seconds").notNull().default(0),
    /** Set while the timer is paused: it counts nothing */
    pausedAt: timestamp("paused_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.milestoneId, t.userId] })],
);

/** The tasks a time entry of a phase covered, and the status each was left in (a partial step does not finish the task) */
export const timesheetEntryTasks = pgTable(
  "timesheet_entry_tasks",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => timesheetEntries.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => projectTasks.id, { onDelete: "cascade" }),
    statusAfter: text("status_after", { enum: ["todo", "doing", "blocked", "done"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.taskId] })],
);

/** A reminder on a project: a day, a person to remind, a few words; the bell rings that day */
export const projectReminders = pgTable(
  "project_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    remindOn: text("remind_on").notNull(),
    text: text("text").notNull(),
    doneAt: timestamp("done_at", { withTimezone: true }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("project_reminders_project_idx").on(t.projectId, t.remindOn)],
);

/** The thread of a project: what was said and done, newest first */
export const projectNotes = pgTable(
  "project_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    /** Internal = staff only (the default; older notes too); public = also the project's client (client portal › Projets) */
    internal: boolean("internal").notNull().default(true),
    createdAt: created(),
  },
  (t) => [index("project_notes_project_idx").on(t.projectId, t.createdAt)],
);

/** Datto RMM: its sites (one per customer company), each tied to a portal client once accepted */
export const rmmSites = pgTable(
  "rmm_sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    uid: text("uid").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    deviceCount: integer("device_count").notNull().default(0),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("rmm_sites_uid_idx").on(t.uid), index("rmm_sites_client_idx").on(t.clientId)],
);

/** Datto RMM: the devices it manages, copied every 15 minutes (read only) */
export const rmmDevices = pgTable(
  "rmm_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    uid: text("uid").notNull(),
    siteUid: text("site_uid").notNull(),
    hostname: text("hostname").notNull().default(""),
    description: text("description").notNull().default(""),
    ip: text("ip").notNull().default(""),
    externalIp: text("external_ip").notNull().default(""),
    os: text("os").notNull().default(""),
    lastUser: text("last_user").notNull().default(""),
    /** Datto's device type: category (Desktop, Laptop, Server…) and type (Workstation…) */
    category: text("category").notNull().default(""),
    kind: text("kind").notNull().default(""),
    online: boolean("online").notNull().default(false),
    rebootRequired: boolean("reboot_required").notNull().default(false),
    lastSeen: timestamp("last_seen", { withTimezone: true }),
    lastReboot: timestamp("last_reboot", { withTimezone: true }),
    lastAudit: timestamp("last_audit", { withTimezone: true }),
    patchStatus: text("patch_status").notNull().default(""),
    patchesPending: integer("patches_pending").notNull().default(0),
    antivirus: text("antivirus").notNull().default(""),
    antivirusStatus: text("antivirus_status").notNull().default(""),
    warrantyDate: text("warranty_date").notNull().default(""),
    portalUrl: text("portal_url"),
    remoteUrl: text("remote_url"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("rmm_devices_uid_idx").on(t.uid), index("rmm_devices_site_idx").on(t.siteUid)],
);

/** The other people a to-do task is assigned to (the first one is `pipeline_tasks.assignee_id`): a task has one or several */
export const pipelineTaskAssignees = pgTable(
  "pipeline_task_assignees",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => pipelineTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("pipeline_task_assignees_user_idx").on(t.userId)],
);

/** Documentation › Base de connaissances: articles the team writes and reads (a draft is its author's until published) */
export const kbArticles = pgTable(
  "kb_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    /** Free text, to group articles (Microsoft 365, Réseau, Imprimantes…) */
    category: text("category").notNull().default(""),
    /** Plain text, shown as written (paragraphs and lines kept) */
    body: text("body").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    published: boolean("published").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("kb_articles_category_idx").on(t.category), index("kb_articles_updated_idx").on(t.updatedAt)],
);

/** Vente › Ventes: a sales opportunity, from the first lead to won or lost (shared/sales.ts) */
export const salesOpportunities = pgTable(
  "sales_opportunities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The company, as typed (or the CRM client's name when one is picked) */
    companyName: text("company_name").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    /** bni | referral | website | millenium | prospecting | other */
    source: text("source").notNull().default("other"),
    /** recurring (per user per month) | one_time (project, equipment) */
    kind: text("kind").notNull().default("recurring"),
    users: integer("users"),
    ratePerUserCents: integer("rate_per_user_cents").notNull().default(15000),
    oneTimeCents: bigint("one_time_cents", { mode: "number" }),
    /** lead | contact | meeting | quote_sent | won | lost */
    stage: text("stage").notNull().default("lead"),
    /** 0-100, starts at the stage's default */
    probability: integer("probability").notNull().default(10),
    /** YYYY-MM-DD (Québec): created, quote sent, won or lost, next follow-up */
    openedOn: text("opened_on").notNull(),
    quoteSentOn: text("quote_sent_on"),
    closedOn: text("closed_on"),
    nextFollowUp: text("next_follow_up"),
    /** price | timing | incumbent | no_answer | other (when lost) */
    lostReason: text("lost_reason"),
    notes: text("notes"),
    /** The salesperson in charge */
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("sales_opps_stage_idx").on(t.stage, t.closedOn), index("sales_opps_owner_idx").on(t.ownerId), index("sales_opps_follow_idx").on(t.nextFollowUp)],
);

/** Bills from the company's vendors, copied from QuickBooks (Accounting › Paiements fournisseurs): what is due and when */
export const vendorBills = pgTable(
  "vendor_bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The Bill in QuickBooks */
    quickbooksId: text("quickbooks_id").notNull(),
    /** The portal vendor tied to the QuickBooks vendor, when there is one */
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    qbVendorId: text("qb_vendor_id"),
    vendorName: text("vendor_name").notNull(),
    docNumber: text("doc_number"),
    /** YYYY-MM-DD */
    issuedOn: text("issued_on").notNull(),
    dueOn: text("due_on"),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    /** What is still to pay (0 = paid) */
    balanceCents: bigint("balance_cents", { mode: "number" }).notNull().default(0),
    memo: text("memo"),
    qbUpdatedAt: timestamp("qb_updated_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("vendor_bills_quickbooks_idx").on(t.quickbooksId), index("vendor_bills_due_idx").on(t.dueOn), index("vendor_bills_vendor_idx").on(t.vendorId)],
);

/** Vendor credits (QuickBooks "VendorCredit"), read only; kept apart from the bills since QuickBooks ids are per entity */
export const vendorCredits = pgTable(
  "vendor_credits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quickbooksId: text("quickbooks_id").notNull(),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    qbVendorId: text("qb_vendor_id"),
    vendorName: text("vendor_name").notNull(),
    docNumber: text("doc_number"),
    /** YYYY-MM-DD */
    issuedOn: text("issued_on").notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    /** What is left unused (0 = used up) */
    balanceCents: bigint("balance_cents", { mode: "number" }).notNull().default(0),
    memo: text("memo"),
    qbUpdatedAt: timestamp("qb_updated_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("vendor_credits_quickbooks_idx").on(t.quickbooksId), index("vendor_credits_vendor_idx").on(t.vendorId)],
);

/** The company's recurring payments (rent, insurance, subscriptions, payroll…): money out that is not a QuickBooks bill, for the cash forecast */
export const recurringPayments = pgTable(
  "recurring_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** none = the amount is not known yet: left out of the forecast until typed */
    amountCents: bigint("amount_cents", { mode: "number" }),
    /** weekly | monthly | yearly */
    frequency: text("frequency").notNull().default("monthly"),
    /** monthly and yearly: the day of the month (1–31, short months use their last day) */
    dayOfMonth: integer("day_of_month"),
    /** weekly: ISO weekday, 1 = Monday … 7 = Sunday */
    weekday: integer("weekday"),
    /** yearly: the month, 1–12 */
    month: integer("month"),
    /** Where the money comes from: Compte AKAB, Carte de crédit, Marge de crédit… */
    account: text("account"),
    /** How it is paid: Prélèvement, Virement, Carte de crédit… */
    method: text("method"),
    notes: text("notes"),
    /** Already a bill in QuickBooks (counted there): not counted again here */
    inQuickbooks: boolean("in_quickbooks").notNull().default(false),
    /** bank | card | credit_line — the account kind it is paid from (a card payment is one monthly bank event, see the cash flow); none = bank */
    paidFrom: text("paid_from"),
    active: boolean("active").notNull().default(true),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("recurring_payments_name_idx").on(t.name)],
);

/** What the company plans to pay each employee per week (typed by hand): counted as payroll in the cash forecast */
export const payrollPlans = pgTable("payroll_plans", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** The weekly amount planned (cents), whatever the average says; none = not planned */
  weeklyCents: bigint("weekly_cents", { mode: "number" }),
  /** Left out of the forecast while off (a person who left, a leave) */
  active: boolean("active").notNull().default(true),
  updatedAt: updated(),
});

/** Recurring spending found in QuickBooks' history (Accounting › Suivi du cash flow › Détectés): pending ones are projected as estimates, confirmed ones became a recurring payment */
export const cashflowDetections = pgTable(
  "cashflow_detections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "v:<QuickBooks vendor id>" or "n:<normalized name>" */
    vendorKey: text("vendor_key").notNull(),
    vendorName: text("vendor_name").notNull(),
    qbVendorId: text("qb_vendor_id"),
    /** weekly | biweekly | monthly | quarterly | yearly */
    cadence: text("cadence").notNull(),
    /** The usual amount (median), cents */
    amountCents: bigint("amount_cents", { mode: "number" }).notNull().default(0),
    /** Usual day of the month (1–31), or ISO weekday (1–7) for weekly / biweekly */
    day: integer("day"),
    /** Yearly: the month (1–12) */
    month: integer("month"),
    /** The last occurrence seen, YYYY-MM-DD */
    lastDate: text("last_date").notNull(),
    occurrences: integer("occurrences").notNull().default(0),
    /** pending | confirmed | ignored */
    status: text("status").notNull().default("pending"),
    recurringPaymentId: uuid("recurring_payment_id").references(() => recurringPayments.id, { onDelete: "set null" }),
    /** quickbooks (default) | statements (found in the imported bank and card statements) */
    source: text("source").notNull().default("quickbooks"),
    /** statements: the account and kind (bank | card | credit_line) that paid it last, the main category, whether it looks like payroll, one line as seen */
    accountLabel: text("account_label"),
    accountKind: text("account_kind"),
    category: text("category"),
    looksPayroll: boolean("looks_payroll").notNull().default(false),
    /** The amount moves from payment to payment (shown as "variable") */
    variable: boolean("variable").notNull().default(false),
    /** Small frequent shops: found, but not projected until confirmed */
    personal: boolean("personal").notNull().default(false),
    sample: text("sample"),
    /** When the team was told about it (a bell, once) */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("cashflow_detections_vendor_idx").on(t.vendorKey)],
);

/** A procedure (SOP): a step-by-step guide made by recording a screen. Drafts are the author's (and managers'), published ones the team's. */
export const sops = pgTable(
  "sops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** draft | published */
    status: text("status").notNull().default("draft"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sops_status_idx").on(t.status, t.updatedAt)],
);

/** A mark drawn over a step's picture (fractions of its width and height, 0–1); the picture itself is never changed by them */
export type SopMark = { kind: "pin" | "box"; x: number; y: number; w?: number; h?: number };

/** One step of a procedure: a title, a few words, and the screenshot (JPEG or PNG, base64) with its marks */
export const sopSteps = pgTable(
  "sop_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sopId: uuid("sop_id")
      .notNull()
      .references(() => sops.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    image: text("image"),
    imageType: text("image_type"),
    imageWidth: integer("image_width"),
    imageHeight: integer("image_height"),
    marks: jsonb("marks").$type<SopMark[]>().notNull().default([]),
    /** How it was captured: manual | auto | paste | upload | text (no picture) */
    source: text("source").notNull().default("manual"),
    createdAt: created(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sop_steps_sop_idx").on(t.sopId, t.position)],
);

/** The checklist items a time entry of a to-do task covered (which step was worked on, or finished, in that time) */
export const pipelineEntryItems = pgTable(
  "pipeline_entry_items",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => timesheetEntries.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => pipelineChecklist.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.itemId] })],
);

/** The timer of a to-do task for a person: counts while they work on it; stopping it makes an internal time entry */
export const pipelineTaskTimers = pgTable(
  "pipeline_task_timers",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => pipelineTasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    baseSeconds: integer("base_seconds").notNull().default(0),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] })],
);

/**
 * API keys (Bearer) for outside tools such as an AI assistant. A key acts as the person who made it, but only with
 * the rights listed on it (`permissions`, never more than that person has) and read only unless `write` is set.
 * Only the SHA-256 of the key is kept; the key is shown once.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** First characters of the key, to recognise it in the list */
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Who made the key (a master administrator) when it acts as someone else */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    write: boolean("write").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    lastIp: text("last_ip"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Set when the key is an OAuth grant (an app such as claude.ai connected by the person): its tokens are in oauth_tokens */
    oauthClientId: text("oauth_client_id"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("api_keys_hash_idx").on(t.keyHash), index("api_keys_user_idx").on(t.userId)],
);

/** OAuth 2.1 (MCP connectors): apps registered by themselves (RFC 7591), public clients only. */
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: created(),
});

/** Authorization codes: single use, 60 s, only the hash is kept. */
export const oauthCodes = pgTable("oauth_codes", {
  hash: text("hash").primaryKey(),
  clientId: text("client_id").notNull(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
  write: boolean("write").notNull().default(false),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: created(),
});

/** Access and refresh tokens of an OAuth grant (an api_keys row); only the SHA-256 is kept. */
export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    keyId: uuid("key_id")
      .notNull()
      .references(() => apiKeys.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    hash: text("hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    replacedBy: uuid("replaced_by"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("oauth_tokens_hash_idx").on(t.hash), index("oauth_tokens_key_idx").on(t.keyId)],
);

/** Newsletter: addresses that asked to stop receiving it (by its unsubscribe link, or by hand). One row per address. */
export const newsletterOptouts = pgTable("newsletter_optouts", {
  email: text("email").primaryKey(),
  /** link = the person clicked the unsubscribe link, staff = someone at AKAB did it */
  via: text("via").notNull().default("link"),
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Newsletters that were sent (the tool that sends them, such as Grok, records each one through the API): what was said, when, to whom */
export const newsletterIssues = pgTable(
  "newsletter_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subject: text("subject").notNull(),
    /** The content as sent (HTML or text; shown as text, never run) */
    body: text("body").notNull().default(""),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    recipientCount: integer("recipient_count").notNull().default(0),
    /** The addresses it went to, when the sender gives them (to answer "did I get it?") */
    recipients: jsonb("recipients").$type<string[]>().notNull().default([]),
    /** Who recorded it: the API key's name, or the person */
    recordedBy: text("recorded_by").notNull().default(""),
    createdAt: created(),
  },
  (t) => [index("newsletter_issues_sent_idx").on(t.sentAt)],
);

/**
 * An Outlook event moved by hand in a person's day plan (only in the portal: the real event is never touched).
 * `event_key` = the Graph id of the event; the times are minutes of the day.
 */
export const pipelineEventMoves = pgTable(
  "pipeline_event_moves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    eventKey: text("event_key").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    createdAt: created(),
  },
  (t) => [uniqueIndex("pipeline_event_moves_uniq").on(t.userId, t.date, t.eventKey)],
);

/** Credit on a customer's account in QuickBooks (an unapplied payment or a credit memo not used up), copied read only */
export const qbCredits = pgTable(
  "qb_credits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    /** payment | creditmemo */
    kind: text("kind").notNull(),
    qbId: text("qb_id").notNull(),
    ref: text("ref"),
    txnDate: text("txn_date").notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    /** What is left to use (less what an invoice here took and QuickBooks has not applied yet) */
    remainingCents: bigint("remaining_cents", { mode: "number" }).notNull().default(0),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("qb_credits_unique_idx").on(t.kind, t.qbId), index("qb_credits_client_idx").on(t.clientId)],
);

/** A credit of the account taken off an invoice made here, and whether QuickBooks has it applied to that invoice too */
export const invoiceCreditApplications = pgTable(
  "invoice_credit_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => clientInvoices.id, { onDelete: "cascade" }),
    creditId: uuid("credit_id").references(() => qbCredits.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    qbId: text("qb_id").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    paymentId: uuid("payment_id").references(() => invoicePayments.id, { onDelete: "set null" }),
    quickbooksApplyId: text("quickbooks_apply_id"),
    quickbooksError: text("quickbooks_error"),
    createdAt: created(),
  },
  (t) => [index("invoice_credit_apps_invoice_idx").on(t.invoiceId)],
);

/**
 * Dashboard TV: the AI bots shown on the lobby screen. `id` is a stable slug. `nameKey` (lowercase, no accents)
 * keeps names unique. The report key is stored as a SHA-256 hash (to find the bot) and sealed (to show the link).
 */
export const tvBots = pgTable(
  "tv_bots",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    nameKey: text("name_key").notNull(),
    keyHash: text("key_hash").notNull(),
    keySealed: text("key_sealed").notNull(),
    sort: integer("sort").notNull().default(0),
    createdAt: created(),
  },
  (t) => [uniqueIndex("tv_bots_name_key_unique").on(t.nameKey), uniqueIndex("tv_bots_key_hash_unique").on(t.keyHash)],
);

/** Current status of a bot. `updatedAt` is its last report (staleness is worked out from it when read). */
export const tvStatus = pgTable("tv_status", {
  botId: text("bot_id")
    .primaryKey()
    .references(() => tvBots.id, { onDelete: "cascade" }),
  state: text("state").notNull().default("idle"),
  label: text("label"),
  since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: updated(),
});

/**
 * A client user may enter other companies of their chain (the parent, the children) with their own role there: switching company
 * in the portal works as if they had signed in as a user of that company. The home company and role stay on the user.
 */
export const clientUserGrants = pgTable(
  "client_user_grants",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] })],
);

/**
 * Rights adjusted by hand for one company a client user may enter: on top of what the user's home company gives them (inherited by
 * default), a right added (allow) or taken away (deny) in that company only. A denial wins.
 */
export const clientGrantOverrides = pgTable(
  "client_grant_overrides",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    effect: text("effect", { enum: ["allow", "deny"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId, t.permission] })],
);

/** Reports: the built-in ones (key set, made at startup) and the custom ones (name, sources, period). */
export type ReportConfig = { sources?: string[]; period?: 7 | 30 | 90; aiSummary?: boolean };
export const reportDefinitions = pgTable(
  "report_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key"),
    kind: text("kind", { enum: ["builtin", "custom"] }).notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    config: jsonb("config").$type<ReportConfig>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("report_definitions_key_unique").on(t.key)],
);

/** Channels a scheduled run is sent to (each optional). */
export type ReportChannels = { email: string[]; sms: string[]; teams: boolean };
export const reportSchedules = pgTable(
  "report_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reportDefinitions.id, { onDelete: "cascade" }),
    frequency: text("frequency", { enum: ["daily", "weekly", "monthly"] }).notNull(),
    /** HH:MM, Québec time */
    time: text("time").notNull(),
    /** 0 (Sunday) to 6, for a weekly schedule */
    weekday: integer("weekday"),
    /** 1 to 28, for a monthly schedule */
    dayOfMonth: integer("day_of_month"),
    enabled: boolean("enabled").notNull().default(true),
    channels: jsonb("channels").$type<ReportChannels>().notNull().default({ email: [], sms: [], teams: false }),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("report_schedules_next_idx").on(t.enabled, t.nextRunAt)],
);

/** One run of a report: its markdown, the small data behind it, and what each delivery channel answered. */
export const reportRuns = pgTable(
  "report_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reportDefinitions.id, { onDelete: "cascade" }),
    scheduleId: uuid("schedule_id").references(() => reportSchedules.id, { onDelete: "set null" }),
    trigger: text("trigger", { enum: ["manual", "schedule"] }).notNull(),
    status: text("status", { enum: ["running", "ok", "failed"] }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    summary: text("summary").notNull().default(""),
    body: text("body").notNull().default(""),
    data: jsonb("data"),
    error: text("error"),
    delivered: jsonb("delivered"),
    startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("report_runs_report_idx").on(t.reportId, t.startedAt)],
);

/** A staff member's private notes and quick reminders (only its owner ever reads or changes them); a reminder rings the bell once at its time */
export const personalNotes = pgTable(
  "personal_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["note", "reminder"] }).notNull().default("note"),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    remindAt: timestamp("remind_at", { withTimezone: true }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("personal_notes_user_idx").on(t.userId, t.kind)],
);

/**
 * A planned ticket: written now, but it only becomes a real ticket on its day (`show_on`, YYYY-MM-DD Québec). Until then it is in
 * no list, gauge, report or day plan; the only place it shows is Opérations › Planifiés. Fields are kept as typed (names are
 * snapshots, like on a ticket); `ticket_id` / `ticket_number` say which ticket it became.
 */
export const plannedTickets = pgTable(
  "planned_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    showOn: text("show_on").notNull(),
    status: text("status", { enum: ["pending", "released", "canceled"] }).notNull().default("pending"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    companyId: integer("company_id").notNull(),
    companyName: text("company_name").notNull().default(""),
    contactId: text("contact_id"),
    contactName: text("contact_name").notNull().default(""),
    priority: text("priority").notNull(),
    queue: text("queue").notNull().default(""),
    source: text("source").notNull().default("phone"),
    assigneeId: text("assignee_id"),
    assigneeName: text("assignee_name"),
    contractId: text("contract_id"),
    term: text("term", { enum: ["short", "long"] }).notNull().default("short"),
    /** The ticket's due day (YYYY-MM-DD), never before `show_on` */
    dueOn: text("due_on").notNull(),
    checklist: jsonb("checklist").$type<{ text: string; dependsOn?: number | null }[]>().notNull().default([]),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    error: text("error"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("planned_tickets_status_idx").on(t.status, t.showOn)],
);

/** Snapshot of the quote a new-format project was made from (plain data, kept as it was sold) */
export type ProjQuoteSnapshot = {
  number: string;
  title: string;
  status: string;
  totalCents: number;
  lines: { description: string; details: string | null; quantityX100: number; unitPriceCents: number; recurrence: string; optional: boolean }[];
  notes: string | null;
};

/** Projects, new format (Centre de commande › Projets): tasks assigned to the team, notes, and the time logged on them */
export const projProjects = pgTable(
  "proj_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** P-1011… (continues the archive's numbers) */
    number: text("number").notNull().unique(),
    name: text("name").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => users.id, { onDelete: "set null" }),
    contactId: uuid("contact_id").references(() => clientContacts.id, { onDelete: "set null" }),
    status: text("status", { enum: ["planning", "active", "waiting_customer", "waiting_vendor", "delivered", "done", "cancelled"] }).notNull().default("planning"),
    /** YYYY-MM-DD (Québec) */
    startDate: text("start_date"),
    dueDate: text("due_date"),
    /** Hours sold for the project, in hundredths; none = no figure */
    soldHoursX100: integer("sold_hours_x100"),
    description: text("description").notNull().default(""),
    /** Internal only (never printed for the client) */
    salesNotes: text("sales_notes").notNull().default(""),
    quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
    quoteSnapshot: jsonb("quote_snapshot").$type<ProjQuoteSnapshot | null>(),
    /** How its time is billed: hourly (the client's contract rate, else the usual), contract (one contract), special (a rate typed), fixed (one price), bank (hours bought, paid up front) */
    billingMode: text("billing_mode", { enum: ["hourly", "fixed", "bank", "contract", "special"] }).notNull().default("hourly"),
    contractId: uuid("contract_id").references(() => clientContracts.id, { onDelete: "set null" }),
    hourlyRateCents: integer("hourly_rate_cents"),
    fixedPriceCents: integer("fixed_price_cents"),
    bankExpiresOn: text("bank_expires_on"),
    /** When the price sold went to Approbation (once) */
    invoicedAt: timestamp("invoiced_at", { withTimezone: true }),
    /** A deposit invoiced outside the portal (before it, in QuickBooks): taken off the project's invoice like a quote deposit. Before taxes. */
    externalDepositCents: integer("external_deposit_cents"),
    externalDepositNote: text("external_deposit_note"),
    /** The archive project (projects.id) this one was brought from: a project is brought once */
    legacyId: uuid("legacy_id").unique(),
    /** The long-term ticket this project was converted into (projects are being removed): a project is converted once */
    convertedTicketId: bigint("converted_ticket_id", { mode: "number" }),
    convertedAt: timestamp("converted_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
    doneAt: timestamp("done_at", { withTimezone: true }),
    /** Delivered to the client, waiting to be checked and billed (status delivered): when and by whom */
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    deliveredBy: uuid("delivered_by").references(() => users.id, { onDelete: "set null" }),
    /** When the reviewers were told the hours worked passed the hours sold (cleared when back under, so a later crossing tells again) */
    overrunNotifiedAt: timestamp("overrun_notified_at", { withTimezone: true }),
  },
  (t) => [index("proj_projects_status_idx").on(t.status), index("proj_projects_client_idx").on(t.clientId), index("proj_projects_lead_idx").on(t.leadId)],
);

/** Files of a new-format project, kept like a ticket's: they come with a note or a reply (note_id), or wait to be sent with one (null) */
export const projFiles = pgTable(
  "proj_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projProjects.id, { onDelete: "cascade" }),
    noteId: uuid("note_id").references((): AnyPgColumn => projNotes.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull().default("application/octet-stream"),
    size: integer("size").notNull().default(0),
    data: text("data").notNull(),
    /** Who added it (a name, kept when the person is gone) */
    author: text("author").notNull().default(""),
    createdAt: created(),
  },
  (t) => [index("proj_files_project_idx").on(t.projectId), index("proj_files_note_idx").on(t.noteId)],
);

/** The team of a new-format project (the lead is one of them too) */
export const projMembers = pgTable(
  "proj_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projProjects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** A task of a new-format project: a line of the checklist, given to one technician */
export const projTasks = pgTable(
  "proj_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projProjects.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    priority: text("priority", { enum: ["low", "medium", "high", "urgent"] }).notNull().default("medium"),
    status: text("status", { enum: ["todo", "doing", "done"] }).notNull().default("todo"),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    /** YYYY-MM-DD */
    dueDate: text("due_date"),
    position: integer("position").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("proj_tasks_project_idx").on(t.projectId, t.position), index("proj_tasks_assignee_idx").on(t.assigneeId)],
);

/** A note on a new-format project. Internal by default; a reply to the client is emailed (emailedTo: the addresses it went to). */
export const projNotes = pgTable(
  "proj_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projProjects.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    internal: boolean("internal").notNull().default(true),
    emailedTo: jsonb("emailed_to").$type<string[]>().notNull().default([]),
    createdAt: created(),
  },
  (t) => [index("proj_notes_project_idx").on(t.projectId, t.createdAt)],
);

/** A note tags the tasks it is about */
export const projNoteTasks = pgTable(
  "proj_note_tasks",
  {
    noteId: uuid("note_id")
      .notNull()
      .references(() => projNotes.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => projTasks.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.taskId] })],
);

/** The tasks a time entry covered; `done`: that entry finished the task */
export const projTimeTasks = pgTable(
  "proj_time_tasks",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => timesheetEntries.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => projTasks.id, { onDelete: "cascade" }),
    done: boolean("done").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.taskId] }), index("proj_time_tasks_task_idx").on(t.taskId)],
);

/** One running timer per person per project (paused: base_seconds counts, paused_at set) */
export const projTimers = pgTable(
  "proj_timers",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projProjects.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    baseSeconds: integer("base_seconds").notNull().default(0),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

/** The "no activity" reminder of tickets, tasks (to-do) and new-format projects: when the item was last opened or reset, and its own delay in working days (null: the default) */
/** Archive projects whose new-format copy was deleted: the start-up import never brings them back (a manual import clears the mark) */
export const projArchiveSkips = pgTable("proj_archive_skips", {
  legacyId: uuid("legacy_id").primaryKey(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
  deletedBy: uuid("deleted_by").references(() => users.id, { onDelete: "set null" }),
});

export const watchState = pgTable(
  "watch_state",
  {
    kind: text("kind", { enum: ["ticket", "task", "proj"] }).notNull(),
    itemId: text("item_id").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull().defaultNow(),
    days: integer("days"),
  },
  (t) => [primaryKey({ columns: [t.kind, t.itemId] })],
);

/**
 * Opportunités: a lead a technician flags for the sales technician (shared/opps.ts). Not the Ventes pipeline
 * (sales_opportunities): this is the intake and the backlog. Closed ones are archived, never deleted.
 */
export const opps = pgTable(
  "opps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "O-1001": the next one is the highest + 1 */
    number: text("number").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => clientContacts.id, { onDelete: "restrict" }),
    description: text("description").notNull(),
    /** ticket | sales_call | tech_call | onsite | email | other (shared/opps.ts) */
    source: text("source").notNull().default("other"),
    /** quote_only | needs_call (shared/opps.ts) */
    handling: text("handling").notNull().default("quote_only"),
    /** new | working | won | lost | canceled */
    status: text("status").notNull().default("new"),
    /** The sales technician in charge */
    ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** The ticket it came from (no foreign key: a ticket may be a copy of another source); number and title are a snapshot */
    ticketId: bigint("ticket_id", { mode: "number" }),
    ticketNumber: text("ticket_number"),
    ticketTitle: text("ticket_title"),
    lostReason: text("lost_reason"),
    closeNote: text("close_note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: created(),
    updatedAt: updated(),
    takenAt: timestamp("taken_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("opps_number_unique").on(t.number), index("opps_status_idx").on(t.status), index("opps_client_idx").on(t.clientId), index("opps_ticket_idx").on(t.ticketId)],
);

/** What an opportunity became: a quote, a contract, a charge or a project of its client (label = snapshot, built by the server) */
export const oppLinks = pgTable(
  "opp_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    oppId: uuid("opp_id")
      .notNull()
      .references(() => opps.id, { onDelete: "cascade" }),
    /** quote | contract | charge | project (shared/opps.ts) */
    kind: text("kind").notNull(),
    refId: text("ref_id").notNull(),
    label: text("label").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: created(),
  },
  (t) => [uniqueIndex("opp_links_unique").on(t.oppId, t.kind, t.refId)],
);

/** The notes of an opportunity, and the system notes written on each change (authorId null) */
export const oppNotes = pgTable(
  "opp_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    oppId: uuid("opp_id")
      .notNull()
      .references(() => opps.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    /** note | system */
    kind: text("kind").notNull().default("note"),
    text: text("text").notNull(),
    createdAt: created(),
  },
  (t) => [index("opp_notes_opp_idx").on(t.oppId, t.createdAt)],
);

// ── Phone (FreePBX, browser softphone) ──
/** The WebRTC extension of a technician on the PBX (Admin › Intégrations › Téléphonie); the secret is sealed and only given back to its owner */
export const phoneExtensions = pgTable("phone_extensions", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  extension: text("extension").notNull(),
  secret: text("secret").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updated(),
});

/** Vendor cost → what bills it (Accounting › Suivi du cash flow › Coûts vs facturation): a cost item (or every cost of a vendor) tied to a client's contract line, charge, contract, or marked internal */
export const vendorCostLinks = pgTable(
  "vendor_cost_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** A cost item key (recurring:<id>, detection:<id>, bill:<qb id>, itcloud:<id>…) */
    itemKey: text("item_key"),
    /** A rule: every cost of this vendor ("v:<QuickBooks vendor id>" or "n:<normalized name>") */
    vendorKey: text("vendor_key"),
    /** contract_service | charge | contract | internal */
    kind: text("kind").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    targetId: text("target_id"),
    /** The part of the cost this link carries (cents per month), when split between clients */
    shareCents: bigint("share_cents", { mode: "number" }),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("vendor_cost_links_item_idx").on(t.itemKey), index("vendor_cost_links_vendor_idx").on(t.vendorKey)],
);

/** GoDaddy domains (and mailboxes when GoDaddy offers a way to read them), copied read only on a sync */
export const godaddyItems = pgTable(
  "godaddy_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** domain | mailbox */
    kind: text("kind").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    /** YYYY-MM-DD */
    expiresOn: text("expires_on"),
    autoRenew: boolean("auto_renew").notNull().default(false),
    status: text("status").notNull().default(""),
    createdOn: text("created_on"),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("godaddy_items_idx").on(t.kind, t.externalId)],
);

/** Vendor invoices dropped for payment by bank transfer: filed in SharePoint and counted as money out on the due day */
export const vendorDroppedInvoices = pgTable(
  "vendor_dropped_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vendorName: text("vendor_name").notNull(),
    docNumber: text("doc_number"),
    issuedOn: text("issued_on"),
    dueOn: text("due_on"),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull().default(0),
    taxCents: bigint("tax_cents", { mode: "number" }).notNull().default(0),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("CAD"),
    paymentMethod: text("payment_method"),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    category: text("category"),
    folderPath: text("folder_path"),
    fileName: text("file_name"),
    sharepointUrl: text("sharepoint_url"),
    reason: text("reason"),
    /** to_pay | paid */
    status: text("status").notNull().default("to_pay"),
    /** drop | email */
    source: text("source").notNull().default("drop"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [index("vendor_dropped_due_idx").on(t.dueOn), index("vendor_dropped_status_idx").on(t.status)],
);

/** Bank, card and credit-line accounts whose real transactions are imported (never a full account number) */
export const cashAccounts = pgTable(
  "cash_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    label: text("label").notNull(),
    /** bank | card | credit_line */
    kind: text("kind").notNull().default("bank"),
    last4: text("last4"),
    active: boolean("active").notNull().default(true),
    /** Card and credit line: the limit and the balance typed by hand (cents) on `balance_on` (YYYY-MM-DD) */
    creditLimitCents: bigint("credit_limit_cents", { mode: "number" }),
    balanceCents: bigint("balance_cents", { mode: "number" }),
    balanceOn: text("balance_on"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("cash_accounts_label_idx").on(t.label)],
);

/** Real transactions (signed cents: negative = money out). `source_hash` makes an import idempotent. */
export const cashLines = pgTable(
  "cash_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => cashAccounts.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    description: text("description").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    category: text("category").notNull().default("other"),
    /** transfer | card_payment | null: left out of the real spending */
    flag: text("flag"),
    personal: boolean("personal").notNull().default(false),
    counterparty: text("counterparty"),
    sourceHash: text("source_hash").notNull(),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
    importedBy: uuid("imported_by").references(() => users.id, { onDelete: "set null" }),
    importedVia: text("imported_via"),
  },
  (t) => [uniqueIndex("cash_lines_hash_idx").on(t.sourceHash), index("cash_lines_date_idx").on(t.date), index("cash_lines_account_idx").on(t.accountId)],
);

/** Emails of the invoices mailbox already handled (claimed before acting) */
export const vendorInvoiceIntake = pgTable(
  "vendor_invoice_intake",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: text("message_id").notNull(),
    fromAddress: text("from_address"),
    subject: text("subject"),
    status: text("status").notNull().default("processing"),
    note: text("note"),
    droppedId: uuid("dropped_id"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("vendor_invoice_intake_msg_idx").on(t.messageId)],
);

/**
 * The extra groups (roles) of a person, on top of the one on the user row and the default group of their company: a client user's
 * rights are the sum of all their groups, plus their own allowed rights, less their own denied ones.
 */
export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

/**
 * An integration that belongs to one CLIENT (Google, Monday…): AKAB makes it available to the company (`assigned`), the company's own people
 * set it up with their own credentials (kept sealed, never shown again) and turn it on (`enabled`). Nothing is shared between clients.
 */
export const clientIntegrations = pgTable(
  "client_integrations",
  {
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    assigned: boolean("assigned").notNull().default(false),
    enabled: boolean("enabled").notNull().default(false),
    /** The values that are not secret (an identifier, a domain), shown back to the company */
    config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
    /** The secret values, one sealed JSON object */
    secret: text("secret"),
    lastTest: jsonb("last_test").$type<{ ok: boolean; at: string; verified: boolean; detail?: string } | null>(),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.type] })],
);

/** A Monday item tied to a portal ticket (two-way sync, code written per client in server/lib/mondaySync) */
export const mondayLinks = pgTable(
  "monday_links",
  {
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    boardId: text("board_id").notNull(),
    itemId: text("item_id").notNull(),
    ticketId: integer("ticket_id").notNull(),
    /** Monday's own updated_at as of the last sync */
    itemUpdatedAt: text("item_updated_at").notNull().default(""),
    /** Hash of the ticket fields as of the last sync, to know the ticket changed since */
    ticketHash: text("ticket_hash").notNull().default(""),
    url: text("url"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    /** The notes already there when the link was made are not copied: they are marked as seen once, then only new ones travel */
    notesBaselined: boolean("notes_baselined").notNull().default(false),
    /** When the notes of this ticket / item were last compared */
    notesSyncedAt: timestamp("notes_synced_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("monday_links_item_idx").on(t.clientId, t.boardId, t.itemId), uniqueIndex("monday_links_ticket_idx").on(t.ticketId)],
);

/** Notes and Monday updates already carried over (or seen when the link was made), so none travels twice or comes back */
export const mondaySyncedNotes = pgTable(
  "monday_synced_notes",
  {
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    /** note:<portal note id> or update:<Monday update id> */
    ref: text("ref").notNull(),
    /** Which way it went: portal → Monday, Monday → portal, or only seen (baseline) */
    direction: text("direction", { enum: ["toMonday", "toPortal", "seen"] }).notNull(),
    createdAt: created(),
  },
  (t) => [uniqueIndex("monday_synced_notes_idx").on(t.clientId, t.itemId, t.ref)],
);

export const mondaySyncState = pgTable("monday_sync_state", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id, { onDelete: "cascade" }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastOk: boolean("last_ok"),
  lastError: text("last_error"),
  counts: jsonb("counts").$type<Record<string, number>>().notNull().default({}),
  /** Two-way sync starts on this day (YYYY-MM-DD Québec): older Monday items are not brought in, older portal tickets are not sent. null = nothing is sent to Monday and the whole board comes in (as before) */
  syncFrom: text("sync_from"),
  /** Portal tickets made on / after `syncFrom` become items on the Monday board */
  pushPortal: boolean("push_portal").notNull().default(false),
});

/** The alert ticket of a Uniview backup problem (one per customer line while the problem lasts; see server/lib/univiewAuto.ts) */
export const univiewTickets = pgTable(
  "uniview_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The Uniview line: an appliance tag, epb:<customer id>, a domain id */
    lineId: text("line_id").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    ticketId: integer("ticket_id"),
    /** pending (seen once, not confirmed) | open | closed */
    state: text("state").notNull().default("pending"),
    strikes: integer("strikes").notNull().default(1),
    healthyStrikes: integer("healthy_strikes").notNull().default(0),
    signature: text("signature").notNull().default(""),
    includedSupport: boolean("included_support"),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [index("uniview_tickets_line_idx").on(t.lineId, t.state)],
);

/** A technician said "OK, seen" to a backup alert: it does not pop up for them again (a new alert is a new row) */
export const univiewAcks = pgTable(
  "uniview_acks",
  {
    alertId: uuid("alert_id")
      .notNull()
      .references(() => univiewTickets.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.alertId, t.userId] })],
);

/** The latest knowledge graph of the Obsidian vault, produced by graphify and uploaded (see server/routes/graphify.ts). One row is kept. */
export const graphifyGraphs = pgTable("graphify_graphs", {
  id: uuid("id").primaryKey().defaultRandom(),
  graph: jsonb("graph").$type<Record<string, unknown>>().notNull(),
  report: text("report"),
  nodeCount: integer("node_count").notNull().default(0),
  edgeCount: integer("edge_count").notNull().default(0),
  communityCount: integer("community_count").notNull().default(0),
  graphifyVersion: text("graphify_version"),
  uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── AKAB ITDR (identity threat detection and response; shared/itdr.ts) ──────────────────────────────────────────
/** A linked Microsoft 365 tenant watched by ITDR (the own tenant, AKAB's, is virtual: it uses the organisation access of Admin › Intégrations › Microsoft 365) */
export const itdrTenants = pgTable(
  "itdr_tenants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    /** Entra directory (tenant) id and the application (client) id of the app registration made for ITDR in that tenant */
    tenantId: text("tenant_id").notNull(),
    appId: text("app_id").notNull(),
    /** the app's secret, sealed with APP_SECRET, never sent back */
    secret: text("secret").notNull(),
    domain: text("domain"),
    enabled: boolean("enabled").notNull().default(true),
    capabilities: jsonb("capabilities").$type<Record<string, { ok: boolean; error?: string }>>().notNull().default({}),
    lastCollectAt: timestamp("last_collect_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("itdr_tenants_tenant_uq").on(t.tenantId)],
);

/** Sign-ins kept 30 days (tenant = "own" or an itdr_tenants id) */
export const itdrSignins = pgTable(
  "itdr_signins",
  {
    tenant: text("tenant").notNull(),
    id: text("id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    userId: text("user_id").notNull(),
    upn: text("upn").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    ok: boolean("ok").notNull(),
    country: text("country").notNull().default(""),
    ip: text("ip").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.tenant, t.id] }), index("itdr_signins_user_idx").on(t.tenant, t.userId, t.at), index("itdr_signins_at_idx").on(t.tenant, t.at)],
);

/** Alerts raised by the detections (one per fingerprint while it lasts; seen again = count + 1, last seen moves) */
export const itdrAlerts = pgTable(
  "itdr_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenant: text("tenant").notNull(),
    kind: text("kind").notNull(),
    severity: text("severity").notNull(),
    /** open | ack | resolved | false_positive */
    status: text("status").notNull().default("open"),
    title: text("title").notNull(),
    userId: text("user_id"),
    upn: text("upn"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    fingerprint: text("fingerprint").notNull(),
    count: integer("count").notNull().default(1),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    note: text("note"),
    handledBy: uuid("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    /** the alert ticket (queue Alertes) made for it */
    ticketId: integer("ticket_id"),
    ticketNumber: text("ticket_number"),
    /** an administrator gave it to a technician (proposed); the technician confirms by taking charge */
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    takenBy: uuid("taken_by").references(() => users.id, { onDelete: "set null" }),
    takenAt: timestamp("taken_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("itdr_alerts_fp_uq").on(t.tenant, t.fingerprint), index("itdr_alerts_status_idx").on(t.tenant, t.status, t.lastSeenAt)],
);

/** The last full picture of a tenant (users, roles, posture, rules, apps, policies) and the daily history for the trend */
export const itdrSnapshots = pgTable(
  "itdr_snapshots",
  {
    tenant: text("tenant").primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    users: jsonb("users").$type<unknown[]>().notNull().default([]),
    rules: jsonb("rules").$type<unknown[]>().notNull().default([]),
    grants: jsonb("grants").$type<unknown[]>().notNull().default([]),
    policies: jsonb("policies").$type<unknown[]>().notNull().default([]),
    checks: jsonb("checks").$type<unknown[]>().notNull().default([]),
    score: integer("score"),
    /** cursor of the collector: last sign-in / audit time read */
    cursor: jsonb("cursor").$type<Record<string, string>>().notNull().default({}),
  },
);

/** A technician said "seen" to an ITDR alert pop-up (the pop-up leaves their screen; the ticket says who knew) */
export const itdrAlertAcks = pgTable(
  "itdr_alert_acks",
  {
    alertId: uuid("alert_id")
      .notNull()
      .references(() => itdrAlerts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.alertId, t.userId] })],
);

/** Per tenant: how alerts are announced, the automatic playbooks and whether sent mail may be purged (shapes: TenantSettings in shared/itdr.ts) */
export const itdrTenantSettings = pgTable("itdr_tenant_settings", {
  tenant: text("tenant").primaryKey(),
  alerting: jsonb("alerting").$type<Record<string, unknown>>().notNull().default({}),
  playbooks: jsonb("playbooks").$type<Record<string, unknown>>().notNull().default({}),
  purgeEnabled: boolean("purge_enabled").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** What the playbooks and the response buttons did (or would have done in watch mode) */
export const itdrActionLog = pgTable(
  "itdr_action_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenant: text("tenant").notNull(),
    alertId: uuid("alert_id").references(() => itdrAlerts.id, { onDelete: "set null" }),
    userId: text("user_id"),
    upn: text("upn"),
    action: text("action").notNull(),
    /** watch (only logged) | act (playbook did it) | manual (a person clicked) */
    mode: text("mode").notNull(),
    ok: boolean("ok").notNull(),
    error: text("error"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("itdr_action_log_idx").on(t.tenant, t.at)],
);

/** A new ticket nobody touched for hours was flagged in the Teams channel (one row per ticket, so the warning is never repeated by accident) */
export const staleTicketWarnings = pgTable("stale_ticket_warnings", {
  ticketId: integer("ticket_id").primaryKey(),
  warnedAt: timestamp("warned_at", { withTimezone: true }).notNull().defaultNow(),
  count: integer("count").notNull().default(1),
});

/** A retro scan: re-reading the last N days of sign-ins and audit of a tenant with every detection, to find what the live collector missed */
export const itdrRetroScans = pgTable(
  "itdr_retro_scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenant: text("tenant").notNull(),
    /** from / to day (YYYY-MM-DD, UTC) and the number of days asked */
    fromDay: text("from_day").notNull(),
    toDay: text("to_day").notNull(),
    days: integer("days").notNull(),
    /** running | done | failed */
    status: text("status").notNull().default("running"),
    /** 0..100 */
    progress: integer("progress").notNull().default(0),
    step: text("step"),
    error: text("error"),
    /** RetroResult (shared/itdr.ts) once done */
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("itdr_retro_tenant_idx").on(t.tenant, t.startedAt)],
);

/**
 * HexaPulse: the AKAB agent (our own RMM). One row per computer that reports to the portal. The agent itself is still to be built:
 * the table is ready so the page can already tell what is synced from Datto RMM, from HexaPulse or from both.
 * `token_hash` = SHA-256 of the device token (never the token); `rmm_device_uid` = the Datto device it was tied to (by hand or by host name).
 */
export const hexapulseAgents = pgTable(
  "hexapulse_agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    hostname: text("hostname").notNull().default(""),
    os: text("os").notNull().default(""),
    osVersion: text("os_version").notNull().default(""),
    arch: text("arch").notNull().default(""),
    agentVersion: text("agent_version").notNull().default(""),
    ip: text("ip").notNull().default(""),
    lastUser: text("last_user").notNull().default(""),
    /** Windows / macOS / Linux, laptop / desktop / server, as the agent reports it */
    platform: text("platform").notNull().default(""),
    kind: text("kind").notNull().default(""),
    cpu: text("cpu").notNull().default(""),
    ramMb: integer("ram_mb").notNull().default(0),
    diskTotalGb: integer("disk_total_gb").notNull().default(0),
    diskFreeGb: integer("disk_free_gb").notNull().default(0),
    rebootRequired: boolean("reboot_required").notNull().default(false),
    lastSeen: timestamp("last_seen", { withTimezone: true }),
    rmmDeviceUid: text("rmm_device_uid"),
    tokenHash: text("token_hash"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("hexapulse_agents_token_idx").on(t.tokenHash), index("hexapulse_agents_client_idx").on(t.clientId)],
);

/**
 * HexaPulse deployment keys: one reusable key per client, to install the agent on many computers (GPO, Intune, an RMM script).
 * Only the SHA-256 is kept; `prefix` is the first characters, shown to tell keys apart. Each computer that enrols gets its own device token.
 */
export const hexapulseDeployKeys = pgTable(
  "hexapulse_deploy_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull().default(""),
    keyHash: text("key_hash").notNull(),
    prefix: text("prefix").notNull(),
    /** null = no limit */
    maxUses: integer("max_uses"),
    uses: integer("uses").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
  },
  (t) => [uniqueIndex("hexapulse_deploy_keys_hash_idx").on(t.keyHash), index("hexapulse_deploy_keys_client_idx").on(t.clientId)],
);


// ── Commandes: equipment ordered for a client's ticket, received, labelled and handed over ──
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "C-1001": the highest + 1 */
    number: text("number").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    /** The portal ticket it is for (no foreign key, like opps); number and title are a snapshot */
    ticketId: bigint("ticket_id", { mode: "number" }).notNull(),
    ticketNumber: text("ticket_number"),
    ticketTitle: text("ticket_title"),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    vendorName: text("vendor_name").notNull().default(""),
    vendorRef: text("vendor_ref").notNull().default(""),
    orderedOn: text("ordered_on"),
    expectedOn: text("expected_on"),
    tracking: text("tracking").notNull().default(""),
    notes: text("notes").notNull().default(""),
    /** draft | ordered | partial | received | canceled */
    status: text("status").notNull().default("draft"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [uniqueIndex("orders_number_unique").on(t.number), index("orders_status_idx").on(t.status), index("orders_client_idx").on(t.clientId), index("orders_ticket_idx").on(t.ticketId)],
);

export const orderLines = pgTable(
  "order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    storeProductId: uuid("store_product_id").references(() => storeProducts.id, { onDelete: "set null" }),
    sku: text("sku"),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    quantity: integer("quantity").notNull().default(1),
    unitCostCents: integer("unit_cost_cents").notNull().default(0),
    unitPriceCents: integer("unit_price_cents").notNull().default(0),
    billable: boolean("billable").notNull().default(true),
    receivedQty: integer("received_qty").notNull().default(0),
    /** The ticket charge made when the order was placed */
    chargeId: uuid("charge_id").references(() => ticketCharges.id, { onDelete: "set null" }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [index("order_lines_order_idx").on(t.orderId)],
);

/** One unit received: its serial, when and by whom, the stock receipt / serial it became, and whether it left the office */
export const orderUnits = pgTable(
  "order_units",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lineId: uuid("line_id")
      .notNull()
      .references(() => orderLines.id, { onDelete: "cascade" }),
    serial: text("serial"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    receivedBy: uuid("received_by").references(() => users.id, { onDelete: "set null" }),
    receiptId: uuid("receipt_id").references(() => storeReceipts.id, { onDelete: "set null" }),
    storeSerialId: uuid("store_serial_id").references(() => storeSerials.id, { onDelete: "set null" }),
    handedOverAt: timestamp("handed_over_at", { withTimezone: true }),
    labelPrintedAt: timestamp("label_printed_at", { withTimezone: true }),
  },
  (t) => [index("order_units_line_idx").on(t.lineId)],
);

// ---------------------------------------------------------------------------
// Fleet (vehicle tracking, Teltonika over TCP). Settings live in `integrations` (provider "fleet").
// ---------------------------------------------------------------------------

export const fleetVehicles = pgTable("fleet_vehicles", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  plate: text("plate").notNull().default(""),
  make: text("make").notNull().default(""),
  model: text("model").notNull().default(""),
  year: integer("year"),
  ev: boolean("ev").notNull().default(false),
  driverUserId: uuid("driver_user_id").references(() => users.id, { onDelete: "set null" }),
  homeLat: doublePrecision("home_lat"),
  homeLon: doublePrecision("home_lon"),
  homeRadiusM: integer("home_radius_m").notNull().default(150),
  homeAddress: text("home_address").notNull().default(""),
  notes: text("notes").notNull().default(""),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
});

export const fleetTrackers = pgTable(
  "fleet_trackers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => fleetVehicles.id, { onDelete: "cascade" }),
    imei: text("imei").notNull(),
    model: text("model").notNull().default(""),
    active: boolean("active").notNull().default(true),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    lastIp: text("last_ip"),
    firmware: text("firmware"),
  },
  (t) => [uniqueIndex("fleet_trackers_imei_unique").on(t.imei), index("fleet_trackers_vehicle_idx").on(t.vehicleId)],
);

export const fleetZones = pgTable("fleet_zones", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lon: doublePrecision("lon").notNull(),
  radiusM: integer("radius_m").notNull(),
  active: boolean("active").notNull().default(true),
});

export const fleetPositions = pgTable(
  "fleet_positions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => fleetVehicles.id, { onDelete: "cascade" }),
    trackerId: uuid("tracker_id")
      .notNull()
      .references(() => fleetTrackers.id, { onDelete: "cascade" }),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    lat: doublePrecision("lat").notNull(),
    lon: doublePrecision("lon").notNull(),
    altitude: integer("altitude"),
    angle: integer("angle"),
    satellites: integer("satellites"),
    speedKmh: integer("speed_kmh"),
    gpsValid: boolean("gps_valid").notNull().default(true),
    ignition: boolean("ignition"),
    moving: boolean("moving"),
    tsFixed: boolean("ts_fixed").notNull().default(false),
    io: jsonb("io").$type<Record<string, number>>().notNull().default({}),
  },
  (t) => [uniqueIndex("fleet_positions_tracker_ts_unique").on(t.trackerId, t.ts), index("fleet_positions_vehicle_ts_idx").on(t.vehicleId, t.ts.desc())],
);

export const fleetState = pgTable("fleet_state", {
  vehicleId: uuid("vehicle_id")
    .primaryKey()
    .references(() => fleetVehicles.id, { onDelete: "cascade" }),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  lat: doublePrecision("lat"),
  lon: doublePrecision("lon"),
  speedKmh: integer("speed_kmh"),
  angle: integer("angle"),
  moving: boolean("moving"),
  ignition: boolean("ignition"),
  outsideSince: timestamp("outside_since", { withTimezone: true }),
  values: jsonb("values").$type<Record<string, unknown>>().notNull().default({}),
  dtcKnown: jsonb("dtc_known").$type<string[]>().notNull().default([]),
  updatedAt: updated(),
});

export const fleetTrips = pgTable(
  "fleet_trips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => fleetVehicles.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    startLat: doublePrecision("start_lat"),
    startLon: doublePrecision("start_lon"),
    endLat: doublePrecision("end_lat"),
    endLon: doublePrecision("end_lon"),
    km: real("km").notNull().default(0),
    durationS: integer("duration_s").notNull().default(0),
    maxSpeedKmh: integer("max_speed_kmh").notNull().default(0),
    points: integer("points").notNull().default(0),
  },
  (t) => [index("fleet_trips_vehicle_idx").on(t.vehicleId, t.startedAt)],
);

export const fleetAlerts = pgTable(
  "fleet_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => fleetVehicles.id, { onDelete: "cascade" }),
    /** off_zone | unplugged | silence | dtc | soc_low | v12_low */
    type: text("type").notNull(),
    key: text("key").notNull().default(""),
    severity: text("severity").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    ackedBy: uuid("acked_by").references(() => users.id, { onDelete: "set null" }),
    ackedAt: timestamp("acked_at", { withTimezone: true }),
    closeReason: text("close_reason"),
  },
  (t) => [
    uniqueIndex("fleet_alerts_open_unique").on(t.vehicleId, t.type, t.key).where(sql`${t.endedAt} is null`),
    index("fleet_alerts_vehicle_idx").on(t.vehicleId, t.startedAt),
  ],
);

export const fleetPermits = pgTable(
  "fleet_permits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => fleetVehicles.id, { onDelete: "cascade" }),
    /** period | place */
    kind: text("kind").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    radiusM: integer("radius_m"),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: created(),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    canceledBy: uuid("canceled_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("fleet_permits_vehicle_idx").on(t.vehicleId, t.startsAt)],
);

export const fleetDaily = pgTable(
  "fleet_daily",
  {
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => fleetVehicles.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD, Québec day */
    day: text("day").notNull(),
    odometerKm: real("odometer_km"),
    km: real("km").notNull().default(0),
    maxSpeedKmh: integer("max_speed_kmh"),
    socMin: real("soc_min"),
    socMax: real("soc_max"),
    v12Min: real("v12_min"),
    v12Max: real("v12_max"),
    positions: integer("positions").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.vehicleId, t.day] })],
);

// ---------------------------------------------------------------------------
// Process map (Carte des processus): master administrators only.
// ---------------------------------------------------------------------------

export const processNodes = pgTable(
  "process_nodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    parentId: uuid("parent_id").references((): AnyPgColumn => processNodes.id, { onDelete: "restrict" }),
    /** root | branch | process | step */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    ownerRole: text("owner_role").notNull().default(""),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    tools: text("tools").notNull().default(""),
    trigger: text("trigger").notNull().default(""),
    output: text("output").notNull().default(""),
    frequency: text("frequency").notNull().default(""),
    /** manual | partial | auto | null (not evaluated; root and branch: always null) */
    automation: text("automation"),
    x: real("x").notNull().default(0),
    y: real("y").notNull().default(0),
    width: real("width"),
    height: real("height"),
    color: text("color"),
    position: integer("position").notNull().default(0),
    createdAt: created(),
    updatedAt: updated(),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("process_nodes_parent_idx").on(t.parentId), uniqueIndex("process_nodes_one_root").on(t.kind).where(sql`${t.kind} = 'root'`)],
);

export const processEdges = pgTable(
  "process_edges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id").notNull().references(() => processNodes.id, { onDelete: "cascade" }),
    targetId: uuid("target_id").notNull().references(() => processNodes.id, { onDelete: "cascade" }),
    label: text("label"),
    /** flow | data | trigger */
    kind: text("kind").notNull().default("flow"),
    createdAt: created(),
  },
  (t) => [uniqueIndex("process_edges_unique").on(t.sourceId, t.targetId, t.kind), index("process_edges_target_idx").on(t.targetId)],
);

export const processIdeas = pgTable(
  "process_ideas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nodeId: uuid("node_id").notNull().references(() => processNodes.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    /** low | medium | high | critical */
    priority: text("priority").notNull().default("medium"),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
    /** idea | planned | doing | done | dropped */
    status: text("status").notNull().default("idea"),
    taskId: uuid("task_id").references(() => pipelineTasks.id, { onDelete: "set null" }),
    gain: text("gain"),
    position: integer("position").notNull().default(0),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("process_ideas_node_idx").on(t.nodeId)],
);

export const processLinks = pgTable(
  "process_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    nodeId: uuid("node_id").notNull().references(() => processNodes.id, { onDelete: "cascade" }),
    /** module | sop | kb | task | list | workflow | url */
    kind: text("kind").notNull(),
    ref: text("ref").notNull(),
    label: text("label").notNull().default(""),
    createdAt: created(),
  },
  (t) => [index("process_links_node_idx").on(t.nodeId)],
);
