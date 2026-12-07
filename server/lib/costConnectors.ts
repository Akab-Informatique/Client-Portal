import { and, eq, gte } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { godaddyReady, godaddySettings } from "./godaddy.ts";
import { itcloudReady, itcloudSettings } from "./itcloud.ts";
import { addDays, normName, vendorKeyOf } from "./recurringDetect.ts";

/**
 * Cost connectors (Coûts fournisseurs vs facturation): each one gathers the vendor costs of one source as read-only
 * `CostItem`s. A vendor portal (GoDaddy, Microsoft partner billing…) plugs in by adding one connector to `CONNECTORS`;
 * nothing here ever writes to a vendor or to QuickBooks.
 */
export type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly" | "once";

export type CostItem = {
  /** Stable key: recurring:<id>, detection:<id>, bill:<QuickBooks id>, itcloud:<service id> */
  key: string;
  connector: string;
  /** "v:<QuickBooks vendor id>" or "n:<normalized name>" */
  vendorKey: string;
  vendorName: string;
  label: string;
  amountCents: number;
  cadence: Cadence;
  /** The amount per month (a one-off bill is shown as is) */
  monthlyCents: number;
  /** YYYY-MM-DD: the last / next date of the cost */
  date: string;
  /** What the vendor says about the client (a customer name, a domain…) */
  clientHint?: string;
  /** Tied by itself to what bills it (the ITCloud line of a contract) */
  auto?: { kind: "contract_service" | "charge" | "contract"; clientId: string; targetId: string };
  /** Nothing to bill here, and why (ITCloud bills that customer directly) */
  covered?: string;
  /** YYYY-MM-DD: when the thing bought expires (a domain) */
  expires?: string;
  /** The amount is not known (GoDaddy gives none): shown as "montant inconnu" */
  amountUnknown?: boolean;
};

export interface CostConnector {
  key: string;
  label: { fr: string; en: string };
  ready(): Promise<boolean>;
  items(opts: { since: string }): Promise<CostItem[]>;
}

export const monthlyOf = (cents: number, cadence: Cadence) => {
  switch (cadence) {
    case "weekly":
      return Math.round((cents * 52) / 12);
    case "biweekly":
      return Math.round((cents * 26) / 12);
    case "quarterly":
      return Math.round(cents / 3);
    case "yearly":
      return Math.round(cents / 12);
    default:
      return cents;
  }
};

const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const money = (c: number) => `${(c / 100).toFixed(2).replace(".", ",")} $`;

const recurring: CostConnector = {
  key: "recurring",
  label: { fr: "Paiements récurrents", en: "Recurring payments" },
  ready: async () => true,
  async items() {
    const rows = await db().select().from(schema.recurringPayments).where(and(eq(schema.recurringPayments.active, true), eq(schema.recurringPayments.inQuickbooks, false)));
    const out: CostItem[] = [];
    for (const r of rows) {
      if (!r.amountCents || r.amountCents <= 0) continue;
      const cadence: Cadence = r.frequency === "weekly" || r.frequency === "quarterly" || r.frequency === "yearly" ? r.frequency : "monthly";
      out.push({
        key: `recurring:${r.id}`,
        connector: "recurring",
        vendorKey: vendorKeyOf(null, r.name),
        vendorName: r.name,
        label: r.name,
        amountCents: r.amountCents,
        cadence,
        monthlyCents: monthlyOf(r.amountCents, cadence),
        date: r.updatedAt.toISOString().slice(0, 10),
      });
    }
    return out;
  },
};

const detection: CostConnector = {
  key: "detection",
  label: { fr: "Détectés dans QuickBooks", en: "Detected in QuickBooks" },
  ready: async () => true,
  async items() {
    const rows = await db().select().from(schema.cashflowDetections).where(eq(schema.cashflowDetections.status, "pending"));
    return rows.map((r) => {
      const cadence = r.cadence as Cadence;
      return {
        key: `detection:${r.id}`,
        connector: "detection",
        vendorKey: r.vendorKey,
        vendorName: r.vendorName,
        label: `${r.vendorName} (${cadence})`,
        amountCents: r.amountCents,
        cadence,
        monthlyCents: monthlyOf(r.amountCents, cadence),
        date: r.lastDate,
      };
    });
  },
};

const bill: CostConnector = {
  key: "bill",
  label: { fr: "Factures fournisseurs", en: "Vendor bills" },
  ready: async () => true,
  async items({ since }) {
    const rows = await db().select().from(schema.vendorBills).where(gte(schema.vendorBills.issuedOn, since));
    return rows
      .filter((r) => r.totalCents > 0)
      .map((r) => ({
        key: `bill:${r.quickbooksId}`,
        connector: "bill",
        vendorKey: vendorKeyOf(r.qbVendorId, r.vendorName),
        vendorName: r.vendorName,
        label: `${r.vendorName}${r.docNumber ? ` #${r.docNumber}` : ""}${r.memo ? ` — ${r.memo.slice(0, 60)}` : ""}`,
        amountCents: r.totalCents,
        cadence: "once" as const,
        monthlyCents: r.totalCents,
        date: r.issuedOn,
      }));
  },
};

const itcloud: CostConnector = {
  key: "itcloud",
  label: { fr: "ITCloud", en: "ITCloud" },
  ready: async () => itcloudReady(await itcloudSettings()),
  async items() {
    const d = db();
    const [rows, lines, links] = await Promise.all([
      d.select().from(schema.itcloudServices),
      d
        .select({ id: schema.contractServices.id, externalId: schema.contractServices.externalId, clientId: schema.clientContracts.clientId })
        .from(schema.contractServices)
        .innerJoin(schema.clientContracts, eq(schema.clientContracts.id, schema.contractServices.contractId))
        .where(eq(schema.contractServices.source, "itcloud")),
      d.select().from(schema.itcloudClients),
    ]);
    const lineOf = new Map(lines.map((l) => [l.externalId, l]));
    const direct = new Set(links.filter((l) => l.directBilled).map((l) => l.itcloudId));
    const out: CostItem[] = [];
    for (const r of rows) {
      if (!/^active$/i.test(r.status) || r.amountCents <= 0) continue;
      const cadence: Cadence = /^(annual|year)/i.test(r.billingCycle) ? "yearly" : "monthly";
      const line = lineOf.get(String(r.serviceId));
      out.push({
        key: `itcloud:${r.serviceId}`,
        connector: "itcloud",
        vendorKey: "n:itcloud",
        vendorName: "ITCloud",
        label: `${r.product}${r.quantity > 1 ? ` × ${r.quantity}` : ""} — ${r.clientName} (${money(r.amountCents)})`,
        amountCents: r.amountCents,
        cadence,
        monthlyCents: monthlyOf(r.amountCents, cadence),
        date: ([r.nextInvoiceDate, r.registrationDate].find((d) => d && /^\d{4}-\d{2}-\d{2}/.test(d) && !d.startsWith("0000")) ?? r.seenAt.toISOString()).slice(0, 10),
        clientHint: r.clientName,
        ...(line ? { auto: { kind: "contract_service" as const, clientId: line.clientId, targetId: line.id } } : {}),
        ...(direct.has(r.itcloudClientId) ? { covered: "direct_billed" } : {}),
      });
    }
    return out;
  },
};

const godaddy: CostConnector = {
  key: "godaddy",
  label: { fr: "GoDaddy", en: "GoDaddy" },
  ready: async () => godaddyReady(await godaddySettings()),
  async items() {
    const rows = await db().select().from(schema.godaddyItems);
    return rows.map((r) => ({
      key: `godaddy:${r.externalId}`,
      connector: "godaddy",
      vendorKey: "n:godaddy",
      vendorName: "GoDaddy",
      label: `${r.kind === "mailbox" ? "Boîte" : "Domaine"} ${r.name}${r.autoRenew ? "" : " (sans renouvellement auto)"}`,
      // GoDaddy's API gives no price: linked or marked internal, amount unknown
      amountCents: 0,
      amountUnknown: true,
      cadence: "yearly" as const,
      monthlyCents: 0,
      date: r.expiresOn ?? r.seenAt.toISOString().slice(0, 10),
      clientHint: r.name,
      ...(r.expiresOn ? { expires: r.expiresOn } : {}),
    }));
  },
};

/** Add a vendor portal's connector here */
export const CONNECTORS: CostConnector[] = [recurring, detection, bill, itcloud, godaddy];

export const sinceOf = (days: number) => addDays(todayQc(), -days);
export { normName };
