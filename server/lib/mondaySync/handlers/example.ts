import type { MondayHandler } from "../types.ts";

/**
 * EXAMPLE, not registered. Shows the shape of a client's handler:
 * - which board(s) to read, who the client is,
 * - how a Monday item becomes a ticket (column ids come from that client's board),
 * - what a Monday change does to the ticket, and what a ticket change writes back.
 */
export const exampleHandler: MondayHandler = {
  match: (c) => c.name.toLowerCase().includes("exemple"),
  boards: ["1234567890"],
  everyMinutes: 5,
  toTicket(item) {
    const prio = item.columns["priority"]?.text?.toLowerCase() ?? "";
    return {
      title: item.name,
      description: [item.columns["text"]?.text, item.url].filter(Boolean).join("\n\n"),
      contactId: null,
      assigneeId: null,
      priority: /urgent|haute|high/.test(prio) ? "high" : "medium",
      dueDate: item.columns["date"]?.text || new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    };
  },
  toPatch(item) {
    return { title: item.name, ...(item.columns["date"]?.text ? { dueDate: item.columns["date"].text } : {}) };
  },
  toMonday(ticket) {
    return { columnValues: { status: { label: ticket.status } }, update: undefined };
  },
};
