import { asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db, schema } from "../db/index.ts";

/** Process map (Carte des processus): the root, the starting branches and the read model. */
export const STARTER_BRANCHES = ["Marketing", "Vente", "Service", "Finance", "RH", "Administration"] as const;

/** The only root; the starting branches are made only when the map is empty (never again after a deletion). */
export async function ensureProcessRoot(): Promise<string> {
  const d = db();
  const [root] = await d.select({ id: schema.processNodes.id }).from(schema.processNodes).where(eq(schema.processNodes.kind, "root"));
  if (root) return root.id;
  const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(schema.processNodes);
  // root and starting branches in one transaction (no db() call inside: PGlite has one connection)
  const made = await d.transaction(async (tx) => {
    const [r] = await tx.insert(schema.processNodes).values({ kind: "root", title: "AKAB", x: 0, y: 0 }).onConflictDoNothing().returning({ id: schema.processNodes.id });
    if (r && n === 0) {
      await tx.insert(schema.processNodes).values(STARTER_BRANCHES.map((title, i) => ({ kind: "branch", title, parentId: r.id, position: i, x: (i - 2.5) * 320, y: 220 })));
    }
    return r;
  });
  if (!made) {
    const [again] = await d.select({ id: schema.processNodes.id }).from(schema.processNodes).where(eq(schema.processNodes.kind, "root"));
    return again!.id;
  }
  return made.id;
}

export type IdeaView = typeof schema.processIdeas.$inferSelect & { statusShown: string; taskVisible: boolean };
export type LinkView = typeof schema.processLinks.$inferSelect;
export type NodeView = typeof schema.processNodes.$inferSelect & { ideas: IdeaView[]; links: LinkView[] };
export type EdgeView = typeof schema.processEdges.$inferSelect;
export type Stat = { pct: number | null; evaluated: number; unevaluated: number };
export type MapView = { nodes: NodeView[]; edges: EdgeView[]; stats: Record<string, Stat> };

const SCORE: Record<string, number> = { manual: 0, partial: 0.5, auto: 1 };

/** Automation percentage of every branch and of the root, from the evaluated processes of their subtree. */
export function computeStats(nodes: { id: string; parentId: string | null; kind: string; automation: string | null }[]): Record<string, Stat> {
  const kids = new Map<string, typeof nodes>();
  for (const n of nodes) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const out: Record<string, Stat> = {};
  for (const top of nodes.filter((n) => n.kind === "root" || n.kind === "branch")) {
    let sum = 0;
    let evaluated = 0;
    let unevaluated = 0;
    const walk = (id: string) => {
      for (const c of kids.get(id) ?? []) {
        if (c.kind === "process") {
          if (c.automation && c.automation in SCORE) {
            sum += SCORE[c.automation]!;
            evaluated++;
          } else unevaluated++;
        }
        walk(c.id);
      }
    };
    walk(top.id);
    out[top.id] = { pct: evaluated ? Math.round((sum / evaluated) * 100) : null, evaluated, unevaluated };
  }
  return out;
}

export async function loadMap(_viewerId: string): Promise<MapView> {
  const d = db();
  const rows = await d.select().from(schema.processNodes).orderBy(asc(schema.processNodes.position), asc(schema.processNodes.createdAt));
  const edges = await d.select().from(schema.processEdges);
  // ideas and links are filled by a later task
  const nodes: NodeView[] = rows.map((n) => ({ ...n, ideas: [], links: [] }));
  return { nodes, edges, stats: computeStats(rows) };
}

type NodeRow = typeof schema.processNodes.$inferSelect;
const err = (status: 400 | 404 | 409, message: string) => new HTTPException(status, { message });

/** Which kinds may sit under which: branch under root; process under branch or process; step under process. */
const CHILD_KINDS: Record<string, string[]> = { root: ["branch"], branch: ["process"], process: ["process", "step"], step: [] };
export function checkParentKind(parentKind: string, kind: string) {
  if (!CHILD_KINDS[parentKind]?.includes(kind)) throw err(400, "node_kind_invalid");
}

/** A new node goes below its parent (y + 160), to the right of the last sibling (x + 240); the first child at the parent's x. */
export function autoPlace(parent: { x: number; y: number }, siblings: { x: number }[]): { x: number; y: number } {
  if (!siblings.length) return { x: parent.x, y: parent.y + 160 };
  return { x: Math.max(...siblings.map((s) => s.x)) + 240, y: parent.y + 160 };
}

async function assertOwner(userId: string | null | undefined) {
  if (!userId) return;
  const [u] = await db().select({ id: schema.users.id }).from(schema.users).where(sql`${schema.users.id} = ${userId} and ${schema.users.kind} = 'staff' and ${schema.users.active} = true`);
  if (!u) throw err(400, "owner_invalid");
}

export async function getNode(id: string): Promise<NodeRow> {
  const [n] = await db().select().from(schema.processNodes).where(eq(schema.processNodes.id, id));
  if (!n) throw err(404, "not_found");
  return n;
}

export type NodeInput = {
  parentId?: string; kind?: string; title?: string; description?: string; ownerRole?: string; ownerUserId?: string | null;
  tools?: string; trigger?: string; output?: string; frequency?: string; automation?: "manual" | "partial" | "auto" | null;
  x?: number; y?: number; color?: string | null; position?: number;
};

export async function createNode(userId: string, p: NodeInput & { parentId: string; kind: string; title: string }): Promise<NodeRow> {
  if (p.kind === "root") throw err(400, "node_kind_invalid");
  const parent = await getNode(p.parentId);
  checkParentKind(parent.kind, p.kind);
  await assertOwner(p.ownerUserId);
  const siblings = await db().select({ x: schema.processNodes.x }).from(schema.processNodes).where(eq(schema.processNodes.parentId, parent.id));
  const place = autoPlace(parent, siblings);
  const automation = p.kind === "process" || p.kind === "step" ? (p.automation ?? null) : null;
  const [row] = await db()
    .insert(schema.processNodes)
    .values({
      kind: p.kind, parentId: parent.id, title: p.title, description: p.description ?? "", ownerRole: p.ownerRole ?? "", ownerUserId: p.ownerUserId ?? null,
      tools: p.tools ?? "", trigger: p.trigger ?? "", output: p.output ?? "", frequency: p.frequency ?? "", automation,
      x: p.x ?? place.x, y: p.y ?? place.y, color: p.color ?? null, position: siblings.length, updatedBy: userId,
    })
    .returning();
  return row!;
}

/** Every node id below `id` (not including it), parents before children. */
async function descendants(id: string): Promise<NodeRow[]> {
  const all = await db().select().from(schema.processNodes);
  const kids = new Map<string, NodeRow[]>();
  for (const n of all) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  const out: NodeRow[] = [];
  const walk = (pid: string) => {
    for (const c of kids.get(pid) ?? []) {
      out.push(c);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

export async function updateNode(userId: string, id: string, p: NodeInput): Promise<NodeRow> {
  const node = await getNode(id);
  const set: Partial<typeof schema.processNodes.$inferInsert> = { updatedBy: userId, updatedAt: new Date() };
  if (p.parentId !== undefined && p.parentId !== node.parentId) {
    if (node.kind === "root") throw err(400, "node_root");
    const parent = await getNode(p.parentId);
    if (parent.id === node.id || (await descendants(node.id)).some((d) => d.id === parent.id)) throw err(400, "node_cycle");
    checkParentKind(parent.kind, node.kind);
    set.parentId = parent.id;
  }
  if (p.ownerUserId !== undefined) await assertOwner(p.ownerUserId);
  for (const k of ["title", "description", "ownerRole", "ownerUserId", "tools", "trigger", "output", "frequency", "x", "y", "color", "position"] as const) {
    if (p[k] !== undefined) (set as Record<string, unknown>)[k] = p[k];
  }
  if (p.automation !== undefined) set.automation = node.kind === "process" || node.kind === "step" ? p.automation : null;
  const [row] = await db().update(schema.processNodes).set(set).where(eq(schema.processNodes.id, id)).returning();
  return row!;
}

/** Deletes a node; with cascade also everything below (edges, ideas and links go with the nodes; a linked task is never touched). */
export async function deleteNode(id: string, cascade: boolean): Promise<number> {
  const node = await getNode(id);
  if (node.kind === "root") throw err(400, "node_root");
  const below = await descendants(id);
  if (below.length && !cascade) throw err(409, "node_has_children");
  const ids = [...below.map((n) => n.id), id];
  // read first, then delete deepest-first in one transaction (no db() inside)
  const depth = new Map<string, number>();
  const byId = new Map([...below, node].map((n) => [n.id, n]));
  const dep = (n: NodeRow): number => (n.id === id || !n.parentId || !byId.has(n.parentId) ? 0 : (depth.get(n.id) ?? (depth.set(n.id, 1 + dep(byId.get(n.parentId)!)), depth.get(n.id)!)));
  const ordered = [...byId.values()].sort((a, b) => dep(b) - dep(a));
  await db().transaction(async (tx) => {
    for (const n of ordered) await tx.delete(schema.processNodes).where(eq(schema.processNodes.id, n.id));
  });
  return ids.length;
}

export async function saveLayout(items: { id: string; x: number; y: number }[]) {
  await db().transaction(async (tx) => {
    for (const i of items) await tx.update(schema.processNodes).set({ x: i.x, y: i.y }).where(eq(schema.processNodes.id, i.id));
  });
}

export async function createEdge(p: { sourceId: string; targetId: string; kind?: string; label?: string | null }) {
  if (p.sourceId === p.targetId) throw err(400, "edge_self");
  const found = await db().select({ id: schema.processNodes.id }).from(schema.processNodes).where(inArray(schema.processNodes.id, [p.sourceId, p.targetId]));
  if (found.length < 2) throw err(404, "not_found");
  const kind = p.kind ?? "flow";
  const [dup] = await db().select({ id: schema.processEdges.id }).from(schema.processEdges).where(sql`${schema.processEdges.sourceId} = ${p.sourceId} and ${schema.processEdges.targetId} = ${p.targetId} and ${schema.processEdges.kind} = ${kind}`);
  if (dup) throw err(409, "edge_exists");
  const [row] = await db().insert(schema.processEdges).values({ sourceId: p.sourceId, targetId: p.targetId, kind, label: p.label ?? null }).returning();
  return row!;
}

export async function updateEdge(id: string, p: { kind?: string; label?: string | null }) {
  const set: Partial<typeof schema.processEdges.$inferInsert> = {};
  if (p.kind !== undefined) set.kind = p.kind;
  if (p.label !== undefined) set.label = p.label;
  if (!Object.keys(set).length) {
    const [e] = await db().select().from(schema.processEdges).where(eq(schema.processEdges.id, id));
    if (!e) throw err(404, "not_found");
    return e;
  }
  const [cur] = await db().select().from(schema.processEdges).where(eq(schema.processEdges.id, id));
  if (!cur) throw err(404, "not_found");
  if (set.kind && set.kind !== cur.kind) {
    const [dup] = await db().select({ id: schema.processEdges.id }).from(schema.processEdges).where(sql`${schema.processEdges.sourceId} = ${cur.sourceId} and ${schema.processEdges.targetId} = ${cur.targetId} and ${schema.processEdges.kind} = ${set.kind}`);
    if (dup) throw err(409, "edge_exists");
  }
  const [row] = await db().update(schema.processEdges).set(set).where(eq(schema.processEdges.id, id)).returning();
  return row!;
}

export async function deleteEdge(id: string) {
  const r = await db().delete(schema.processEdges).where(eq(schema.processEdges.id, id)).returning({ id: schema.processEdges.id });
  if (!r.length) throw err(404, "not_found");
}
