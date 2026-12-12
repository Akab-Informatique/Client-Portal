/**
 * A hand-kept OpenAPI 3.1 description of the part of the API meant for outside tools (an AI assistant) using an
 * API key. It lists the useful read calls and the main write calls; responses are described loosely on purpose
 * (the portal's screens use the same routes and their shapes grow). Every route still checks its own right.
 */
type Op = { summary: string; right: string; write?: boolean; params?: Array<[string, "path" | "query", string]>; body?: Record<string, string> };

const OPS: Array<[string, "get" | "post" | "patch" | "put" | "delete", Op]> = [
  ["/api/me", "get", { summary: "Who the key acts as and the rights it carries", right: "any" }],
  ["/api/search", "get", { summary: "Search tickets, clients, contacts, devices, projects, invoices, quotes, tasks (2 characters at least)", right: "per kind", params: [["q", "query", "Text to find"]] }],
  ["/api/tickets", "get", { summary: "List tickets the key may see (open ones by default)", right: "tickets.view", params: [["view", "query", "mine | all | unassigned | due ..."], ["q", "query", "Search text"], ["sort", "query", "Sort name"]] }],
  ["/api/tickets/{id}", "get", { summary: "One ticket with its notes, time, charges and checklist", right: "tickets.view", params: [["id", "path", "Ticket id"]] }],
  ["/api/tickets", "post", { summary: "Create a ticket", right: "tickets.edit", write: true, body: { title: "string", description: "string?", companyId: "number (required)", priority: "string (required)", assigneeId: "string|null (required)", dueDate: "YYYY-MM-DD (required)" } }],
  ["/api/tickets/{id}", "patch", { summary: "Change a ticket: status, priority, assigneeId, dueDate, queue...", right: "tickets.edit", write: true, params: [["id", "path", "Ticket id"]], body: { status: "string?", priority: "string?", assigneeId: "string|null?", dueDate: "YYYY-MM-DD?", queue: "string?" } }],
  ["/api/tickets/{id}/notes", "post", { summary: "Add a note. Set internal:true for a team-only note. Set email:false so no email goes to the client.", right: "tickets.edit", write: true, params: [["id", "path", "Ticket id"]], body: { text: "string", internal: "boolean", email: "boolean?" } }],
  ["/api/crm/clients", "get", { summary: "List clients", right: "crm.view" }],
  ["/api/crm/clients/{id}", "get", { summary: "One client", right: "crm.view", params: [["id", "path", "Client id"]] }],
  ["/api/crm/clients/{id}/contacts", "get", { summary: "A client's contacts", right: "crm.view", params: [["id", "path", "Client id"]] }],
  ["/api/crm/clients/{id}", "patch", { summary: "Change a client", right: "crm.edit", write: true, params: [["id", "path", "Client id"]], body: { name: "string?", phone: "string?", email: "string?" } }],
  ["/api/projects", "get", { summary: "List projects", right: "projects.view" }],
  ["/api/projects/{id}", "get", { summary: "One project with its phases, tasks and notes", right: "projects.view", params: [["id", "path", "Project id (uuid)"]] }],
  ["/api/pipeline/tasks", "get", { summary: "To-do tasks (scope=mine|all, status=open|done|all, q)", right: "pipeline.view", params: [["scope", "query", "mine | all"], ["status", "query", "open | done | all"], ["q", "query", "Search text"]] }],
  ["/api/pipeline/tasks", "post", { summary: "Create a to-do task", right: "pipeline.edit", write: true, body: { title: "string", notes: "string?", dueDate: "YYYY-MM-DD?", priority: "string?" } }],
  ["/api/quotes", "get", { summary: "List quotes", right: "quotes.view" }],
  ["/api/quotes/{id}", "get", { summary: "One quote with its lines and totals", right: "quotes.view", params: [["id", "path", "Quote id (uuid)"]] }],
  ["/api/quotes/services", "get", { summary: "Services that can be quoted (q: words in name, SKU, description)", right: "quotes.view", params: [["q", "query", "Search text"]] }],
  ["/api/quotes/products", "get", { summary: "Inventory products that can be quoted", right: "quotes.view", params: [["q", "query", "Search text"]] }],
  ["/api/quotes", "post", { summary: "Create a quote (lines in cents, quantityX100, discountX100, recurrence once|monthly|yearly). Sends nothing to the client", right: "quotes.manage", write: true, body: { clientId: "uuid? (or prospectName)", prospectName: "string?", title: "string", saleType: "fixed|bank|hourly", validUntil: "YYYY-MM-DD?", notes: "string?", lines: "array of { description, details?, quantityX100, unitPriceCents, unitCostCents, discountX100, taxable, optional, recurrence, serviceId?, productId?, sku? }" } }],
  ["/api/quotes/{id}", "put", { summary: "Replace a draft or sent quote (whole header and lines)", right: "quotes.manage", write: true, params: [["id", "path", "Quote id (uuid)"]], body: { title: "string", lines: "array (as when creating)" } }],
  ["/api/quotes/{id}/status", "post", { summary: "Set the status: draft | sent | accepted | declined (accepting makes prepaid hours banks sold on its lines; nothing is emailed)", right: "quotes.manage", write: true, params: [["id", "path", "Quote id (uuid)"]], body: { status: "draft|sent|accepted|declined" } }],
  ["/api/crm/invoices", "get", { summary: "List invoices (status, clientId, from, to, q)", right: "accounting.view", params: [["status", "query", "open | due | overdue | partial | paid | voided"], ["clientId", "query", "Client id"], ["q", "query", "Search text"]] }],
  ["/api/graphify", "get", { summary: "The latest Graphify knowledge graph of the Obsidian vault (nodes, links, communities) and who uploaded it", right: "graphify.view" }],
  ["/api/graphify", "put", { summary: "Upload (replace) the Graphify graph: the graph.json object and optionally GRAPH_REPORT.md as text. Cleaned on arrival (secrets dropped); 8 MB at most", right: "graphify.manage", write: true, body: { graph: "object (graph.json)", report: "string?" } }],
  ["/api/newsletter/subscribers", "get", { summary: "Newsletter list: every client contact with an email who has not unsubscribed, each with an unsubscribeUrl to put at the bottom of that person's newsletter", right: "newsletter.view" }],
  ["/api/newsletter/links", "get", { summary: "The general unsubscribe link (same for everyone: the person types their email on that page). Use it when a per-person link is not possible", right: "newsletter.view" }],
  ["/api/newsletter/optouts", "post", { summary: "Unsubscribe (unsubscribed:true) or resubscribe (false) an address by hand", right: "newsletter.manage", write: true, body: { email: "string", unsubscribed: "boolean" } }],
  ["/api/newsletter/issues", "post", { summary: "Record a newsletter that was just sent, so the team can answer clients' questions: subject, body (as sent), sentAt (ISO, optional), recipients (list of emails, optional), recipientCount (optional)", right: "newsletter.log", write: true, body: { subject: "string", body: "string (HTML or text, as sent)", sentAt: "ISO date?", recipients: "string[]?", recipientCount: "number?" } }],
  ["/api/newsletter/issues", "get", { summary: "The newsletters already sent (optional email filter: only those sent to that address)", right: "newsletter.view", params: [["email", "query", "Only the issues sent to this address"]] }],
  ["/api/rmm/clients/{id}/devices", "get", { summary: "One client's Datto RMM devices (read only)", right: "crm.view", params: [["id","path","Client id (uuid)"]] }],
  ["/api/store/products/by-code/{code}", "get", { summary: "One product by short number (1042, #1042, P1042) or exact SKU", right: "store.view", params: [["code", "path", "Number, P+number or SKU"]] }],
  ["/api/store/products/{id}/photos", "get", { summary: "A product's photos (list without data; GET .../photos/{photoId} serves the image)", right: "store.view", params: [["id", "path", "Product id (uuid)"]] }],
  ["/api/store/products/{id}/photos", "post", { summary: "Add a photo: data (base64) and mime (image/jpeg, png or webp), 4 MB at most, 12 per product", right: "store.manage", write: true, params: [["id", "path", "Product id (uuid)"]], body: { data: "string (base64)", mime: "string" } }],
  ["/api/store/serials/{id}/return", "post", { summary: "Put a used / removed serialized unit back in stock at a location (no ticket charge or billing is touched)", right: "store.manage", write: true, params: [["id", "path", "Serial id (uuid)"]], body: { locationId: "uuid", note: "string?" } }],
  ["/api/store/serials/{id}/reassign", "post", { summary: "Re-link a used serialized unit to another ticket (stock unchanged, no billing change)", right: "store.manage", write: true, params: [["id", "path", "Serial id (uuid)"]], body: { ticketId: "number (or ticketNumber: string)" } }],
  ["/api/rmm/devices", "get", { summary: "Every Datto RMM device of every client", right: "crm.view" }],
  ["/api/unifi/overview", "get", { summary: "UniFi consoles, sites and devices (read only)", right: "unifi.view" }],
  ["/api/uniview/overview", "get", { summary: "Backup health per customer / appliance (Uniview, Datto Backup)", right: "uniview.view" }],
  ["/api/inky/teams", "get", { summary: "INKY teams (own team id and the key's teams)", right: "inky.view" }],
  ["/api/inky/usage", "get", { summary: "INKY billable mailboxes per team", right: "inky.view" }],
  ["/api/inky/teams/{team}/overview", "get", { summary: "INKY statistics of one team (days 7 to 90)", right: "inky.view", params: [["team","path","INKY team id"],["days","query","7 to 90"]] }],
  ["/api/crm/portal/billing-access", "post", { summary: "Make sure the billing contact of each client that owes money has a working client-portal account that sees invoices (no email sent; dryRun writes nothing)", right: "admin.clients", write: true, body: { clientIds: "string[]?", dryRun: "boolean?" } }],
  ["/api/crm/contracts", "get", { summary: "Every contract of every client with what each charges", right: "accounting.view" }],
  ["/api/services", "get", { summary: "Services catalogue (Inventory > Services)", right: "services.view" }],
  ["/api/services/vendors", "get", { summary: "Active vendors (id and name)", right: "services.view" }],
  ["/api/kb", "get", { summary: "Knowledge-base articles (published and own drafts)", right: "kb.view" }],
  ["/api/kb/{id}", "get", { summary: "One knowledge-base article with its text", right: "kb.view", params: [["id","path","Article id (uuid)"]] }],
  ["/api/sops", "get", { summary: "Procedures (published and own drafts)", right: "sops.view" }],
  ["/api/sops/{id}", "get", { summary: "One procedure with its steps", right: "sops.view", params: [["id","path","Procedure id (uuid)"]] }],
  ["/api/quotes/staff", "get", { summary: "Active staff members (id, name, title)", right: "quotes.view" }],
  ["/api/opps", "get", { summary: "Opportunities (status open|closed|all, owner, client, q, page, size)", right: "opps.view", params: [["status","query","open | closed | all"],["q","query","Search text"],["client","query","Client id"]] }],
  ["/api/vendor-payments/summary", "get", { summary: "Vendor bills: late, due soon, totals", right: "accounting.view" }],
  ["/api/vendor-payments/bills", "get", { summary: "Vendor bills (status open|overdue|paid|all, from, to, q)", right: "accounting.view", params: [["status","query","open | overdue | paid | all"],["q","query","Search text"]] }],
  ["/api/cash-flow", "get", { summary: "Cash flow forecast: cash now and twelve months in / out (month=YYYY-MM for one month by day)", right: "accounting.view", params: [["month","query","YYYY-MM"]] }],
  ["/api/cash-flow/accounts", "get", { summary: "Bank / card / credit-line accounts of the real transactions", right: "accounting.view" }],
  ["/api/cash-flow/accounts", "post", { summary: "Create an account for real transactions (same label = same account)", right: "accounting.manage", write: true, body: { label: "Account label", kind: "bank | card | credit_line", last4: "Last 4 digits only" } }],
  ["/api/cash-flow/lines/import", "post", { summary: "Import up to 2000 real transactions (amountCents signed, negative = out); the same line twice is skipped", right: "accounting.manage", write: true, body: { accountId: "Account id", lines: "Array of { date, description, amountCents, category?, flag?, personal?, counterparty?, occurrence? }" } }],
  ["/api/cash-flow/lines/{id}", "patch", { summary: "Change a real transaction (category, flag, personal)", right: "accounting.manage", write: true, params: [["id","path","Line id (uuid)"]], body: { category: "Category key", flag: "transfer | card_payment | null", personal: "true | false" } }],
  ["/api/cash-flow/actuals", "get", { summary: "Real spending by month, category, account and counterparty, vs the forecast", right: "accounting.view", params: [["from","query","YYYY-MM"],["to","query","YYYY-MM"],["accountId","query","Account id"]] }],
  ["/api/cash-flow/detections", "get", { summary: "Recurring spending found in the statements and QuickBooks (source, status, frequency, amount, day, paid from)", right: "accounting.view" }],
  ["/api/cash-flow/detections/refresh", "post", { summary: "Look again for recurring spending in the statements and QuickBooks", right: "accounting.manage", write: true }],
  ["/api/cash-flow/detections/{id}/confirm", "post", { summary: "Confirm a detection: it becomes a recurring payment", right: "accounting.manage", write: true, params: [["id","path","Detection id (uuid)"]], body: { name: "Name", amountCents: "Cents", frequency: "weekly | monthly | quarterly | yearly" } }],
  ["/api/cash-flow/detections/{id}/ignore", "post", { summary: "Ignore a detection: never projected", right: "accounting.manage", write: true, params: [["id","path","Detection id (uuid)"]] }],
  ["/api/cash-flow/accounts/{id}", "patch", { summary: "Card / credit line: credit limit and balance in dollars", right: "accounting.manage", write: true, params: [["id","path","Account id (uuid)"]], body: { creditLimit: "Dollars or null", balance: "Dollars or null" } }],
  ["/api/meetings/overdue", "get", { summary: "Overdue and due-this-week ticket gauges", right: "meetings.view" }],
];

export function openApiSpec(serverUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [path, method, op] of OPS) {
    paths[path] ??= {};
    paths[path][method] = {
      summary: op.summary,
      description: `Right needed: ${op.right}.${op.write ? " The key must allow writing." : ""}`,
      "x-required-right": op.right,
      parameters: (op.params ?? []).map(([name, where, description]) => ({ name, in: where, required: where === "path", description, schema: { type: "string" } })),
      ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: Object.fromEntries(Object.entries(op.body).map(([k, v]) => [k, { type: "string", description: v }])) } } } } } : {}),
      responses: { "200": { description: "OK (JSON)" }, "401": { description: "Missing, bad, revoked or expired key" }, "403": { description: "Right not on the key, or read-only key (api_key_read_only)" }, "429": { description: "More than 120 calls a minute" } },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "AKAB Portal API", version: "1", description: "Read and change portal data with an API key (Admin > API keys). A key acts with only the rights ticked on it, and is read only unless writing was allowed. Request bodies are JSON. Shapes are loose: inspect responses. MCP clients (Claude) can use POST /api/mcp with the same key." },
    servers: [{ url: serverUrl }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Key starting with akab_" } } },
    paths,
  };
}
