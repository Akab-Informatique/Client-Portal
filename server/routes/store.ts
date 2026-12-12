import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body, zUuid } from "../lib/validate.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { hiddenIdsFor, ticketScopeOf } from "../lib/selfManaged.ts";
import { adjustCount, chargeView, productByCode, productsWithStock, receiptsOf, receive, removeSerials, reassignSerial, returnSerial, serialsOf, StoreError, suppliers } from "../lib/store.ts";

const zCents = z.number().int().min(0).max(100_000_000);
const zProduct = z.object({
  sku: z.string().trim().max(60).nullable().default(null),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).default(""),
  manufacturer: z.string().trim().max(120).nullable().default(null),
  category: z.string().trim().max(120).nullable().default(null),
  priceCents: zCents,
  costCents: zCents.default(0),
  minQuantity: z.number().int().min(0).max(1_000_000).default(0),
  materialCodeId: z.string().max(20).nullable().default(null),
  serialized: z.boolean().default(false),
  active: z.boolean().default(true),
});

const MAX_PHOTOS = 12;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** The picture's bytes must be what its type says (never trust the label alone). */
function photoMatches(mime: string, data: Buffer): boolean {
  if (mime === "image/jpeg") return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (mime === "image/png") return data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
  if (mime === "image/webp") return data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP";
  return false;
}

/** Width and height of a JPEG / PNG / WebP when they can be read cheaply, else 0. */
function sizeOf(mime: string, d: Buffer): { width: number; height: number } {
  try {
    if (mime === "image/png") return { width: d.readUInt32BE(16), height: d.readUInt32BE(20) };
    if (mime === "image/jpeg") {
      let i = 2;
      while (i + 9 < d.length) {
        if (d[i] !== 0xff) { i++; continue; }
        const m = d[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: d.readUInt16BE(i + 5), width: d.readUInt16BE(i + 7) };
        i += 2 + d.readUInt16BE(i + 2);
      }
    }
  } catch {
    /* keep 0 */
  }
  return { width: 0, height: 0 };
}

const blank = (v: string | null) => (v && v.trim() ? v.trim() : null);

async function skuTaken(sku: string | null, exceptId?: string) {
  if (!sku) return false;
  const [row] = await db()
    .select({ id: schema.storeProducts.id })
    .from(schema.storeProducts)
    .where(exceptId ? and(eq(schema.storeProducts.sku, sku), ne(schema.storeProducts.id, exceptId)) : eq(schema.storeProducts.sku, sku));
  return Boolean(row);
}

async function location(id: string) {
  const [l] = await db().select({ id: schema.storeLocations.id }).from(schema.storeLocations).where(eq(schema.storeLocations.id, id));
  if (!l) throw new HTTPException(404, { message: "not_found" });
}

/** Store errors → HTTP (the serial numbers in conflict are listed). */
export function storeHttp(e: unknown): unknown {
  if (!(e instanceof StoreError)) return e;
  const status = e.code === "not_found" ? 404 : e.code === "serials_required" ? 400 : 409;
  return new HTTPException(status, { message: e.code, cause: e.detail?.length ? e.detail.map((s) => ({ path: "serial", message: s })) : undefined });
}
async function store<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw storeHttp(e);
  }
}

/** Store inventory (store.view to see, store.manage to change). */
export const storeRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .use(requirePermission("store.view"))

  .get("/", async (c) => {
    const [products, locations] = await Promise.all([productsWithStock(), db().select().from(schema.storeLocations).orderBy(asc(schema.storeLocations.name))]);
    const active = products.filter((p) => p.active);
    return c.json({
      products,
      locations,
      stats: {
        active: active.length,
        low: active.filter((p) => p.low && p.total > 0).length,
        out: active.filter((p) => p.total <= 0).length,
        valueCents: active.reduce((s, p) => s + p.total * p.costCents, 0),
        units: active.reduce((s, p) => s + p.total, 0),
      },
    });
  })

  /** A product by its number (1042, #1042, P1042) or exact SKU. */
  .get("/products/by-code/:code", async (c) => {
    const p = await productByCode(decodeURIComponent(c.req.param("code")).slice(0, 80));
    if (!p || !p.active) throw new HTTPException(404, { message: "product_not_found" });
    return c.json(chargeView(p));
  })

  .get("/products/:id/photos", async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    return c.json(
      await db()
        .select({ id: schema.storeProductPhotos.id, mime: schema.storeProductPhotos.mime, width: schema.storeProductPhotos.width, height: schema.storeProductPhotos.height, position: schema.storeProductPhotos.position })
        .from(schema.storeProductPhotos)
        .where(eq(schema.storeProductPhotos.productId, id))
        .orderBy(asc(schema.storeProductPhotos.position), asc(schema.storeProductPhotos.createdAt)),
    );
  })
  .get("/products/:id/photos/:pid", async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const pid = zUuid.parse(c.req.param("pid"));
    const [ph] = await db().select().from(schema.storeProductPhotos).where(and(eq(schema.storeProductPhotos.id, pid), eq(schema.storeProductPhotos.productId, id)));
    if (!ph) throw new HTTPException(404, { message: "not_found" });
    return new Response(Buffer.from(ph.data, "base64"), {
      headers: { "Content-Type": ph.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" },
    });
  })
  .post("/products/:id/photos", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ data: z.string().min(8), mime: z.enum(["image/jpeg", "image/png", "image/webp"]) }));
    const bytes = Buffer.from(p.data, "base64");
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new HTTPException(400, { message: "bad_image" });
    if (!photoMatches(p.mime, bytes)) throw new HTTPException(400, { message: "bad_image" });
    const [prod] = await db().select({ id: schema.storeProducts.id }).from(schema.storeProducts).where(eq(schema.storeProducts.id, id));
    if (!prod) throw new HTTPException(404, { message: "not_found" });
    const [n] = await db().select({ n: sql<number>`count(*)::int`, max: sql<number>`coalesce(max(${schema.storeProductPhotos.position}), -1)::int` }).from(schema.storeProductPhotos).where(eq(schema.storeProductPhotos.productId, id));
    if (n.n >= MAX_PHOTOS) throw new HTTPException(409, { message: "too_many_photos" });
    const size = sizeOf(p.mime, bytes);
    const [row] = await db()
      .insert(schema.storeProductPhotos)
      .values({ productId: id, mime: p.mime, data: p.data, width: size.width, height: size.height, position: n.max + 1, createdBy: a.user.id })
      .returning({ id: schema.storeProductPhotos.id, mime: schema.storeProductPhotos.mime, width: schema.storeProductPhotos.width, height: schema.storeProductPhotos.height, position: schema.storeProductPhotos.position });
    await audit(a.user.id, "store.photo_added", id, { photoId: row.id, bytes: bytes.length });
    return c.json(row, 201);
  })
  .put("/products/:id/photos/order", requirePermission("store.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ ids: z.array(zUuid).max(MAX_PHOTOS) }));
    const have = await db().select({ id: schema.storeProductPhotos.id }).from(schema.storeProductPhotos).where(eq(schema.storeProductPhotos.productId, id));
    const known = new Set(have.map((h) => h.id));
    if (p.ids.some((x) => !known.has(x))) throw new HTTPException(400, { message: "Validation failed" });
    const rest = have.map((h) => h.id).filter((x) => !p.ids.includes(x));
    const order = [...new Set([...p.ids, ...rest])];
    for (let i = 0; i < order.length; i++) await db().update(schema.storeProductPhotos).set({ position: i }).where(eq(schema.storeProductPhotos.id, order[i]));
    return c.json({ ok: true });
  })
  .delete("/products/:id/photos/:pid", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const pid = zUuid.parse(c.req.param("pid"));
    const gone = await db().delete(schema.storeProductPhotos).where(and(eq(schema.storeProductPhotos.id, pid), eq(schema.storeProductPhotos.productId, id))).returning({ id: schema.storeProductPhotos.id });
    if (!gone.length) throw new HTTPException(404, { message: "not_found" });
    await audit(a.user.id, "store.photo_removed", id, { photoId: pid });
    return c.json({ ok: true });
  })

  .post("/products", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const p = await body(c, zProduct);
    const sku = blank(p.sku);
    if (await skuTaken(sku)) throw new HTTPException(409, { message: "sku_taken" });
    const [row] = await db()
      .insert(schema.storeProducts)
      .values({ ...p, sku, manufacturer: blank(p.manufacturer), category: blank(p.category) })
      .returning();
    await audit(a.user.id, "store.product_created", row.id, { name: row.name, sku });
    return c.json(row, 201);
  })

  .patch("/products/:id", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const sent = (await c.req.raw.clone().json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = await body(c, zProduct.partial());
    // only the fields actually sent
    const p = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in sent)) as typeof parsed;
    const sku = p.sku !== undefined ? blank(p.sku) : undefined;
    if (sku !== undefined && (await skuTaken(sku, id))) throw new HTTPException(409, { message: "sku_taken" });
    if (p.serialized !== undefined) {
      const cur = (await productsWithStock()).find((x) => x.id === id);
      if (cur && cur.serialized !== p.serialized && cur.total > 0) throw new HTTPException(409, { message: "has_stock" });
    }
    const [row] = await db()
      .update(schema.storeProducts)
      .set({
        ...p,
        ...(sku !== undefined ? { sku } : {}),
        ...(p.manufacturer !== undefined ? { manufacturer: blank(p.manufacturer) } : {}),
        ...(p.category !== undefined ? { category: blank(p.category) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.storeProducts.id, id))
      .returning();
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(a.user.id, "store.product_updated", id, { fields: Object.keys(p) });
    return c.json(row);
  })

  /** Receive a purchase: supplier, invoice, cost, and the serial numbers of serialized products. */
  .post("/products/:id/receive", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(
      c,
      z.object({
        locationId: zUuid,
        quantity: z.number().int().min(1).max(1_000_000).default(1),
        serials: z.array(z.string().max(100)).max(1000).default([]),
        unitCostCents: zCents,
        supplier: z.string().trim().max(120).nullable().default(null),
        reference: z.string().trim().max(120).nullable().default(null),
        purchasedAt: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .default(null),
        note: z.string().trim().max(500).default(""),
        updateCost: z.boolean().default(true),
      }),
    );
    await location(p.locationId);
    const r = await store(() => receive({ ...p, productId: id, supplier: p.supplier || null, reference: p.reference || null, userId: a.user.id }));
    await audit(a.user.id, "store.stock_receive", id, { locationId: p.locationId, quantity: p.serials.length || p.quantity, supplier: p.supplier, reference: p.reference });
    return c.json(r, 201);
  })

  /** Count (sets the quantity) — or, for serialized products, take serial numbers out. */
  .post("/products/:id/adjust", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(
      c,
      z.object({
        locationId: zUuid,
        quantity: z.number().int().min(0).max(1_000_000).optional(),
        removeSerialIds: z.array(zUuid).max(1000).optional(),
        note: z.string().trim().max(500).default(""),
      }),
    );
    await location(p.locationId);
    const r = p.removeSerialIds?.length
      ? await store(() => removeSerials({ productId: id, locationId: p.locationId, serialIds: p.removeSerialIds!, note: p.note, userId: a.user.id }))
      : p.quantity !== undefined
        ? await store(() => adjustCount({ productId: id, locationId: p.locationId, quantity: p.quantity!, note: p.note, userId: a.user.id }))
        : null;
    if (!r) throw new HTTPException(400, { message: "Validation failed" });
    await audit(a.user.id, "store.stock_adjust", id, { locationId: p.locationId, quantity: p.quantity, removed: p.removeSerialIds?.length });
    return c.json(r);
  })

  .get("/products/:id/serials", async (c) => c.json(await serialsOf(zUuid.parse(c.req.param("id")))))
  /** A used / removed unit goes back in stock at a location (no charge or billing is touched). */
  .post("/serials/:id/return", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ locationId: zUuid, note: z.string().trim().max(500).default("") }));
    await location(p.locationId);
    const { productId } = await store(() => returnSerial({ serialId: id, locationId: p.locationId, note: p.note, userId: a.user.id }));
    await audit(a.user.id, "store.serial_returned", id, { locationId: p.locationId });
    return c.json((await serialsOf(productId)).find((s) => s.id === id));
  })
  /** A used unit is re-linked to another ticket (stock unchanged, no charge or billing change). */
  .post("/serials/:id/reassign", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ ticketId: z.number().int().positive().optional(), ticketNumber: z.string().trim().min(1).max(40).optional() }).refine((v) => v.ticketId || v.ticketNumber));
    const src = await ticketSource(ticketScopeOf(c));
    let t: { id: number; number: string } | null = null;
    if (p.ticketId) t = await src.get(p.ticketId).catch(() => null);
    else t = (await src.list().catch(() => [])).find((x) => x.number.toLowerCase() === p.ticketNumber!.toLowerCase()) ?? null;
    if (!t) throw new HTTPException(404, { message: "not_found" });
    const { productId } = await store(() => reassignSerial({ serialId: id, ticket: { id: t!.id, number: t!.number } }));
    await audit(a.user.id, "store.serial_reassigned", id, { ticketId: t.id, ticketNumber: t.number });
    return c.json((await serialsOf(productId)).find((s) => s.id === id));
  })
  /**
   * What the product label needs: the product and where it went — the units (serial numbers) or the stock
   * taken for a ticket, with the ticket's number and client. Newest first.
   */
  .get("/products/:id/label", async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const [p] = await db().select().from(schema.storeProducts).where(eq(schema.storeProducts.id, id));
    if (!p) throw new HTTPException(404, { message: "not_found" });
    const [serials, moves] = await Promise.all([
      db()
        .select({ serial: schema.storeSerials.serial, ticketId: schema.storeSerials.ticketId, ticketNumber: schema.storeSerials.ticketNumber, at: schema.storeSerials.updatedAt })
        .from(schema.storeSerials)
        .where(and(eq(schema.storeSerials.productId, id), eq(schema.storeSerials.status, "used"))),
      db()
        .select({ ticketId: schema.storeMovements.ticketId, ticketNumber: schema.storeMovements.ticketNumber, serials: schema.storeMovements.serials, at: schema.storeMovements.createdAt })
        .from(schema.storeMovements)
        .where(and(eq(schema.storeMovements.productId, id), eq(schema.storeMovements.kind, "ticket"))),
    ]);
    const rows: { ticketId: number; ticketNumber: string | null; serial: string | null; at: Date }[] = [];
    for (const r of serials) if (r.ticketId) rows.push({ ticketId: r.ticketId, ticketNumber: r.ticketNumber, serial: r.serial, at: r.at });
    // stock taken without serial numbers: one line per ticket
    const seen = new Set(rows.map((r) => r.ticketId));
    for (const m of moves) if (m.ticketId && !m.serials.length && !seen.has(m.ticketId)) {
      seen.add(m.ticketId);
      rows.push({ ticketId: m.ticketId, ticketNumber: m.ticketNumber, serial: null, at: m.at });
    }
    // the client of each ticket: the portal's own tickets, else the ticket source
    const ids = [...seen];
    const own = ids.length ? await db().select({ id: schema.tickets.id, company: schema.tickets.companyName, number: schema.tickets.number }).from(schema.tickets).where(inArray(schema.tickets.id, ids)) : [];
    const info = new Map(own.map((t) => [t.id, { client: t.company, number: t.number }]));
    const missing = ids.filter((x) => !info.has(x));
    if (missing.length) {
      const src = await ticketSource();
      for (const tid of missing.slice(0, 20)) {
        const t = await src.get(tid).catch(() => null);
        if (t) info.set(tid, { client: t.company.name, number: t.number });
      }
    }
    // a ticket hidden from this caller (self-managed client): no number, no client
    const hidden = await hiddenIdsFor(ticketScopeOf(c));
    return c.json({
      product: { id: p.id, number: p.number, name: p.name, sku: p.sku, priceCents: p.priceCents, serialized: p.serialized },
      assignments: rows
        .sort((x, y) => y.at.getTime() - x.at.getTime())
        .map((r) =>
          hidden.has(r.ticketId)
            ? { ticketId: null, ticketNumber: null, client: null, serial: r.serial, at: r.at }
            : { ticketId: r.ticketId, ticketNumber: info.get(r.ticketId)?.number ?? r.ticketNumber, client: info.get(r.ticketId)?.client ?? null, serial: r.serial, at: r.at },
        ),
    });
  })
  .get("/products/:id/receipts", async (c) => c.json(await receiptsOf(zUuid.parse(c.req.param("id")))))
  .get("/suppliers", async (c) => c.json(await suppliers()))

  .get("/products/:id/movements", async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const rows = await db()
      .select({
        id: schema.storeMovements.id,
        delta: schema.storeMovements.delta,
        kind: schema.storeMovements.kind,
        note: schema.storeMovements.note,
        ticketId: schema.storeMovements.ticketId,
        ticketNumber: schema.storeMovements.ticketNumber,
        serials: schema.storeMovements.serials,
        supplier: schema.storeReceipts.supplier,
        reference: schema.storeReceipts.reference,
        unitCostCents: schema.storeReceipts.unitCostCents,
        createdAt: schema.storeMovements.createdAt,
        location: schema.storeLocations.name,
        user: schema.users.name,
      })
      .from(schema.storeMovements)
      .innerJoin(schema.storeLocations, eq(schema.storeLocations.id, schema.storeMovements.locationId))
      .leftJoin(schema.users, eq(schema.users.id, schema.storeMovements.userId))
      .leftJoin(schema.storeReceipts, eq(schema.storeReceipts.id, schema.storeMovements.receiptId))
      .where(eq(schema.storeMovements.productId, id))
      .orderBy(desc(schema.storeMovements.createdAt))
      .limit(200);
    return c.json(rows);
  })

  .post("/locations", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ name: z.string().trim().min(1).max(80) }));
    const [dup] = await db().select({ id: schema.storeLocations.id }).from(schema.storeLocations).where(eq(schema.storeLocations.name, p.name));
    if (dup) throw new HTTPException(409, { message: "location_taken" });
    const [row] = await db().insert(schema.storeLocations).values({ name: p.name }).returning();
    await audit(a.user.id, "store.location_created", row.id, { name: p.name });
    return c.json(row, 201);
  })
  .patch("/locations/:id", requirePermission("store.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, z.object({ name: z.string().trim().min(1).max(80).optional(), active: z.boolean().optional() }));
    if (p.name) {
      const [dup] = await db()
        .select({ id: schema.storeLocations.id })
        .from(schema.storeLocations)
        .where(and(eq(schema.storeLocations.name, p.name), ne(schema.storeLocations.id, id)));
      if (dup) throw new HTTPException(409, { message: "location_taken" });
    }
    const [row] = await db().update(schema.storeLocations).set(p).where(eq(schema.storeLocations.id, id)).returning();
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(a.user.id, "store.location_updated", id, p);
    return c.json(row);
  });
