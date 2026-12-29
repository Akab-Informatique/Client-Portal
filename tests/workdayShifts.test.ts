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

const { lunchOfDay } = await import("../shared/workday.ts");

describe("several stretches of work in a day", () => {
  it("works the lunch out on the whole day", () => {
    const h = (s: number, e: number) => ({ start: s * 60, end: e * 60 });
    expect(lunchOfDay([h(8, 16)])).toEqual([30]);
    expect(lunchOfDay([h(8, 13)])).toEqual([0]);
    expect(lunchOfDay([h(8, 12), h(12.5, 14)])).toEqual([0, 0]); // the break is the lunch
    expect(lunchOfDay([h(8, 12), h(12, 16)])).toEqual([30, 0]); // no break: same as 8 to 16
    expect(lunchOfDay([h(12.25, 16.25), h(8, 12)])).toEqual([0, 15]);
  });

  it("adds, refuses an overlap, and the other stretches and the bank follow a change", async () => {
    const admin = await signIn("admin@akab.local");
    const [u] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    const wd = (await admin.get("/api/time/types")).json.time.find((x: any) => x.kind === "workday");
    const date = "2027-05-04";
    const add = (start: string, end: string, more: object = {}) => admin.post("/api/time/entries", { date, typeId: wd.id, start, end, userId: u.id, ...more });
    const day = async () => (await admin.get(`/api/time/week?start=${date}&userId=${u.id}`)).json;
    const a = await add("08:00", "12:00");
    expect(a.json).toMatchObject({ hoursX100: 400, lunchMinutes: 0 });
    for (const [s, e] of [["11:00", "13:00"], ["08:00", "12:00"], ["07:00", "17:00"]]) expect((await add(s, e)).json.error).toBe("workday_overlap");
    const b = await add("12:30", "14:00");
    expect(b.status).toBe(201);
    expect((await day()).pay).toMatchObject({ workdayHours: 5.5, paidHours: 5.5 });
    expect((await admin.patch(`/api/time/entries/${b.json.id}`, { start: "11:30" })).json.error).toBe("workday_overlap");
    // no break any more: the missing 30 min come off the longest stretch
    expect((await admin.patch(`/api/time/entries/${b.json.id}`, { start: "12:00", end: "16:00" })).status).toBe(200);
    expect((await day()).pay.workdayHours).toBe(7.5);
    expect((await admin.del(`/api/time/entries/${b.json.id}`)).status).toBe(200);
    expect((await day()).pay.workdayHours).toBe(4);

    // someone who banks all their hours: every stretch goes in the bank, and follows
    await admin.put(`/api/hr/${u.id}/profile`, { bankAllFrom: "2027-05-03" });
    const c = await add("12:00", "16:00");
    expect((await day()).pay).toMatchObject({ workdayHours: 7.5, bankedHours: 7.5, paidHours: 0 });
    expect((await admin.get(`/api/hr/${u.id}`)).json.bankHours).toBe(7.5);
    await admin.del(`/api/time/entries/${c.json.id}`);
    expect((await admin.get(`/api/hr/${u.id}`)).json.bankHours).toBe(4);
  });
});
