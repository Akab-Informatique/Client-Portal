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

const sessions = new Map<string, Agent>();
const session = async (email: string) => sessions.get(email) ?? sessions.set(email, await signIn(email)).get(email)!;

const userId = async (email: string) => (await db().select().from(schema.users).where(eq(schema.users.email, email)))[0]!.id;

let client: { id: string; at: number };
const mailBefore = devOutbox.length;

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  const [a] = await db().insert(schema.clients).values({ name: "Garage Commandes", autotaskId: 890001, active: true }).returning();
  client = { id: a!.id, at: 890001 };
  await db().insert(schema.integrations).values({ provider: "tickets", enabled: true, config: { mode: "local" } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local" } } });
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
});

afterAll(async () => {
  await db().delete(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
});

const newTicket = async (tech: Agent, title = "Poste à remplacer") => (await tech.post("/api/tickets", { title, description: "x", companyId: client.at, priority: "medium", queue: "support", assigneeId: null, dueDate: "2026-12-30" })).json;
const makeOrder = async (tech: Agent, lines: any[], extra: any = {}) => {
  const t = await newTicket(tech);
  const r = await tech.post("/api/orders", { clientId: client.id, ticketId: t.id, vendorName: "Ingram Micro", vendorRef: "PO-42", tracking: "1Z999", lines, ...extra });
  return { t, r };
};
const charges = async (tech: Agent, ticketId: number) => (await tech.get(`/api/tickets/${ticketId}/charges`)).json as any[];

describe("commandes", () => {
  it("numbers, a draft has no charge, placing makes one charge per line once, with no email", async () => {
    const tech = await session("tech@akab.local");
    const { t, r } = await makeOrder(tech, [
      { name: "Portable Lenovo", sku: "LEN-1", quantity: 2, unitCostCents: 80000, unitPriceCents: 100000 },
      { name: "Souris", quantity: 1, unitCostCents: 1000, unitPriceCents: 2500 },
    ]);
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ number: "C-1001", status: "draft", ticket: { id: t.id } });
    expect(await charges(tech, t.id)).toHaveLength(0);
    const second = await makeOrder(tech, []);
    expect(second.r.json.number).toBe("C-1002");
    const id = r.json.id;
    const placed = await tech.post(`/api/orders/${id}/place`);
    expect(placed.status).toBe(200);
    expect(placed.json.status).toBe("ordered");
    const list = await charges(tech, t.id);
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.name === "Portable Lenovo")).toMatchObject({ quantity: 2, unitPrice: 1000, unitCost: 800, supply: "ordered", billing: { status: "pending" } });
    // placing again, or a re-read, never doubles
    expect((await tech.post(`/api/orders/${id}/place`)).json.error).toBe("order_not_draft");
    expect(await charges(tech, t.id)).toHaveLength(2);
    expect(await db().select().from(schema.ticketCharges).where(eq(schema.ticketCharges.ticketId, t.id))).toHaveLength(2);
    // an internal note on the ticket, no email anywhere
    const notes = await db().select().from(schema.ticketNotes).where(eq(schema.ticketNotes.ticketId, t.id));
    expect(notes.some((n) => n.internal && n.text.includes("C-1001 passée chez Ingram Micro : 2 ligne(s)"))).toBe(true);
    expect(devOutbox.length).toBe(mailBefore);
  });

  it("editing a line updates a pending charge, and only warns once the charge is approved", async () => {
    const tech = await session("tech@akab.local");
    const admin = await session("admin@akab.local");
    const { t, r } = await makeOrder(tech, [{ name: "Écran 24", quantity: 1, unitCostCents: 20000, unitPriceCents: 30000 }]);
    const id = r.json.id;
    await tech.post(`/api/orders/${id}/place`);
    const line = (await tech.get(`/api/orders/${id}`)).json.lines[0];
    const edited = await tech.patch(`/api/orders/${id}/lines/${line.id}`, { quantity: 3, unitPriceCents: 31000 });
    expect(edited.json.warnings).toEqual([]);
    expect((await charges(tech, t.id))[0]).toMatchObject({ quantity: 3, unitPrice: 310 });
    // a change of the price alone keeps the cost and the billable flag (they used to be reset by defaults)
    expect(edited.json.lines[0]).toMatchObject({ unitCostCents: 20000, unitPriceCents: 31000, billable: true });
    expect((await charges(tech, t.id))[0]).toMatchObject({ unitCost: 200, billable: true });
    // approve its work to bill: now it is locked
    const item = (await admin.get("/api/billables?kind=charge")).json.find((i: any) => i.sourceId === `pcharge:${line.charge?.id ?? (edited.json.lines[0].charge.id)}`);
    expect(item).toBeTruthy();
    await admin.post("/api/billables/status", { ids: [item.id], status: "approved" });
    const locked = await tech.patch(`/api/orders/${id}/lines/${line.id}`, { quantity: 4 });
    expect(locked.json.warnings).toEqual([{ code: "charge_locked", lineId: line.id, name: "Écran 24" }]);
    expect(locked.json.lines[0].quantity).toBe(4);
    expect((await charges(tech, t.id))[0].quantity).toBe(3);
    expect(locked.json.lines[0].charge).toMatchObject({ billing: "approved", locked: true });
    // a technician cannot cancel; an administrator can, the approved charge stays and a warning says so
    expect((await tech.post(`/api/orders/${id}/cancel`)).status).toBe(403);
    const canceled = await admin.post(`/api/orders/${id}/cancel`);
    expect(canceled.json.status).toBe("canceled");
    expect(canceled.json.warnings).toHaveLength(1);
    expect(await charges(tech, t.id)).toHaveLength(1);
  });

  it("cancelling takes a pending charge off the ticket", async () => {
    const tech = await session("tech@akab.local");
    const admin = await session("admin@akab.local");
    const { t, r } = await makeOrder(tech, [{ name: "Câble", quantity: 5, unitCostCents: 100, unitPriceCents: 500 }]);
    await tech.post(`/api/orders/${r.json.id}/place`);
    expect(await charges(tech, t.id)).toHaveLength(1);
    const canceled = await admin.post(`/api/orders/${r.json.id}/cancel`);
    expect(canceled.json.warnings).toEqual([]);
    expect(await charges(tech, t.id)).toHaveLength(0);
  });

  it("partial reception: status, serials in the reserved location tied to the ticket, a free line makes a product", async () => {
    const tech = await session("tech@akab.local");
    const [prod] = await db().insert(schema.storeProducts).values({ sku: "DOCK-9", name: "Station d'accueil", priceCents: 20000, costCents: 15000, serialized: true }).returning();
    const { t, r } = await makeOrder(tech, [
      { storeProductId: prod!.id, name: "Station d'accueil", sku: "DOCK-9", quantity: 3, unitCostCents: 15000, unitPriceCents: 20000 },
      { name: "Support mural", quantity: 2, unitCostCents: 500, unitPriceCents: 1500 },
    ]);
    const id = r.json.id;
    // not receivable while a draft
    const [l1, l2] = r.json.lines;
    expect((await tech.post(`/api/orders/${id}/lines/${l1.id}/receive`, { quantity: 1, serials: ["A1"] })).json.error).toBe("order_not_receivable");
    await tech.post(`/api/orders/${id}/place`);
    // serials required for a serialized product; never above what remains
    expect((await tech.post(`/api/orders/${id}/lines/${l1.id}/receive`, { quantity: 2, serials: ["A1"] })).json.error).toBe("serials_required");
    expect((await tech.post(`/api/orders/${id}/lines/${l1.id}/receive`, { quantity: 4, serials: ["A1", "A2", "A3", "A4"] })).json.error).toBe("quantity_too_high");
    const got = await tech.post(`/api/orders/${id}/lines/${l1.id}/receive`, { quantity: 2, serials: ["A1", "A2"] });
    expect(got.status).toBe(200);
    expect(got.json.status).toBe("partial");
    expect(got.json.lines[0]).toMatchObject({ receivedQty: 2, remaining: 1 });
    const loc = (await db().select().from(schema.storeLocations).where(eq(schema.storeLocations.name, "Réservé clients")))[0]!;
    const serials = await db().select().from(schema.storeSerials).where(eq(schema.storeSerials.productId, prod!.id));
    expect(serials.map((s) => [s.serial, s.status, s.locationId, s.ticketId])).toEqual(expect.arrayContaining([["A1", "in_stock", loc.id, t.id], ["A2", "in_stock", loc.id, t.id]]));
    expect((await charges(tech, t.id)).find((x) => x.name === "Station d'accueil").supply).toBe("ordered");
    // the free line: a product is made, then the order is fully received
    const free = await tech.post(`/api/orders/${id}/lines/${l2.id}/receive`, { quantity: 2 });
    expect(free.json.status).toBe("partial");
    expect(free.json.lines[1].storeProductId).toBeTruthy();
    const made = (await db().select().from(schema.storeProducts).where(eq(schema.storeProducts.id, free.json.lines[1].storeProductId)))[0]!;
    expect(made).toMatchObject({ name: "Support mural", priceCents: 1500, costCents: 500, serialized: false });
    const stock = (await db().select().from(schema.storeStock).where(eq(schema.storeStock.productId, made.id)))[0]!;
    expect(stock.quantity).toBe(2);
    const last = await tech.post(`/api/orders/${id}/lines/${l1.id}/receive`, { quantity: 1, serials: ["A3"] });
    expect(last.json.status).toBe("received");
    expect((await charges(tech, t.id)).find((x) => x.name === "Station d'accueil").supply).toBe("received");
    expect(last.json.lines[0].units).toHaveLength(3);
    // a duplicate serial is refused
    const dup = await makeOrder(tech, [{ storeProductId: prod!.id, name: "Station", quantity: 1, unitCostCents: 1, unitPriceCents: 2 }]);
    await tech.post(`/api/orders/${dup.r.json.id}/place`);
    expect((await tech.post(`/api/orders/${dup.r.json.id}/lines/${dup.r.json.lines[0].id}/receive`, { quantity: 1, serials: ["A1"] })).json.error).toBe("serial_exists");
    expect((await tech.get(`/api/orders/${dup.r.json.id}`)).json.lines[0].receivedQty).toBe(0);
    // the received note is on the ticket
    const notes = await db().select().from(schema.ticketNotes).where(eq(schema.ticketNotes.ticketId, t.id));
    expect(notes.some((n) => /C-\d+ — Station d'accueil : 2\/3 reçus/.test(n.text))).toBe(true);
  });

  it("hand-over takes the units out of stock without a new charge", async () => {
    const tech = await session("tech@akab.local");
    const { t, r } = await makeOrder(tech, [{ name: "Adaptateur", quantity: 2, unitCostCents: 300, unitPriceCents: 900 }]);
    const id = r.json.id;
    await tech.post(`/api/orders/${id}/place`);
    const got = await tech.post(`/api/orders/${id}/lines/${r.json.lines[0].id}/receive`, { quantity: 2 });
    const units = got.json.lines[0].units;
    const pid = got.json.lines[0].storeProductId;
    const out = await tech.post(`/api/orders/${id}/lines/${r.json.lines[0].id}/hand-over`, { unitIds: [units[0].id] });
    expect(out.status).toBe(200);
    expect(out.json.lines[0].units.filter((u: any) => u.handedOverAt)).toHaveLength(1);
    expect((await db().select().from(schema.storeStock).where(eq(schema.storeStock.productId, pid)))[0]!.quantity).toBe(1);
    expect((await db().select().from(schema.storeMovements).where(eq(schema.storeMovements.productId, pid))).some((m) => m.kind === "ticket" && m.ticketId === t.id && m.delta === -1)).toBe(true);
    expect(await charges(tech, t.id)).toHaveLength(1);
    expect((await tech.post(`/api/orders/${id}/lines/${r.json.lines[0].id}/hand-over`, { unitIds: [units[0].id] })).json.error).toBe("unit_unavailable");
    // a label print only marks the units
    expect((await tech.post(`/api/orders/${id}/labels`, {})).json.marked).toBe(2);
    expect((await db().select().from(schema.storeStock).where(eq(schema.storeStock.productId, pid)))[0]!.quantity).toBe(1);
  });

  it("the list searches by number, tracking, client and product and puts what is waiting first", async () => {
    const tech = await session("tech@akab.local");
    const all = (await tech.get("/api/orders")).json;
    expect(all.orders.length).toBeGreaterThan(3);
    const ranks = all.orders.map((o: any) => (o.status === "ordered" || o.status === "partial" ? 0 : o.status === "draft" ? 1 : 2));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect((await tech.get("/api/orders?q=c-1001")).json.orders.map((o: any) => o.number)).toEqual(["C-1001"]);
    expect((await tech.get("/api/orders?q=1Z999")).json.orders.length).toBeGreaterThan(0);
    expect((await tech.get("/api/orders?q=Garage commandes")).json.orders.length).toBe(all.orders.length);
    expect((await tech.get("/api/orders?q=ecran")).json.orders.length).toBeGreaterThan(0);
    expect((await tech.get("/api/orders?status=draft")).json.orders.every((o: any) => o.status === "draft")).toBe(true);
  });

  it("the ticket must be an open ticket of the client; a ticket can be made from the form; helpers need orders.edit", async () => {
    const tech = await session("tech@akab.local");
    const [other] = await db().insert(schema.clients).values({ name: "Autre Commandes", autotaskId: 890002, active: true }).returning();
    const t = await newTicket(tech);
    const bad = await tech.post("/api/orders", { clientId: other!.id, ticketId: t.id, lines: [] });
    expect(bad.json.error).toBe("ticket_other_client");
    const open = (await tech.get(`/api/orders/clients/${client.id}/tickets`)).json;
    expect(open.some((x: any) => x.id === t.id)).toBe(true);
    const made = await tech.post("/api/orders/tickets", { clientId: client.id, title: "Commande : portable" });
    expect(made.status).toBe(201);
    expect((await tech.post("/api/orders", { clientId: client.id, ticketId: made.json.id, lines: [] })).status).toBe(201);
    const viewer = await session("viewer@akab.local").catch(() => null);
    if (viewer) {
      expect((await viewer.get("/api/orders")).status).toBe(403);
    }
  });
});
