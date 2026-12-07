import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { body, zUuid } from "../lib/validate.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { errText, QuickBooksError } from "../lib/quickbooks.ts";
import { cashFlow, horizonMonths } from "../lib/cashFlow.ts";
import { cashBrief } from "../lib/cashBrief.ts";
import { cashNow, resetCashNowCache } from "../lib/cashNow.ts";
import { forecastSettings, saveForecastSettings } from "../lib/cashForecast.ts";
import { actuals, importLines, listLines } from "../lib/cashActuals.ts";
import { CASH_CATEGORIES, CASH_KINDS } from "../../shared/cashCategories.ts";
import { asRecurring, listDetections, refreshDetections, refreshDetectionsIfStale } from "../lib/cashflowDetect.ts";
import { refreshStatementDetections } from "../lib/cashStatements.ts";

/**
 * Accounting › Suivi du cash flow (`accounting.view`; `accounting.manage` to change a setting or decide on a detected
 * payment): the cash in the bank now (read in QuickBooks, read only), twelve months of money in and out, and the
 * recurring spending found in QuickBooks' history. Bills, recurring payments and payroll keep their routes under
 * `/api/vendor-payments`.
 */
const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const zText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();

const qbFail = (e: unknown): never => {
  if (e instanceof QuickBooksError) throw new HTTPException(e.code === "not_connected" ? 409 : 502, { message: e.code === "not_connected" ? "quickbooks_not_connected" : "quickbooks_failed", cause: errText(e) });
  throw e;
};

export const cashFlowRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .use(requirePermission("accounting.view"))

  /** The 12 months (or one month day by day with `?month=YYYY-MM`); `?refresh=1` reads the bank accounts again */
  .get("/", async (c) => {
    const month = c.req.query("month");
    if (month !== undefined) {
      if (!/^\d{4}-\d{2}$/.test(month) || !horizonMonths(todayQc()).some((m) => m.month === month)) throw new HTTPException(400, { message: "month_out_of_range" });
    }
    return c.json(await cashFlow({ month, forceCash: c.req.query("refresh") === "1" }));
  })

  /** "En bref": the verdict (sinking / steady / rising) and a few big numbers */
  .get("/brief", async (c) => c.json(await cashBrief()))

  .get("/cash-now", async (c) => c.json(await cashNow({ force: c.req.query("refresh") === "1" })))

  .get("/settings", async (c) => {
    const s = await forecastSettings();
    return c.json({ balanceSource: s.balanceSource, bankAccountIds: s.bankAccountIds, balanceCents: s.balanceCents, balanceOn: s.balanceOn, payDelayDays: s.payDelayDays, lateDelayDays: s.lateDelayDays, payrollWeekday: s.payrollWeekday, cardDueDay: s.cardDueDay, detectedAt: s.detectedAt });
  })

  .put("/settings", requirePermission("accounting.manage"), async (c) => {
    const p = await body(
      c,
      z.object({
        /** dollars, as typed */
        balance: z.number().min(-100_000_000).max(100_000_000).optional(),
        balanceSource: z.enum(["quickbooks", "manual"]).optional(),
        bankAccountIds: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
        payDelayDays: z.number().int().min(0).max(120).optional(),
        lateDelayDays: z.number().int().min(0).max(180).optional(),
        cardDueDay: z.number().int().min(1).max(31).optional(),
      }),
    );
    const a = auth(c);
    const n = await saveForecastSettings(a.user.id, {
      ...(p.balance !== undefined ? { balanceCents: Math.round(p.balance * 100), balanceOn: todayQc() } : {}),
      ...(p.balanceSource !== undefined ? { balanceSource: p.balanceSource } : {}),
      ...(p.bankAccountIds !== undefined ? { bankAccountIds: p.bankAccountIds } : {}),
      ...(p.payDelayDays !== undefined ? { payDelayDays: p.payDelayDays } : {}),
      ...(p.lateDelayDays !== undefined ? { lateDelayDays: p.lateDelayDays } : {}),
      ...(p.cardDueDay !== undefined ? { cardDueDay: p.cardDueDay } : {}),
    });
    resetCashNowCache();
    await audit(a.user.id, "cash_flow.settings", null, { balanceSource: n.balanceSource, accounts: n.bankAccountIds.length, payDelayDays: n.payDelayDays, lateDelayDays: n.lateDelayDays });
    return c.json({ ok: true });
  })

  // ── real transactions imported from statements (bank, card, credit line) ──
  .get("/accounts", async (c) => {
    const rows = await db().select().from(schema.cashAccounts).orderBy(schema.cashAccounts.label);
    return c.json({ accounts: rows.map((a) => ({ id: a.id, label: a.label, kind: a.kind, last4: a.last4, active: a.active, creditLimitCents: a.creditLimitCents, balanceCents: a.balanceCents, balanceOn: a.balanceOn })) });
  })

  /** The same label is the same account */
  .post("/accounts", requirePermission("accounting.manage"), async (c) => {
    const p = await body(c, z.object({ label: z.string().trim().min(1).max(120), kind: z.enum(CASH_KINDS), last4: z.string().trim().regex(/^\d{1,4}$/).optional() }));
    const [have] = await db().select().from(schema.cashAccounts).where(eq(schema.cashAccounts.label, p.label));
    if (have) return c.json({ id: have.id, label: have.label, kind: have.kind, last4: have.last4, created: false });
    const [row] = await db().insert(schema.cashAccounts).values({ label: p.label, kind: p.kind, last4: p.last4 ?? null }).returning();
    await audit(auth(c).user.id, "cash_flow.account_created", row.id, { kind: row.kind });
    return c.json({ id: row.id, label: row.label, kind: row.kind, last4: row.last4, created: true });
  })

  /** Card and credit line: the limit and the balance, typed by hand (dollars); the balance is dated today */
  .patch("/accounts/:id", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ creditLimit: z.number().min(0).max(100_000_000).nullable().optional(), balance: z.number().min(-100_000_000).max(100_000_000).nullable().optional(), active: z.boolean().optional() }));
    const set = {
      ...(p.creditLimit !== undefined ? { creditLimitCents: p.creditLimit === null ? null : Math.round(p.creditLimit * 100) } : {}),
      ...(p.balance !== undefined ? { balanceCents: p.balance === null ? null : Math.round(p.balance * 100), balanceOn: p.balance === null ? null : todayQc() } : {}),
      ...(p.active !== undefined ? { active: p.active } : {}),
    };
    if (!Object.keys(set).length) throw new HTTPException(400, { message: "nothing_to_change" });
    const [row] = await db().update(schema.cashAccounts).set(set).where(eq(schema.cashAccounts.id, id)).returning();
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(auth(c).user.id, "cash_flow.account_changed", id, { limit: p.creditLimit !== undefined, balance: p.balance !== undefined });
    return c.json({ id: row.id, creditLimitCents: row.creditLimitCents, balanceCents: row.balanceCents, balanceOn: row.balanceOn });
  })

  .delete("/accounts/:id", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const lines = await db().select({ id: schema.cashLines.id }).from(schema.cashLines).where(eq(schema.cashLines.accountId, id));
    const [row] = await db().delete(schema.cashAccounts).where(eq(schema.cashAccounts.id, id)).returning({ id: schema.cashAccounts.id });
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(auth(c).user.id, "cash_flow.account_deleted", id, { lines: lines.length });
    return c.json({ ok: true, deletedLines: lines.length });
  })

  .post("/lines/import", requirePermission("accounting.manage"), async (c) => {
    const p = await body(
      c,
      z.object({
        accountId: zUuid,
        lines: z
          .array(
            z.object({
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              description: z.string().trim().min(1).max(300),
              amountCents: z.number().int().min(-10_000_000_000).max(10_000_000_000),
              category: z.enum(CASH_CATEGORIES).optional(),
              flag: z.enum(["transfer", "card_payment"]).nullable().optional(),
              personal: z.boolean().optional(),
              counterparty: z.string().trim().max(120).nullable().optional(),
              occurrence: z.number().int().min(0).max(10_000).optional(),
            }),
          )
          .min(1)
          .max(2000),
      }),
    );
    const [acc] = await db().select({ id: schema.cashAccounts.id }).from(schema.cashAccounts).where(eq(schema.cashAccounts.id, p.accountId));
    if (!acc) throw new HTTPException(404, { message: "account_not_found" });
    const a = auth(c);
    const r = await importLines(p.accountId, p.lines, { userId: a.user.id, via: a.apiKey?.name ?? null });
    await audit(a.user.id, "cash_flow.lines_imported", p.accountId, { received: p.lines.length, inserted: r.inserted, skipped: r.skipped, via: a.apiKey?.name ?? null });
    // the recurring charges are looked for again in the whole history (a failure never fails the import)
    let detections: { added: number; found: number } | null = null;
    if (r.inserted > 0) {
      try {
        const f = await refreshStatementDetections(a.user.id);
        detections = { added: f.added, found: f.found };
      } catch (e) {
        console.error("[cashflow] statements detection", e instanceof Error ? e.message : e);
      }
    }
    return c.json(detections && detections.added > 0 ? { ...r, detections } : r);
  })

  .patch("/lines/:id", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ category: z.enum(CASH_CATEGORIES).optional(), flag: z.enum(["transfer", "card_payment"]).nullable().optional(), personal: z.boolean().optional() }));
    const set = { ...(p.category !== undefined ? { category: p.category } : {}), ...(p.flag !== undefined ? { flag: p.flag } : {}), ...(p.personal !== undefined ? { personal: p.personal } : {}) };
    if (!Object.keys(set).length) throw new HTTPException(400, { message: "nothing_to_change" });
    const [row] = await db().update(schema.cashLines).set(set).where(eq(schema.cashLines.id, id)).returning({ id: schema.cashLines.id });
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(auth(c).user.id, "cash_flow.line_changed", id, set);
    return c.json({ ok: true });
  })

  .get("/lines", async (c) => {
    const q = c.req.query();
    const flagOf = (v?: string) => (v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : undefined);
    const mo = q.month && /^\d{4}-\d{2}$/.test(q.month) ? q.month : undefined;
    const acc = q.accountId && zUuid.safeParse(q.accountId).success ? q.accountId : undefined;
    return c.json(await listLines({ month: mo, accountId: acc, category: q.category && (CASH_CATEGORIES as readonly string[]).includes(q.category) ? q.category : undefined, excluded: flagOf(q.excluded), personal: flagOf(q.personal), limit: Math.min(200, Math.max(1, Number(q.limit) || 100)), offset: Math.max(0, Number(q.offset) || 0) }));
  })

  .get("/actuals", async (c) => {
    const q = c.req.query();
    const ym = (v?: string) => {
      if (v === undefined) return undefined;
      if (!/^\d{4}-\d{2}$/.test(v)) throw new HTTPException(400, { message: "bad_month" });
      return v;
    };
    const acc = q.accountId ? zUuid.parse(q.accountId) : undefined;
    return c.json(await actuals({ from: ym(q.from), to: ym(q.to), accountId: acc }));
  })

  // ── recurring spending found in QuickBooks' history ──
  .get("/detections", async (c) => {
    // opened with `?auto=1`: a pass older than 6 hours is made first (never fails the page)
    if (c.req.query("auto") === "1") await refreshDetectionsIfStale(auth(c).user.id);
    const rows = await listDetections();
    return c.json({ detectedAt: (await forecastSettings()).detectedAt, detections: rows });
  })

  .post("/detections/refresh", requirePermission("accounting.manage"), async (c) => {
    // the statements are read first (always available once imported); QuickBooks not being connected is fine when they are
    const uid = auth(c).user.id;
    const st = await refreshStatementDetections(uid);
    try {
      const r = await refreshDetections(uid);
      await audit(uid, "cash_flow.detections_refreshed", null, { added: r.added + st.added, updated: r.updated + st.updated, removed: r.removed + st.removed, statements: st.found });
      return c.json({ ...r, added: r.added + st.added, updated: r.updated + st.updated, removed: r.removed + st.removed, found: r.found + st.found, statements: st });
    } catch (e) {
      const hasLines = (await db().select({ id: schema.cashLines.id }).from(schema.cashLines).limit(1)).length > 0;
      if (hasLines && e instanceof QuickBooksError && e.code === "not_connected") {
        await audit(uid, "cash_flow.detections_refreshed", null, { added: st.added, updated: st.updated, removed: st.removed, statements: st.found });
        return c.json({ ...st, statements: st });
      }
      return qbFail(e);
    }
  })

  /** Confirming makes it a recurring payment (what is typed here wins over what was found) and it stops being projected as an estimate */
  .post("/detections/:id/confirm", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(
      c,
      z.object({
        name: z.string().trim().min(1).max(200).optional(),
        amountCents: z.number().int().min(0).max(10_000_000_000).optional(),
        frequency: z.enum(["weekly", "monthly", "quarterly", "yearly"]).optional(),
        dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
        weekday: z.number().int().min(1).max(7).nullable().optional(),
        month: z.number().int().min(1).max(12).nullable().optional(),
        account: zText(80),
        method: zText(80),
        notes: zText(1000),
      }),
    );
    const [det] = await db().select().from(schema.cashflowDetections).where(eq(schema.cashflowDetections.id, id));
    if (!det) throw new HTTPException(404, { message: "not_found" });
    if (det.status === "confirmed") throw new HTTPException(409, { message: "already_confirmed" });
    const f = asRecurring(det);
    const frequency = p.frequency ?? f.frequency;
    const values = {
      name: p.name ?? det.vendorName,
      amountCents: p.amountCents ?? f.amountCents,
      frequency,
      dayOfMonth: frequency === "weekly" ? null : (p.dayOfMonth ?? f.dayOfMonth),
      weekday: frequency === "weekly" ? (p.weekday ?? f.weekday ?? 5) : null,
      month: frequency === "yearly" || frequency === "quarterly" ? (p.month ?? f.month) : null,
      account: p.account ?? (det.source === "statements" ? det.accountLabel : null) ?? null,
      method: p.method ?? null,
      paidFrom: det.source === "statements" ? (det.accountKind ?? null) : null,
      notes: p.notes ?? (det.source === "statements" ? "Trouvé dans les relevés importés" : "Trouvé dans l'historique QuickBooks"),
    };
    const row = await db().transaction(async (tx) => {
      const [r] = await tx.insert(schema.recurringPayments).values(values).returning();
      await tx.update(schema.cashflowDetections).set({ status: "confirmed", recurringPaymentId: r.id, updatedAt: new Date() }).where(eq(schema.cashflowDetections.id, id));
      return r;
    });
    await audit(auth(c).user.id, "cash_flow.detection_confirmed", id, { name: values.name, recurringPaymentId: row.id });
    return c.json({ ok: true, recurring: row });
  })

  .post("/detections/:id/ignore", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const [row] = await db().update(schema.cashflowDetections).set({ status: "ignored", updatedAt: new Date() }).where(eq(schema.cashflowDetections.id, id)).returning({ vendorName: schema.cashflowDetections.vendorName });
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(auth(c).user.id, "cash_flow.detection_ignored", id, { vendor: row.vendorName });
    return c.json({ ok: true });
  })

  /** Brings an ignored one back to the review list */
  .post("/detections/:id/restore", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const [row] = await db().update(schema.cashflowDetections).set({ status: "pending", updatedAt: new Date() }).where(and(eq(schema.cashflowDetections.id, id), eq(schema.cashflowDetections.status, "ignored"))).returning({ status: schema.cashflowDetections.status });
    if (!row) throw new HTTPException(404, { message: "not_found" });
    return c.json({ ok: true });
  });
