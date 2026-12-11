import { z } from "zod";
import type { Tool } from "./mcpTools.ts";

/**
 * MCP tools of Gestion › Commandes. They only call the /api/orders routes (rights, validation and audit stay the routes' own).
 * Not in TOOLS yet: the caller wires `ORDER_TOOLS` in.
 */
const PRE = "The user speaks French; answer them in French. ";
const id = z.string().min(8).max(60);

export const ORDER_TOOLS: Tool[] = [
  {
    name: "search_orders",
    title: "Search equipment orders",
    description: PRE + "Equipment orders for clients' tickets (C-1001…). Search by order number, vendor reference, tracking, client, product or SKU; status open (to receive, default) / draft / received / canceled / all. Each order says its client, ticket, technician and what remains to be received.",
    right: "orders.view",
    write: false,
    schema: z.object({ q: z.string().max(100).optional(), status: z.enum(["open", "draft", "received", "canceled", "all"]).default("open") }),
    async run(a, call) {
      const r: any = await call("GET", "/api/orders", { query: { q: a.q, status: a.status } });
      return { counts: r.counts, orders: (r.orders ?? []).slice(0, 50) };
    },
  },
  {
    name: "get_order",
    title: "Get an equipment order",
    description: PRE + "One equipment order with its lines (ordered, received, remaining), the units received (serials, handed over or not) and where each line's ticket charge stands in billing.",
    right: "orders.view",
    write: false,
    schema: z.object({ id }),
    async run(a, call) {
      return call("GET", `/api/orders/${encodeURIComponent(a.id)}`);
    },
  },
  {
    name: "receive_order_line",
    title: "Receive units of an order line",
    description:
      PRE +
      "Records the reception of units of one order line (partial allowed, never above what remains). The units come into the inventory right away (location Réservé clients) tied to the ticket, and the order status follows. A serialized product needs one serial per unit. Sends no email.",
    right: "orders.edit",
    write: true,
    schema: z.object({ orderId: id, lineId: id, quantity: z.number().int().min(1).max(10_000), serials: z.array(z.string().max(120)).max(1000).default([]) }),
    async run(a, call) {
      return call("POST", `/api/orders/${encodeURIComponent(a.orderId)}/lines/${encodeURIComponent(a.lineId)}/receive`, { body: { quantity: a.quantity, serials: a.serials } });
    },
  },
];
