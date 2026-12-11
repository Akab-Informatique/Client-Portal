import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import type { AuthContext } from "./auth.ts";
import { syncBillablesNow } from "./billables.ts";
import { cleanSerials, receive, StoreError, takeForTicket } from "./store.ts";
import type { TicketSource } from "./ticketSource.ts";
import { todayQc } from "./quotes.ts";

/**
 * Commandes (Gestion › Commandes): equipment bought for a client's ticket. Placing an order puts each line on the ticket as a
 * charge (one charge per line, `ticket_charges.order_line_id`, never doubled); receiving a line puts the units in the
 * "Réservé clients" location of the inventory (with their serials, tied to the ticket); handing over takes them out of stock
 * without a new charge. Nothing here ever emails anybody.
 */
export const RESERVED_LOCATION = "Réservé clients";
export const ORDER_STATUSES = ["draft", "ordered", "partial", "received", "canceled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export class OrderError extends Error {
  constructor(
    public code: string,
    public status = 400,
    public detail?: string[],
  ) {
    super(code);
  }
}

type Line = typeof schema.orderLines.$inferSelect;
type Order = typeof schema.orders.$inferSelect;
type Who = { id: string; name: string };

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const pgCode = (e: unknown): string | undefined => (e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;

/** C-1001 style numbers: the highest + 1, from 1001 */
async function nextOrderNumber(): Promise<string> {
  const rows = await db().select({ number: schema.orders.number }).from(schema.orders).where(sql`${schema.orders.number} like 'C-%'`);
  const max = rows.reduce((n, r) => Math.max(n, Number(r.number.slice(2)) || 0), 1000);
  return `C-${max + 1}`;
}

/** Inserts an order with the next number; a clash with a concurrent insert takes the next one */
export async function insertOrder(values: Omit<typeof schema.orders.$inferInsert, "number">): Promise<Order> {
  for (let attempt = 0; ; attempt++) {
    try {
      const [row] = await db()
        .insert(schema.orders)
        .values({ ...values, number: await nextOrderNumber() })
        .returning();
      return row;
    } catch (e) {
      if (attempt < 2 && pgCode(e) === "23505") continue;
      throw e;
    }
  }
}

/** The location the received goods wait in; made when missing */
export async function reservedLocation(): Promise<string> {
  await db().insert(schema.storeLocations).values({ name: RESERVED_LOCATION }).onConflictDoNothing();
  const [loc] = await db().select({ id: schema.storeLocations.id }).from(schema.storeLocations).where(eq(schema.storeLocations.name, RESERVED_LOCATION));
  return loc.id;
}

/** An internal note on the ticket (never emailed: written straight in the table). Never fails the caller. */
export async function ticketNote(ticketId: number, who: Who | null, text: string): Promise<void> {
  try {
    await db().insert(schema.ticketNotes).values({ ticketId, author: who?.name ?? "", userId: who?.id ?? null, text, internal: true, system: false });
  } catch {
    // sample tickets (development) are not in the table
  }
}


// ── The charge of a line ──
/** Where a line's charge stands in billing: editable only while its work to bill is not approved or on an invoice */
async function chargeStates(chargeIds: string[]) {
  if (!chargeIds.length) return new Map<string, { billing: string; locked: boolean }>();
  const [charges, items] = await Promise.all([
    db().select({ id: schema.ticketCharges.id, billed: schema.ticketCharges.billed }).from(schema.ticketCharges).where(inArray(schema.ticketCharges.id, chargeIds)),
    db().select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status }).from(schema.billingItems).where(inArray(schema.billingItems.sourceId, chargeIds.map((i) => `pcharge:${i}`))),
  ]);
  const by = new Map(items.map((i) => [i.sourceId, i.status]));
  return new Map(
    charges.map((c) => {
      const st = by.get(`pcharge:${c.id}`) ?? null;
      const billing = st ?? (c.billed ? "billed_before" : "none");
      return [c.id, { billing, locked: c.billed || st === "approved" || st === "posted" }] as const;
    }),
  );
}

async function makeCharge(order: Order, line: Line, src: TicketSource, a: AuthContext): Promise<string | null> {
  await src.addCharge(
    order.ticketId,
    {
      name: line.name.slice(0, 100),
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPriceCents / 100,
      rebate: 0,
      unitCost: line.unitCostCents / 100,
      billable: line.billable,
      typeId: null,
      statusId: null,
      materialCodeId: null,
      date: null,
      productId: null,
    },
    a,
  );
  // the charge just made: the newest of the ticket not yet tied to a line
  const [made] = await db()
    .select({ id: schema.ticketCharges.id })
    .from(schema.ticketCharges)
    .where(and(eq(schema.ticketCharges.ticketId, order.ticketId), isNull(schema.ticketCharges.orderLineId), eq(schema.ticketCharges.name, line.name.slice(0, 100))))
    .orderBy(desc(schema.ticketCharges.createdAt))
    .limit(1);
  if (!made) return null;
  await db().update(schema.ticketCharges).set({ orderLineId: line.id, supply: "ordered" }).where(eq(schema.ticketCharges.id, made.id));
  await db().update(schema.orderLines).set({ chargeId: made.id }).where(eq(schema.orderLines.id, line.id));
  return made.id;
}

export type Warning = { code: "charge_locked"; lineId: string; name: string };

/** Puts a changed line on its charge, unless the charge is already approved / invoiced: then it stays and a warning says so */
async function syncLineCharge(line: Line): Promise<Warning | null> {
  if (!line.chargeId) return null;
  const st = (await chargeStates([line.chargeId])).get(line.chargeId);
  if (!st) return null;
  if (st.locked) return { code: "charge_locked", lineId: line.id, name: line.name };
  await db()
    .update(schema.ticketCharges)
    .set({ name: line.name.slice(0, 100), description: line.description, quantityX100: line.quantity * 100, unitPriceCents: line.unitPriceCents, unitCostCents: line.unitCostCents, billable: line.billable })
    .where(eq(schema.ticketCharges.id, line.chargeId));
  return null;
}

/** Takes a line's charge off the ticket while its work to bill is not approved; otherwise it stays and a warning says so */
async function dropLineCharge(order: Order, line: Line, src: TicketSource): Promise<Warning | null> {
  if (!line.chargeId) return null;
  const st = (await chargeStates([line.chargeId])).get(line.chargeId);
  if (!st) return null;
  if (st.locked) return { code: "charge_locked", lineId: line.id, name: line.name };
  await src.removeCharge(order.ticketId, line.chargeId);
  return null;
}

// ── Reading ──
export async function linesOf(orderId: string): Promise<Line[]> {
  return db().select().from(schema.orderLines).where(eq(schema.orderLines.orderId, orderId)).orderBy(asc(schema.orderLines.position), asc(schema.orderLines.createdAt));
}

const ticketInfo = async (ids: number[]) => {
  if (!ids.length) return new Map<number, { number: string; title: string; assignee: string | null; status: string; completed: boolean }>();
  const rows = await db()
    .select({ id: schema.tickets.id, number: schema.tickets.number, title: schema.tickets.title, assignee: schema.tickets.assigneeName, status: schema.tickets.status, completedAt: schema.tickets.completedAt })
    .from(schema.tickets)
    .where(inArray(schema.tickets.id, ids));
  return new Map(rows.map((r) => [r.id, { number: r.number, title: r.title, assignee: r.assignee, status: r.status, completed: r.completedAt != null }]));
};

/** What is ordered and what remains, for a card */
const summaryOf = (lines: Line[]) => {
  const live = lines.filter((l) => !l.canceledAt);
  return {
    items: live.reduce((n, l) => n + l.quantity, 0),
    received: live.reduce((n, l) => n + l.receivedQty, 0),
    remaining: live.reduce((n, l) => n + (l.quantity - l.receivedQty), 0),
  };
};

export async function orderList(opts: { q?: string; status?: string }) {
  const rows = await db()
    .select({ o: schema.orders, client: schema.clients.name })
    .from(schema.orders)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.orders.clientId));
  const lines = rows.length ? await db().select().from(schema.orderLines) : [];
  const byOrder = new Map<string, Line[]>();
  for (const l of lines) byOrder.set(l.orderId, [...(byOrder.get(l.orderId) ?? []), l]);
  const info = await ticketInfo([...new Set(rows.map((r) => r.o.ticketId))]);
  const words = fold(opts.q ?? "").split(" ").filter(Boolean);
  const rank = (s: string) => (s === "ordered" || s === "partial" ? 0 : s === "draft" ? 1 : 2);
  const all = rows.map((r) => {
    const ls = (byOrder.get(r.o.id) ?? []).sort((x, y) => x.position - y.position);
    const t = info.get(r.o.ticketId);
    return { r, ls, t };
  });
  const matches = all.filter(({ r, ls, t }) => {
    if (!words.length) return true;
    const hay = ` ${fold([r.o.number, r.o.vendorRef, r.o.tracking, r.o.vendorName, r.client, r.o.ticketNumber ?? "", t?.number ?? "", ...ls.flatMap((l) => [l.name, l.sku ?? ""])].join(" "))} `;
    return words.every((w) => hay.includes(w));
  });
  const counts = { open: 0, draft: 0, received: 0, canceled: 0 };
  for (const { r } of matches) {
    if (r.o.status === "ordered" || r.o.status === "partial") counts.open++;
    else if (r.o.status === "draft") counts.draft++;
    else if (r.o.status === "received") counts.received++;
    else counts.canceled++;
  }
  const f = opts.status ?? "all";
  const shown = matches.filter(({ r }) => (f === "all" ? true : f === "open" ? r.o.status === "ordered" || r.o.status === "partial" : r.o.status === f));
  shown.sort((x, y) => rank(x.r.o.status) - rank(y.r.o.status) || y.r.o.createdAt.getTime() - x.r.o.createdAt.getTime());
  return {
    counts,
    orders: shown.slice(0, 200).map(({ r, ls, t }) => ({
      id: r.o.id,
      number: r.o.number,
      status: r.o.status,
      client: { id: r.o.clientId, name: r.client },
      ticket: { id: r.o.ticketId, number: t?.number ?? r.o.ticketNumber, title: t?.title ?? r.o.ticketTitle, assignee: t?.assignee ?? null },
      vendor: r.o.vendorName,
      vendorRef: r.o.vendorRef,
      tracking: r.o.tracking,
      orderedOn: r.o.orderedOn,
      expectedOn: r.o.expectedOn,
      summary: summaryOf(ls),
      lines: ls.filter((l) => !l.canceledAt).map((l) => ({ id: l.id, name: l.name, sku: l.sku, quantity: l.quantity, receivedQty: l.receivedQty })),
      createdAt: r.o.createdAt.toISOString(),
    })),
  };
}

export async function orderDetail(id: string) {
  const [row] = await db()
    .select({ o: schema.orders, client: schema.clients.name, autotaskId: schema.clients.autotaskId, creator: schema.users.name })
    .from(schema.orders)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.orders.clientId))
    .leftJoin(schema.users, eq(schema.users.id, schema.orders.createdBy))
    .where(eq(schema.orders.id, id));
  if (!row) throw new OrderError("not_found", 404);
  const lines = await linesOf(id);
  const units = lines.length
    ? await db()
        .select({ u: schema.orderUnits, by: schema.users.name })
        .from(schema.orderUnits)
        .leftJoin(schema.users, eq(schema.users.id, schema.orderUnits.receivedBy))
        .where(inArray(schema.orderUnits.lineId, lines.map((l) => l.id)))
        .orderBy(asc(schema.orderUnits.receivedAt))
    : [];
  const states = await chargeStates(lines.map((l) => l.chargeId).filter((x): x is string => Boolean(x)));
  const t = (await ticketInfo([row.o.ticketId])).get(row.o.ticketId);
  const o = row.o;
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    client: { id: o.clientId, name: row.client },
    ticket: { id: o.ticketId, number: t?.number ?? o.ticketNumber, title: t?.title ?? o.ticketTitle, assignee: t?.assignee ?? null, completed: t?.completed ?? false },
    vendorId: o.vendorId,
    vendor: o.vendorName,
    vendorRef: o.vendorRef,
    orderedOn: o.orderedOn,
    expectedOn: o.expectedOn,
    tracking: o.tracking,
    notes: o.notes,
    createdBy: row.creator,
    createdAt: o.createdAt.toISOString(),
    summary: summaryOf(lines),
    lines: lines.map((l) => ({
      id: l.id,
      position: l.position,
      storeProductId: l.storeProductId,
      sku: l.sku,
      name: l.name,
      description: l.description,
      quantity: l.quantity,
      unitCostCents: l.unitCostCents,
      unitPriceCents: l.unitPriceCents,
      billable: l.billable,
      receivedQty: l.receivedQty,
      remaining: l.canceledAt ? 0 : l.quantity - l.receivedQty,
      canceled: Boolean(l.canceledAt),
      charge: l.chargeId ? { id: l.chargeId, ...(states.get(l.chargeId) ?? { billing: "none", locked: false }) } : null,
      units: units
        .filter((x) => x.u.lineId === l.id)
        .map((x) => ({ id: x.u.id, serial: x.u.serial, receivedAt: x.u.receivedAt.toISOString(), receivedBy: x.by, handedOverAt: x.u.handedOverAt?.toISOString() ?? null, labelPrintedAt: x.u.labelPrintedAt?.toISOString() ?? null })),
    })),
  };
}

// ── The ticket of an order ──
/** The ticket must be one of the client's (through the caller's own ticket view), and open when `open` */
export async function checkTicket(src: TicketSource, ticketId: number, autotaskId: number | null, open: boolean) {
  const t = await src.get(ticketId).catch(() => null);
  if (!t) throw new OrderError("ticket_not_found", 404);
  if (autotaskId == null || t.company.id !== autotaskId) throw new OrderError("ticket_other_client");
  if (open) {
    const o = await src.options();
    if (o.statuses.find((s) => s.value === t.status)?.kind === "complete") throw new OrderError("ticket_closed", 409);
  }
  return t;
}

// ── Lines ──
export type LineInput = {
  storeProductId?: string | null;
  sku?: string | null;
  name: string;
  description?: string;
  quantity: number;
  unitCostCents: number;
  unitPriceCents: number;
  billable?: boolean;
};

async function checkProduct(id: string | null | undefined) {
  if (!id) return null;
  const [p] = await db().select().from(schema.storeProducts).where(eq(schema.storeProducts.id, id));
  if (!p || !p.active) throw new OrderError("product_not_found", 404);
  return p;
}

export async function addLine(order: Order, input: LineInput, src: TicketSource, a: AuthContext): Promise<{ line: Line; warnings: Warning[] }> {
  const prod = await checkProduct(input.storeProductId);
  const [{ n }] = await db().select({ n: sql<number>`coalesce(max(${schema.orderLines.position}), 0)::int` }).from(schema.orderLines).where(eq(schema.orderLines.orderId, order.id));
  const [line] = await db()
    .insert(schema.orderLines)
    .values({
      orderId: order.id,
      position: n + 1,
      storeProductId: prod?.id ?? null,
      sku: (input.sku ?? prod?.sku ?? null) || null,
      name: input.name || prod?.name || "",
      description: input.description ?? "",
      quantity: input.quantity,
      unitCostCents: input.unitCostCents,
      unitPriceCents: input.unitPriceCents,
      billable: input.billable ?? true,
    })
    .returning();
  const warnings: Warning[] = [];
  // an order already placed: the new line goes on the ticket at once
  if (order.status !== "draft") {
    await makeCharge(order, line, src, a);
    await syncBillablesNow();
    await recompute(order.id);
  }
  return { line: (await linesOf(order.id)).find((l) => l.id === line.id)!, warnings };
}

export async function changeLine(order: Order, line: Line, p: Partial<LineInput>): Promise<Warning[]> {
  if (line.canceledAt) throw new OrderError("line_canceled", 409);
  if (p.quantity !== undefined && p.quantity < line.receivedQty) throw new OrderError("quantity_below_received", 409);
  const prod = p.storeProductId !== undefined ? await checkProduct(p.storeProductId) : null;
  const [row] = await db()
    .update(schema.orderLines)
    .set({
      ...(p.storeProductId !== undefined ? { storeProductId: prod?.id ?? null } : {}),
      ...(p.sku !== undefined ? { sku: p.sku || null } : {}),
      ...(p.name !== undefined ? { name: p.name } : {}),
      ...(p.description !== undefined ? { description: p.description } : {}),
      ...(p.quantity !== undefined ? { quantity: p.quantity } : {}),
      ...(p.unitCostCents !== undefined ? { unitCostCents: p.unitCostCents } : {}),
      ...(p.unitPriceCents !== undefined ? { unitPriceCents: p.unitPriceCents } : {}),
      ...(p.billable !== undefined ? { billable: p.billable } : {}),
    })
    .where(eq(schema.orderLines.id, line.id))
    .returning();
  const warnings: Warning[] = [];
  if (order.status !== "draft") {
    const w = await syncLineCharge(row);
    if (w) warnings.push(w);
    else await syncBillablesNow();
    await recompute(order.id);
  }
  return warnings;
}

/** Removes a line: a draft's goes away; a placed order's is cancelled (its charge leaves the ticket while it can). Received units stay. */
export async function removeLine(order: Order, line: Line, src: TicketSource): Promise<Warning[]> {
  if (line.receivedQty > 0) throw new OrderError("line_received", 409);
  const warnings: Warning[] = [];
  if (order.status === "draft") {
    await db().delete(schema.orderLines).where(eq(schema.orderLines.id, line.id));
    return warnings;
  }
  const w = await dropLineCharge(order, line, src);
  if (w) warnings.push(w);
  else await syncBillablesNow();
  await db().update(schema.orderLines).set({ canceledAt: new Date() }).where(eq(schema.orderLines.id, line.id));
  await recompute(order.id);
  return warnings;
}

// ── Status ──
/** ordered / partial / received from the lines (a draft or cancelled order keeps its status) */
export async function recompute(orderId: string): Promise<OrderStatus> {
  const [o] = await db().select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!o) throw new OrderError("not_found", 404);
  if (o.status === "draft" || o.status === "canceled") return o.status as OrderStatus;
  const live = (await linesOf(orderId)).filter((l) => !l.canceledAt);
  let status: OrderStatus = "ordered";
  if (!live.length) status = "canceled";
  else if (live.every((l) => l.receivedQty >= l.quantity)) status = "received";
  else if (live.some((l) => l.receivedQty > 0)) status = "partial";
  if (status !== o.status) await db().update(schema.orders).set({ status, updatedAt: new Date() }).where(eq(schema.orders.id, orderId));
  return status;
}

// ── Placing ──
/** draft → ordered: each line becomes a charge of the ticket, once. A failure puts the order back to a draft (lines already charged are skipped on the next try). */
export async function placeOrder(order: Order, src: TicketSource, a: AuthContext, who: Who): Promise<{ placed: number }> {
  const live = (await linesOf(order.id)).filter((l) => !l.canceledAt);
  if (!live.length) throw new OrderError("no_lines");
  const claimed = await db()
    .update(schema.orders)
    .set({ status: "ordered", orderedOn: order.orderedOn ?? todayQc(), updatedAt: new Date() })
    .where(and(eq(schema.orders.id, order.id), eq(schema.orders.status, "draft")))
    .returning();
  if (!claimed[0]) throw new OrderError("order_not_draft", 409);
  const placed = claimed[0];
  try {
    for (const l of live) if (!l.chargeId) await makeCharge(placed, l, src, a);
    await syncBillablesNow();
  } catch (e) {
    await db().update(schema.orders).set({ status: "draft", updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
    throw e;
  }
  await ticketNote(order.ticketId, who, `Commande ${order.number} passée${order.vendorName ? ` chez ${order.vendorName}` : ""} : ${live.length} ligne(s).`);
  return { placed: live.length };
}

/** Cancels the order and its lines; each charge leaves the ticket unless it is already approved (a warning says so). Refused once something was received. */
export async function cancelOrder(order: Order, src: TicketSource, who: Who): Promise<Warning[]> {
  if (order.status === "canceled") throw new OrderError("order_canceled", 409);
  const lines = (await linesOf(order.id)).filter((l) => !l.canceledAt);
  if (lines.some((l) => l.receivedQty > 0)) throw new OrderError("order_has_receptions", 409);
  const warnings: Warning[] = [];
  if (order.status !== "draft") {
    for (const l of lines) {
      const w = await dropLineCharge(order, l, src);
      if (w) warnings.push(w);
    }
    await syncBillablesNow();
  }
  await db().update(schema.orderLines).set({ canceledAt: new Date() }).where(and(eq(schema.orderLines.orderId, order.id), isNull(schema.orderLines.canceledAt)));
  await db().update(schema.orders).set({ status: "canceled", updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
  await ticketNote(order.ticketId, who, `Commande ${order.number} annulée.`);
  return warnings;
}

// ── Receiving ──
/**
 * Receives units of a line (partial allowed). The units come into the inventory right now, in the "Réservé clients" location, tied to
 * the ticket (a serialized product needs its serials; a free line makes its product). Reprinting a label never touches the inventory.
 */
export async function receiveLine(order: Order, lineId: string, p: { quantity: number; serials: string[] }, who: Who) {
  if (order.status !== "ordered" && order.status !== "partial") throw new OrderError("order_not_receivable", 409);
  const [line] = await db().select().from(schema.orderLines).where(and(eq(schema.orderLines.id, lineId), eq(schema.orderLines.orderId, order.id)));
  if (!line || line.canceledAt) throw new OrderError("line_not_found", 404);
  const { serials, duplicates } = cleanSerials(p.serials);
  if (duplicates.length) throw new OrderError("serial_exists", 409, duplicates);
  if (serials.length > p.quantity) throw new OrderError("too_many_serials");
  // the quantity is claimed first (never above what remains, even with two people receiving at once)
  const claimed = await db()
    .update(schema.orderLines)
    .set({ receivedQty: sql`${schema.orderLines.receivedQty} + ${p.quantity}` })
    .where(and(eq(schema.orderLines.id, lineId), sql`${schema.orderLines.receivedQty} + ${p.quantity} <= ${schema.orderLines.quantity}`))
    .returning({ id: schema.orderLines.id });
  if (!claimed.length) throw new OrderError("quantity_too_high", 409);
  const undo = () => db().update(schema.orderLines).set({ receivedQty: sql`${schema.orderLines.receivedQty} - ${p.quantity}` }).where(eq(schema.orderLines.id, lineId));
  try {
    const location = await reservedLocation();
    let productId = line.storeProductId;
    let serialized = false;
    if (productId) {
      const [prod] = await db().select().from(schema.storeProducts).where(eq(schema.storeProducts.id, productId));
      if (!prod) throw new OrderError("product_not_found", 404);
      serialized = prod.serialized;
      if (serialized && serials.length !== p.quantity) throw new OrderError("serials_required");
    } else {
      // a free line becomes an inventory product (serialized when every unit has its serial)
      serialized = serials.length > 0 && serials.length === p.quantity;
      let sku = line.sku || null;
      if (sku) {
        const [taken] = await db().select({ id: schema.storeProducts.id }).from(schema.storeProducts).where(sql`upper(${schema.storeProducts.sku}) = ${sku.toUpperCase()}`);
        if (taken) sku = null;
      }
      const [made] = await db()
        .insert(schema.storeProducts)
        .values({ sku, name: line.name.slice(0, 200), description: line.description, priceCents: line.unitPriceCents, costCents: line.unitCostCents, serialized })
        .returning({ id: schema.storeProducts.id });
      productId = made.id;
      await db().update(schema.orderLines).set({ storeProductId: productId }).where(eq(schema.orderLines.id, lineId));
    }
    const got = await receive({
      productId,
      locationId: location,
      quantity: p.quantity,
      serials: serialized ? serials : [],
      unitCostCents: line.unitCostCents,
      supplier: order.vendorName || null,
      reference: order.number,
      purchasedAt: todayQc(),
      note: `Commande ${order.number}`,
      updateCost: false,
      userId: who.id,
    });
    // a serialized unit is tied to the ticket (it stays in stock, in the reserved location, until it is handed over)
    const serialIds = new Map<string, string>();
    if (serialized) {
      const rows = await db()
        .update(schema.storeSerials)
        .set({ ticketId: order.ticketId, ticketNumber: order.ticketNumber, updatedAt: new Date() })
        .where(and(eq(schema.storeSerials.productId, productId), inArray(schema.storeSerials.serial, serials)))
        .returning({ id: schema.storeSerials.id, serial: schema.storeSerials.serial });
      for (const r of rows) serialIds.set(r.serial, r.id);
    }
    await db()
      .insert(schema.orderUnits)
      .values(
        Array.from({ length: p.quantity }, (_, i) => ({
          lineId,
          serial: serials[i] ?? null,
          receivedBy: who.id,
          receiptId: got.receiptId,
          storeSerialId: serials[i] ? (serialIds.get(serials[i]) ?? null) : null,
        })),
      );
  } catch (e) {
    await undo();
    if (e instanceof StoreError) throw new OrderError(e.code, e.code === "not_found" ? 404 : e.code === "serials_required" ? 400 : 409, e.detail);
    throw e;
  }
  const [after] = await db().select().from(schema.orderLines).where(eq(schema.orderLines.id, lineId));
  if (after.chargeId && after.receivedQty >= after.quantity) await db().update(schema.ticketCharges).set({ supply: "received" }).where(eq(schema.ticketCharges.id, after.chargeId));
  const status = await recompute(order.id);
  await ticketNote(order.ticketId, who, `${order.number} — ${line.name} : ${after.receivedQty}/${after.quantity} reçus le ${todayQc()} par ${who.name}.`);
  return { status, receivedQty: after.receivedQty };
}

// ── Handing over ──
/** Units given to the client: out of stock (movement "ticket", serials used), with no new charge */
export async function handOver(order: Order, lineId: string, unitIds: string[], who: Who) {
  const [line] = await db().select().from(schema.orderLines).where(and(eq(schema.orderLines.id, lineId), eq(schema.orderLines.orderId, order.id)));
  if (!line || !line.storeProductId) throw new OrderError("line_not_found", 404);
  const claimed = await db()
    .update(schema.orderUnits)
    .set({ handedOverAt: new Date() })
    .where(and(eq(schema.orderUnits.lineId, lineId), inArray(schema.orderUnits.id, unitIds), isNull(schema.orderUnits.handedOverAt)))
    .returning();
  if (claimed.length !== new Set(unitIds).size) {
    if (claimed.length) await db().update(schema.orderUnits).set({ handedOverAt: null }).where(inArray(schema.orderUnits.id, claimed.map((u) => u.id)));
    throw new OrderError("unit_unavailable", 409);
  }
  try {
    const [prod] = await db().select().from(schema.storeProducts).where(eq(schema.storeProducts.id, line.storeProductId));
    const serialIds = claimed.map((u) => u.storeSerialId).filter((x): x is string => Boolean(x));
    if (prod?.serialized && serialIds.length !== claimed.length) throw new StoreError("serials_required");
    await takeForTicket({
      productId: line.storeProductId,
      locationId: await reservedLocation(),
      quantity: claimed.length,
      serialIds: prod?.serialized ? serialIds : [],
      ticket: { id: order.ticketId, number: order.ticketNumber },
      userId: who.id,
    });
  } catch (e) {
    await db().update(schema.orderUnits).set({ handedOverAt: null }).where(inArray(schema.orderUnits.id, claimed.map((u) => u.id)));
    if (e instanceof StoreError) throw new OrderError(e.code, e.code === "not_found" ? 404 : e.code === "serials_required" ? 400 : 409, e.detail);
    throw e;
  }
  await ticketNote(order.ticketId, who, `${order.number} — ${line.name} : ${claimed.length} remis au client le ${todayQc()} par ${who.name}.`);
  return { handedOver: claimed.length };
}

export async function markLabels(order: Order, unitIds?: string[]) {
  const lineIds = (await linesOf(order.id)).map((l) => l.id);
  if (!lineIds.length) return 0;
  const where = unitIds?.length ? and(inArray(schema.orderUnits.lineId, lineIds), inArray(schema.orderUnits.id, unitIds)) : inArray(schema.orderUnits.lineId, lineIds);
  const rows = await db().update(schema.orderUnits).set({ labelPrintedAt: new Date() }).where(where).returning({ id: schema.orderUnits.id });
  return rows.length;
}

