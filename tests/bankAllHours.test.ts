import { beforeAll, describe, expect, it } from "vitest";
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
  put = (p: string, b: unknown) => this.req("PUT", p, b);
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


let admin: Agent;
let tech: Agent;
let uid = "";
let oldUid = "";
let workday = "";
let payType = "";

const add = (date: string, extra: Record<string, unknown> = {}) => tech.post("/api/time/entries", { date, typeId: workday, start: "08:00", end: "16:00", ...extra });
const file = async (id = uid) => (await admin.get(`/api/hr/${id}`)).json;

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  await db().insert(schema.integrations).values({ provider: "time.reports", enabled: true, config: { autoApprove: false, recipients: [] } });
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  [{ id: uid }] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
  [{ id: oldUid }] = await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local"));
  const types = (await tech.get("/api/time/types")).json.time;
  workday = types.find((x: any) => x.kind === "workday").id;
  payType = types.find((x: any) => x.kind === "bankpay").id;
});

describe("banking all hours, with no wage", () => {
  it("re-applies to the days already entered, except a paid week; new days are banked in full", async () => {
    // a paid week (2027-02-22), an earlier week before the day chosen, and a day after it
    const paid = await add("2027-02-23");
    const before = await add("2027-02-19");
    const open = await add("2027-03-02");
    expect([paid.status, before.status, open.status]).toEqual([201, 201, 201]);
    await db().update(schema.timesheets).set({ status: "paid" }).where(and(eq(schema.timesheets.userId, uid), eq(schema.timesheets.weekStart, "2027-02-22")));

    expect((await tech.put(`/api/hr/${uid}/profile`, { bankAllFrom: "2027-02-22" })).status).toBe(403);
    const on = await admin.put(`/api/hr/${uid}/profile`, { bankAllFrom: "2027-02-22" });
    expect(on.status).toBe(200);
    expect(on.json).toMatchObject({ bankAllFrom: "2027-02-22", hourlyWageCents: null, bankHours: 7.5, bankCents: null, negative: [] });
    const bankOf = async (id: string) => (await db().select().from(schema.timesheetEntries).where(eq(schema.timesheetEntries.id, id)))[0].bankX100;
    expect([await bankOf(paid.json.id), await bankOf(before.json.id), await bankOf(open.json.id)]).toEqual([0, 0, 750]);

    // whatever the browser sends, on create and on change
    const next = await add("2027-03-03", { bankHours: 0 });
    expect(next.status).toBe(201);
    expect(next.json.bankX100).toBe(750);
    const changed = await tech.patch(`/api/time/entries/${next.json.id}`, { end: "15:00", bankHours: 1 });
    expect(changed.json).toMatchObject({ hoursX100: 650, bankX100: 650 });
    // a day of a paid week, not banked then, stays that way when a manager changes it
    expect((await admin.patch(`/api/time/entries/${paid.json.id}`, { note: "x" })).json.bankX100).toBe(0);

    const week = (await tech.get("/api/time/week?start=2027-03-02")).json;
    expect(week.bankAllFrom).toBe("2027-03-01");
    expect(week.pay).toMatchObject({ bankedHours: 14, paidHours: 0 });
    expect((await file()).bankHours).toBe(14);
    expect((await admin.get("/api/hr/people")).json.find((p: any) => p.id === uid)).toMatchObject({ bankHours: 14, bankAllFrom: "2027-02-22" });
  });

  it("hours by hand for a week, the weekly account, then a wage gives the value", async () => {
    const adjust = (body: Record<string, unknown>) => admin.post(`/api/hr/${uid}/adjust`, { account: "bank", confirm: true, ...body });
    expect((await adjust({ hours: 3, weekStart: "2027-03-02" })).status).toBe(400); // not a Monday
    expect((await admin.post(`/api/hr/${uid}/adjust`, { account: "bank", hours: 3 })).status).toBe(400); // not confirmed
    expect((await adjust({ hours: 10, weekStart: "2027-02-15", note: "Départ" })).status).toBe(201);
    const neg = await adjust({ hours: -2, weekStart: "2027-03-01" });
    expect(neg.json).toMatchObject({ bankHours: 22, bankCents: null });

    let acc = (await admin.get(`/api/hr/${uid}/bank-weeks`)).json;
    expect(acc).toEqual({
      omitted: 0,
      weeks: [
        { weekStart: "2027-03-01", bankedHours: 14, addedHours: -2, paidHours: 0, balanceHours: 22 },
        { weekStart: "2027-02-15", bankedHours: 0, addedHours: 10, paidHours: 0, balanceHours: 10 },
      ],
    });
    // paying out still needs the wage
    expect((await tech.post("/api/time/entries", { date: "2027-03-04", typeId: payType, hours: 1 })).json.error).toBe("hr_wage_missing");

    expect((await admin.put(`/api/hr/${uid}/profile`, { hourlyWage: 20 })).json).toMatchObject({ bankHours: 22, bankCents: 44_000 });
    expect((await tech.post("/api/time/entries", { date: "2027-03-04", typeId: payType, hours: 2 })).status).toBe(201);
    expect(await file()).toMatchObject({ bankHours: 20, bankCents: 40_000 });
    acc = (await admin.get(`/api/hr/${uid}/bank-weeks`)).json;
    expect(acc.weeks[0]).toMatchObject({ paidHours: 2, balanceHours: 20 });

    // hours below zero with no wage are flagged
    await admin.put(`/api/hr/${uid}/profile`, { hourlyWage: null });
    await db().delete(schema.hrLedger).where(eq(schema.hrLedger.userId, uid));
    expect((await adjust({ hours: -1 })).json).toMatchObject({ bankHours: -1, negative: ["bank"] });
  });

  it("turning it off changes nothing of the past", async () => {
    const off = await admin.put(`/api/hr/${uid}/profile`, { bankAllFrom: null });
    expect(off.json.bankAllFrom).toBeNull();
    const rows = await db().select().from(schema.timesheetEntries).where(and(eq(schema.timesheetEntries.userId, uid), eq(schema.timesheetEntries.date, "2027-03-02")));
    expect(rows[0].bankX100).toBe(750);
    expect((await add("2027-03-05")).json.bankX100).toBe(0);
    expect((await tech.get("/api/time/week?start=2027-03-05")).json.bankAllFrom).toBeNull();
  });

  it("older rows kept in dollars only keep the same balance for someone with a wage", async () => {
    await admin.put(`/api/hr/${oldUid}/profile`, { hourlyWage: 30 });
    await db().insert(schema.hrLedger).values([
      { userId: oldUid, account: "bank", kind: "banked", cents: 4500 },
      { userId: oldUid, account: "bank", kind: "manual", cents: 1500 },
    ]);
    expect(await file(oldUid)).toMatchObject({ bankCents: 6000, bankHours: 2, negative: [] });
    // with no wage they cannot be turned into hours: left out of the weeks, and counted
    await admin.put(`/api/hr/${oldUid}/profile`, { hourlyWage: null });
    expect(await file(oldUid)).toMatchObject({ bankCents: 6000, bankHours: 0 });
    expect((await admin.get(`/api/hr/${oldUid}/bank-weeks`)).json).toEqual({ weeks: [], omitted: 2 });
  });

  it("only HR sees the account", async () => {
    expect((await tech.get(`/api/hr/${uid}`)).status).toBe(403);
    expect((await tech.get(`/api/hr/${uid}/bank-weeks`)).status).toBe(403);
    expect((await tech.post(`/api/hr/${uid}/adjust`, { account: "bank", hours: 1, confirm: true })).status).toBe(403);
  });
});
