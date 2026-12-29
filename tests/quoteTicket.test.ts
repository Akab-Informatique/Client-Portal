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

let seq = 880100;
const nextCompany = () => ++seq;

async function newClient(name: string) {
  const [c] = await db().insert(schema.clients).values({ name, autotaskId: nextCompany(), active: true }).returning();
  const [k] = await db().insert(schema.clientContacts).values({ clientId: c!.id, firstName: "Anne", lastName: "Roy", email: `anne${seq}@client.test`, active: true }).returning();
  return { client: c!, contact: k! };
}

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  await db()
    .insert(schema.integrations)
    .values({ provider: "tickets", enabled: true, config: { mode: "local" } })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local" } } });
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
});

afterAll(async () => {
  await db().delete(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
});

const makeTicket = async (agent: Agent, companyId: number, title: string) => {
  const r = await agent.post("/api/tickets", { title, description: "x", companyId, priority: "medium", queue: "support", assigneeId: null, dueDate: "2026-12-30" });
  expect(r.status).toBe(201);
  return r.json as { id: number; number: string };
};

describe("projects are removed", () => {
  it("every creation route answers 410 projects_removed (unless the test switch is on)", async () => {
    const admin = await session("admin@akab.local");
    const was = process.env.ALLOW_PROJECT_CREATION;
    delete process.env.ALLOW_PROJECT_CREATION;
    try {
      const any = "00000000-0000-4000-8000-000000000000";
      for (const [path, b] of [
        ["/api/proj", { name: "X" }],
        ["/api/projects", { name: "X" }],
        ["/api/proj/from-ticket/1", {}],
        [`/api/proj/from-quote/${any}`, {}],
        [`/api/proj/archive/${any}/import`, {}],
      ] as const) {
        const r = await admin.post(path, b);
        expect([path, r.status, r.json.error]).toEqual([path, 410, "projects_removed"]);
      }
    } finally {
      if (was !== undefined) process.env.ALLOW_PROJECT_CREATION = was;
    }
  });

  it("a converted project is hidden from the lists and from the remaining count", async () => {
    const admin = await session("admin@akab.local");
    const { client } = await newClient("Zz Converti inc.");
    const made = await admin.post("/api/proj", { name: "Ancien projet", clientId: client.id });
    expect(made.status).toBe(201);
    expect((await admin.get("/api/proj?status=all")).json.map((p: any) => p.id)).toContain(made.json.id);
    const before = (await admin.get("/api/proj/remaining")).json.count;
    const tk = await makeTicket(admin, client.autotaskId!, "Le billet du projet");
    await db().update(schema.projProjects).set({ convertedTicketId: tk.id }).where(eq(schema.projProjects.id, made.json.id));
    expect((await admin.get("/api/proj?status=all")).json.map((p: any) => p.id)).not.toContain(made.json.id);
    expect((await admin.get("/api/proj/remaining")).json.count).toBe(before - 1);
    // an archive project deleted on purpose is never converted: it does not keep the project screens alive
    const [old] = await db().insert(schema.projects).values({ number: "P-ZZ-SKIP", name: "Supprimé exprès" }).returning();
    expect((await admin.get("/api/proj/remaining")).json.count).toBe(before);
    await db().insert(schema.projArchiveSkips).values({ legacyId: old.id });
    expect((await admin.get("/api/proj/remaining")).json.count).toBe(before - 1);
    // opening it points to its ticket
    expect((await admin.get(`/api/proj/${made.json.id}`)).json).toMatchObject({ convertedTicketId: tk.id });
  });
});

describe("a quote becomes a long-term ticket", () => {
  it("makes the ticket, its checklist, a bank of the hours sold (billed once, less the deposit) and the products as charges", async () => {
    const admin = await session("admin@akab.local");
    const tech = await session("tech@akab.local");
    const { client, contact } = await newClient("Zz Soumission billet inc.");
    const q = (
      await admin.post("/api/quotes", {
        clientId: client.id,
        contactName: "Anne Roy",
        contactEmail: contact.email,
        title: "Nouveau bureau",
        lines: [
          { description: "Temps de technicien", sku: "TEMPS-TECH", quantityX100: 1000, unitPriceCents: 10000 },
          { description: "Routeur", sku: "RT-1", quantityX100: 200, unitPriceCents: 50000 },
          { description: "Option", quantityX100: 100, unitPriceCents: 9900, optional: true },
          { description: "Surveillance", quantityX100: 100, unitPriceCents: 5000, recurrence: "monthly" },
        ],
      })
    ).json;
    // not accepted yet, then a technician without quote rights
    expect((await admin.post(`/api/quotes/${q.id}/to-ticket`, {})).json.error).toBe("quote_not_accepted");
    await admin.post(`/api/quotes/${q.id}/status`, { status: "accepted" });
    expect((await tech.post(`/api/quotes/${q.id}/to-ticket`, {})).status).toBe(403);
    // the deposit is taken on the hours only
    const dep = await admin.post(`/api/quotes/${q.id}/deposit`, { percent: 50, send: false, lineIds: [q.lines[0].id] });
    expect(dep.status).toBe(201);

    const r = await admin.post(`/api/quotes/${q.id}/to-ticket`, {});
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ ticketNumber: expect.stringMatching(/^T/), charges: 1 });
    expect(r.json.bankContractId).toBeTruthy();
    // once only
    expect((await admin.post(`/api/quotes/${q.id}/to-ticket`, {})).json.error).toBe("quote_has_ticket");
    // the quote shows the ticket
    expect((await admin.get(`/api/quotes/${q.id}`)).json).toMatchObject({ ticketId: r.json.ticketId, ticketNumber: r.json.ticketNumber });

    const tk = (await admin.get(`/api/tickets/${r.json.ticketId}`)).json;
    expect(tk).toMatchObject({ term: "long", title: `${q.number} — Nouveau bureau` });
    expect(tk.contract?.id).toBe(r.json.bankContractId);
    // one checklist item per one-time, non-optional line
    const items = await db().select().from(schema.ticketChecklist).where(eq(schema.ticketChecklist.ticketId, r.json.ticketId));
    expect(items.map((i) => i.text).sort()).toEqual(["Routeur", "Temps de technicien"]);
    // the bank: 10 h at 100 $, tied to the ticket
    const [bank] = await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.id, r.json.bankContractId));
    expect(bank).toMatchObject({ bankPrepaid: true, bankedHoursX100: 1000, bankRateCents: 10000, scopeTicketId: r.json.ticketId, quoteId: q.id });
    // billed ONCE, less the deposit; the product is a charge (price 2 x 500 $)
    const bills = await db().select().from(schema.billingItems).where(eq(schema.billingItems.clientId, client.id));
    const bankItems = bills.filter((b) => b.sourceId?.startsWith(`hourbank:${bank!.id}`));
    expect(bankItems.map((b) => [b.sourceId, b.amountCents, b.status]).sort()).toEqual([
      [`hourbank:${bank!.id}`, 100000, "pending"],
      [`hourbank:${bank!.id}:deposit:0`, -50000, "pending"],
    ]);
    const charges = await db().select().from(schema.ticketCharges).where(eq(schema.ticketCharges.ticketId, r.json.ticketId));
    expect(charges.map((c) => [c.name, c.quantityX100, c.unitPriceCents, c.billable])).toEqual([["Routeur", 200, 50000, true]]);
    expect(bills.some((b) => b.sourceId === `pcharge:${charges[0]!.id}`)).toBe(true);
  });

  it("a bank already made when the quote was accepted is tied to the ticket, not made again nor billed again", async () => {
    const admin = await session("admin@akab.local");
    const { client } = await newClient("Zz Banque acceptée inc.");
    const q = (await admin.post("/api/quotes", { clientId: client.id, title: "Banque", lines: [{ description: "Banque d'heures", sku: "BANQUE-HEURES", quantityX100: 500, unitPriceCents: 9000 }] })).json;
    const acc = await admin.post(`/api/quotes/${q.id}/status`, { status: "accepted" });
    expect(acc.json.banksMade).toBe(1);
    const [made] = await db().select().from(schema.clientContracts).where(and(eq(schema.clientContracts.clientId, client.id), eq(schema.clientContracts.bankPrepaid, true)));
    const r = await admin.post(`/api/quotes/${q.id}/to-ticket`, {});
    expect(r.status).toBe(201);
    expect(r.json.bankContractId).toBe(made!.id);
    expect((await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.id, made!.id)))[0]).toMatchObject({ scopeTicketId: r.json.ticketId });
    expect((await db().select().from(schema.clientContracts).where(and(eq(schema.clientContracts.clientId, client.id), eq(schema.clientContracts.bankPrepaid, true)))).length).toBe(1);
    const items = (await db().select().from(schema.billingItems).where(eq(schema.billingItems.clientId, client.id))).filter((b) => b.sourceId?.startsWith("hourbank:"));
    expect(items.length).toBe(1);
  });

  it("a prospect quote needs a CRM client", async () => {
    const admin = await session("admin@akab.local");
    const q = (await admin.post("/api/quotes", { prospectName: "Prospect", title: "X", lines: [{ description: "X", quantityX100: 100, unitPriceCents: 1000 }] })).json;
    await admin.post(`/api/quotes/${q.id}/status`, { status: "accepted" });
    expect((await admin.post(`/api/quotes/${q.id}/to-ticket`, {})).json.error).toBe("ticket_needs_client");
  });
});

describe("a bank tied to a ticket, and the client's other tickets", () => {
  it("time on ticket A draws the bank (no hourly line); time on ticket B is billed hourly under the default support contract", async () => {
    const admin = await session("admin@akab.local");
    const tech = await session("tech@akab.local");
    const { client } = await newClient("Zz Banque A et B inc.");
    // the client's default support contract: hourly, 100 $
    await db().insert(schema.clientContracts).values({ clientId: client.id, autotaskId: `local-${crypto.randomUUID()}`, name: "Contrat de soutien", type: "Taux horaire", typeKey: "hourly", billingMode: "hourly", hourlyRateCents: 10000, active: true, supportDefault: true, isDefault: true, startDate: "2026-01-01", endDate: "2099-12-31", syncedAt: new Date() });
    const a = await makeTicket(tech, client.autotaskId!, "Billet A");
    const b = await makeTicket(tech, client.autotaskId!, "Billet B");
    const sold = await admin.post("/api/hour-banks", { clientId: client.id, hours: 5, rate: 90, invoice: false, ticketId: a.id });
    expect(sold.status).toBe(201);
    const [bank] = await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.id, sold.json.id));
    const uid = (await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local")))[0]!.id;
    const when = new Date();
    await db().insert(schema.ticketTimeEntries).values({ ticketId: a.id, userId: uid, author: "Tech", startedAt: when, minutes: 60, summary: "Sur la banque", contractId: bank!.autotaskId });
    await db().insert(schema.ticketTimeEntries).values({ ticketId: b.id, userId: uid, author: "Tech", startedAt: when, minutes: 60, summary: "Hors banque" });
    expect((await admin.post("/api/billables/import", {})).status).toBe(200);
    const labour = (await db().select().from(schema.billingItems).where(eq(schema.billingItems.clientId, client.id))).filter((i) => i.sourceId?.startsWith("ptime:") && i.status !== "excluded");
    // only ticket B is billed, one hour at 100 $; ticket A is drawn from the bank
    expect(labour.length).toBe(1);
    expect(labour[0]).toMatchObject({ amountCents: 10000 });
    expect(labour[0]!.ticketNumber).toBe(b.number);
    const bankState = (await admin.get(`/api/crm/clients/${client.id}/contracts/${bank!.id}`)).json.bank;
    expect(bankState).toMatchObject({ prepaid: true, used: 1, left: 4 });
  });
});

describe("opportunities: a ticket is what a won opportunity links to", () => {
  it("links a ticket of the client (label = number and title), refuses another client's, lists the client's tickets", async () => {
    const admin = await session("admin@akab.local");
    const tech = await session("tech@akab.local");
    const one = await newClient("Zz Opp billet un");
    const two = await newClient("Zz Opp billet deux");
    const mine = await makeTicket(admin, one.client.autotaskId!, "Projet de migration");
    const theirs = await makeTicket(admin, two.client.autotaskId!, "Autre client");
    const opp = (await tech.post("/api/opps", { clientId: one.client.id, contactId: one.contact.id, description: "Veut migrer" })).json;
    const take = await admin.post(`/api/opps/${opp.id}/take`);
    expect(take.status).toBe(200);
    // the picker lists the client's open tickets
    const pick = (await admin.get(`/api/opps/clients/${one.client.id}/linkables?kind=ticket`)).json;
    expect(pick.map((x: any) => x.id)).toContain(String(mine.id));
    expect(pick.map((x: any) => x.id)).not.toContain(String(theirs.id));
    expect((await admin.post(`/api/opps/${opp.id}/links`, { kind: "ticket", refId: String(theirs.id) })).json.error).toBe("target_other_client");
    expect((await admin.post(`/api/opps/${opp.id}/links`, { kind: "ticket", refId: "999999999999" })).json.error).toBe("target_not_found");
    expect((await admin.post(`/api/opps/${opp.id}/links`, { kind: "ticket", refId: "pas-un-numero" })).status).toBe(400);
    const linked = await admin.post(`/api/opps/${opp.id}/links`, { kind: "ticket", refId: String(mine.id) });
    expect(linked.status).toBe(201);
    expect(linked.json.links[0]).toMatchObject({ kind: "ticket", refId: String(mine.id), label: `${mine.number} — Projet de migration` });
    // a ticket link is enough to win the opportunity
    const won = await admin.post(`/api/opps/${opp.id}/close`, { status: "won" });
    expect(won.status).toBe(200);
  });
});
