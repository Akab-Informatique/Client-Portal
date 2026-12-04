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
import { cashNow, resetCashNowCache } from "../lib/cashNow.ts";
import { forecastSettings, saveForecastSettings } from "../lib/cashForecast.ts";
import { asRecurring, listDetections, refreshDetections, refreshDetectionsIfStale } from "../lib/cashflowDetect.ts";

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

  .get("/cash-now", async (c) => c.json(await cashNow({ force: c.req.query("refresh") === "1" })))

  .get("/settings", async (c) => {
    const s = await forecastSettings();
    return c.json({ balanceSource: s.balanceSource, bankAccountIds: s.bankAccountIds, balanceCents: s.balanceCents, balanceOn: s.balanceOn, payDelayDays: s.payDelayDays, lateDelayDays: s.lateDelayDays, payrollWeekday: s.payrollWeekday, detectedAt: s.detectedAt });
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
      }),
    );
    const a = auth(c);
    const n = await saveForecastSettings(a.user.id, {
      ...(p.balance !== undefined ? { balanceCents: Math.round(p.balance * 100), balanceOn: todayQc() } : {}),
      ...(p.balanceSource !== undefined ? { balanceSource: p.balanceSource } : {}),
      ...(p.bankAccountIds !== undefined ? { bankAccountIds: p.bankAccountIds } : {}),
      ...(p.payDelayDays !== undefined ? { payDelayDays: p.payDelayDays } : {}),
      ...(p.lateDelayDays !== undefined ? { lateDelayDays: p.lateDelayDays } : {}),
    });
    resetCashNowCache();
    await audit(a.user.id, "cash_flow.settings", null, { balanceSource: n.balanceSource, accounts: n.bankAccountIds.length, payDelayDays: n.payDelayDays, lateDelayDays: n.lateDelayDays });
    return c.json({ ok: true });
  })

  // ── recurring spending found in QuickBooks' history ──
  .get("/detections", async (c) => {
    // opened with `?auto=1`: a pass older than 6 hours is made first (never fails the page)
    if (c.req.query("auto") === "1") await refreshDetectionsIfStale(auth(c).user.id);
    const rows = await listDetections();
    return c.json({ detectedAt: (await forecastSettings()).detectedAt, detections: rows });
  })

  .post("/detections/refresh", requirePermission("accounting.manage"), async (c) => {
    try {
      const r = await refreshDetections(auth(c).user.id);
      await audit(auth(c).user.id, "cash_flow.detections_refreshed", null, { added: r.added, updated: r.updated, removed: r.removed });
      return c.json(r);
    } catch (e) {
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
      account: p.account ?? null,
      method: p.method ?? null,
      notes: p.notes ?? "Trouvé dans l'historique QuickBooks",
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
