import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.PUBLIC_URL = "https://portal.test";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { saveTeamsSettings } = await import("../server/lib/teams.ts");
const { businessMinutesBetween, isBusinessNow, staleTick, collectStale, saveStaleSettings, staleSettings, DEFAULT_STALE } = await import("../server/lib/staleTickets.ts");
const { eq } = await import("drizzle-orm");

const H = { workStart: "08:00", workEnd: "17:00", lunchStart: "12:00", lunchEnd: "13:00" };
/** December in Québec is UTC-5 */
const qc = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00-05:00`);
const MON = "2026-12-07";
const FRI = "2026-12-04";

describe("businessMinutesBetween", () => {
  it("counts work time only: inside a morning, across lunch, overnight, over a weekend and a holiday", () => {
    expect(businessMinutesBetween(qc(MON, "10:00"), qc(MON, "11:30"), H)).toBe(90);
    expect(businessMinutesBetween(qc(MON, "11:00"), qc(MON, "14:00"), H)).toBe(120); // lunch is off
    expect(businessMinutesBetween(qc(MON, "12:10"), qc(MON, "12:50"), H)).toBe(0);
    expect(businessMinutesBetween(qc(MON, "16:00"), qc("2026-12-08", "09:00"), H)).toBe(120); // night is off
    expect(businessMinutesBetween(qc(MON, "05:00"), qc(MON, "07:59"), H)).toBe(0);
    expect(businessMinutesBetween(qc(FRI, "16:00"), qc(MON, "09:00"), H)).toBe(120); // weekend is off
    expect(businessMinutesBetween(qc("2026-12-24", "16:00"), qc("2026-12-28", "09:00"), H)).toBe(120); // Dec 25 (Noël) is off
    expect(businessMinutesBetween(qc(MON, "10:00"), qc(MON, "10:00"), H)).toBe(0);
    expect(businessMinutesBetween(qc(MON, "11:00"), qc(MON, "10:00"), H)).toBe(0);
    expect(businessMinutesBetween(qc("2026-12-05", "10:00"), qc("2026-12-06", "20:00"), H)).toBe(0); // all weekend
  });

  it("knows business time now (work hours of a working day, not weekends or holidays)", () => {
    expect(isBusinessNow(qc(MON, "10:00"), H)).toBe(true);
    expect(isBusinessNow(qc(MON, "12:30"), H)).toBe(true);
    expect(isBusinessNow(qc(MON, "07:30"), H)).toBe(false);
    expect(isBusinessNow(qc(MON, "17:00"), H)).toBe(false);
    expect(isBusinessNow(qc("2026-12-05", "10:00"), H)).toBe(false);
    expect(isBusinessNow(qc("2026-12-25", "10:00"), H)).toBe(false);
  });
});

let adminId = "";
const calls: any[] = [];
const OPTIONS = {
  statuses: [
    { value: "new", label: "Nouveau", kind: "new" },
    { value: "done", label: "Terminé", kind: "complete" },
  ],
  priorities: [{ value: "p", label: "Moyenne", kind: "medium" }],
  queues: [
    { value: "q", label: "Support", kind: "" },
    { value: "a", label: "Alertes", kind: "alerts" },
  ],
} as any;
let n = 100;
const tk = (o: Record<string, unknown> = {}) => {
  n++;
  return { id: n, number: `T2026${n}`, title: `Billet ${n}`, company: { id: 1, name: "Client Test" }, status: "new", priority: "p", queue: "q", source: "phone", assignee: null, secondary: [], createdAt: qc(FRI, "10:00").toISOString(), updatedAt: qc(FRI, "10:00").toISOString(), ...o };
};
const fake = (list: any[]) => ({ list: async () => list, options: async () => OPTIONS }) as any;

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  adminId = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0]!.id;
  await saveTeamsSettings(adminId, { enabled: true, webhookUrl: "https://prod-1.logic.azure.com/workflows/abc" });
  vi.spyOn(globalThis, "fetch").mockImplementation((async (_u: any, init: any) => {
    calls.push(JSON.parse(init.body));
    return new Response("ok", { status: 202 });
  }) as any);
});
afterEach(async () => {
  calls.length = 0;
  await db().delete(schema.staleTicketWarnings);
  await db().delete(schema.itdrAlerts);
  await saveStaleSettings(null, { ...DEFAULT_STALE, lastPostAt: null });
});
const card = (i = 0) => calls[i].attachments[0].content;

describe("staleTick: one digest, each ticket once, business hours only", () => {
  it("posts ONE card for the new, unassigned, untouched tickets (not the assigned, closed, alert or recent ones) and never warns a ticket twice", async () => {
    const stale = tk();
    const list = [stale, tk({ assignee: { id: "x", name: "Sam" } }), tk({ status: "done" }), tk({ queue: "a" }), tk({ createdAt: qc(MON, "09:30").toISOString(), updatedAt: qc(MON, "09:30").toISOString() })];
    const now = qc(MON, "10:00");
    expect((await staleTick(now, { source: fake(list), hours: H })).posted).toBe(1);
    expect(calls).toHaveLength(1);
    const c = card();
    expect(JSON.stringify(c)).toContain("1 billet neuf sans suite depuis plus de 3 h");
    expect(JSON.stringify(c)).toContain(stale.number);
    const titles = c.actions.map((a: any) => a.title);
    expect(titles).toContain("Ouvrir");
    expect(c.actions.find((a: any) => a.title === "Voir les billets non assignés").url).toBe("https://portal.test/tickets?view=unassigned&statusKind=new");
    expect((await db().select().from(schema.staleTicketWarnings)).map((w) => w.ticketId)).toEqual([stale.id]);

    // 40 minutes later: nothing new, and the same ticket is never warned again
    expect((await staleTick(qc(MON, "10:40"), { source: fake(list), hours: H })).posted).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("one digest for many tickets: lists 10 and says 'et N autres'; the 30-minute gap holds back a second post", async () => {
    const list = Array.from({ length: 12 }, () => tk());
    await staleTick(qc(MON, "10:00"), { source: fake(list), hours: H });
    expect(calls).toHaveLength(1);
    const text = JSON.stringify(card());
    expect(text).toContain("12 billets neufs sans suite");
    expect(text).toContain("et 2 autres");
    expect(card().actions.map((a: any) => a.title)).toEqual(["Voir les billets non assignés"]);
    // a new stale ticket 10 minutes later: held back by the 30-minute gap
    const more = [...list, tk()];
    expect((await staleTick(qc(MON, "10:10"), { source: fake(more), hours: H })).posted).toBe(0);
    expect((await staleTick(qc(MON, "10:35"), { source: fake(more), hours: H })).posted).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it("posts nothing outside business hours, when disabled, or when it is not old enough in business hours", async () => {
    const list = [tk()];
    expect((await staleTick(qc("2026-12-05", "10:00"), { source: fake(list), hours: H })).posted).toBe(0); // Saturday
    expect((await staleTick(qc(MON, "07:00"), { source: fake(list), hours: H })).posted).toBe(0); // before work
    expect((await staleTick(qc(MON, "20:00"), { source: fake(list), hours: H })).posted).toBe(0); // evening
    await saveStaleSettings(null, { enabled: false });
    expect((await staleTick(qc(MON, "10:00"), { source: fake(list), hours: H })).posted).toBe(0);
    await saveStaleSettings(null, { enabled: true });
    // created Friday 16:30 -> by Monday 09:00 only 30 + 60 = 90 business minutes
    const young = [tk({ createdAt: qc(FRI, "16:30").toISOString(), updatedAt: qc(FRI, "16:30").toISOString() })];
    expect((await staleTick(qc(MON, "09:00"), { source: fake(young), hours: H })).posted).toBe(0);
    expect((await staleTick(qc(MON, "11:00"), { source: fake(young), hours: H })).posted).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("repeatEveryHours warns again after that delay, and the hours setting is honoured", async () => {
    const list = [tk()];
    await staleTick(qc(MON, "10:00"), { source: fake(list), hours: H });
    await saveStaleSettings(null, { repeatEveryHours: 2, lastPostAt: null });
    expect((await staleTick(qc(MON, "11:00"), { source: fake(list), hours: H })).posted).toBe(0);
    expect((await staleTick(qc(MON, "14:00"), { source: fake(list), hours: H })).posted).toBe(1);
    expect((await db().select().from(schema.staleTicketWarnings))[0]!.count).toBe(2);
    await saveStaleSettings(null, { hours: 48 });
    expect((await collectStale(qc(MON, "10:00"), await staleSettings(), { source: fake([tk()]), hours: H }))).toHaveLength(0);
  });

  it("includes an ITDR alert nobody took charge of, and leaves one that was taken", async () => {
    const mk = (ticketId: number, takenBy: string | null) =>
      db().insert(schema.itdrAlerts).values({ tenant: "own", kind: "risky_user", severity: "critical", title: `Risque ${ticketId}`, upn: "a@b.c", fingerprint: `fp-${ticketId}`, ticketId, ticketNumber: `T-ITDR-${ticketId}`, firstSeenAt: qc(FRI, "10:00"), takenBy });
    await mk(9001, null);
    await mk(9002, adminId);
    await staleTick(qc(MON, "10:00"), { source: fake([]), hours: H });
    expect(calls).toHaveLength(1);
    const text = JSON.stringify(card());
    expect(text).toContain("T-ITDR-9001");
    expect(text).toContain("Alerte ITDR non prise en charge");
    expect(text).not.toContain("T-ITDR-9002");
  });
});
