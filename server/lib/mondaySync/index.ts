import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import type { AuthContext } from "../auth.ts";
import { effectiveRow, valuesOf } from "../clientIntegrations.ts";
import { ticketSource } from "../ticketSource.ts";
import { isAlert, lookup } from "../../routes/tickets.ts";
import { isSmsNote } from "../ticketSource.ts";
import { addUpdate, boardColumns, itemUpdates, boardGroups, boardItems, changeColumns, columnLabels, createItem, itemUpdatedAt, listBoards, moveToGroup } from "./api.ts";
import { HANDLERS } from "./handlers/index.ts";
import type { MondayHandler, MondayItem } from "./types.ts";
import { moveTicketClient } from "../ticketClient.ts";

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

export type PassCounts = { /** tickets given the requester as contact */ contactSet?: number; /** linked tickets moved from the parent to the company their item belongs to */ companyFixed?: number; /** closed items older than the start day, left on Monday */ beforeStart?: number; notesToMonday?: number; notesToPortal?: number; /** the first error message of the pass (shown under the counts) */ firstError?: string; /** portal tickets sent to Monday as new items */ pushed?: number; items: number; created: number; toTicket: number; toMonday: number; skipped: number; errors: number; /** boards found by the handler */ boards?: number };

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

const PORTAL_TAG = "(portail AKAB)";
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Notes ↔ Monday updates for the linked tickets that need it (first time: the notes already there are only marked as seen;
 * then a ticket changed in the portal or an item changed on Monday). Only PUBLIC notes leave the portal, never internal notes,
 * time entries or system notes; a Monday update becomes a public note signed « Name (Monday) ». Each travels once.
 */
async function syncNotes(token: string, clientId: string, src: Awaited<ReturnType<typeof ticketSource>>, changedItems: Set<string>, counts: PassCounts): Promise<void> {
  const links = await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, clientId));
  if (!links.length) return;
  const recent = new Map((await src.list()).map((t) => [t.id, t.updatedAt]));
  let baselines = 0;
  for (const link of links) {
    const ticketMoved = (recent.get(link.ticketId) ?? "") > (link.notesSyncedAt ? link.notesSyncedAt.toISOString() : "");
    const need = !link.notesBaselined || changedItems.has(link.itemId) || ticketMoved;
    if (!need) continue;
    if (!link.notesBaselined && baselines++ >= 30) continue; // the rest on the next passes
    try {
      const t = await src.get(link.ticketId);
      if (!t) continue;
      const done = new Set((await db().select({ ref: schema.mondaySyncedNotes.ref }).from(schema.mondaySyncedNotes).where(and(eq(schema.mondaySyncedNotes.clientId, clientId), eq(schema.mondaySyncedNotes.itemId, link.itemId)))).map((x) => x.ref));
      const mark = (ref: string, direction: "toMonday" | "toPortal" | "seen") => db().insert(schema.mondaySyncedNotes).values({ clientId, itemId: link.itemId, ref, direction }).onConflictDoNothing();
      const updates = await itemUpdates(token, link.itemId);
      let wrote = false;
      const publicNotes = t.notes.filter((n) => !n.internal && !n.system && n.kind !== "time" && n.text.trim() && !isSmsNote(n.text));
      if (!link.notesBaselined) {
        for (const n of publicNotes) await mark(`note:${n.id}`, "seen");
        for (const u of updates) await mark(`update:${u.id}`, "seen");
      } else {
        // portal → Monday
        for (const n of publicNotes) {
          if (done.has(`note:${n.id}`)) continue;
          const id = await addUpdate(token, link.itemId, clip(`${n.author} ${PORTAL_TAG} : ${n.text.trim()}`, 3900));
          wrote = true;
          await mark(`note:${n.id}`, "toMonday");
          if (id) await mark(`update:${id}`, "toMonday");
          counts.notesToMonday = (counts.notesToMonday ?? 0) + 1;
        }
        // Monday → portal (what we wrote ourselves is already marked and never comes back)
        const nowDone = new Set((await db().select({ ref: schema.mondaySyncedNotes.ref }).from(schema.mondaySyncedNotes).where(and(eq(schema.mondaySyncedNotes.clientId, clientId), eq(schema.mondaySyncedNotes.itemId, link.itemId)))).map((x) => x.ref));
        for (const u of updates) {
          if (nowDone.has(`update:${u.id}`) || !u.text) continue;
          const [row] = await db().insert(schema.ticketNotes).values({ ticketId: link.ticketId, author: `${u.author} (Monday)`, text: clip(u.text, 8000), internal: false }).returning({ id: schema.ticketNotes.id });
          await db().update(schema.tickets).set({ updatedAt: new Date() }).where(eq(schema.tickets.id, link.ticketId));
          await mark(`update:${u.id}`, "toPortal");
          if (row) await mark(`note:n-${row.id}`, "toPortal");
          counts.notesToPortal = (counts.notesToPortal ?? 0) + 1;
        }
      }
      // our own update moved the item's clock: remember it, so it is not taken for a change on Monday
      const at = wrote ? await itemUpdatedAt(token, link.itemId).catch(() => "") : "";
      await db().update(schema.mondayLinks).set({ notesBaselined: true, notesSyncedAt: new Date(), ...(at ? { itemUpdatedAt: at } : {}) }).where(and(eq(schema.mondayLinks.clientId, clientId), eq(schema.mondayLinks.itemId, link.itemId)));
    } catch (e) {
      counts.errors++;
      counts.firstError ??= `notes ${link.itemId} : ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
    }
  }
}

/**
 * Which company an item goes to: the company the item names (its company column), else the company of the requester's
 * email domain (the handler's own table, then the companies whose contacts use that domain), else the matched client.
 * Only the matched client and its children are ever picked.
 */
async function companyChooser(handler: MondayHandler, client: { id: string; name: string; companyId: number }, kids: { id: string; name: string; companyId: number | null }[]) {
  const all = [{ id: client.id, name: client.name, companyId: client.companyId as number | null }, ...kids].filter((c): c is { id: string; name: string; companyId: number } => c.companyId != null);
  const byName = (re: RegExp) => all.find((c) => re.test(norm(c.name)) || re.test(norm(c.name).replace(/ /g, "")));
  // email domain → company, from the contacts of these companies (only a domain used by ONE of them counts)
  const contacts = await db().select({ clientId: schema.clientContacts.clientId, email: schema.clientContacts.email }).from(schema.clientContacts).where(inArray(schema.clientContacts.clientId, all.map((c) => c.id)));
  const owners = new Map<string, Set<number>>();
  for (const r of contacts) {
    const dom = domainOf(r.email);
    const co = all.find((c) => c.id === r.clientId);
    if (!dom || !co) continue;
    if (!owners.has(dom)) owners.set(dom, new Set());
    owners.get(dom)!.add(co.companyId);
  }
  return (item: MondayItem): number => {
    const hint = handler.companyHint?.(item);
    if (hint) {
      const h = norm(hint);
      const k = h ? all.find((c) => norm(c.name).includes(h) || h.includes(norm(c.name))) : undefined;
      if (k) return k.companyId;
      // a short form of the name (« Loca6 » for « Locas6 »): the same patterns as the domains
      for (const re of Object.values(handler.domainCompanies ?? {})) {
        const named = re.test(h.replace(/ /g, "")) ? byName(re) : undefined;
        if (named) return named.companyId;
      }
    }
    const dom = domainOf(handler.requesterEmail?.(item) ?? item.creatorEmail ?? null);
    if (dom) {
      const re = handler.domainCompanies?.[dom];
      const named = re ? byName(re) : undefined;
      if (named) return named.companyId;
      const o = owners.get(dom);
      if (o?.size === 1) return [...o][0]!;
    }
    return client.companyId;
  };
}

const domainOf = (email: string | null | undefined) => {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})\s*$/i.exec((email ?? "").trim());
  return m ? m[1]!.toLowerCase() : null;
};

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

  const opts = await src.options();
  const ctx = { statuses: opts.statuses, priorities: opts.priorities };
  // a handler speaks of priorities by kind (critical, high, medium, low); the portal may keep other values (« 1 », « 2 »…)
  const priorityValue = (p: string) =>
    (opts.priorities.find((x) => x.value === p) ?? opts.priorities.find((x) => x.kind === p) ?? opts.priorities.find((x) => x.kind === "medium") ?? opts.priorities[0])?.value ?? p;
  const boardIds = [...handler.boards];
  if (handler.boardNames?.length) {
    const want = new Set(handler.boardNames.map(norm));
    for (const b of await listBoards(token)) if (want.has(norm(b.name)) && !boardIds.includes(b.id)) boardIds.push(b.id);
  }
  counts.boards = boardIds.length;
  let creates = 0;
  const companyFor = await companyChooser(handler, client as { id: string; name: string; companyId: number }, kids);
  // the person who asked, as the ticket's contact: the contact of that company with the requester's email (none = left empty)
  const contactsOf = new Map<number, Promise<{ id: string; email: string | null }[]>>();
  const contactFor = async (item: MondayItem, companyId: number): Promise<string | null> => {
    const email = (handler.requesterEmail?.(item) ?? item.creatorEmail ?? "").trim().toLowerCase();
    if (!email) return null;
    if (!contactsOf.has(companyId)) contactsOf.set(companyId, src.contacts(companyId).catch(() => []));
    return (await contactsOf.get(companyId)!).find((c) => (c.email ?? "").trim().toLowerCase() === email)?.id ?? null;
  };
  const changedItems = new Set<string>();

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
          // (an item still open comes over anyway: the day only keeps the closed history on Monday)
          if (syncFrom && item.createdAt && day(item.createdAt) < syncFrom && !(handler.isOpen?.(item) ?? false)) {
            counts.beforeStart = (counts.beforeStart ?? 0) + 1;
            continue;
          }
          const draft = handler.toTicket(item, ctx);
          if (!draft) {
            counts.skipped++;
            continue;
          }
          const companyId = companyFor(item);
          const target = companyId !== client.companyId ? { companyId } : undefined;
          let made: { id: number; number: string };
          try {
            const co = target?.companyId ?? client.companyId;
            made = await src.createSystem({ ...draft, contactId: draft.contactId ?? (await contactFor(item, co)), priority: priorityValue(draft.priority), companyId: co, source: SOURCE, queue: "" });
          } catch (e) {
            // a child company the ticket system does not know (inactive…): the parent keeps the ticket
            if (target && e instanceof Error && /invalid_company/.test(e.message)) made = await src.createSystem({ ...draft, contactId: draft.contactId ?? (await contactFor(item, client.companyId)), priority: priorityValue(draft.priority), companyId: client.companyId, source: SOURCE, queue: "" });
            else throw e;
          }
          creates++;
          // what the item already says (a closed request comes over closed)
          const first = await src.get(made.id);
          const patch0 = first ? (handler.toPatch?.(item, first, ctx) ?? null) : null;
          if (patch0?.priority) patch0.priority = priorityValue(patch0.priority);
          if (patch0 && Object.keys(patch0).length) await src.update(made.id, patch0, SYSTEM);
          const t = await src.get(made.id);
          await db().insert(schema.mondayLinks).values({ clientId, boardId, itemId: item.id, ticketId: made.id, itemUpdatedAt: item.updatedAt, ticketHash: t ? hashOf(t) : "", url: item.url });
          counts.created++;
          continue;
        }
        let t = await src.get(link.ticketId);
        if (!t) {
          counts.skipped++;
          continue;
        }
        // a ticket left on the parent while the item belongs to a child (made before the item named it, or before the
        // domain rule): it goes to the right company once. A ticket someone put on a child is never touched.
        const want = companyFor(item);
        if (t.company.id === client.companyId && want !== client.companyId) {
          try {
            await src.update(t.id, { companyId: want }, SYSTEM);
            await moveTicketClient(t.id, want);
            await audit(null, "monday.ticket_company_fixed", String(t.id), { number: t.number, from: client.companyId, to: want });
            counts.companyFixed = (counts.companyFixed ?? 0) + 1;
            t = (await src.get(t.id)) ?? t;
            await db().update(schema.mondayLinks).set({ ticketHash: hashOf(t) }).where(linkWhere(clientId, boardId, item.id));
            link.ticketHash = hashOf(t);
          } catch (e) {
            console.warn("[monday] company of ticket", t.id, e instanceof Error ? e.message : e);
          }
        }
        // a ticket with no contact gets the person who asked, once found among its company's contacts
        if (!t.contactId) {
          const who = await contactFor(item, t.company.id);
          if (who) {
            try {
              await src.update(t.id, { contactId: who }, SYSTEM);
              t = (await src.get(t.id)) ?? t;
              counts.contactSet = (counts.contactSet ?? 0) + 1;
            } catch (e) {
              console.warn("[monday] contact of ticket", t.id, e instanceof Error ? e.message : e);
            }
          }
        }
        const mondayChanged = item.updatedAt !== link.itemUpdatedAt;
        const ticketChanged = hashOf(t) !== link.ticketHash;
        if (mondayChanged) changedItems.add(item.id);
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
          if (patch?.priority) patch.priority = priorityValue(patch.priority);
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
  if (handler.syncNotes) await syncNotes(token, clientId, src, changedItems, counts);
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

/** What the page « what is synced where » shows: the client's lines, whether sending to Monday is on, and how many notes travelled */
export async function syncMapOf(clientId: string) {
  const client = await clientOf(clientId);
  const handler = client ? handlers.find((h) => h.match({ id: client.id, name: client.name })) : undefined;
  const status = await syncStatus(clientId);
  const notes = (await db().select({ direction: schema.mondaySyncedNotes.direction, ref: schema.mondaySyncedNotes.ref }).from(schema.mondaySyncedNotes).where(eq(schema.mondaySyncedNotes.clientId, clientId))).filter((n) => n.ref.startsWith("note:"));
  return {
    hasHandler: Boolean(handler),
    rows: handler?.syncMap ?? [],
    syncNotes: Boolean(handler?.syncNotes),
    syncFrom: status.syncFrom,
    pushPortal: status.pushPortal,
    linked: status.linked,
    lastRunAt: status.lastRunAt,
    notes: { toMonday: notes.filter((n) => n.direction === "toMonday").length, toPortal: notes.filter((n) => n.direction === "toPortal").length },
  };
}
