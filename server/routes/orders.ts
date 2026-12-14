import type { Context } from "hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { contractsOfCompany, setTicketContract } from "../lib/contracts.ts";
import { ticketsLocal } from "../lib/localTickets.ts";
import { addLine, cancelOrder, changeLine, checkTicket, fold, handOver, insertOrder, markLabels, OrderError, orderDetail, orderList, placeOrder, receiveLine, removeLine, ORDER_STATUSES } from "../lib/orders.ts";
import { todayQc } from "../lib/quotes.ts";
import { productsWithStock } from "../lib/store.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { ticketScopeOf } from "../lib/selfManaged.ts";
import { body, zUuid } from "../lib/validate.ts";
import { run } from "./tickets.ts";

/**
 * Commandes: equipment bought for a client's ticket (lib/orders.ts). orders.view reads, orders.edit does everything but
 * cancelling (orders.manage). Staff only. Nothing here sends an email.
 */
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zCents = z.number().int().min(0).max(1_000_000_000);
const zLine = z.object({
  storeProductId: zUuid.nullable().optional(),
  sku: z.string().trim().max(80).nullable().optional(),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).default(""),
  quantity: z.number().int().min(1).max(10_000),
  unitCostCents: zCents.default(0),
  unitPriceCents: zCents.default(0),
  billable: z.boolean().default(true),
});
/** A line change: only the fields sent (no defaults, which would reset cost / price / billable on every change). */
const zLinePatch = z.object({
  storeProductId: zUuid.nullable().optional(),
  sku: z.string().trim().max(80).nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(2000).optional(),
  quantity: z.number().int().min(1).max(10_000).optional(),
  unitCostCents: zCents.optional(),
  unitPriceCents: zCents.optional(),
  billable: z.boolean().optional(),
});
const zHeader = z.object({
  vendorId: zUuid.nullable().optional(),
  vendorName: z.string().trim().max(120).optional(),
  vendorRef: z.string().trim().max(120).optional(),
  orderedOn: zDate.nullable().optional(),
  expectedOn: zDate.nullable().optional(),
  tracking: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(4000).optional(),
});
const zCreate = zHeader.extend({ clientId: zUuid, ticketId: z.number().int().positive(), lines: z.array(zLine).max(100).default([]) });
const zPatch = zHeader.extend({ clientId: zUuid.optional(), ticketId: z.number().int().positive().optional() });

/** Order errors → HTTP */
const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof OrderError) throw new HTTPException(e.status as 400, { message: e.code, cause: e.detail?.length ? e.detail.map((s) => ({ path: "serial", message: s })) : undefined });
    throw e;
  }
};

const idOf = (c: Context<AppEnv>) => {
  const id = c.req.param("id") ?? "";
  if (!zUuid.safeParse(id).success) throw new HTTPException(404, { message: "not_found" });
  return id;
};
const current = async (id: string) => {
  const [o] = await db().select().from(schema.orders).where(eq(schema.orders.id, id));
  if (!o) throw new HTTPException(404, { message: "not_found" });
  return o;
};
const clientOf = async (id: string) => {
  const [cl] = await db().select({ id: schema.clients.id, name: schema.clients.name, autotaskId: schema.clients.autotaskId, active: schema.clients.active }).from(schema.clients).where(eq(schema.clients.id, id));
  if (!cl) throw new HTTPException(404, { message: "client_not_found" });
  return cl;
};
const who = (c: Context<AppEnv>) => ({ id: auth(c).user.id, name: auth(c).realUser.name });

/** The vendor: its name is kept on the order (a free name when none of the vendors fits) */
async function vendorFields(p: z.infer<typeof zHeader>) {
  if (p.vendorId) {
    const [v] = await db().select({ id: schema.vendors.id, name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.id, p.vendorId));
    if (!v) throw new HTTPException(404, { message: "vendor_not_found" });
    return { vendorId: v.id, vendorName: v.name };
  }
  if (p.vendorId === null) return { vendorId: null, vendorName: p.vendorName ?? "" };
  return p.vendorName !== undefined ? { vendorName: p.vendorName } : {};
}

export const orderRoutes = new Hono<AppEnv>()
  .use(requireStaff)

  // ── Helpers of the form (orders.edit) ──
  .get("/clients", requirePermission("orders.edit"), async (c) => {
    const words = fold(c.req.query("q") ?? "").split(" ").filter(Boolean);
    const rows = await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.active, true)).orderBy(asc(schema.clients.name));
    return c.json((words.length ? rows.filter((r) => words.every((w) => ` ${fold(r.name)} `.includes(w))) : rows).slice(0, 20));
  })
  /** The client's open tickets (through the caller's own view of tickets) */
  .get("/clients/:id/tickets", requirePermission("orders.edit"), async (c) => {
    const cl = await clientOf(c.req.param("id") ?? "");
    if (cl.autotaskId == null) return c.json([]);
    const src = await ticketSource(ticketScopeOf(c));
    const [list, o] = await run(() => Promise.all([src.list(), src.options()]));
    const closed = new Set(o.statuses.filter((s) => s.kind === "complete").map((s) => s.value));
    return c.json(
      list
        .filter((t) => t.company.id === cl.autotaskId && !closed.has(t.status))
        .sort((x, y) => y.id - x.id)
        .slice(0, 100)
        .map((t) => ({ id: t.id, number: t.number, title: t.title, assignee: t.assignee?.name ?? null })),
    );
  })
  /** The contacts and technicians a new ticket can take */
  .get("/clients/:id/ticket-people", requirePermission("orders.edit"), async (c) => {
    const cl = await clientOf(c.req.param("id") ?? "");
    const src = await ticketSource(ticketScopeOf(c));
    const [contacts, technicians] = await run(() => Promise.all([cl.autotaskId == null ? Promise.resolve([]) : src.contacts(cl.autotaskId), src.technicians()]));
    return c.json({ contacts: contacts.map((x) => ({ id: x.id, name: x.name, email: x.email })), technicians: technicians.map((x) => ({ id: x.id, name: x.name })) });
  })
  /** A ticket made from the order form: source phone, medium priority, due tomorrow, ours (the client's company may be self-managed) */
  .post("/tickets", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ clientId: zUuid, title: z.string().trim().min(1).max(200), contactId: z.string().max(60).nullable().default(null), assigneeId: z.string().max(60).nullable().default(null) }));
    const cl = await clientOf(p.clientId);
    if (cl.autotaskId == null || !cl.active) throw new HTTPException(400, { message: "client_invalid" });
    const scoped = await ticketSource(ticketScopeOf(c));
    const [o, contacts, techs] = await run(() => Promise.all([scoped.options(), scoped.contacts(cl.autotaskId!), scoped.technicians()]));
    if (p.contactId && !contacts.some((x) => x.id === p.contactId)) throw new HTTPException(400, { message: "invalid_contact" });
    if (p.assigneeId && !techs.some((x) => x.id === p.assigneeId)) throw new HTTPException(400, { message: "invalid_assignee" });
    const priority = o.priorities.find((x) => x.kind === "medium") ?? o.priorities[0];
    const queue = o.queues.find((x) => x.kind !== "alerts") ?? o.queues[0];
    const due = new Date(Date.parse(`${todayQc()}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const src = await ticketSource({ all: true });
    const made = await run(() => src.createSystem({ title: p.title, description: "", companyId: cl.autotaskId!, contactId: p.contactId, priority: priority?.value ?? "", queue: queue?.value ?? "", assigneeId: p.assigneeId, dueDate: due, source: "phone" }));
    if (await ticketsLocal()) {
      await db().update(schema.tickets).set({ akabTakenAt: new Date() }).where(eq(schema.tickets.id, made.id));
      const list = await contractsOfCompany(cl.autotaskId!);
      const def = list.find((k) => k.isDefault);
      if (def) await setTicketContract(made.id, def.id, a.user.id);
    }
    await audit(a.user.id, "order.ticket_created", String(made.id), { number: made.number, clientId: cl.id });
    return c.json({ id: made.id, number: made.number, title: p.title }, 201);
  })
  /** Catalogue search: the inventory's active products, word by word, with what is in stock */
  .get("/products", requirePermission("orders.edit"), async (c) => {
    const words = fold(c.req.query("q") ?? "").split(" ").filter(Boolean);
    const all = await productsWithStock();
    return c.json(
      all
        .filter((p) => p.active && (!words.length || words.every((w) => ` ${fold(`${p.sku ?? ""} ${p.name} ${p.manufacturer ?? ""} ${p.category ?? ""}`)} `.includes(w))))
        .sort((x, y) => x.name.localeCompare(y.name))
        .slice(0, 30)
        .map((p) => ({ id: p.id, sku: p.sku, name: p.name, description: p.description, priceCents: p.priceCents, costCents: p.costCents, serialized: p.serialized, stock: p.total })),
    );
  })
  .get("/vendors", requirePermission("orders.edit"), async (c) => {
    const rows = await db().select({ id: schema.vendors.id, name: schema.vendors.name }).from(schema.vendors).where(eq(schema.vendors.active, true)).orderBy(asc(schema.vendors.name));
    return c.json(rows);
  })

  // ── The list and one order ──
  .get("/", requirePermission("orders.view"), async (c) => {
    const status = c.req.query("status");
    if (status && status !== "all" && status !== "open" && !(ORDER_STATUSES as readonly string[]).includes(status)) throw new HTTPException(400, { message: "invalid_status" });
    return c.json(await orderList({ q: c.req.query("q") ?? "", status }));
  })
  .get("/:id", requirePermission("orders.view"), async (c) => c.json(await guard(() => orderDetail(idOf(c)))))

  // ── Making and editing ──
  .post("/", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const p = await body(c, zCreate);
    const cl = await clientOf(p.clientId);
    if (!cl.active) throw new HTTPException(400, { message: "client_invalid" });
    const src = await ticketSource(ticketScopeOf(c));
    const t = await guard(() => checkTicket(src, p.ticketId, cl.autotaskId, true));
    const vendor = await vendorFields(p);
    const row = await insertOrder({
      clientId: cl.id,
      ticketId: t.id,
      ticketNumber: t.number,
      ticketTitle: t.title,
      vendorId: vendor.vendorId ?? null,
      vendorName: vendor.vendorName ?? "",
      vendorRef: p.vendorRef ?? "",
      orderedOn: p.orderedOn ?? null,
      expectedOn: p.expectedOn ?? null,
      tracking: p.tracking ?? "",
      notes: p.notes ?? "",
      createdBy: a.user.id,
    });
    for (const l of p.lines) await guard(() => addLine(row, l, src, a));
    await audit(a.user.id, "order.created", row.id, { number: row.number, clientId: cl.id, ticketId: t.id, lines: p.lines.length });
    return c.json(await orderDetail(row.id), 201);
  })
  .patch("/:id", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    if (o.status === "canceled") throw new HTTPException(409, { message: "order_canceled" });
    const p = await body(c, zPatch);
    const set: Partial<typeof schema.orders.$inferInsert> = { updatedAt: new Date() };
    if (p.clientId !== undefined || p.ticketId !== undefined) {
      // who and what it is for only change while it is a draft (the charges are on the ticket afterwards)
      if (o.status !== "draft") throw new HTTPException(409, { message: "order_placed" });
      const cl = await clientOf(p.clientId ?? o.clientId);
      const src = await ticketSource(ticketScopeOf(c));
      const t = await guard(() => checkTicket(src, p.ticketId ?? o.ticketId, cl.autotaskId, true));
      Object.assign(set, { clientId: cl.id, ticketId: t.id, ticketNumber: t.number, ticketTitle: t.title });
    }
    Object.assign(set, await vendorFields(p));
    if (p.vendorRef !== undefined) set.vendorRef = p.vendorRef;
    if (p.orderedOn !== undefined) set.orderedOn = p.orderedOn;
    if (p.expectedOn !== undefined) set.expectedOn = p.expectedOn;
    if (p.tracking !== undefined) set.tracking = p.tracking;
    if (p.notes !== undefined) set.notes = p.notes;
    await db().update(schema.orders).set(set).where(eq(schema.orders.id, o.id));
    await audit(a.user.id, "order.updated", o.id, { number: o.number, fields: Object.keys(p) });
    return c.json(await orderDetail(o.id));
  })
  /** draft → ordered: each line becomes a charge of the ticket (once) */
  .post("/:id/place", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    const src = await ticketSource(ticketScopeOf(c));
    const r = await guard(() => placeOrder(o, src, a, who(c)));
    await audit(a.user.id, "order.placed", o.id, { number: o.number, lines: r.placed });
    return c.json(await orderDetail(o.id));
  })
  .post("/:id/cancel", requirePermission("orders.manage"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    const src = await ticketSource(ticketScopeOf(c));
    const warnings = await guard(() => cancelOrder(o, src, who(c)));
    await audit(a.user.id, "order.canceled", o.id, { number: o.number, warnings: warnings.length });
    return c.json({ ...(await orderDetail(o.id)), warnings });
  })

  // ── Lines ──
  .post("/:id/lines", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    if (o.status === "canceled") throw new HTTPException(409, { message: "order_canceled" });
    const p = await body(c, zLine);
    const src = await ticketSource(ticketScopeOf(c));
    const r = await guard(() => addLine(o, p, src, a));
    await audit(a.user.id, "order.line_added", o.id, { number: o.number, line: r.line.name });
    return c.json({ ...(await orderDetail(o.id)), warnings: r.warnings }, 201);
  })
  .patch("/:id/lines/:lineId", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    if (o.status === "canceled") throw new HTTPException(409, { message: "order_canceled" });
    const line = await lineOf(o.id, c.req.param("lineId") ?? "");
    const p = await body(c, zLinePatch);
    const warnings = await guard(() => changeLine(o, line, p));
    await audit(a.user.id, "order.line_updated", o.id, { number: o.number, line: line.name, fields: Object.keys(p), warnings: warnings.length });
    return c.json({ ...(await orderDetail(o.id)), warnings });
  })
  .delete("/:id/lines/:lineId", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    const line = await lineOf(o.id, c.req.param("lineId") ?? "");
    // taking a line off a placed order cancels it (the charge leaves the ticket while it can): that is a cancellation
    if (o.status !== "draft" && !a.permissions.includes("orders.manage")) throw new HTTPException(403, { message: "Forbidden" });
    const src = await ticketSource(ticketScopeOf(c));
    const warnings = await guard(() => removeLine(o, line, src));
    await audit(a.user.id, o.status === "draft" ? "order.line_removed" : "order.line_canceled", o.id, { number: o.number, line: line.name, warnings: warnings.length });
    return c.json({ ...(await orderDetail(o.id)), warnings });
  })

  // ── Receiving, labels, handing over ──
  .post("/:id/lines/:lineId/receive", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    const p = await body(c, z.object({ quantity: z.number().int().min(1).max(10_000), serials: z.array(z.string().trim().max(120)).max(10_000).default([]) }));
    const r = await guard(() => receiveLine(o, c.req.param("lineId") ?? "", p, who(c)));
    await audit(a.user.id, "order.line_received", o.id, { number: o.number, lineId: c.req.param("lineId"), quantity: p.quantity, serials: p.serials.filter(Boolean).length, status: r.status });
    return c.json(await orderDetail(o.id));
  })
  .post("/:id/lines/:lineId/hand-over", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    const p = await body(c, z.object({ unitIds: z.array(zUuid).min(1).max(1000) }));
    const r = await guard(() => handOver(o, c.req.param("lineId") ?? "", p.unitIds, who(c)));
    await audit(a.user.id, "order.handed_over", o.id, { number: o.number, lineId: c.req.param("lineId"), units: r.handedOver });
    return c.json(await orderDetail(o.id));
  })
  /** Records that labels were printed (nothing else: the inventory is never touched by a print) */
  .post("/:id/labels", requirePermission("orders.edit"), async (c) => {
    const a = auth(c);
    const o = await current(idOf(c));
    const p = await body(c, z.object({ unitIds: z.array(zUuid).max(1000).optional() }));
    const n = await markLabels(o, p.unitIds);
    await audit(a.user.id, "order.labels_printed", o.id, { number: o.number, units: n });
    return c.json({ marked: n });
  });

async function lineOf(orderId: string, lineId: string) {
  if (!zUuid.safeParse(lineId).success) throw new HTTPException(404, { message: "not_found" });
  const [l] = await db().select().from(schema.orderLines).where(and(eq(schema.orderLines.id, lineId), eq(schema.orderLines.orderId, orderId)));
  if (!l) throw new HTTPException(404, { message: "not_found" });
  return l;
}
