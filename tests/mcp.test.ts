import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as OTPAuth from "otpauth";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.REQUIRE_MFA = "true";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { and, eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { devOutbox } = await import("../server/lib/mail.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

/** Minimal browser: keeps the session cookie, sends JSON + same-origin headers (as in api.test.ts). */
class Agent {
  cookie = "";
  async req(method: string, path: string, body?: unknown) {
    const res = await app.request(path, {
      method,
      headers: {
        host: "localhost",
        origin: "http://localhost",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const set of res.headers.getSetCookie()) {
      const m = set.match(/^akab_session=([^;]*)/);
      if (m) this.cookie = m[1] ? `akab_session=${m[1]}` : "";
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b: unknown = {}) => this.req("POST", p, b);
  patch = (p: string, b: unknown) => this.req("PATCH", p, b);
  del = (p: string) => this.req("DELETE", p);
}

const secrets = new Map<string, string>();
let stepOffset = 0;
function code(secret: string, offsetSteps = 0) {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  return totp.generate({ timestamp: Date.now() + offsetSteps * 30_000 });
}

async function signIn(email: string): Promise<Agent> {
  const a = new Agent();
  resetRateLimit("login:ip:unknown");
  const r = await a.post("/api/auth/login", { email, password: PASSWORD });
  expect(r.status).toBe(200);
  if (r.json.stage === "mfa-setup") {
    const s = await a.post("/api/auth/mfa/setup");
    expect(s.status).toBe(200);
    secrets.set(email, s.json.secret);
  }
  stepOffset = stepOffset === 0 ? -1 : stepOffset === -1 ? 1 : 0;
  await db().update(schema.users).set({ mfaLastStep: null }).where(eq(schema.users.email, email));
  const v = await a.post("/api/auth/mfa/verify", { code: code(secrets.get(email)!, stepOffset) });
  expect(v.status).toBe(200);
  return a;
}


beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
});

/** One JSON-RPC call to /api/mcp with a Bearer key (no cookie) */
async function rpc(key: string | null, msg: unknown, cookie = "") {
  const res = await app.request("/api/mcp", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream", ...(key ? { authorization: `Bearer ${key}` } : {}), ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(msg),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}
const call = (key: string, name: string, args: unknown = {}, id = 1) => rpc(key, { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const toolText = (r: { json: any }) => r.json.result.content[0].text as string;

describe("Claude through MCP", () => {
  it("handshake, tools by right and write switch, refusals, create_ticket and notes", async () => {
    const admin = await signIn("admin@akab.local");
    const mk = async (name: string, permissions: string[], write: boolean) => (await admin.post("/api/admin/api-keys", { name, permissions, write })).json.key as string;
    const readKey = await mk("Claude lecture", ["tickets.view", "crm.view"], false);
    const writeKey = await mk("Claude écriture", ["tickets.view", "tickets.edit", "crm.view"], true);

    // handshake: version negotiation, then the notification gets 202 and no body
    const init = await rpc(readKey, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(init.status).toBe(200);
    expect(init.json.result.protocolVersion).toBe("2025-03-26");
    expect(init.json.result.capabilities.tools).toBeTruthy();
    expect((await rpc(readKey, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await rpc(readKey, { jsonrpc: "2.0", id: 2, method: "ping" })).json.result).toEqual({});
    expect((await rpc(readKey, { jsonrpc: "2.0", id: 3, method: "nope" })).json.error.code).toBe(-32601);

    // tools/list: a read-only key sees no write tool and none whose right it lacks
    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 4, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    const ro = await names(readKey);
    expect(ro).toContain("search_clients");
    expect(ro).toContain("search_tickets");
    expect(ro).not.toContain("create_ticket");
    expect(ro).not.toContain("list_invoices");
    const rw = await names(writeKey);
    expect(rw).toContain("create_ticket");
    expect(rw).toContain("add_ticket_note");
    expect(rw).not.toContain("create_invoice");
    const listed = (await rpc(writeKey, { jsonrpc: "2.0", id: 5, method: "tools/list" })).json.result.tools as any[];
    expect(listed.find((t) => t.name === "search_clients").annotations.readOnlyHint).toBe(true);
    expect(listed.find((t) => t.name === "add_ticket_note").annotations.openWorldHint).toBe(true);
    expect(listed.find((t) => t.name === "create_ticket").inputSchema.properties.title).toBeTruthy();

    // refused: a staff cookie, no key, a bad key
    expect((await rpc(null, { jsonrpc: "2.0", id: 1, method: "ping" }, admin.cookie)).status).toBe(401);
    expect((await rpc(null, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    expect((await rpc("akab_nope", { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);

    // a read tool works
    const clients = (await admin.get("/api/crm/clients")).json as any[];
    const target = clients.find((c) => c.autotaskId != null && c.active);
    expect(target).toBeTruthy();
    const found = await call(readKey, "search_clients", { q: target.name.slice(0, 5) });
    expect(found.json.result.isError).toBe(false);
    expect(JSON.parse(toolText(found)).clients.some((c: any) => c.id === target.id)).toBe(true);

    // a write tool on a read-only key is refused, hidden from the list
    const denied = await call(readKey, "create_ticket", { clientId: target.id, title: "Non" });
    expect(denied.json.error.code).toBe(-32602);

    // create_ticket with a write key creates the ticket
    const made = await call(writeKey, "create_ticket", { clientId: target.id, title: "Billet par Claude" });
    expect(made.json.result.isError).toBe(false);
    const created = JSON.parse(toolText(made));
    expect(created.created).toBe(true);
    const all = (await admin.get("/api/tickets?view=all")).json.items as any[];
    const tk = all.find((t) => t.title === "Billet par Claude");
    expect(tk).toBeTruthy();

    // get_ticket by number, and a note: internal by default, no email unless asked
    const got = await call(writeKey, "get_ticket", { id: tk.number });
    expect(got.json.result.isError).toBe(false);
    const sentBefore = devOutbox.length;
    const note = await call(writeKey, "add_ticket_note", { id: tk.number, text: "Réponse visible", internal: false });
    expect(note.json.result.isError).toBe(false);
    expect(JSON.parse(toolText(note)).emailed).toBe(false);
    expect(devOutbox.length).toBe(sentBefore);

    // a route error becomes a tool error with its code
    const bad = await call(writeKey, "update_ticket", { id: "999999999", status: "x" });
    expect(bad.json.result.isError).toBe(true);
    expect(toolText(bad)).toMatch(/Erreur \w+/);
    const missing = await call(writeKey, "get_ticket", { id: "T19990101.0001" });
    expect(missing.json.result.isError).toBe(true);
    expect(toolText(missing)).toContain("not_found");

    // audited by tool and key name, never the arguments
    const logs = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "mcp.tool"));
    expect(logs.length).toBeGreaterThan(3);
    expect(JSON.stringify(logs)).toContain("Claude écriture");
    expect(JSON.stringify(logs)).not.toContain("Billet par Claude");
  });
});

describe("Claude through MCP: quotes", () => {
  it("lists quote tools by right, round-trips a quote, refuses a read-only key", async () => {
    const admin = await signIn("admin@akab.local");
    const mk = async (name: string, permissions: string[], write: boolean) => (await admin.post("/api/admin/api-keys", { name, permissions, write })).json.key as string;
    const roKey = await mk("Claude soumissions lecture", ["quotes.view"], false);
    const rwKey = await mk("Claude soumissions", ["quotes.view", "quotes.manage"], true);
    const none = await mk("Claude sans soumissions", ["crm.view"], false);
    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    const ro = await names(roKey);
    for (const n of ["search_quotes", "get_quote", "search_quote_items"]) expect(ro).toContain(n);
    for (const n of ["create_quote", "update_quote", "set_quote_status"]) expect(ro).not.toContain(n);
    const rw = await names(rwKey);
    for (const n of ["create_quote", "update_quote", "set_quote_status"]) expect(rw).toContain(n);
    expect(await names(none)).not.toContain("search_quotes");

    // read-only key cannot create
    expect((await call(roKey, "create_quote", { prospectName: "X", title: "Non" })).json.error.code).toBe(-32602);

    const made = await call(rwKey, "create_quote", {
      prospectName: "Prospect Claude",
      title: "Soumission par Claude",
      lines: [{ description: "Câble réseau", quantity: 2, unitPrice: 10.5, discountPercent: 10 }, { description: "Surveillance", unitPrice: 50, recurrence: "monthly" }],
    });
    expect(made.json.result.isError).toBe(false);
    const created = JSON.parse(toolText(made));
    expect(created.created).toBe(true);
    expect(created.quote.status).toBe("draft");
    const id = created.quote.id as string;

    const got = JSON.parse(toolText(await call(roKey, "get_quote", { id })));
    expect(got.title).toBe("Soumission par Claude");
    expect(got.lines).toHaveLength(2);
    expect(got.lines[0]).toMatchObject({ quantity: 2, unitPrice: 10.5, discountPercent: 10 });
    expect(got.lines[1].recurrence).toBe("monthly");

    // update only the title: lines are kept
    const up = await call(rwKey, "update_quote", { id, title: "Titre changé" });
    expect(up.json.result.isError).toBe(false);
    const again = JSON.parse(toolText(await call(roKey, "get_quote", { id })));
    expect(again.title).toBe("Titre changé");
    expect(again.lines).toHaveLength(2);
    expect(again.lines[0].unitPrice).toBe(10.5);

    const found = JSON.parse(toolText(await call(roKey, "search_quotes", { q: "Titre changé" })));
    expect(found.quotes.some((x: any) => x.id === id)).toBe(true);
    expect(JSON.parse(toolText(await call(roKey, "search_quote_items", { q: "zzz" }))).services).toBeInstanceOf(Array);

    const st = JSON.parse(toolText(await call(rwKey, "set_quote_status", { id, status: "sent" })));
    expect(st.status).toBe("sent");
  });
});

describe("Claude through MCP: vendor costs", () => {
  it("lists cost_check_report for a key with accounting.view and runs it", async () => {
    const admin = await signIn("admin@akab.local");
    const key = (await admin.post("/api/admin/api-keys", { name: "Claude coûts", permissions: ["accounting.view"], write: false })).json.key as string;
    const names = ((await rpc(key, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    expect(names).toContain("cost_check_report");
    expect(names).toContain("cost_check_targets");
    expect(names).toContain("list_dropped_invoices");
    const noRight = (await admin.post("/api/admin/api-keys", { name: "Claude sans", permissions: ["crm.view"], write: false })).json.key as string;
    const names2 = ((await rpc(noRight, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    expect(names2).not.toContain("cost_check_report");
    expect(names2).not.toContain("list_dropped_invoices");
    const r = await call(key, "cost_check_report", {});
    expect(r.json.result.isError).toBe(false);
    expect(JSON.parse(toolText(r)).totals.unmatched).toBeTruthy();
    const d = await call(key, "list_dropped_invoices", {});
    expect(d.json.result.isError).toBe(false);
    expect(JSON.parse(toolText(d)).invoices).toBeInstanceOf(Array);
  });
});

describe("Claude through MCP: read-only documentation tools", () => {
  it("lists the tools only with their right and returns data shapes", async () => {
    const admin = await signIn("admin@akab.local");
    const mk = async (name: string, permissions: string[]) => (await admin.post("/api/admin/api-keys", { name, permissions, write: false })).json.key as string;
    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    const all = await mk("Claude doc", ["crm.view", "unifi.view", "uniview.view", "inky.view", "accounting.view", "services.view", "kb.view", "sops.view", "quotes.view", "opps.view"]);
    const list = await names(all);
    for (const n of ["list_client_devices", "list_devices", "unifi_overview", "backups_overview", "inky_usage", "inky_team_overview", "list_contracts", "list_services", "list_vendors", "search_kb", "get_kb_article", "search_procedures", "get_procedure", "list_staff", "search_opportunities", "list_vendor_bills"]) expect(list).toContain(n);
    const few = await names(await mk("Claude peu", ["crm.view"]));
    expect(few).toContain("list_devices");
    for (const n of ["unifi_overview", "backups_overview", "list_contracts", "list_services", "search_kb", "search_procedures", "search_opportunities", "list_vendor_bills", "inky_usage"]) expect(few).not.toContain(n);

    const j = async (name: string, args: unknown = {}) => {
      const r = await call(all, name, args);
      expect(r.json.result.isError).toBe(false);
      return JSON.parse(toolText(r));
    };
    expect((await j("list_devices")).devices).toBeInstanceOf(Array);
    expect((await j("list_contracts")).contracts).toBeInstanceOf(Array);
    expect((await j("list_services")).services).toBeInstanceOf(Array);
    expect((await j("list_vendors")).vendors).toBeInstanceOf(Array);
    expect((await j("search_kb")).articles).toBeInstanceOf(Array);
    expect((await j("search_procedures")).procedures).toBeInstanceOf(Array);
    expect((await j("list_staff")).staff.length).toBeGreaterThan(0);
    expect((await j("search_opportunities")).opportunities).toBeInstanceOf(Array);
    expect((await j("list_vendor_bills")).bills).toBeInstanceOf(Array);
    // an unconfigured integration answers a tool error, not a crash
    const u = await call(all, "unifi_overview", {});
    expect(u.json.result.isError).toBe(true);
  });
});

describe("Claude through MCP: cash actuals", () => {
  it("lists the cash tools by right, imports statement lines in dollars and reads the actuals", async () => {
    const admin = await signIn("admin@akab.local");
    const rw = (await admin.post("/api/admin/api-keys", { name: "Claude cash", permissions: ["accounting.view", "accounting.manage"], write: true })).json.key as string;
    const ro = (await admin.post("/api/admin/api-keys", { name: "Claude cash lecture", permissions: ["accounting.view"], write: false })).json.key as string;
    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    const roNames = await names(ro);
    for (const n of ["cash_accounts", "cash_actuals", "cash_flow_forecast", "cash_detections"]) expect(roNames).toContain(n);
    for (const n of ["create_cash_account", "import_cash_lines", "update_cash_line", "confirm_cash_detection", "ignore_cash_detection", "refresh_cash_detections"]) expect(roNames).not.toContain(n);
    const rwNames = await names(rw);
    for (const n of ["create_cash_account", "import_cash_lines", "update_cash_line", "confirm_cash_detection", "ignore_cash_detection", "refresh_cash_detections"]) expect(rwNames).toContain(n);

    const acc = JSON.parse(toolText(await call(rw, "create_cash_account", { label: "Visa 1003 (MCP)", kind: "card", last4: "1003" })));
    expect(acc.created).toBe(true);
    const imp = await call(rw, "import_cash_lines", {
      accountId: acc.id,
      lines: [
        { date: "2026-05-03", description: "Restaurant Chez Paul", amount: -45.5 },
        { date: "2026-05-04", description: "Paiement Visa", amount: -100 },
      ],
    });
    expect(imp.json.result.isError).toBe(false);
    expect(JSON.parse(toolText(imp))).toEqual({ inserted: 2, skipped: 0 });
    expect(JSON.parse(toolText(await call(rw, "import_cash_lines", { accountId: acc.id, lines: [{ date: "2026-05-03", description: "Restaurant Chez Paul", amount: -45.5 }] })))).toEqual({ inserted: 0, skipped: 1 });
    const a = JSON.parse(toolText(await call(ro, "cash_actuals", { from: "2026-05", to: "2026-05", accountId: acc.id })));
    expect(a.months[0].outCents).toBe(14550);
    expect(a.months[0].realOutCents).toBe(4550);
    expect(a.months[0].byCategory.meals).toBe(4550);
    expect((await call(ro, "import_cash_lines", { accountId: acc.id, lines: [{ date: "2026-05-03", description: "x", amount: -1 }] })).json.result?.isError ?? true).toBe(true);
    expect(JSON.parse(toolText(await call(ro, "cash_flow_forecast", {}))).months).toHaveLength(12);
    expect(JSON.parse(toolText(await call(ro, "cash_detections", {}))).detections).toBeInstanceOf(Array);
    expect((await call(ro, "refresh_cash_detections", {})).json.result?.isError ?? true).toBe(true);
  });
});

describe("Claude through MCP: generic portal API tools", () => {
  it("lists routes, reads with GET, writes only with a write key, refuses bad paths", async () => {
    const admin = await signIn("admin@akab.local");
    const mk = async (name: string, permissions: string[], write: boolean) => (await admin.post("/api/admin/api-keys", { name, permissions, write })).json.key as string;
    const ro = await mk("Claude API lecture", ["crm.view", "store.view"], false);
    const rw = await mk("Claude API écriture", ["crm.view", "store.view", "store.manage"], true);
    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    const roNames = await names(ro);
    expect(roNames).toContain("list_api_routes");
    expect(roNames).toContain("portal_api_get");
    expect(roNames).not.toContain("portal_api_call");
    expect(await names(rw)).toContain("portal_api_call");

    const groups = JSON.parse(toolText(await call(ro, "list_api_routes")));
    expect(groups.groups.length).toBeGreaterThan(5);
    const store = JSON.parse(toolText(await call(ro, "list_api_routes", { prefix: "/api/store" })));
    expect(store.routes).toContain("GET /api/store");
    const everything = JSON.stringify(JSON.parse(toolText(await call(ro, "list_api_routes", { prefix: "/api/" }))).routes);
    expect(everything).not.toContain("/api/mcp");
    expect(everything).not.toContain("/api/admin");
    expect(everything).not.toContain("/api/auth");

    const got = await call(ro, "portal_api_get", { path: "/api/store" });
    expect(got.json.result.isError).toBe(false);

    for (const path of ["/etc/passwd", "/api/mcp", "/api/store/../admin/users", "http://x/api/store/products", "/api/admin/users"]) {
      expect((await call(ro, "portal_api_get", { path })).json.result.isError).toBe(true);
    }
    expect((await call(ro, "portal_api_call", { method: "POST", path: "/api/store/products", body: {} })).json.error.code).toBe(-32602);

    const made = await call(rw, "portal_api_call", { method: "POST", path: "/api/store/products", body: { name: "Produit API générique", sku: "GEN-API-1", priceCents: 1000 } });
    expect(made.json.result.isError, toolText(made)).toBe(false);
  });
});

describe("Claude through MCP: process map", () => {
  it("read key sees the map, write key edits it, read-only key is refused", async () => {
    const admin = await signIn("admin@akab.local");
    const mk = async (name: string, permissions: string[], write: boolean) => (await admin.post("/api/admin/api-keys", { name, permissions, write })).json.key as string;
    const roKey = await mk("Claude carte lecture", ["processMap.view"], false);
    const rwKey = await mk("Claude carte", ["processMap.view", "processMap.edit"], true);
    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    const ro = await names(roKey);
    for (const n of ["process_map", "get_process"]) expect(ro).toContain(n);
    for (const n of ["upsert_process_node", "delete_process_node", "link_process_steps", "add_process_idea", "update_process_idea", "process_idea_to_task", "link_process_item"]) expect(ro).not.toContain(n);
    const rw = await names(rwKey);
    for (const n of ["upsert_process_node", "delete_process_node", "link_process_steps", "link_process_item"]) expect(rw).toContain(n);
    // process_idea_to_task also needs pipeline.edit on the key
    expect(rw).not.toContain("process_idea_to_task");
    const rwTask = await names(await mk("Claude carte tâches", ["processMap.view", "processMap.edit", "pipeline.edit"], true));
    expect(rwTask).toContain("process_idea_to_task");

    const map = await call(roKey, "process_map");
    expect(map.json.result.isError, toolText(map)).toBe(false);
    expect(toolText(map)).toContain("AKAB");
    expect(toolText(map)).toContain("Service");

    // read-only key: route refuses a write
    expect((await call(roKey, "upsert_process_node", { parentPath: "Service", title: "X" })).json.error.code).toBe(-32602);
    const k = await rpc(null, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(k.status).toBe(401);
    const direct = await app.request("/api/process-map/nodes", { method: "POST", headers: { host: "localhost", "content-type": "application/json", authorization: `Bearer ${roKey}` }, body: JSON.stringify({}) });
    expect(direct.status).toBe(403);
    expect((await direct.json()).error).toBe("api_key_read_only");

    const made = await call(rwKey, "upsert_process_node", { parentPath: "service", kind: "process", title: "Facturation mensuelle", automation: "partial" });
    expect(made.json.result.isError, toolText(made)).toBe(false);
    const node = JSON.parse(toolText(made));
    expect(node.title).toBe("Facturation mensuelle");
    expect(toolText(await call(roKey, "process_map"))).toContain("Facturation mensuelle");

    const got = JSON.parse(toolText(await call(roKey, "get_process", { id: node.id.slice(0, 8) })));
    expect(got.path).toContain("Service › Facturation mensuelle");

    const miss = await call(rwKey, "upsert_process_node", { parentPath: "Inexistant", title: "Y" });
    expect(miss.json.result.isError).toBe(true);

    const other = JSON.parse(toolText(await call(rwKey, "upsert_process_node", { parentPath: "service", title: "Autre processus" })));
    await call(rwKey, "link_process_steps", { sourceId: node.id, targetId: other.id });
    await call(rwKey, "link_process_steps", { sourceId: node.id, targetId: other.id, kind: "data" });
    expect(((await admin.get("/api/process-map")).json.edges as any[]).filter((e) => e.sourceId === node.id && e.targetId === other.id).map((e) => e.kind).sort()).toEqual(["data", "flow"]);
    expect((await call(rwKey, "link_process_steps", { sourceId: node.id, targetId: other.id, kind: "data", remove: true })).json.result.isError).toBe(false);
    expect(((await admin.get("/api/process-map")).json.edges as any[]).filter((e) => e.sourceId === node.id).map((e) => e.kind)).toEqual(["flow"]);

    const del = await call(rwKey, "delete_process_node", { id: node.id });
    expect(del.json.result.isError, toolText(del)).toBe(false);
    expect(toolText(await call(roKey, "process_map"))).not.toContain("Facturation mensuelle");
  });
});
