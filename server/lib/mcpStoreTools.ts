import { z } from "zod";
import { config } from "../config.ts";
import { McpToolError, type Call, type Tool } from "./mcpTools.ts";

/**
 * MCP tools of the Inventory (get / update a product, adjust stock). They only call the /api/store routes, so rights,
 * validation and audit stay the routes' own. Claude cannot upload the user's photo itself: it gives `photoUploadUrl`.
 */
const PRE = "The user speaks French; answer them in French. ";
const PHOTO_NOTE = " Claude cannot upload the user's photo itself: give the user the `photoUploadUrl` link to tap on their phone (it opens the product and the camera).";

/** The link that opens a product in the inventory and offers the camera. */
export const photoUploadUrl = (productId: string) => `${config.publicUrl}/store?product=${productId}&photo=1`;

const fold = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

type Loaded = { products: any[]; locations: any[] };
async function loadStore(call: Call): Promise<Loaded> {
  const r = await call("GET", "/api/store");
  return { products: r.products ?? [], locations: r.locations ?? [] };
}
/** A product from an id, a number (1042, #1042, P1042) or an exact SKU */
function findProduct(all: Loaded, ref: string) {
  const r = ref.trim();
  const n = /^[#pP]?\s*(\d{1,9})$/.exec(r);
  const hit =
    all.products.find((p) => p.id === r) ?? (n ? all.products.find((p) => p.number === Number(n[1])) : undefined) ?? all.products.find((p) => p.sku && fold(p.sku) === fold(r));
  if (!hit) throw new McpToolError("product_not_found", `Produit introuvable : ${ref}`, 404);
  return hit;
}
const productOut = (p: any) => ({
  id: p.id,
  number: p.number,
  scanCode: `P${p.number}`,
  sku: p.sku,
  name: p.name,
  description: p.description,
  manufacturer: p.manufacturer,
  category: p.category,
  price: p.priceCents / 100,
  cost: p.costCents / 100,
  active: p.active,
  serialized: p.serialized,
  total: p.total,
  stock: (p.stock ?? []).map((s: any) => ({ location: s.location, locationId: s.locationId, quantity: s.quantity })),
  photoCount: p.photoCount ?? 0,
  photoUploadUrl: photoUploadUrl(p.id),
});

export const STORE_TOOLS: Tool[] = [
  {
    name: "get_product",
    title: "Get an inventory product",
    description: PRE + "One inventory product by id, short number (1042, #1042, P1042) or exact SKU: details, stock per location, number, photo count." + PHOTO_NOTE,
    right: "store.view",
    write: false,
    schema: z.object({ product: z.string().trim().min(1).max(80).describe("Id, number (1042 / #1042 / P1042) or SKU") }),
    async run({ product }, call) {
      return productOut(findProduct(await loadStore(call), product));
    },
  },
  {
    name: "update_product",
    title: "Change an inventory product",
    description: PRE + "Change a product's name, description, SKU, category, price, cost (dollars) or active flag. Only the fields given change. Stock is not touched (use adjust_stock)." + PHOTO_NOTE,
    right: "store.manage",
    write: true,
    schema: z.object({
      product: z.string().trim().min(1).max(80).describe("Id, number (1042 / #1042 / P1042) or SKU"),
      name: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().max(4000).optional(),
      sku: z.string().trim().max(60).nullable().optional().describe("null clears the SKU"),
      category: z.string().trim().max(120).nullable().optional(),
      price: z.number().min(0).max(1_000_000).optional().describe("Selling price per unit, in dollars"),
      cost: z.number().min(0).max(1_000_000).optional().describe("Cost per unit, in dollars"),
      active: z.boolean().optional(),
    }),
    async run(a, call) {
      const p = findProduct(await loadStore(call), a.product);
      const body: Record<string, unknown> = {};
      for (const k of ["name", "description", "sku", "category", "active"] as const) if (a[k] !== undefined) body[k] = a[k];
      if (a.price !== undefined) body.priceCents = Math.round(a.price * 100);
      if (a.cost !== undefined) body.costCents = Math.round(a.cost * 100);
      if (!Object.keys(body).length) throw new McpToolError("nothing_to_change", "Aucun champ à changer.", 400);
      await call("PATCH", `/api/store/products/${p.id}`, { body });
      return { updated: true, product: productOut(findProduct(await loadStore(call), p.id)) };
    },
  },
  {
    name: "adjust_stock",
    title: "Adjust the stock of a product",
    description:
      PRE +
      "Change the stock of a product at a location: give `delta` (add or remove units, e.g. -2) OR `count` (the counted quantity). Location by name or id. Serialized products are counted by serial number in the Inventory page, not here.",
    right: "store.manage",
    write: true,
    schema: z.object({
      product: z.string().trim().min(1).max(80).describe("Id, number (1042 / #1042 / P1042) or SKU"),
      location: z.string().trim().min(1).max(80).describe("Location name or id"),
      delta: z.number().int().min(-1_000_000).max(1_000_000).optional().describe("Units to add (negative to remove)"),
      count: z.number().int().min(0).max(1_000_000).optional().describe("The counted quantity (sets it)"),
      note: z.string().trim().max(500).optional(),
    }),
    async run(a, call) {
      if ((a.delta === undefined) === (a.count === undefined)) throw new McpToolError("bad_arguments", "Donner delta OU count (un seul des deux).", 400);
      const all = await loadStore(call);
      const p = findProduct(all, a.product);
      const loc = all.locations.find((l) => l.id === a.location) ?? all.locations.find((l) => fold(l.name) === fold(a.location));
      if (!loc) throw new McpToolError("location_not_found", `Emplacement introuvable : ${a.location}`, 404);
      const current = (p.stock ?? []).find((s: any) => s.locationId === loc.id)?.quantity ?? 0;
      const quantity = a.count !== undefined ? a.count : current + (a.delta as number);
      if (quantity < 0) throw new McpToolError("insufficient_stock", `Il n'y a que ${current} unité(s) à cet emplacement.`, 409);
      await call("POST", `/api/store/products/${p.id}/adjust`, { body: { locationId: loc.id, quantity, note: a.note ?? "Ajusté par Claude" } });
      return { adjusted: true, product: p.name, number: p.number, location: loc.name, before: current, after: quantity };
    },
  },
];
