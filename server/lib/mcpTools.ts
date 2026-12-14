import { z } from "zod";
import { blocked } from "./apiKeys.ts";
import { config } from "../config.ts";

/**
 * The tools of the portal's MCP server (/api/mcp). Each one only calls the portal's own HTTP routes through `call`
 * (the same key, so every right, validation, rate limit, audit and side effect stays the route's own). Nothing here
 * touches the database. A tool says the right it needs (hidden from tools/list when the key lacks it) and whether it writes.
 */
export class McpToolError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export type Call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, opts?: { query?: Record<string, string | number | boolean | null | undefined>; body?: unknown }) => Promise<any>;

export type Tool = {
  name: string;
  title: string;
  description: string;
  /** the right the key must carry (the route checks it again); "" = any key */
  right: string;
  /** more rights the key must also carry for the tool to be offered */
  alsoRights?: string[];
  write: boolean;
  /** destructive: deletes or voids; openWorld: may email someone or send to QuickBooks */
  destructive?: boolean;
  openWorld?: boolean;
  schema: z.ZodObject<z.ZodRawShape>;
  run: (a: any, call: Call, ctx: ToolCtx) => Promise<unknown>;
};

/** What the server gives a tool besides `call`: the portal's registered routes */
export type ToolCtx = { routes: () => { method: string; path: string }[] };

const SAFE_PATH = (p: string) => p.startsWith("/api/") && !p.startsWith("/api/mcp") && p.length <= 500 && !p.includes("..") && !/[\s\\#]/.test(p) && !p.includes("?") && !p.includes("//");
function checkPath(path: string, method: string) {
  if (!SAFE_PATH(path)) throw new McpToolError("bad_path", "Chemin refusé : il doit commencer par /api/ (sans /api/mcp, '..', '?' ni hôte).", 400);
  if (blocked(path, method)) throw new McpToolError("api_key_forbidden_path", "Cette partie du portail n'est pas accessible avec une clé.", 403);
}
const API_QUERY = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional();
const cutJson = (data: unknown) => {
  const s = JSON.stringify(data ?? { ok: true });
  return s.length > 100_000 ? { truncated: true, note: "Réponse coupée à 100 Ko : utiliser des filtres / query pour réduire.", partial: s.slice(0, 100_000) } : data ?? { ok: true };
};

const PRE = "The user speaks French; answer them in French. ";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const uuid = z.string().min(8).max(60);
const fold = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
const pick = (o: Record<string, any> | null | undefined, keys: string[]) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o![k]]));
const nameOf = (p: any) => (p && typeof p === "object" ? { id: p.id, name: p.name } : p);

const ticketRow = (t: any) => ({
  id: t.id,
  number: t.number,
  title: t.title,
  client: t.company?.name,
  companyId: t.company?.id,
  contact: t.contact,
  status: t.statusLabel ?? t.status,
  statusValue: t.status,
  priority: t.priorityLabel ?? t.priority,
  assignee: nameOf(t.assignee),
  dueAt: t.dueAt,
  excerpt: t.excerpt,
});

/** Québec calendar day (YYYY-MM-DD) n days from today */
function qcDay(plus = 0): string {
  const d = new Date(Date.now() + plus * 86400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** One ticket's id from an id or a number (T20261012.0001) */
async function ticketId(call: Call, ref: string): Promise<number> {
  if (/^\d+$/.test(ref)) return Number(ref);
  const r = await call("GET", "/api/tickets/search", { query: { q: ref } });
  const hit = (r.items ?? []).find((t: any) => fold(t.number) === fold(ref));
  if (!hit) throw new McpToolError("not_found", `Billet introuvable : ${ref}`, 404);
  return hit.id;
}

async function ticketOptions(call: Call) {
  const r = await call("GET", "/api/tickets", { query: { view: "mine" } });
  const f = r.facets ?? {};
  const ch = (x: any) => ({ value: x.value, label: x.label ?? x.value, kind: x.kind });
  return {
    statuses: (f.statuses ?? []).map(ch),
    priorities: (f.priorities ?? []).map(ch),
    queues: (f.queues ?? []).map(ch),
    technicians: (f.technicians ?? []).map((p: any) => ({ id: p.id, name: p.name })),
  };
}

const lineIn = z.object({
  description: z.string().trim().min(1).max(2000).describe("The line's name"),
  details: z.string().trim().max(2000).optional().describe("Longer text printed under the name"),
  quantity: z.number().positive().max(1_000_000).default(1),
  unitPrice: z.number().min(0).max(10_000_000).default(0).describe("Price per unit, in dollars"),
  unitCost: z.number().min(0).max(10_000_000).default(0).describe("Our cost per unit, in dollars (internal)"),
  discountPercent: z.number().min(0).max(100).default(0),
  taxable: z.boolean().default(true),
  optional: z.boolean().default(false).describe("Shown but not counted in the totals"),
  recurrence: z.enum(["once", "monthly", "yearly"]).default("once"),
  serviceId: z.string().max(60).optional().describe("From search_quote_items"),
  productId: z.string().max(60).optional().describe("From search_quote_items"),
  sku: z.string().max(60).optional(),
});

function quoteHead() {
  return {
    clientId: uuid.optional().describe("CRM client id from search_clients (or give prospectName)"),
    prospectName: z.string().trim().max(200).optional().describe("A prospect who is not a client yet"),
    contactName: z.string().trim().max(200).optional(),
    contactEmail: z.string().trim().max(254).optional(),
    title: z.string().trim().max(200).optional(),
    saleType: z.enum(["fixed", "bank", "hourly"]).optional().describe("How project work is billed: fixed price, bank of hours or hourly"),
    validUntil: day.optional(),
    notes: z.string().trim().max(4000).optional().describe("Notes printed on the quote"),
    internalNotes: z.string().trim().max(4000).optional(),
    preparedById: z.string().max(60).optional().describe("Technician id (default: the key's person)"),
  };
}

const cents = (d: number) => Math.round(d * 100);
function lineBody(l: z.infer<typeof lineIn>) {
  return {
    description: l.description,
    details: l.details ?? null,
    quantityX100: Math.max(1, Math.round(l.quantity * 100)),
    unitPriceCents: cents(l.unitPrice),
    unitCostCents: cents(l.unitCost),
    discountX100: Math.round(l.discountPercent * 100),
    taxable: l.taxable,
    optional: l.optional,
    recurrence: l.recurrence,
    serviceId: l.serviceId ?? null,
    productId: l.productId ?? null,
    sku: l.sku ?? null,
  };
}
function quoteBody(a: Record<string, any>, partial = false) {
  const o: Record<string, unknown> = {};
  for (const k of ["clientId", "prospectName", "contactName", "contactEmail", "title", "saleType", "validUntil", "notes", "internalNotes", "preparedById", "prospectName"]) if (a[k] !== undefined) o[k] = a[k];
  if (!partial) o.lines = (a.lines ?? []).map(lineBody);
  return o;
}
const lineOut = (l: any) => ({
  description: l.description,
  details: l.details,
  quantity: l.quantityX100 / 100,
  unitPrice: l.unitPriceCents / 100,
  unitCost: l.unitCostCents / 100,
  discountPercent: l.discountX100 / 100,
  taxable: l.taxable,
  optional: l.optional,
  recurrence: l.recurrence,
  serviceId: l.serviceId,
  productId: l.productId,
  sku: l.sku,
});

/** An RMM device without its IP, links or ids */
const deviceOut = (d: any) => pick(d, ["hostname", "description", "siteName", "os", "lastUser", "category", "kind", "online", "rebootRequired", "lastSeen", "lastReboot", "patchStatus", "patchesPending", "antivirus", "antivirusStatus", "warrantyDate"]);

export const TOOLS: Tool[] = [
  {
    name: "search_clients",
    title: "Search clients",
    description: PRE + "Find portal clients by name, code, email or phone (accents and case ignored). Returns at most 20 with their ids: use `id` in the other tools.",
    right: "crm.view",
    write: false,
    schema: z.object({ q: z.string().trim().min(1).max(100).describe("Part of the client name, code, email or phone") }),
    async run({ q }, call) {
      const all: any[] = await call("GET", "/api/crm/clients");
      const words = fold(q).split(/\s+/).filter(Boolean);
      const hits = all.filter((c) => c.active !== false && words.every((w) => fold(`${c.name} ${c.code} ${c.email} ${c.phone} ${c.billingEmail}`).includes(w)));
      return { total: hits.length, clients: hits.slice(0, 20).map((c) => pick(c, ["id", "name", "code", "email", "phone", "city", "openTickets", "contacts", "contracts", "parentName"])) };
    },
  },
  {
    name: "get_client",
    title: "Get a client",
    description: PRE + "One client with its info, its contacts (with the `contactId` to give to create_ticket) and its contracts. `id` comes from search_clients.",
    right: "crm.view",
    write: false,
    schema: z.object({ id: uuid.describe("Client id from search_clients") }),
    async run({ id }, call) {
      const client = await call("GET", `/api/crm/clients/${encodeURIComponent(id)}`);
      const soft = async (fn: () => Promise<any>) => {
        try {
          return await fn();
        } catch {
          return null;
        }
      };
      const c = client.client ?? client;
      const [contacts, contracts] = await Promise.all([
        c.autotaskId != null ? soft(() => call("GET", `/api/tickets/companies/${c.autotaskId}/contacts`)) : Promise.resolve(null),
        soft(() => call("GET", `/api/crm/clients/${encodeURIComponent(id)}/contracts`)),
      ]);
      return {
        client: pick(c, ["id", "name", "code", "email", "phone", "address", "city", "province", "postalCode", "website", "active", "autotaskId", "parentId", "notes"]),
        contacts,
        contracts: Array.isArray(contracts) ? contracts.slice(0, 30).map((k: any) => pick(k, ["id", "name", "type", "typeKey", "active", "billingMode", "startDate", "endDate", "hourlyRate", "monthlyRate", "isDefault", "supportDefault"])) : contracts,
      };
    },
  },
  {
    name: "list_ticket_options",
    title: "Ticket statuses, priorities, technicians, queues",
    description: PRE + "The valid values for tickets: statuses, priorities and queues (use `value`), and technicians (use `id` as assigneeId). Call this before create_ticket or update_ticket when unsure of a value.",
    right: "tickets.view",
    write: false,
    schema: z.object({}),
    run: (_a, call) => ticketOptions(call),
  },
  {
    name: "search_tickets",
    title: "Search tickets",
    description:
      PRE +
      "List or search tickets the key may see. Open tickets assigned to the key's person by default (view=mine). Filter by free text, client (companyId = `autotaskId` of the client, see get_client), assignee id (or 'none'), status value, overdue. Returns up to 30, due soonest first.",
    right: "tickets.view",
    write: false,
    schema: z.object({
      q: z.string().trim().max(100).optional().describe("Text in number, title, client or contact"),
      view: z.enum(["mine", "all", "unassigned", "due"]).default("mine").describe("mine = assigned to me; all = everyone's; unassigned; due = due today or late"),
      assigneeId: z.string().max(60).optional().describe("Technician id (list_ticket_options) or 'none'"),
      companyId: z.number().int().optional().describe("Ticket-side company id of the client"),
      status: z.string().max(40).optional().describe("A status value from list_ticket_options (closed ones only appear when asked)"),
      overdue: z.boolean().optional().describe("Only tickets past their due time"),
    }),
    async run(a, call) {
      const r = await call("GET", "/api/tickets", { query: { view: a.view, q: a.q, assignee: a.assigneeId, company: a.companyId, status: a.status, due: a.overdue ? "overdue" : undefined } });
      const items: any[] = r.items ?? [];
      return { total: items.length, tickets: items.slice(0, 30).map(ticketRow) };
    },
  },
  {
    name: "get_ticket",
    title: "Get a ticket",
    description: PRE + "One ticket with its description, notes, time entries and charges. `id` is the numeric id or the number (T20261012.0001) from search_tickets.",
    right: "tickets.view",
    write: false,
    schema: z.object({ id: z.string().trim().min(1).max(40).describe("Ticket id or number") }),
    async run({ id }, call) {
      const tid = await ticketId(call, id);
      return call("GET", `/api/tickets/${tid}`);
    },
  },
  {
    name: "create_ticket",
    title: "Create a ticket",
    description:
      PRE +
      "Create a ticket for a client. `clientId` comes from search_clients, `contactId` from get_client (optional), `assigneeId` and `priority`/`queue` values from list_ticket_options. Priority defaults to the medium one, due date to tomorrow, unassigned. Does not email anyone by itself.",
    right: "tickets.edit",
    write: true,
    schema: z.object({
      clientId: uuid.describe("Client id from search_clients"),
      title: z.string().trim().min(1).max(250),
      description: z.string().trim().max(8000).optional(),
      contactId: z.string().max(60).optional().describe("Contact id from get_client"),
      priority: z.string().max(40).optional().describe("Priority value from list_ticket_options"),
      assigneeId: z.string().max(60).nullable().optional().describe("Technician id from list_ticket_options; null = unassigned"),
      dueDate: day.optional().describe("YYYY-MM-DD, tomorrow by default"),
      queue: z.string().max(120).optional(),
    }),
    async run(a, call) {
      const client = await call("GET", `/api/crm/clients/${encodeURIComponent(a.clientId)}`);
      const c = client.client ?? client;
      if (c.autotaskId == null) throw new McpToolError("client_no_ticket_id", "Ce client n'a pas d'identifiant côté billets.", 409);
      let priority = a.priority;
      if (!priority) {
        const o = await ticketOptions(call);
        priority = (o.priorities.find((p: any) => p.kind === "medium") ?? o.priorities[0])?.value;
      }
      const made = await call("POST", "/api/tickets", {
        body: { title: a.title, description: a.description ?? "", companyId: c.autotaskId, contactId: a.contactId ?? null, priority, queue: a.queue ?? "", assigneeId: a.assigneeId ?? null, dueDate: a.dueDate ?? qcDay(1) },
      });
      return { created: true, ticket: made.ticket ?? made };
    },
  },
  {
    name: "update_ticket",
    title: "Update a ticket",
    description: PRE + "Change a ticket's status, priority, assignee or due day. Only send what changes. Values come from list_ticket_options. The change is noted on the ticket as made through the API key.",
    right: "tickets.edit",
    write: true,
    schema: z.object({
      id: z.string().trim().min(1).max(40).describe("Ticket id or number"),
      status: z.string().max(40).optional(),
      priority: z.string().max(40).optional(),
      assigneeId: z.string().max(60).nullable().optional().describe("null = unassign"),
      dueDate: day.optional(),
    }),
    async run({ id, ...patch }, call) {
      if (!Object.values(patch).some((v) => v !== undefined)) throw new McpToolError("nothing_to_change", "Aucun changement demandé.");
      const tid = await ticketId(call, id);
      const r = await call("PATCH", `/api/tickets/${tid}`, { body: patch });
      return { updated: true, ticket: r.ticket ?? r };
    },
  },
  {
    name: "add_ticket_note",
    title: "Add a note to a ticket",
    description:
      PRE + "Add a note to a ticket. Internal (team only) by default. A reply visible to the client (internal=false) is only EMAILED to the ticket's contact when emailClient is explicitly true; otherwise it stays in the portal.",
    right: "tickets.edit",
    write: true,
    openWorld: true,
    schema: z.object({
      id: z.string().trim().min(1).max(40).describe("Ticket id or number"),
      text: z.string().trim().min(1).max(8000),
      internal: z.boolean().default(true),
      emailClient: z.boolean().default(false).describe("Only with internal=false: email the reply to the ticket's contact"),
    }),
    async run(a, call) {
      const tid = await ticketId(call, a.id);
      const r = await call("POST", `/api/tickets/${tid}/notes`, { body: { text: a.text, internal: a.internal, email: a.internal ? undefined : a.emailClient === true } });
      return { added: true, internal: a.internal, emailed: Boolean(r.emailed), ...(r.to ? { to: r.to } : {}) };
    },
  },
  {
    name: "search_products",
    title: "Search inventory products",
    description:
      PRE +
      "Find inventory products by name, SKU or short number (1042, #1042, P1042) to charge on a ticket. Returns ids for add_ticket_charge.storeProductId, each product's number and a photoUploadUrl. Claude cannot upload the user's photo itself: give the user the photoUploadUrl link to tap.",
    right: "tickets.edit",
    write: false,
    schema: z.object({ q: z.string().trim().min(1).max(60) }),
    async run({ q }, call) {
      const r = await call("GET", "/api/tickets/store-products", { query: { q } });
      return (Array.isArray(r) ? r : (r.items ?? [])).slice(0, 20).map((p: any) => ({ ...p, photoUploadUrl: `${config.publicUrl}/store?product=${p.id}&photo=1` }));
    },
  },
  {
    name: "create_product",
    title: "Add a product to the inventory",
    description:
      PRE +
      "Create an inventory product (Inventory). Price and cost in dollars. No stock is added (receive units in the Inventory page). Returns the short number and a photoUploadUrl (Claude cannot upload the user's photo: give them that link to tap). Fails with sku_taken when the SKU exists; search_products first to avoid a double.",
    right: "store.manage",
    write: true,
    schema: z.object({
      name: z.string().trim().min(1).max(200),
      sku: z.string().trim().max(60).optional(),
      description: z.string().trim().max(4000).optional(),
      manufacturer: z.string().trim().max(120).optional(),
      category: z.string().trim().max(120).optional(),
      price: z.number().min(0).max(1_000_000).describe("Selling price per unit, in dollars"),
      cost: z.number().min(0).max(1_000_000).optional().describe("Cost per unit, in dollars"),
      serialized: z.boolean().default(false).describe("Units tracked by serial number"),
    }),
    async run(a, call) {
      const cents = (v: number) => Math.round(v * 100);
      const r: any = await call("POST", "/api/store/products", {
        body: {
          name: a.name,
          sku: a.sku ?? null,
          description: a.description ?? "",
          manufacturer: a.manufacturer ?? null,
          category: a.category ?? null,
          priceCents: cents(a.price),
          costCents: a.cost === undefined ? 0 : cents(a.cost),
          serialized: a.serialized,
        },
      });
      return { created: true, product: { ...pick(r, ["id", "number", "sku", "name", "manufacturer", "category", "priceCents", "costCents", "serialized"]), photoUploadUrl: `${config.publicUrl}/store?product=${r.id}&photo=1` } };
    },
  },
  {
    name: "add_ticket_charge",
    title: "Add a charge to a ticket",
    description:
      PRE +
      "Add a charge (product or fee) to a ticket. Give a `name` (for a product, its name) and optionally `storeProductId` (from search_products; its stock is not taken here). A billable charge goes to Accounting > Approbation as work to approve; nothing is invoiced or emailed.",
    right: "tickets.edit",
    write: true,
    schema: z.object({
      ticketId: z.string().trim().min(1).max(40).describe("Ticket id or number"),
      name: z.string().trim().min(1).max(100),
      storeProductId: z.string().max(60).optional().describe("Inventory product id from search_products"),
      quantity: z.number().positive().max(100_000).default(1),
      unitPrice: z.number().min(0).max(1_000_000).describe("Price per unit, in dollars"),
      unitCost: z.number().min(0).max(1_000_000).optional(),
      billable: z.boolean().default(true),
      description: z.string().trim().max(2000).optional(),
    }),
    async run(a, call) {
      const tid = await ticketId(call, a.ticketId);
      const r = await call("POST", `/api/tickets/${tid}/charges`, {
        body: { name: a.name, description: a.description ?? "", quantity: a.quantity, unitPrice: a.unitPrice, unitCost: a.unitCost ?? null, billable: a.billable, storeProductId: a.storeProductId ?? null },
      });
      return { added: true, charge: r.charge ?? r };
    },
  },
  {
    name: "list_billables",
    title: "List work to bill",
    description: PRE + "Work to bill in Accounting > Approbation (time, charges, contract lines...), by status pending or approved, optionally for one client. Up to 60 lines.",
    right: "accounting.view",
    write: false,
    schema: z.object({ status: z.enum(["pending", "approved"]).default("pending"), clientId: uuid.optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/billables", { query: { status: a.status, clientId: a.clientId } });
      const rows: any[] = Array.isArray(r) ? r : (r.items ?? r.rows ?? []);
      return { total: rows.length, items: rows.slice(0, 60).map((x) => pick(x, ["id", "clientId", "client", "kind", "description", "quantity", "unitPriceCents", "amountCents", "status", "date", "ticketNumber", "amountRequired"])) };
    },
  },
  {
    name: "approve_billables",
    title: "Approve work to bill",
    description: PRE + "Approve pending work to bill (ids from list_billables). Lines that still need an amount typed are skipped and counted. Does not invoice.",
    right: "accounting.manage",
    write: true,
    schema: z.object({ ids: z.array(uuid).min(1).max(500) }),
    async run(a, call) {
      return call("POST", "/api/billables/status", { body: { ids: a.ids, status: "approved" } });
    },
  },
  {
    name: "invoice_preview",
    title: "Preview an invoice",
    description: PRE + "Preview the invoice that create_invoice would make for a client (lines, taxes, total) without creating anything. By default takes all the client's approved work.",
    right: "accounting.view",
    write: false,
    schema: z.object({
      clientId: uuid,
      itemIds: z.array(uuid).max(500).optional().describe("Only these approved lines (from list_billables)"),
      issuedOn: day.optional(),
      poNumber: z.string().max(60).optional(),
      notes: z.string().max(2000).optional(),
    }),
    async run(a, call) {
      return call("POST", "/api/billables/invoice/preview", { body: a });
    },
  },
  {
    name: "create_invoice",
    title: "Create an invoice",
    description:
      PRE +
      "Make an invoice for a client from its approved work (all of it, or only `itemIds`). Run invoice_preview first and show the total to the user. It never emails the client by itself, but the portal's own auto-send setting and the QuickBooks sync still apply as usual.",
    right: "accounting.manage",
    write: true,
    openWorld: true,
    schema: z.object({
      clientId: uuid,
      itemIds: z.array(uuid).max(500).optional(),
      issuedOn: day.optional(),
      poNumber: z.string().max(60).optional(),
      notes: z.string().max(2000).optional(),
    }),
    async run(a, call) {
      const r = await call("POST", "/api/billables/invoice", { body: a });
      return { created: true, invoice: pick(r, ["id", "number", "totalCents", "subtotalCents", "taxCents", "dueOn", "issuedOn"]) };
    },
  },
  {
    name: "list_invoices",
    title: "List invoices",
    description: PRE + "Invoices with filters (status, client, dates, search text: a number, PO, client name or amount). Up to 40, with totals.",
    right: "accounting.view",
    write: false,
    schema: z.object({
      status: z.enum(["open", "due", "overdue", "partial", "paid", "voided"]).optional(),
      clientId: uuid.optional(),
      from: day.optional(),
      to: day.optional(),
      q: z.string().max(100).optional(),
    }),
    async run(a, call) {
      const r: any = await call("GET", "/api/crm/invoices", { query: a });
      const items: any[] = r.items ?? [];
      return { summary: r.summary ?? r.totals, total: items.length, invoices: items.slice(0, 40).map((x) => pick(x, ["id", "number", "clientId", "clientName", "client", "issuedOn", "dueOn", "totalCents", "balanceCents", "status", "poNumber", "emailedAt"])) };
    },
  },
  {
    name: "list_dropped_invoices",
    title: "Vendor invoices dropped for payment",
    description: PRE + "Vendor invoices dropped in the cash flow page to pay by bank transfer (filed in SharePoint): vendor, number, due day, amounts in cents, folder, file name, status to_pay / paid.",
    right: "accounting.view",
    write: false,
    schema: z.object({ status: z.enum(["to_pay", "paid"]).optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/vendor-invoices", { query: a });
      const items: any[] = r.items ?? [];
      return { total: items.length, invoices: items.slice(0, 60).map((x) => pick(x, ["id", "vendorName", "docNumber", "issuedOn", "dueOn", "subtotalCents", "taxCents", "totalCents", "currency", "clientName", "category", "folderPath", "fileName", "sharepointUrl", "status", "source", "paidAt"])) };
    },
  },
  {
    name: "cost_check_report",
    title: "Vendor costs vs billing",
    description: PRE + "Cross-check of vendor costs against what clients are billed: costs nothing is billed for (unmatched), linked but not billed, and billed under cost. Amounts in cents; monthly = per month.",
    right: "accounting.view",
    write: false,
    schema: z.object({ days: z.number().int().min(30).max(365).optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/cost-check/report", { query: { days: a.days } });
      const costRow = (x: any) => pick(x, ["itemKey", "connector", "vendorName", "label", "cadence", "monthlyCents", "date", "clientHint", "reason", "auto", "client", "target", "amountUnknown", "expires", "daysLeft"]);
      const lossRow = (x: any) => pick(x, ["type", "clientName", "label", "priceCents", "costCents", "lossCents", "target"]);
      return {
        days: r.days,
        totals: r.totals,
        unmatched: (r.unmatched ?? []).slice(0, 60).map(costRow),
        notBilled: (r.notBilled ?? []).slice(0, 60).map(costRow),
        belowCost: (r.belowCost ?? []).slice(0, 60).map(lossRow),
        expiring: (r.expiring ?? []).slice(0, 60).map(costRow),
        byConnector: (r.byConnector ?? []).map((x: any) => ({ key: x.key, ready: x.ready, items: x.items, unmatched: x.unmatched, unmatchedMonthlyCents: x.unmatchedMonthlyCents })),
      };
    },
  },
  {
    name: "cost_check_targets",
    title: "What a client is billed (to tie a cost to)",
    description: PRE + "A client's active contracts with their lines (price, cost, quantity) and its recent charges: what a vendor cost can be tied to.",
    right: "accounting.view",
    write: false,
    schema: z.object({ clientId: uuid }),
    async run(a, call) {
      const r: any = await call("GET", "/api/cost-check/targets", { query: { clientId: a.clientId } });
      return { contracts: r.contracts ?? [], charges: (r.charges ?? []).slice(0, 60) };
    },
  },
  {
    name: "list_my_tasks",
    title: "My to-do tasks",
    description: PRE + "The key's person's open to-do tasks (Operations > Taches and A faire), up to 50.",
    right: "pipeline.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), status: z.enum(["open", "done", "all"]).default("open") }),
    async run(a, call) {
      const r: any[] = await call("GET", "/api/pipeline/tasks", { query: { scope: "mine", status: a.status, q: a.q } });
      return { total: r.length, tasks: r.slice(0, 50).map((t) => pick(t, ["id", "title", "status", "priority", "dueDate", "listName", "assignees", "notes"])) };
    },
  },
  {
    name: "create_task",
    title: "Create a to-do task",
    description: PRE + "Create a to-do task. `listId` is optional (the team list by default); `assigneeIds` are staff ids from list_ticket_options.technicians (empty = unassigned).",
    right: "pipeline.edit",
    write: true,
    schema: z.object({
      title: z.string().trim().min(1).max(250),
      notes: z.string().max(8000).optional(),
      listId: uuid.optional(),
      assigneeIds: z.array(uuid).max(10).optional(),
      dueDate: day.optional(),
    }),
    async run(a, call) {
      const r = await call("POST", "/api/pipeline/tasks", { body: { title: a.title, notes: a.notes ?? "", listId: a.listId ?? null, assigneeIds: a.assigneeIds, dueDate: a.dueDate ?? null } });
      return { created: true, task: pick(r.task ?? r, ["id", "title", "status", "dueDate", "listName"]) };
    },
  },
  {
    name: "get_my_day",
    title: "My day",
    description: PRE + "The key's person's daily plan: what they added to today, planned blocks, late items to reconsider.",
    right: "pipeline.view",
    write: false,
    schema: z.object({ date: day.optional().describe("Defaults to today") }),
    async run(a, call) {
      return call("GET", "/api/pipeline/day", { query: { date: a.date } });
    },
  },
  {
    name: "search_projects",
    title: "Search projects",
    description: PRE + "Projects (new format) by number, name or client; open ones by default. Up to 30.",
    right: "proj.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), status: z.enum(["open", "delivered", "done", "all"]).default("open") }),
    async run(a, call) {
      const r: any = await call("GET", "/api/proj", { query: { status: a.status } });
      const rows: any[] = Array.isArray(r) ? r : (r.items ?? r.projects ?? []);
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = rows.filter((p) => words.every((w) => fold(`${p.number} ${p.name} ${p.clientName ?? p.client?.name ?? p.client ?? ""}`).includes(w)));
      return { total: hits.length, projects: hits.slice(0, 30).map((p) => pick(p, ["id", "number", "name", "status", "clientName", "client", "lead", "dueDate", "soldHours", "workedHours"])) };
    },
  },
  {
    name: "get_project",
    title: "Get a project",
    description: PRE + "One project with its tasks, notes and figures. `id` from search_projects.",
    right: "proj.view",
    write: false,
    schema: z.object({ id: uuid }),
    async run({ id }, call) {
      return call("GET", `/api/proj/${encodeURIComponent(id)}`);
    },
  },
  {
    name: "add_project_note",
    title: "Add a note to a project",
    description: PRE + "Add a note to a project. Internal (team only) by default. A public note is not emailed by this tool.",
    right: "proj.edit",
    write: true,
    schema: z.object({ id: uuid, text: z.string().trim().min(1).max(8000), internal: z.boolean().default(true) }),
    async run(a, call) {
      await call("POST", `/api/proj/${encodeURIComponent(a.id)}/notes`, { body: { text: a.text, internal: a.internal, email: false } });
      return { added: true, internal: a.internal };
    },
  },
  {
    name: "search_quotes",
    title: "Search quotes",
    description: PRE + "Quotes (soumissions) with optional filters: status, client id, search text (number, title, client or prospect name). Newest first, up to 30, with totals in cents.",
    right: "quotes.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), status: z.enum(["draft", "sent", "accepted", "declined"]).optional(), clientId: uuid.optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/quotes", { query: { q: a.q, status: a.status, clientId: a.clientId } });
      const rows: any[] = Array.isArray(r) ? r : (r.items ?? []);
      return {
        total: rows.length,
        quotes: rows.slice(0, 30).map((x) => ({ ...pick(x, ["id", "number", "title", "status", "clientId", "clientName", "prospectName", "issuedOn", "validUntil", "preparedBy", "expired", "lineCount"]), totalCents: x.totals?.totalCents, monthlyCents: x.totals?.monthly?.totalCents })),
      };
    },
  },
  {
    name: "get_quote",
    title: "Get a quote",
    description: PRE + "One quote with its lines (name, details, quantity, prices in dollars, discount %, recurrence) and totals. `id` from search_quotes or create_quote.",
    right: "quotes.view",
    write: false,
    schema: z.object({ id: uuid }),
    async run({ id }, call) {
      const q: any = await call("GET", `/api/quotes/${encodeURIComponent(id)}`);
      return { ...pick(q, ["id", "number", "title", "status", "kind", "saleType", "clientId", "clientName", "prospectName", "contactName", "contactEmail", "issuedOn", "validUntil", "taxes", "notes", "internalNotes", "preparedBy", "expired", "projNumber", "depositNumber"]), lines: (q.lines ?? []).map(lineOut), totals: q.totals };
    },
  },
  {
    name: "search_quote_items",
    title: "Search services and products to quote",
    description: PRE + "Find services (Inventory > Services: monthly, yearly or one-time) and inventory products by words in name, SKU or description. Use `id` as serviceId / productId in create_quote and update_quote lines. Up to 15 of each.",
    right: "quotes.view",
    write: false,
    schema: z.object({ q: z.string().trim().min(1).max(100) }),
    async run({ q }, call) {
      const [services, products]: any[] = await Promise.all([call("GET", "/api/quotes/services", { query: { q } }), call("GET", "/api/quotes/products", { query: { q } })]);
      const money = (c: any) => (typeof c === "number" ? c / 100 : c);
      return {
        services: (services as any[]).slice(0, 15).map((s) => ({ id: s.id, sku: s.sku, name: s.name, description: s.description, recurrence: s.recurrence, unitPrice: money(s.priceCents), unitCost: money(s.costCents), taxable: s.taxable })),
        products: (products as any[]).slice(0, 15).map((p) => ({ id: p.id, sku: p.sku, name: p.name, description: p.description, unitPrice: money(p.priceCents), unitCost: money(p.costCents), stock: p.stock })),
      };
    },
  },
  {
    name: "create_quote",
    title: "Create a quote",
    description:
      PRE +
      "Create a quote (draft) for a CRM client (`clientId`) or a prospect (`prospectName`). Lines: `description` is the line's name, prices in dollars, `discountPercent` 0-100, `recurrence` once | monthly | yearly. For a service or product from search_quote_items give `serviceId` / `productId` and the price. Valid 30 days by default. Nothing is sent to the client; the quote also appears in the sales pipeline.",
    right: "quotes.manage",
    write: true,
    schema: z.object({ ...quoteHead(), lines: z.array(lineIn).max(300).default([]) }),
    async run(a, call) {
      const q: any = await call("POST", "/api/quotes", { body: quoteBody(a) });
      return { created: true, quote: { ...pick(q, ["id", "number", "title", "status", "validUntil"]), lineCount: q.lineCount, totals: q.totals } };
    },
  },
  {
    name: "update_quote",
    title: "Update a draft or sent quote",
    description:
      PRE +
      "Change a quote that is still a draft or sent (an accepted or declined one is locked). Only what you give changes; if you give `lines` they REPLACE all the lines, so send the whole list (get_quote first). Nothing is sent to the client.",
    right: "quotes.manage",
    write: true,
    schema: z.object({ id: uuid, ...Object.fromEntries(Object.entries(quoteHead()).map(([k, v]) => [k, (v as z.ZodType).optional()])), lines: z.array(lineIn).max(300).optional() }),
    async run(a, call) {
      const { id, ...patch } = a;
      const cur: any = await call("GET", `/api/quotes/${encodeURIComponent(id)}`);
      const base = {
        clientId: cur.clientId,
        prospectName: cur.prospectName,
        contactName: cur.contactName,
        contactEmail: cur.contactEmail,
        title: cur.title,
        validUntil: cur.validUntil,
        notes: cur.notes,
        internalNotes: cur.internalNotes,
        saleType: cur.saleType,
        preparedById: cur.preparedById,
        issuedOn: cur.issuedOn,
        taxes: cur.taxes,
      };
      const given = Object.fromEntries(Object.entries(patch).filter(([k, v]) => v !== undefined && k !== "lines"));
      // switching to a client drops the prospect name and the other way round
      if (given.clientId) given.prospectName = null;
      const keepLines = (cur.lines ?? []).map((l: any) => ({
        productId: l.productId,
        serviceId: l.serviceId,
        sku: l.sku,
        description: l.description,
        details: l.details,
        quantityX100: l.quantityX100,
        unitPriceCents: l.unitPriceCents,
        unitCostCents: l.unitCostCents,
        discountX100: l.discountX100,
        taxable: l.taxable,
        optional: l.optional,
        recurrence: l.recurrence,
        bankScopeTicketId: l.bankScopeTicketId,
        bankScopeProjId: l.bankScopeProjId,
        bankExpiresOn: l.bankExpiresOn,
        bankContractId: l.bankContractId,
      }));
      const lines = patch.lines ? patch.lines.map(lineBody) : keepLines;
      const q: any = await call("PUT", `/api/quotes/${encodeURIComponent(id)}`, { body: { ...base, ...quoteBody(given as any, true), lines } });
      return { updated: true, quote: { ...pick(q, ["id", "number", "title", "status", "validUntil"]), lineCount: q.lineCount, totals: q.totals } };
    },
  },
  {
    name: "set_quote_status",
    title: "Set a quote's status",
    description:
      PRE +
      "Move a quote to draft, sent, accepted or declined. This only records the status: it does NOT email the quote to the client. A quote needs at least one line to be sent or accepted. Accepting also makes the prepaid hours banks sold on its lines (contracts for the client, with their billing item for approval) and moves the sales pipeline card to won; the answer says how many banks were made.",
    right: "quotes.manage",
    write: true,
    schema: z.object({ id: uuid, status: z.enum(["draft", "sent", "accepted", "declined"]) }),
    async run(a, call) {
      const q: any = await call("POST", `/api/quotes/${encodeURIComponent(a.id)}/status`, { body: { status: a.status } });
      return { status: q.status, number: q.number, banksMade: q.banksMade ?? 0 };
    },
  },
  // ── Read-only tools to document clients and the company (devices, network, backups, contracts, knowledge…)
  {
    name: "list_client_devices",
    title: "A client's RMM devices",
    description: PRE + "Datto RMM devices of one client (read only): name, kind, OS, last user, online, last seen, patch status, antivirus, warranty. `clientId` comes from search_clients. Empty when the client has no matched RMM site.",
    right: "crm.view",
    write: false,
    schema: z.object({ clientId: uuid }),
    async run({ clientId }, call) {
      const r: any = await call("GET", `/api/rmm/clients/${encodeURIComponent(clientId)}/devices`);
      const devices: any[] = r.devices ?? [];
      return { connected: r.connected, sites: r.sites, syncedAt: r.syncedAt, total: devices.length, devices: devices.slice(0, 200).map(deviceOut) };
    },
  },
  {
    name: "list_devices",
    title: "RMM devices of every client",
    description: PRE + "The whole Datto RMM fleet (Appareils page), optionally filtered by words (host, client, OS, last user) and by online state. Up to 150 devices.",
    right: "crm.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), online: z.boolean().optional(), clientId: uuid.optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/rmm/devices");
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = ((r.devices ?? []) as any[]).filter(
        (d) => (a.online === undefined || d.online === a.online) && (!a.clientId || d.clientId === a.clientId) && words.every((w) => fold(`${d.hostname} ${d.clientName} ${d.siteName} ${d.os} ${d.lastUser} ${d.description}`).includes(w)),
      );
      return { connected: r.connected, syncedAt: r.syncedAt, total: hits.length, devices: hits.slice(0, 150).map((d) => ({ ...deviceOut(d), clientId: d.clientId, client: d.clientName })) };
    },
  },
  {
    name: "unifi_overview",
    title: "UniFi consoles, sites and devices",
    description: PRE + "Read-only UniFi (Ubiquiti) summary: consoles, sites with device counts, and devices (name, model, kind, firmware, update available, online). No MAC address.",
    right: "unifi.view",
    write: false,
    schema: z.object({}),
    async run(_a, call) {
      const r: any = await call("GET", "/api/unifi/overview");
      return {
        fetchedAt: r.fetchedAt,
        consoles: (r.hosts ?? []).map((h: any) => pick(h, ["id", "name", "model", "type", "firmware", "ip", "online"])),
        sites: (r.sites ?? []).map((x: any) => pick(x, ["id", "hostId", "name", "devices", "offline", "pendingUpdates", "clients"])),
        total: (r.devices ?? []).length,
        devices: (r.devices ?? []).slice(0, 300).map((d: any) => pick(d, ["name", "model", "kind", "hostName", "siteId", "ip", "firmware", "updateAvailable", "online", "status", "isConsole"])),
      };
    },
  },
  {
    name: "backups_overview",
    title: "Backup health (Uniview / Datto Backup)",
    description: PRE + "Read-only backup health per customer / appliance: kind, client, online, free space %, health (ok / warning / critical / paused) with reasons, active alerts and each protected system's last backup and status.",
    right: "uniview.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), problemsOnly: z.boolean().optional().describe("Only warning / critical") }),
    async run(a, call) {
      const r: any = await call("GET", "/api/uniview/overview");
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = ((r.devices ?? []) as any[]).filter((d) => (!a.problemsOnly || d.health === "warning" || d.health === "critical") && words.every((w) => fold(`${d.name} ${d.client}`).includes(w)));
      return {
        fetchedAt: r.fetchedAt,
        total: hits.length,
        devices: hits.slice(0, 80).map((d) => ({
          ...pick(d, ["kind", "name", "client", "online", "freePct", "version", "health", "reasons"]),
          alerts: (d.alerts ?? []).slice(0, 10).map((x: any) => pick(x, ["severity", "type", "message", "at"])),
          assets: (d.assets ?? []).slice(0, 30).map((x: any) => pick(x, ["name", "kind", "lastBackup", "status", "replication", "health", "reasons"])),
        })),
      };
    },
  },
  {
    name: "inky_usage",
    title: "INKY teams and mailboxes",
    description: PRE + "INKY (email security) client teams with their billable mailbox counts, plus the team ids used by inky_team_overview.",
    right: "inky.view",
    write: false,
    schema: z.object({}),
    async run(_a, call) {
      const [teams, usage]: any[] = await Promise.all([call("GET", "/api/inky/teams"), call("GET", "/api/inky/usage")]);
      return { ownTeamId: teams.own, totalMailboxes: usage.total, trial: usage.trial, teams: (usage.teams ?? []).slice(0, 200).map((t: any) => pick(t, ["id", "name", "mailboxes", "skus"])) };
    },
  },
  {
    name: "inky_team_overview",
    title: "INKY email statistics of a team",
    description: PRE + "Emails received and their verdicts (neutral / caution / danger), categories, open reported mail and mailboxes for one INKY team over the last 7 to 90 days. `team` comes from inky_usage.",
    right: "inky.view",
    write: false,
    schema: z.object({ team: z.string().min(1).max(100), days: z.number().int().min(7).max(90).optional() }),
    async run(a, call) {
      return call("GET", `/api/inky/teams/${encodeURIComponent(a.team)}/overview`, { query: { days: a.days } });
    },
  },
  {
    name: "list_contracts",
    title: "List contracts",
    description: PRE + "Every client contract (optionally one client, or only active ones): type, term, billing mode, services count, bank of hours and what it charges (summary). Amounts in cents where named Cents.",
    right: "accounting.view",
    write: false,
    schema: z.object({ clientId: uuid.optional(), activeOnly: z.boolean().default(true), q: z.string().max(100).optional() }),
    async run(a, call) {
      const rows: any[] = await call("GET", "/api/crm/contracts");
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = rows.filter((k) => (!a.clientId || k.clientId === a.clientId) && (!a.activeOnly || k.active) && words.every((w) => fold(`${k.name} ${k.clientName} ${k.type}`).includes(w)));
      return { total: hits.length, contracts: hits.slice(0, 80).map((k) => ({ ...pick(k, ["id", "clientId", "clientName", "name", "description", "type", "active", "startDate", "endDate", "endedOn", "billingMode", "billingPeriod", "serviceCount", "autopay"]), bank: k.bank ?? undefined, summary: k.summary })) };
    },
  },
  {
    name: "list_services",
    title: "Services catalogue",
    description: PRE + "Inventory > Services: what AKAB sells besides products (name, SKU, monthly / yearly / one-time, price and cost in cents, taxable, vendor, active).",
    right: "services.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), activeOnly: z.boolean().default(true) }),
    async run(a, call) {
      const rows: any[] = await call("GET", "/api/services");
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = rows.filter((s) => (!a.activeOnly || s.active !== false) && words.every((w) => fold(`${s.name} ${s.sku} ${s.description} ${s.vendorName}`).includes(w)));
      return { total: hits.length, services: hits.slice(0, 150).map((s) => pick(s, ["id", "name", "sku", "description", "kind", "priceCents", "costCents", "taxable", "active", "vendorName", "variableAmount"])) };
    },
  },
  {
    name: "list_vendors",
    title: "Vendors",
    description: PRE + "The active vendors (suppliers) of the company: id and name.",
    right: "services.view",
    write: false,
    schema: z.object({}),
    async run(_a, call) {
      const rows: any[] = await call("GET", "/api/services/vendors");
      return { total: rows.length, vendors: rows.map((v) => ({ id: v.id, name: v.name })) };
    },
  },
  {
    name: "search_kb",
    title: "Search the knowledge base",
    description: PRE + "Knowledge-base articles (published ones and the key owner's drafts): title, category, tags, excerpt. Search is word by word. Use get_kb_article for the full text.",
    right: "kb.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), category: z.string().max(100).optional() }),
    async run(a, call) {
      const rows: any[] = await call("GET", "/api/kb");
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = rows.filter((k) => (!a.category || fold(k.category) === fold(a.category)) && words.every((w) => fold(`${k.title} ${k.category} ${(k.tags ?? []).join(" ")} ${k.excerpt}`).includes(w)));
      return { total: hits.length, articles: hits.slice(0, 40).map((k) => pick(k, ["id", "title", "category", "tags", "published", "excerpt", "author", "updatedAt"])) };
    },
  },
  {
    name: "get_kb_article",
    title: "Get a knowledge-base article",
    description: PRE + "One article with its full plain text. `id` from search_kb.",
    right: "kb.view",
    write: false,
    schema: z.object({ id: uuid }),
    async run({ id }, call) {
      const k: any = await call("GET", `/api/kb/${encodeURIComponent(id)}`);
      return pick(k, ["id", "title", "category", "body", "tags", "published", "author", "updatedAt"]);
    },
  },
  {
    name: "search_procedures",
    title: "Search procedures (SOP)",
    description: PRE + "Step-by-step procedures (published ones and the key owner's drafts): title, description, tags, step count. Use get_procedure for the steps.",
    right: "sops.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional() }),
    async run(a, call) {
      const rows: any[] = await call("GET", "/api/sops");
      const words = fold(a.q ?? "").split(/\s+/).filter(Boolean);
      const hits = rows.filter((s) => words.every((w) => fold(`${s.title} ${s.description} ${(s.tags ?? []).join(" ")}`).includes(w)));
      return { total: hits.length, procedures: hits.slice(0, 40).map((s) => pick(s, ["id", "title", "description", "status", "tags", "stepCount", "author", "updatedAt"])) };
    },
  },
  {
    name: "get_procedure",
    title: "Get a procedure (SOP)",
    description: PRE + "One procedure with its steps (title and words of each; pictures are not included). `id` from search_procedures.",
    right: "sops.view",
    write: false,
    schema: z.object({ id: uuid }),
    async run({ id }, call) {
      const s: any = await call("GET", `/api/sops/${encodeURIComponent(id)}`);
      return { ...pick(s, ["id", "title", "description", "status", "tags", "author", "updatedAt"]), steps: (s.steps ?? []).map((x: any) => ({ position: x.position, title: x.title, description: x.description, hasImage: x.hasImage })) };
    },
  },
  {
    name: "list_staff",
    title: "Technicians (staff)",
    description: PRE + "The active staff members: id, name and title.",
    right: "quotes.view",
    write: false,
    schema: z.object({}),
    async run(_a, call) {
      const rows: any[] = await call("GET", "/api/quotes/staff");
      return { total: rows.length, staff: rows.map((u) => pick(u, ["id", "name", "title"])) };
    },
  },
  {
    name: "search_opportunities",
    title: "Search opportunities",
    description: PRE + "Opportunities (leads flagged for the sales technician): number, client, description, source, status, owner, ticket. Status filter open (default) / closed / all.",
    right: "opps.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), status: z.enum(["open", "closed", "all"]).default("open"), clientId: uuid.optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/opps", { query: { q: a.q, status: a.status, client: a.clientId, size: 50 } });
      return { total: r.total, counts: r.counts, opportunities: (r.items ?? []).map((o: any) => ({ ...pick(o, ["id", "number", "description", "source", "handling", "status", "client", "owner", "ticket", "linkCount", "lostReason", "createdAt", "closedAt"]), contact: o.contact ? { name: o.contact.name } : null })) };
    },
  },
  {
    name: "list_vendor_bills",
    title: "Vendor bills to pay",
    description: PRE + "Vendor bills copied from QuickBooks (read only): the summary of what is late / due soon, and the bills (vendor, number, due day, total and balance in cents). Status open (default), overdue, paid or all.",
    right: "accounting.view",
    write: false,
    schema: z.object({ status: z.enum(["open", "overdue", "paid", "all"]).default("open"), q: z.string().max(100).optional(), from: day.optional(), to: day.optional() }),
    async run(a, call) {
      const [summary, r]: any[] = await Promise.all([call("GET", "/api/vendor-payments/summary"), call("GET", "/api/vendor-payments/bills", { query: a })]);
      const { ap: _ap, ...sum } = summary;
      return { summary: sum, total: (r.bills ?? []).length, totalCents: r.totalCents, bills: (r.bills ?? []).slice(0, 80).map((b: any) => pick(b, ["id", "vendor", "number", "issuedOn", "dueOn", "totalCents", "balanceCents", "memo", "status", "daysLate"])) };
    },
  },
  {
    name: "cash_flow_forecast",
    title: "Cash flow forecast (12 months)",
    description: PRE + "The portal's cash flow forecast: cash now, twelve months of money in and out (cents), what it takes to pay, the lowest balance and the first shortfall. Optionally one month day by day.",
    right: "accounting.view",
    write: false,
    schema: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/cash-flow", { query: { month: a.month } });
      return pick(r, ["today", "horizon", "cashNow", "months", "needs", "inCents", "outCents", "endCents", "lowest", "shortfall", "payroll", "leftOut", "month", "days"]);
    },
  },
  {
    name: "cash_accounts",
    title: "Bank, card and credit-line accounts",
    description: PRE + "The accounts whose real transactions are imported (label, kind bank | card | credit_line, last 4 digits).",
    right: "accounting.view",
    write: false,
    schema: z.object({}),
    async run(_a, call) {
      return call("GET", "/api/cash-flow/accounts");
    },
  },
  {
    name: "create_cash_account",
    title: "Create an account for real transactions",
    description: PRE + "Creates a bank, card or credit-line account (the same label is the same account and is returned as is). Never give more than the last 4 digits.",
    right: "accounting.manage",
    write: true,
    schema: z.object({ label: z.string().min(1).max(120), kind: z.enum(["bank", "card", "credit_line"]), last4: z.string().regex(/^\d{1,4}$/).optional() }),
    async run(a, call) {
      return call("POST", "/api/cash-flow/accounts", { body: a });
    },
  },
  {
    name: "import_cash_lines",
    title: "Import real transactions from a statement",
    description:
      PRE +
      "Imports transactions parsed from a bank / card / credit-line statement into an account (up to 2000 per call). amount is in DOLLARS, negative = money out, positive = money in. Importing the same statement again adds nothing; if two identical lines (same day, amount and description) exist in one statement, give them occurrence 0, 1, 2... Transfers between our own accounts and card payments are flagged automatically (category/flag can be given to override).",
    right: "accounting.manage",
    write: true,
    schema: z.object({
      accountId: uuid,
      lines: z
        .array(
          z.object({
            date: day,
            description: z.string().min(1).max(300),
            amount: z.number().min(-100_000_000).max(100_000_000),
            category: z.enum(["income", "payroll", "payroll_candidate", "taxes", "loan", "insurance", "rent", "vehicle", "owner_draw", "refund", "software", "vendors", "telecom", "meals", "bank_fees", "other"]).optional(),
            flag: z.enum(["transfer", "card_payment"]).nullable().optional(),
            personal: z.boolean().optional(),
            counterparty: z.string().max(120).optional(),
            occurrence: z.number().int().min(0).optional(),
          }),
        )
        .min(1)
        .max(2000),
    }),
    async run(a, call) {
      return call("POST", "/api/cash-flow/lines/import", { body: { accountId: a.accountId, lines: a.lines.map(({ amount, ...l }: any) => ({ ...l, amountCents: Math.round(amount * 100) })) } });
    },
  },
  {
    name: "cash_actuals",
    title: "What really went out (real spending)",
    description: PRE + "Imported real transactions by month: money in, money out, real out (transfers and card payments excluded), real out by category, personal total, per account, top counterparties, the average real spending vs the forecast's average monthly out. Amounts in cents. from / to = YYYY-MM.",
    right: "accounting.view",
    write: false,
    schema: z.object({ from: z.string().regex(/^\d{4}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}$/).optional(), accountId: uuid.optional() }),
    async run(a, call) {
      return call("GET", "/api/cash-flow/actuals", { query: a });
    },
  },
  {
    name: "cash_detections",
    title: "Recurring spending found (statements and QuickBooks)",
    description: PRE + "The recurring charges the portal found in the imported statements (source statements: weekly to yearly, from the bank, the card and the credit line) and in QuickBooks (source quickbooks), with state pending | confirmed | ignored, frequency, usual amount in cents, day (and month for a yearly one), the account it is paid from and whether it looks like payroll. Pending ones are counted in the forecast as estimates.",
    right: "accounting.view",
    write: false,
    schema: z.object({ source: z.enum(["statements", "quickbooks"]).optional(), status: z.enum(["pending", "confirmed", "ignored"]).optional() }),
    async run(a, call) {
      const r: any = await call("GET", "/api/cash-flow/detections");
      const rows = (r.detections ?? []).filter((d: any) => (!a.source || d.source === a.source) && (!a.status || d.status === a.status));
      return { detectedAt: r.detectedAt, total: rows.length, detections: rows.map((d: any) => ({ id: d.id, name: d.vendorName, source: d.source, status: d.status, frequency: d.cadence, amountCents: d.amountCents, day: d.day, month: d.month, lastDate: d.lastDate, occurrences: d.occurrences, paidFrom: d.accountLabel ?? null, paidFromKind: d.accountKind ?? null, category: d.category ?? null, looksPayroll: !!d.looksPayroll, variable: !!d.variable, personal: !!d.personal })) };
    },
  },
  {
    name: "refresh_cash_detections",
    title: "Look again for recurring spending",
    description: PRE + "Runs the detection again over the imported statements (and QuickBooks when connected). New ones are pending; decisions already taken stay.",
    right: "accounting.manage",
    write: true,
    schema: z.object({}),
    async run(_a, call) {
      return call("POST", "/api/cash-flow/detections/refresh", { body: {} });
    },
  },
  {
    name: "confirm_cash_detection",
    title: "Confirm a recurring charge",
    description: PRE + "Turns a detected recurring charge into a recurring payment (what is given wins over what was found). It then counts in the forecast as a sure payment instead of an estimate.",
    right: "accounting.manage",
    write: true,
    schema: z.object({ id: uuid, name: z.string().max(200).optional(), amountCents: z.number().int().min(0).optional(), frequency: z.enum(["weekly", "monthly", "quarterly", "yearly"]).optional(), dayOfMonth: z.number().int().min(1).max(31).optional(), month: z.number().int().min(1).max(12).optional() }),
    async run(a, call) {
      const { id, ...rest } = a;
      return call("POST", `/api/cash-flow/detections/${encodeURIComponent(id)}/confirm`, { body: rest });
    },
  },
  {
    name: "ignore_cash_detection",
    title: "Ignore a detected recurring charge",
    description: PRE + "Marks a detection as not recurring: it is never projected in the forecast.",
    right: "accounting.manage",
    write: true,
    schema: z.object({ id: uuid }),
    async run(a, call) {
      return call("POST", `/api/cash-flow/detections/${encodeURIComponent(a.id)}/ignore`, { body: {} });
    },
  },
  {
    name: "update_cash_line",
    title: "Change a real transaction's category / flag / personal",
    description: PRE + "Changes one imported transaction (id from the lines list): its category, the exclusion flag (transfer | card_payment | null) or whether it is possibly personal.",
    right: "accounting.manage",
    write: true,
    schema: z.object({ id: uuid, category: z.enum(["income", "payroll", "payroll_candidate", "taxes", "loan", "insurance", "rent", "vehicle", "owner_draw", "refund", "software", "vendors", "telecom", "meals", "bank_fees", "other"]).optional(), flag: z.enum(["transfer", "card_payment"]).nullable().optional(), personal: z.boolean().optional() }),
    async run(a, call) {
      const { id, ...rest } = a;
      return call("PATCH", `/api/cash-flow/lines/${encodeURIComponent(id)}`, { body: rest });
    },
  },
  {
    name: "list_api_routes",
    title: "List the portal's API routes",
    description: PRE + "Lists the portal's HTTP API routes (method + path) that an API key can reach, so they can be used with portal_api_get / portal_api_call. Without `prefix` it only returns the top-level groups with counts; pass a prefix such as /api/store to list its routes. /api/openapi.json describes the main routes with their shapes. Amounts in the portal are often in cents.",
    right: "",
    write: false,
    schema: z.object({ prefix: z.string().max(200).optional(), method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional() }),
    async run(a, _call, ctx) {
      const seen = new Set<string>();
      const all: { method: string; path: string }[] = [];
      for (const r of ctx.routes()) {
        const m = r.method.toUpperCase();
        if (m === "ALL" || !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(m)) continue;
        const path = r.path.replace(/\/\*$/, "");
        if (!path.startsWith("/api/") || path.startsWith("/api/mcp") || blocked(path, m)) continue;
        const k = `${m} ${path}`;
        if (seen.has(k)) continue;
        seen.add(k);
        all.push({ method: m, path });
      }
      const list = all.filter((r) => (!a.method || r.method === a.method) && (!a.prefix || r.path.startsWith(a.prefix))).sort((x, y) => x.path.localeCompare(y.path) || x.method.localeCompare(y.method));
      if (!a.prefix) {
        const groups = new Map<string, number>();
        for (const r of list) {
          const g = r.path.split("/").slice(0, 3).join("/");
          groups.set(g, (groups.get(g) ?? 0) + 1);
        }
        return { total: list.length, groups: [...groups].map(([group, routes]) => ({ group, routes })), hint: "Passer prefix (ex. /api/store) pour voir les routes d'un groupe. /api/openapi.json décrit les routes principales." };
      }
      const cap = 300;
      return { total: list.length, routes: list.slice(0, cap).map((r) => `${r.method} ${r.path}`), ...(list.length > cap ? { cut: true, hint: "Affiner le prefix." } : {}) };
    },
  },
  {
    name: "portal_api_get",
    title: "Read from any portal API route (GET)",
    description: PRE + "Calls any portal API route with GET (read only) with the same key, so the route's own rights apply. Find routes with list_api_routes. Amounts are often in cents. Large answers are cut at about 100 KB.",
    right: "",
    write: false,
    schema: z.object({ path: z.string().min(5).max(500), query: API_QUERY }),
    async run(a, call) {
      checkPath(a.path, "GET");
      return cutJson(await call("GET", a.path, { query: a.query }));
    },
  },
  {
    name: "portal_api_call",
    title: "Write through any portal API route",
    description: PRE + "Calls any portal API route with POST, PUT, PATCH or DELETE with the same key (needs the write switch), so the route's own rights, validation and audit apply. May email clients or send to QuickBooks depending on the route; can delete or void. Find routes with list_api_routes. Amounts are often in cents. Large answers are cut at about 100 KB.",
    right: "",
    write: true,
    destructive: true,
    openWorld: true,
    schema: z.object({ method: z.enum(["POST", "PUT", "PATCH", "DELETE"]), path: z.string().min(5).max(500), query: API_QUERY, body: z.any().optional() }),
    async run(a, call) {
      checkPath(a.path, a.method);
      return cutJson(await call(a.method, a.path, { query: a.query, body: a.body }));
    },
  },
];

/** JSON schema of a tool's input, for tools/list */
export function inputSchema(t: Tool): Record<string, unknown> {
  const j = z.toJSONSchema(t.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete j.$schema;
  return j;
}
