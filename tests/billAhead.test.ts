import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as OTPAuth from "otpauth";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.REQUIRE_MFA = "true";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { and, eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");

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


const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const monthOf = (n: number) => {
  const d = new Date(`${todayQc().slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const NEXT = monthOf(1);
const THIS = monthOf(0);

let clientId = "";
let otherId = "";
let contractId = "";
let topupId = "";

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  await db()
    .insert(schema.integrations)
    .values({ provider: "tickets", enabled: true, config: { mode: "local" } })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local" } } });
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
  const { saveBillingSettings } = await import("../server/lib/billing.ts");
  const [admin] = await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local"));
  await saveBillingSettings(admin!.id, { autotask: { invoicesSince: "2000-01-01", invoiceMinNumber: null, itemsSince: "2000-01-01" } });
  const [c] = await db().insert(schema.clients).values({ name: "Avance inc.", autotaskId: 880901, active: true }).returning();
  const [o] = await db().insert(schema.clients).values({ name: "Autre inc.", autotaskId: 880902, active: true }).returning();
  clientId = c!.id;
  otherId = o!.id;
  const [s] = await db().insert(schema.services).values({ name: "Soutien mensuel", kind: "recurring", priceCents: 10000, taxable: true }).returning();
  const a = await session("admin@akab.local");
  const made = await a.post(`/api/crm/clients/${clientId}/contracts`, { name: "Géré", typeKey: "recurring", startDate: `${THIS}-01`, endDate: `${monthOf(24)}-28`, services: [{ serviceId: s!.id, addedOn: `${THIS}-01`, quantity: 2 }] });
  expect(made.status).toBe(201);
  contractId = made.json.id;
  const bank = await a.post(`/api/crm/clients/${clientId}/contracts`, { name: "Banque", typeKey: "banked", startDate: `${THIS}-01`, endDate: `${monthOf(24)}-28`, bankedHours: 10, bankedRate: 90, bankRollover: "topup" });
  expect(bank.status).toBe(201);
  topupId = bank.json.id;
});

afterAll(async () => {
  await db().delete(schema.integrations).where(eq(schema.integrations.provider, "tickets"));
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
});

const linesOf = async (id: string) => (await db().select().from(schema.billingItems)).filter((i) => i.sourceId?.startsWith(`contract:${id}:`)).sort((a, b) => a.date.localeCompare(b.date));

describe("bill ahead", () => {
  it("previews next month's lines without making them, and says why a topup bank cannot", async () => {
    const a = await session("admin@akab.local");
    await a.post("/api/billables/import", {});
    const r = await a.get(`/api/billables/ahead?clientId=${clientId}`);
    expect(r.status).toBe(200);
    expect(r.json.month).toBe(NEXT);
    const k = r.json.contracts.find((x: any) => x.id === contractId);
    expect(k.reason).toBeNull();
    expect(k.lines).toHaveLength(1);
    expect(k.lines[0]).toMatchObject({ date: `${NEXT}-01`, quantity: 2, unitPriceCents: 10000, amountCents: 20000 });
    expect(k.totalCents).toBe(20000);
    expect(k.autopay).toBe(false);
    expect(r.json.contracts.find((x: any) => x.id === topupId).reason).toBe("topup_bank");
    expect((await linesOf(contractId)).map((i) => i.date)).toEqual([`${THIS}-01`]);
  });

  it("refuses the wrong month, the topup bank, another client's contract and a technician", async () => {
    const a = await session("admin@akab.local");
    for (const m of [THIS, monthOf(-1), monthOf(13)]) {
      const r = await a.get(`/api/billables/ahead?clientId=${clientId}&through=${m}`);
      expect([m, r.status, r.json.error]).toEqual([m, 400, "invalid_month"]);
    }
    expect((await a.get(`/api/billables/ahead?clientId=${clientId}&through=${monthOf(12)}`)).status).toBe(200);
    expect((await a.post("/api/billables/ahead", { clientId, through: NEXT, contractIds: [topupId] })).json.error).toBe("topup_bank");
    expect((await a.post("/api/billables/ahead", { clientId: otherId, through: NEXT, contractIds: [contractId] })).json.error).toBe("contract_invalid");
    expect((await a.post("/api/billables/ahead/cancel", { clientId: otherId, contractId })).status).toBe(404);
    const tech = await session("tech@akab.local");
    expect((await tech.get(`/api/billables/ahead?clientId=${clientId}`)).status).toBe(403);
    expect((await tech.post("/api/billables/ahead", { clientId, through: NEXT, contractIds: [contractId] })).status).toBe(403);
    expect((await tech.post("/api/billables/ahead/cancel", { clientId, contractId })).status).toBe(403);
  });

  it("brings next month out now, approved, and makes the invoice dated today with its taxes", async () => {
    const a = await session("admin@akab.local");
    const r = await a.post("/api/billables/ahead", { clientId, through: NEXT, contractIds: [contractId], approve: true });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ lines: 1, totalCents: 20000, approved: 1, skipped: 0, from: `${NEXT}-01` });
    const lines = await linesOf(contractId);
    expect(lines.map((i) => i.date)).toEqual([`${THIS}-01`, `${NEXT}-01`]);
    const item = lines[1]!;
    expect(item.status).toBe("approved");
    const listed = (await a.get(`/api/crm/clients/${clientId}/contracts`)).json.find((x: any) => x.id === contractId);
    expect(listed.billAheadThrough).toBe(r.json.through);
    expect(listed.summary.next.date).toBe(`${monthOf(2)}-01`);
    const made = await a.post("/api/billables/invoice", { clientId, itemIds: [item.id] });
    expect(made.status).toBe(201);
    const [inv] = await db().select().from(schema.clientInvoices).where(eq(schema.clientInvoices.id, made.json.id));
    expect(inv!.issuedOn).toBe(todayQc());
    expect(inv!.taxCents).toBe(1000 + 1995);
    expect(inv!.totalCents).toBe(22995);
    // the audit
    expect((await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "billing.billed_ahead"))).length).toBe(1);
  });

  it("never makes a second line: another sync, another request, or the day arriving", async () => {
    const a = await session("admin@akab.local");
    await a.post("/api/billables/import", {});
    const again = await a.post("/api/billables/ahead", { clientId, through: NEXT, contractIds: [contractId] });
    expect(again.json.error).toBe("nothing_due");
    const pv = await a.get(`/api/billables/ahead?clientId=${clientId}`);
    expect(pv.json.contracts.find((x: any) => x.id === contractId).reason).toBe("already_billed");
    // the day has come: the lines made have the same ids as the ones billed ahead
    const { contractBillables } = await import("../server/lib/contractBills.ts");
    const [k] = await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.id, contractId));
    const later = (await contractBillables("2000-01-01", { today: `${NEXT}-15` })).filter((l) => l.contractSourceId === k!.autotaskId);
    const have = new Set((await linesOf(contractId)).map((i) => i.sourceId));
    expect(later.map((l) => l.id).every((id) => have.has(id))).toBe(true);
    expect(later).toHaveLength(2);
    expect(await linesOf(contractId)).toHaveLength(2);
  });

  it("never lowers a later day, and cancelling drops the waiting future lines but keeps the invoiced one", async () => {
    const a = await session("admin@akab.local");
    const two = await a.post("/api/billables/ahead", { clientId, through: monthOf(3), contractIds: [contractId], approve: false });
    expect(two.json).toMatchObject({ lines: 2, approved: 0 });
    const lower = await a.post("/api/billables/ahead", { clientId, through: NEXT, contractIds: [contractId] });
    expect(lower.json.error).toBe("nothing_due");
    const [k] = await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.id, contractId));
    expect(k!.billAheadThrough).toBe(two.json.through);
    expect(await linesOf(contractId)).toHaveLength(4);
    const off = await a.post("/api/billables/ahead/cancel", { clientId, contractId });
    expect(off.json.removed).toBe(2);
    const left = await linesOf(contractId);
    expect(left.map((i) => [i.date, i.status === "posted"])).toEqual([
      [`${THIS}-01`, false],
      [`${NEXT}-01`, true],
    ]);
  });
});
