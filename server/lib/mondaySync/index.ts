import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import type { AuthContext } from "../auth.ts";
import { effectiveRow, valuesOf } from "../clientIntegrations.ts";
import { ticketSource } from "../ticketSource.ts";
import { isAlert, lookup } from "../../routes/tickets.ts";
import { addUpdate, boardColumns, boardGroups, boardItems, changeColumns, columnLabels, createItem, itemUpdatedAt, listBoards, moveToGroup } from "./api.ts";
import { HANDLERS } from "./handlers/index.ts";
import type { MondayHandler } from "./types.ts";

/** Handlers can be replaced in tests */
let handlers: MondayHandler[] = HANDLERS;
export const setMondayHandlers = (h: MondayHandler[]) => {
  handlers = h;
};

const SYSTEM = {} as AuthContext;
const SOURCE = "monday";
const day = (iso: string) => (iso ? iso.slice(0, 10) : "");
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The ticket fields that count as "the ticket changed" */
const hashOf = (t: { title: string; status: string; priority: string; assignee: { id: string } | null; dueAt: string }) =>
  createHash("sha256")
    .update(JSON.stringify([t.title, t.status, t.priority, t.assignee?.id ?? null, day(t.dueAt)]))
    .digest("hex")
    .slice(0, 24);

export type PassCounts = { /** the first error message of the pass (shown under the counts) */ firstError?: string; /** portal tickets sent to Monday as new items */ pushed?: number; items: number; created: number; toTicket: number; toMonday: number; skipped: number; errors: number; /** boards found by the handler */ boards?: number };

async function clientOf(clientId: string) {
  const [c] = await db().select({ id: schema.clients.id, name: schema.clients.name, companyId: schema.clients.autotaskId }).from(schema.clients).where(eq(schema.clients.id, clientId));
  return c;
}

/** Every company under a client (children, grandchildren…) with the id the ticket source knows it by */
async function descendants(clientId: string): Promise<{ id: string; name: string; companyId: number | null }[]> {
  const all = await db().select({ id: schema.clients.id, name: schema.clients.name, companyId: schema.clients.autotaskId, parentId: schema.clients.parentId }).from(schema.clients);
  const out: typeof all = [];
  let level = [clientId];
  for (let i = 0; i < 4 && level.length; i++) {
    const next = all.filter((c) => c.parentId && level.includes(c.parentId));
    out.push(...next);
    level = next.map((c) => c.id);
  }
  return out;
}

const linkWhere = (clientId: string, boardId: string, itemId: string) => and(eq(schema.mondayLinks.clientId, clientId), eq(schema.mondayLinks.boardId, boardId), eq(schema.mondayLinks.itemId, itemId));

/** One pass for one client: new items become tickets, changes go both ways. */
export async function syncClient(clientId: string): Promise<PassCounts> {
  const client = await clientOf(clientId);
  if (!client) throw new Error("client_not_found");
  const handler = handlers.find((h) => h.match({ id: client.id, name: client.name }));
  if (!handler) throw new Error("no_handler");
  // the companies under this client (children and theirs), to route an item to the right one
  const kids = await descendants(clientId);
  if (client.companyId == null) throw new Error("client_no_company");
  // its own Monday, or the one its parent company shares with its children
  const { row } = await effectiveRow(clientId, "monday");
  const values = valuesOf(row);
  if (!row?.assigned || !row.enabled || !values.apiToken) throw new Error("not_connected");
  const token = values.apiToken;
  const src = await ticketSource({ all: true });
  const counts: PassCounts = { items: 0, created: 0, toTicket: 0, toMonday: 0, skipped: 0, errors: 0, pushed: 0 };
  const [settings] = await db().select({ syncFrom: schema.mondaySyncState.syncFrom, pushPortal: schema.mondaySyncState.pushPortal }).from(schema.mondaySyncState).where(eq(schema.mondaySyncState.clientId, clientId));
  const syncFrom = settings?.syncFrom ?? null;

  const ctx = { statuses: (await src.options()).statuses };
  const boardIds = [...handler.boards];
  if (handler.boardNames?.length) {
    const want = new Set(handler.boardNames.map(norm));
    for (const b of await listBoards(token)) if (want.has(norm(b.name)) && !boardIds.includes(b.id)) boardIds.push(b.id);
  }
  counts.boards = boardIds.length;
  let creates = 0;

  for (const boardId of boardIds) {
    const items = await boardItems(token, boardId, handler.maxItems);
    const labels = items.length && handler.boardNames ? await columnLabels(token, boardId).catch(() => ({}) as Record<string, string[]>) : {};
    for (const it of items) for (const [id, l] of Object.entries(labels)) if (it.columns[id]) it.columns[id]!.labels = l;
    const groups = items.length && handler.boardNames ? await boardGroups(token, boardId).catch(() => []) : [];
    for (const it of items) it.boardGroups = groups;
    const links = await db().select().from(schema.mondayLinks).where(and(eq(schema.mondayLinks.clientId, clientId), eq(schema.mondayLinks.boardId, boardId)));
    const byItem = new Map(links.map((l) => [l.itemId, l]));
    for (const item of items) {
      counts.items++;
      try {
        const link = byItem.get(item.id);
        if (!link) {
          if (creates >= (handler.maxCreates ?? 100)) continue; // the rest comes in the next pass
          // a start day was chosen: what Monday had before it stays on Monday
          if (syncFrom && item.createdAt && day(item.createdAt) < syncFrom) {
            counts.skipped++;
            continue;
          }
          const draft = handler.toTicket(item, ctx);
          if (!draft) {
            counts.skipped++;
            continue;
          }
          const hint = handler.companyHint?.(item);
          const target = hint ? kids.find((k) => k.companyId != null && norm(k.name).includes(norm(hint))) : undefined;
          const made = await src.createSystem({ ...draft, companyId: target?.companyId ?? client.companyId, source: SOURCE, queue: "" });
          creates++;
          // what the item already says (a closed request comes over closed)
          const first = await src.get(made.id);
          const patch0 = first ? (handler.toPatch?.(item, first, ctx) ?? null) : null;
          if (patch0 && Object.keys(patch0).length) await src.update(made.id, patch0, SYSTEM);
          const t = await src.get(made.id);
          await db().insert(schema.mondayLinks).values({ clientId, boardId, itemId: item.id, ticketId: made.id, itemUpdatedAt: item.updatedAt, ticketHash: t ? hashOf(t) : "", url: item.url });
          counts.created++;
          continue;
        }
        const t = await src.get(link.ticketId);
        if (!t) {
          counts.skipped++;
          continue;
        }
        const mondayChanged = item.updatedAt !== link.itemUpdatedAt;
        const ticketChanged = hashOf(t) !== link.ticketHash;
        if (!mondayChanged && !ticketChanged) continue;
        const portalWins = ticketChanged && (!mondayChanged || handler.prefer === "portal");
        if (portalWins) {
          const push = handler.toMonday?.(t, item, ctx) ?? null;
          if (push?.columnValues && Object.keys(push.columnValues).length) await changeColumns(token, boardId, item.id, push.columnValues);
          if (push?.moveToGroup) await moveToGroup(token, item.id, push.moveToGroup);
          if (push?.update) await addUpdate(token, item.id, push.update);
          const at = push ? await itemUpdatedAt(token, item.id) : item.updatedAt;
          await db().update(schema.mondayLinks).set({ itemUpdatedAt: at || item.updatedAt, ticketHash: hashOf(t), syncedAt: new Date() }).where(linkWhere(clientId, boardId, item.id));
          if (push) counts.toMonday++;
        } else {
          const patch = handler.toPatch?.(item, t, ctx) ?? null;
          if (patch && Object.keys(patch).length) await src.update(t.id, patch, SYSTEM);
          const fresh = patch ? await src.get(t.id) : t;
          await db().update(schema.mondayLinks).set({ itemUpdatedAt: item.updatedAt, ticketHash: fresh ? hashOf(fresh) : link.ticketHash, syncedAt: new Date(), url: item.url }).where(linkWhere(clientId, boardId, item.id));
          if (patch) counts.toTicket++;
        }
      } catch (e) {
        counts.errors++;
        counts.firstError ??= `item ${item.id} « ${item.name.slice(0, 40)} » : ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
        console.warn("[monday] item", item.id, e instanceof Error ? e.message : e);
      }
    }
  }
  // portal tickets made on / after the start day become items on the first board (once each)
  if (settings?.pushPortal && syncFrom && handler.toNewItem && boardIds[0]) {
    const boardId = boardIds[0];
    try {
      const [columns, groups] = await Promise.all([boardColumns(token, boardId), boardGroups(token, boardId).catch(() => [])]);
      const companyIds = new Set<number>([client.companyId, ...kids.map((k) => k.companyId).filter((x): x is number => x != null)]);
      const linked = new Set((await db().select({ id: schema.mondayLinks.ticketId }).from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, clientId))).map((l) => l.id));
      const L = lookup(await src.options());
      const alert = isAlert(L);
      const todo = (await src.list()).filter((t) => companyIds.has(t.company.id) && t.source !== SOURCE && !linked.has(t.id) && !alert(t) && day(t.createdAt) >= syncFrom && L.statusKind(t.status) !== "complete").sort((x, y) => x.createdAt.localeCompare(y.createdAt)).slice(0, 25);
      for (const t of todo) {
        try {
          const spec = handler.toNewItem(t, { boardId, columns, groups }, ctx);
          if (!spec) continue;
          const itemId = await createItem(token, boardId, t.title, spec.columnValues, spec.groupId);
          const at = await itemUpdatedAt(token, itemId);
          await db().insert(schema.mondayLinks).values({ clientId, boardId, itemId, ticketId: t.id, itemUpdatedAt: at, ticketHash: hashOf(t), url: null }).onConflictDoNothing();
          counts.pushed = (counts.pushed ?? 0) + 1;
        } catch (e) {
          counts.errors++;
          counts.firstError ??= `billet ${t.number} → Monday : ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
          console.warn("[monday] push ticket", t.id, e instanceof Error ? e.message : e);
        }
      }
    } catch (e) {
      counts.errors++;
      console.warn("[monday] push", e instanceof Error ? e.message : e);
    }
  }
  return counts;
}

/** Runs a pass and keeps its outcome (shown under Admin, Client integrations). */
export async function runClient(clientId: string, actorId: string | null = null): Promise<{ ok: boolean; counts?: PassCounts; error?: string }> {
  let out: { ok: boolean; counts?: PassCounts; error?: string };
  try {
    out = { ok: true, counts: await syncClient(clientId) };
  } catch (e) {
    out = { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
  }
  const { firstError, ...numbers } = out.counts ?? ({} as PassCounts);
  const set = { lastRunAt: new Date(), lastOk: out.ok, lastError: out.error ?? (numbers.errors ? (firstError ?? null) : null), counts: numbers as Record<string, number> };
  await db().insert(schema.mondaySyncState).values({ clientId, ...set }).onConflictDoUpdate({ target: schema.mondaySyncState.clientId, set });
  if (actorId) await audit(actorId, "client_integration.monday_sync", clientId, { ok: out.ok, ...(out.counts ?? {}), error: out.error });
  return out;
}

export async function syncStatus(clientId: string) {
  const [s] = await db().select().from(schema.mondaySyncState).where(eq(schema.mondaySyncState.clientId, clientId));
  const client = await clientOf(clientId);
  const hasHandler = Boolean(client && handlers.some((h) => h.match({ id: client.id, name: client.name })));
  const links = await db().select({ id: schema.mondayLinks.ticketId }).from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, clientId));
  const [cfg] = await db().select({ syncFrom: schema.mondaySyncState.syncFrom, pushPortal: schema.mondaySyncState.pushPortal }).from(schema.mondaySyncState).where(eq(schema.mondaySyncState.clientId, clientId));
  return { hasHandler, syncFrom: cfg?.syncFrom ?? null, pushPortal: cfg?.pushPortal ?? false, linked: links.length, lastRunAt: s?.lastRunAt ?? null, lastOk: s?.lastOk ?? null, lastError: s?.lastError ?? null, counts: s?.counts ?? {} };
}

let ticking = false;
/** Every minute: each client that has a handler, a connected and enabled Monday and whose delay passed. */
export async function mondayTick(): Promise<void> {
  if (ticking || handlers.length === 0) return;
  ticking = true;
  try {
    // every client that has a handler, with its own Monday or the one its parent shares
    const all = await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients);
    for (const client of all) {
      const clientId = client.id;
      const h = handlers.find((x) => x.match({ id: client.id, name: client.name }));
      if (!h) continue;
      const { row } = await effectiveRow(clientId, "monday");
      if (!row?.assigned || !row.enabled) continue;
      const [s] = await db().select().from(schema.mondaySyncState).where(eq(schema.mondaySyncState.clientId, clientId));
      if (s?.lastRunAt && Date.now() - s.lastRunAt.getTime() < (h.everyMinutes ?? 5) * 60_000) continue;
      await runClient(clientId);
    }
  } finally {
    ticking = false;
  }
}

/** After a change in the portal: run the pass of the company that has the handler (this client or its nearest parent), without waiting for the tick. One at a time; never fails the caller. */
export async function syncSoon(clientId: string): Promise<void> {
  try {
    const all = await db().select({ id: schema.clients.id, name: schema.clients.name, parentId: schema.clients.parentId }).from(schema.clients);
    const byId = new Map(all.map((c) => [c.id, c]));
    let cur = byId.get(clientId);
    for (let i = 0; i < 5 && cur; i++) {
      const c = cur;
      if (handlers.some((h) => h.match({ id: c.id, name: c.name }))) {
        const [s] = await db().select({ pushPortal: schema.mondaySyncState.pushPortal }).from(schema.mondaySyncState).where(eq(schema.mondaySyncState.clientId, c.id));
        if (s?.pushPortal && !running.has(c.id)) {
          running.add(c.id);
          try {
            await runClient(c.id);
          } finally {
            running.delete(c.id);
          }
        }
        return;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  } catch {
    /* the tick will do it */
  }
}
const running = new Set<string>();

/** The start day and the sending of portal tickets (kept with the sync's state) */
export async function setSyncSettings(clientId: string, p: { syncFrom: string | null; pushPortal: boolean }): Promise<void> {
  await db().insert(schema.mondaySyncState).values({ clientId, syncFrom: p.syncFrom, pushPortal: p.pushPortal }).onConflictDoUpdate({ target: schema.mondaySyncState.clientId, set: { syncFrom: p.syncFrom, pushPortal: p.pushPortal } });
}
