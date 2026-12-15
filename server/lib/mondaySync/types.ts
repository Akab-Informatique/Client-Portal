import type { Choice, NewTicket, NTicket, PriorityKind, StatusKind, TicketPatch } from "../ticketSource.ts";

/** What the portal tells a handler about itself (its ticket statuses) */
export type SyncCtx = { statuses: Choice<StatusKind>[]; /** the portal's priorities: a value may be « 1 », its kind says critical / high / medium / low */ priorities?: Choice<PriorityKind>[] };

/** A Monday item as the handlers see it: its columns by id, each with the title, type and the text Monday shows. */
export type MondayItem = {
  id: string;
  boardId: string;
  name: string;
  /** When the item was made on Monday (ISO), "" when unknown */
  createdAt?: string;
  /** The email of the Monday user who made the item (null when Monday does not say) */
  creatorEmail?: string | null;
  updatedAt: string;
  url: string | null;
  /** The group (section) of the board the item is in */
  group?: { id: string; title: string } | null;
  /** Every group of the board (to move an item) */
  boardGroups?: { id: string; title: string }[];
  columns: Record<string, { title: string; type: string; text: string | null; value: unknown; /** a status / dropdown column: the labels the board offers */ labels?: string[] }>;
};

/** What goes back to Monday when a ticket changed: new column values and/or an update (comment) on the item. */
export type MondayPush = { columnValues?: Record<string, unknown>; update?: string; /** move the item to this group (id) */ moveToGroup?: string };

/** The board a new item goes on: its columns and groups */
export type MondayBoardInfo = { boardId: string; columns: { id: string; title: string; type: string; labels: string[] }[]; groups: { id: string; title: string }[] };
/** A portal ticket as a new Monday item */
export type MondayNewItem = { columnValues: Record<string, unknown>; groupId?: string };

/**
 * What the sync does for ONE client. Written in code by AKAB (server/lib/mondaySync/handlers),
 * because every client uses Monday differently. The client only gives its connection (API token).
 */
/** One line of the « what is synced where » page: a key (its texts are in i18n), who is the master and what is not carried */
export type SyncMapRow = { key: string; /** both = kept in step; onCreate = copied once when the ticket / item is made; none = never leaves its side */ direction: "both" | "onCreate" | "none" };

export interface MondayHandler {
  /** Public notes of the ticket and the Monday updates travel both ways (internal notes never leave the portal) */
  syncNotes?: boolean;
  /** Is this item still open? Items made before the start day come over anyway when they are open (only the closed history stays on Monday) */
  isOpen?(item: MondayItem): boolean;
  /** What the page « what is synced where » lists for this client */
  syncMap?: SyncMapRow[];
  /** Which CRM client this is for (its name, normalised, or its id) */
  match(client: { id: string; name: string }): boolean;
  /** Board ids to read */
  boards: string[];
  /** Boards read by their name (accents and case ignored), when the id is not known */
  boardNames?: string[];
  /** The company (a child of the matched client, by name) an item belongs to; none = the matched client itself */
  companyHint?(item: MondayItem): string | null;
  /** The email of the person who asked (to find the company by its domain when the item names none) */
  requesterEmail?(item: MondayItem): string | null;
  /** Email domain → the company it belongs to (tested on the names of the matched client and its children, accents and case ignored) */
  domainCompanies?: Record<string, RegExp>;
  /** Items read per board (500 by default) and tickets made per pass (100 by default: a big history comes over in several passes) */
  maxItems?: number;
  maxCreates?: number;
  /** Minutes between two passes (5 by default) */
  everyMinutes?: number;
  /** Who wins when both sides changed since the last pass (Monday by default) */
  prefer?: "monday" | "portal";
  /** A new Monday item → the ticket to make (null = ignore this item). companyId, source and queue are set by the runner. */
  toTicket(item: MondayItem, ctx: SyncCtx): Omit<NewTicket, "companyId" | "source" | "queue"> | null;
  /** Monday changed → the changes to apply on the linked ticket (null = nothing) */
  toPatch?(item: MondayItem, ticket: NTicket, ctx: SyncCtx): TicketPatch | null;
  /** A portal ticket with no Monday item yet → the item to make (null = leave it out). Called only when the client's sync has a start day and sending is on. */
  toNewItem?(ticket: NTicket, board: MondayBoardInfo, ctx: SyncCtx): MondayNewItem | null;
  /** The ticket changed → what to write in Monday (null = nothing) */
  toMonday?(ticket: NTicket, item: MondayItem, ctx: SyncCtx): MondayPush | null;
}
