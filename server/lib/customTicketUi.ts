import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";

/**
 * The custom ticket interface (client portal): a company shows the ticket grid instead of the usual Billets page
 * when its own flag says "on", else the nearest flag up its parents ("off" stops it, like self-managed).
 */
type Row = { id: string; parentId: string | null; customTicketUi: "on" | "off" | null; name: string; autotaskId: number | null; active: boolean };

async function rows(): Promise<Row[]> {
  return db().select({ id: schema.clients.id, parentId: schema.clients.parentId, customTicketUi: schema.clients.customTicketUi, name: schema.clients.name, autotaskId: schema.clients.autotaskId, active: schema.clients.active }).from(schema.clients);
}

export function effectiveCustomUi(row: Row, byId: Map<string, Row>): boolean {
  const seen = new Set<string>();
  let cur: Row | undefined = row;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.customTicketUi) return cur.customTicketUi === "on";
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return false;
}

export async function customUiOn(clientId: string): Promise<boolean> {
  const all = await rows();
  const byId = new Map(all.map((r) => [r.id, r]));
  const row = byId.get(clientId);
  return row ? effectiveCustomUi(row, byId) : false;
}

/** Companies whose custom view is already set up in code (matched by name, accents and case ignored). Any other company switched on still needs its view to be set up. */
const SET_UP = [/icodev/];
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The flag of one client, where it comes from, and its children (for the CRM switch) */
export async function customUiView(clientId: string) {
  const all = await rows();
  const byId = new Map(all.map((r) => [r.id, r]));
  const row = byId.get(clientId);
  if (!row) return null;
  let inheritedFrom: { id: string; name: string } | null = null;
  if (row.customTicketUi == null) {
    const seen = new Set<string>([row.id]);
    let cur = row.parentId ? byId.get(row.parentId) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.customTicketUi) {
        inheritedFrom = { id: cur.id, name: cur.name };
        break;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  const effective = effectiveCustomUi(row, byId);
  // the company that carries the flag (itself, or the parent it comes from) is the one the view is set up for
  const owner = row.customTicketUi ? row.name : (inheritedFrom?.name ?? row.name);
  return {
    own: row.customTicketUi ?? null,
    effective,
    inheritedFrom,
    /** The view is switched on but nothing was set up for this company yet: AKAB has to be told what it should do */
    needsSetup: effective && !SET_UP.some((re) => re.test(plain(owner)) || re.test(plain(row.name))),
    /** A child of a company that has it cannot opt out */
    canOptOut: !(row.parentId && byId.get(row.parentId) && effectiveCustomUi(byId.get(row.parentId)!, byId)),
    children: all.filter((r) => r.parentId === clientId).map((r) => ({ id: r.id, name: r.name, own: r.customTicketUi ?? null, effective: effectiveCustomUi(r, byId) })),
  };
}

/** Every active company under a client (children, grandchildren…), with the ticket-side company id */
export async function descendantsOf(clientId: string): Promise<{ id: string; name: string; companyId: number }[]> {
  const all = await rows();
  const out: Row[] = [];
  let level = [clientId];
  for (let i = 0; i < 4 && level.length; i++) {
    const next = all.filter((c) => c.parentId && level.includes(c.parentId) && c.active);
    out.push(...next);
    level = next.map((c) => c.id);
  }
  return out.filter((c) => c.autotaskId != null).map((c) => ({ id: c.id, name: c.name, companyId: c.autotaskId as number }));
}

export async function setCustomUi(clientId: string, value: "on" | "off" | null) {
  await db().update(schema.clients).set({ customTicketUi: value, updatedAt: new Date() }).where(eq(schema.clients.id, clientId));
}

/** A company under one that has the custom interface cannot switch it off for itself */
export async function childOfCustomUi(clientId: string): Promise<boolean> {
  const all = await rows();
  const byId = new Map(all.map((r) => [r.id, r]));
  const row = byId.get(clientId);
  const parent = row?.parentId ? byId.get(row.parentId) : undefined;
  return Boolean(parent && effectiveCustomUi(parent, byId));
}
