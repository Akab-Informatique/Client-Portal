import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as OTPAuth from "otpauth";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.REQUIRE_MFA = "true";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { and, eq, sql } = await import("drizzle-orm");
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

const userId = async (email: string) => (await db().select().from(schema.users).where(eq(schema.users.email, email)))[0]!.id;

let client: { id: string; at: number };
let tech: string;
let admin: string;
let labour: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  const [a] = await db().insert(schema.clients).values({ name: "Garage Conversion", autotaskId: 770001, active: true }).returning();
  client = { id: a!.id, at: 770001 };
  await db().insert(schema.integrations).values({ provider: "tickets", enabled: true, config: { mode: "local" } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local" } } });
  (await import("../server/lib/localTickets.ts")).resetTicketMode();
  tech = await userId("tech@akab.local");
  admin = await userId("admin@akab.local");
  labour = ((await db().select().from(schema.timesheetTypes).where(eq(schema.timesheetTypes.kind, "labour")))[0] ?? (await db().insert(schema.timesheetTypes).values({ name: "Temps de billet", kind: "labour" }).returning())[0]!).id;

  const mk = async (number: string, v: Partial<typeof schema.projProjects.$inferInsert>) => (await db().insert(schema.projProjects).values({ number, name: `Projet ${number}`, clientId: client.id, leadId: tech, status: "active", dueDate: "2027-01-31", ...v }).returning())[0]!;
  const time = (projId: string, hoursX100: number, note: string) => db().insert(schema.timesheetEntries).values({ userId: tech, date: "2026-11-10", typeId: labour, hoursX100, note, source: "project", projId, billableX100: hoursX100, clientId: client.id });

  // P-Q1: a bank already scoped to it, an approved price line, an approved and a pending charge
  const p1 = await mk("P-Q1", { soldHoursX100: 2000, billingMode: "bank", fixedPriceCents: 450000 });
  ids.p1 = p1.id;
  await db().insert(schema.projMembers).values([{ projectId: p1.id, userId: tech }, { projectId: p1.id, userId: admin }]);
  await db().insert(schema.projTasks).values([{ projectId: p1.id, title: "Tâche A", status: "done", position: 0 }, { projectId: p1.id, title: "Tâche B", position: 1 }, { projectId: p1.id, title: "Tâche C", status: "doing", position: 2 }]);
  const [n1] = await db().insert(schema.projNotes).values([{ projectId: p1.id, authorId: tech, text: "Note interne", internal: true }, { projectId: p1.id, authorId: admin, text: "Réponse au client", internal: false, emailedTo: ["a@b.c"] }]).returning();
  await db().insert(schema.projFiles).values({ projectId: p1.id, noteId: n1!.id, name: "plan.txt", contentType: "text/plain", size: 4, data: "dGVzdA==", author: "Tech" });
  const [c1, c2] = await db().insert(schema.ticketCharges).values([{ projId: p1.id, name: "Switch", unitPriceCents: 10000 }, { projId: p1.id, name: "Câble", unitPriceCents: 500 }]).returning();
  await db().insert(schema.billingItems).values([
    { clientId: client.id, kind: "charge", source: "portal", sourceId: `pcharge:${c1!.id}`, date: "2026-11-01", description: "Switch", status: "approved", amountCents: 10000 },
    { clientId: client.id, kind: "charge", source: "portal", sourceId: `pcharge:${c2!.id}`, date: "2026-11-01", description: "Câble", status: "pending", amountCents: 500 },
    { clientId: client.id, kind: "project", source: "portal", sourceId: `project:${p1.id}`, date: "2026-11-01", description: "Projet P-Q1", status: "approved", amountCents: 450000, quantityX100: 2000, unitPriceCents: 22500 },
  ]);
  await time(p1.id, 150, "Installation");
  await time(p1.id, 200, "Config");
  await db().insert(schema.clientContracts).values({ clientId: client.id, autotaskId: "local-q1bank", name: "Banque Q1", type: "Banque d'heures", typeKey: "banked", billingMode: "banked", billingPeriod: "monthly", startDate: "2026-10-01", endDate: "2099-12-31", bankedHoursX100: 2000, bankRateCents: 22500, bankPrepaid: true, scopeProjId: p1.id });

  // P-Q2: sold 10 h, no bank, no billing line yet
  const p2 = await mk("P-Q2", { soldHoursX100: 1000, billingMode: "fixed", fixedPriceCents: 100000 });
  ids.p2 = p2.id;
  await time(p2.id, 300, "Travail");

  // P-Q3: closed, nothing sold
  const p3 = await mk("P-Q3", { status: "done", doneAt: new Date("2026-10-15") });
  ids.p3 = p3.id;
  await time(p3.id, 100, "Fin");

  // archive project with no copy
  const [old] = await db().insert(schema.projects).values({ number: "P-Q4", name: "Vieux projet", clientId: client.id, status: "done", billingMode: "hourly" }).returning();
  ids.old = old!.id;
});

const lines = async (pid: string) => (await db().select().from(schema.billingItems).where(sql`${schema.billingItems.sourceId} like ${`project:${pid}%`}`)).map((l) => [l.status, l.amountCents]);

describe("projects → long-term tickets", () => {
  it("dry run writes nothing, and counts the hours before and after", async () => {
    const { planConversion } = await import("../server/lib/projToTicket.ts");
    const beforeTickets = (await db().select().from(schema.tickets)).length;
    const plan = await planConversion();
    expect((await db().select().from(schema.tickets)).length).toBe(beforeTickets);
    const r1 = plan.rows.find((r) => r.number === "P-Q1")!;
    expect(r1).toMatchObject({ tasks: { done: 1, total: 3 }, notes: 2, files: 1, members: 2, bank: { mode: "existing", bought: 20 }, balanced: true });
    expect(r1.time.hours).toBe(3.5);
    expect(r1.charges).toMatchObject({ total: 2, locked: 1 });
    expect(r1.warnings.join()).not.toMatch(/pas encore facturées/);
    const r2 = plan.rows.find((r) => r.number === "P-Q2")!;
    expect(r2.bank).toMatchObject({ mode: "new", bought: 10 });
    expect(r2.hoursBefore).toBe(13);
    expect(r2.hoursAfter.total).toBe(13);
    expect(r2.balanced).toBe(true);
    expect(r2.warnings.join()).toMatch(/heures vendues pas encore facturées/);
    expect(plan.rows.find((r) => r.number === "P-Q4")?.system).toBe("archive");
    // the route: master admins only
  });

  it("converts, keeps every hour, bills nothing, and does it once", async () => {
    const adminAgent = await signIn("admin@akab.local");
    const techAgent = await signIn("tech@akab.local");
    expect((await techAgent.get("/api/admin/projects-to-tickets/plan")).status).toBe(403);
    expect((await adminAgent.get("/api/admin/projects-to-tickets/plan")).status).toBe(200);
    expect((await adminAgent.post("/api/admin/projects-to-tickets/apply", {})).status).toBe(400);

    const itemsBefore = (await db().select().from(schema.billingItems)).filter((b) => b.sourceId?.startsWith("project:") || b.sourceId?.startsWith("projtime:") || b.sourceId?.startsWith("prtime:"));
    const p1Lines = await lines(ids.p1!);
    const r = await adminAgent.post("/api/admin/projects-to-tickets/apply", { confirm: true });
    expect(r.status).toBe(200);
    expect(r.json.failures).toEqual([]);
    expect(r.json.converted.length).toBe(4);
    expect(r.json.converted.every((c: any) => c.billingLinesKept)).toBe(true);

    // P-Q1
    const [pr1] = await db().select().from(schema.projProjects).where(eq(schema.projProjects.id, ids.p1!));
    const tid = pr1!.convertedTicketId!;
    const [t] = await db().select().from(schema.tickets).where(eq(schema.tickets.id, tid));
    expect(t!.title).toBe("P-Q1 — Projet P-Q1");
    expect(t!.completedAt).toBeNull();
    expect(t!.assigneeId).toBe(tech);
    expect(t!.secondary.map((s) => s.id)).toEqual([admin]);
    const [meta] = await db().select().from(schema.ticketMeta).where(eq(schema.ticketMeta.ticketId, tid));
    expect(meta!.term).toBe("long");
    const chk = await db().select().from(schema.ticketChecklist).where(eq(schema.ticketChecklist.ticketId, tid));
    expect(chk.length).toBe(3);
    expect(chk.filter((c) => c.done).length).toBe(1);
    const notes = await db().select().from(schema.ticketNotes).where(eq(schema.ticketNotes.ticketId, tid));
    expect(notes.filter((n) => n.text.includes("Réponse au client"))[0]!.internal).toBe(false);
    expect(notes.some((n) => n.text.includes("Temps travaillé sur le projet P-Q1 : 3.5 h"))).toBe(true);
    expect((await db().select().from(schema.ticketAttachments).where(eq(schema.ticketAttachments.ticketId, tid))).length).toBe(1);
    // charges moved to the ticket
    expect((await db().select().from(schema.ticketCharges).where(eq(schema.ticketCharges.ticketId, tid))).length).toBe(2);
    expect((await db().select().from(schema.ticketCharges).where(eq(schema.ticketCharges.projId, ids.p1!))).length).toBe(0);
    // time: ticket entries flagged billed, timesheet rows linked and untouched in hours
    const tt = await db().select().from(schema.ticketTimeEntries).where(eq(schema.ticketTimeEntries.ticketId, tid));
    expect(tt.length).toBe(2);
    expect(tt.every((x) => x.billed)).toBe(true);
    expect(tt.reduce((n, x) => n + x.minutes, 0) / 60).toBe(3.5);
    expect(tt[0]!.summary).toMatch(/^\[Projet P-Q1\]/);
    const ts = await db().select().from(schema.timesheetEntries).where(eq(schema.timesheetEntries.projId, ids.p1!));
    expect(ts.reduce((n, x) => n + x.hoursX100, 0)).toBe(350);
    expect(ts.every((x) => x.ticketTimeId && x.ticketNumber === t!.number)).toBe(true);
    // the existing bank is re-scoped and shows the hours used
    const { usedHoursOf } = await import("../server/lib/contracts.ts");
    const [bank] = await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.autotaskId, "local-q1bank"));
    expect(bank!.scopeTicketId).toBe(tid);
    expect(bank!.scopeProjId).toBeNull();
    expect(meta!.contractId).toBe(bank!.id);
    expect((await usedHoursOf([bank!])).get(bank!.id)).toBe(3.5);
    // the price line is untouched
    expect(await lines(ids.p1!)).toEqual(p1Lines);

    // P-Q2: a new bank of 10 h, used 3 h, no billing item for it
    const [pr2] = await db().select().from(schema.projProjects).where(eq(schema.projProjects.id, ids.p2!));
    const t2 = pr2!.convertedTicketId!;
    const banks2 = await db().select().from(schema.clientContracts).where(eq(schema.clientContracts.scopeTicketId, t2));
    expect(banks2.length).toBe(1);
    expect(banks2[0]).toMatchObject({ bankPrepaid: true, bankedHoursX100: 1000, bankRateCents: 10000 });
    expect((await usedHoursOf([banks2[0]!])).get(banks2[0]!.id)).toBe(3);
    // P-Q3: closed project, closed ticket
    const [pr3] = await db().select().from(schema.projProjects).where(eq(schema.projProjects.id, ids.p3!));
    expect((await db().select().from(schema.tickets).where(eq(schema.tickets.id, pr3!.convertedTicketId!)))[0]!.completedAt).not.toBeNull();

    // nothing new is billed: same project / time lines as before, none for the converted time or the new bank
    const itemsAfter = (await db().select().from(schema.billingItems)).filter((b) => b.sourceId?.startsWith("project:") || b.sourceId?.startsWith("projtime:") || b.sourceId?.startsWith("prtime:"));
    expect(itemsAfter.map((b) => [b.id, b.status, b.amountCents]).sort()).toEqual(itemsBefore.map((b) => [b.id, b.status, b.amountCents]).sort());
    const all = await db().select().from(schema.billingItems);
    expect(all.some((b) => b.sourceId?.startsWith("hourbank:"))).toBe(false);
    expect(all.some((b) => tt.some((x) => b.sourceId === `ptime:${x.id}`))).toBe(false);
    // the archive project came over too
    const [old] = await db().select().from(schema.projects).where(eq(schema.projects.id, ids.old!));
    expect(old!.convertedTicketId).not.toBeNull();

    // once: a second run does nothing, and a converted project is not billed
    const again = await adminAgent.post("/api/admin/projects-to-tickets/apply", { confirm: true });
    expect(again.json.converted).toEqual([]);
    expect((await adminAgent.get("/api/admin/projects-to-tickets/plan")).json.rows).toEqual([]);
    const { billProj } = await import("../server/lib/projBilling.ts");
    await expect(billProj(ids.p2!)).rejects.toThrow("project_converted");
  });
});
