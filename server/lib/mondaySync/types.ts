import type { NewTicket, NTicket, TicketPatch } from "../ticketSource.ts";

/** A Monday item as the handlers see it: its columns by id, each with the title, type and the text Monday shows. */
export type MondayItem = {
  id: string;
  boardId: string;
  name: string;
  updatedAt: string;
  url: string | null;
  columns: Record<string, { title: string; type: string; text: string | null; value: unknown }>;
};

/** What goes back to Monday when a ticket changed: new column values and/or an update (comment) on the item. */
export type MondayPush = { columnValues?: Record<string, unknown>; update?: string };

/**
 * What the sync does for ONE client. Written in code by AKAB (server/lib/mondaySync/handlers),
 * because every client uses Monday differently. The client only gives its connection (API token).
 */
export interface MondayHandler {
  /** Which CRM client this is for (its name, normalised, or its id) */
  match(client: { id: string; name: string }): boolean;
  /** Board ids to read */
  boards: string[];
  /** Minutes between two passes (5 by default) */
  everyMinutes?: number;
  /** Who wins when both sides changed since the last pass (Monday by default) */
  prefer?: "monday" | "portal";
  /** A new Monday item → the ticket to make (null = ignore this item). companyId, source and queue are set by the runner. */
  toTicket(item: MondayItem): Omit<NewTicket, "companyId" | "source" | "queue"> | null;
  /** Monday changed → the changes to apply on the linked ticket (null = nothing) */
  toPatch?(item: MondayItem, ticket: NTicket): TicketPatch | null;
  /** The ticket changed → what to write in Monday (null = nothing) */
  toMonday?(ticket: NTicket, item: MondayItem): MondayPush | null;
}
