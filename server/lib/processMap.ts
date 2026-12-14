import { and, asc, eq, ilike, inArray, notInArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db, schema } from "../db/index.ts";
import { MASTER_ROLE } from "../../shared/permissions.ts";
import { seenBy } from "./pipelineAssign.ts";
import { visibleLists } from "./pipelineLists.ts";
import { WORKFLOWS } from "./workflows.ts";
import { createPipelineTask, zCreateTask } from "./pipelineCreate.ts";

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
export type LinkView = typeof schema.processLinks.$inferSelect & { missing: boolean };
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

/** Keys of the staff modules (src/modules/registry.ts STAFF_MODULES), the ones a link of kind "module" may point to. */
export const MODULE_KEYS = [
  "dashboard", "messages", "pipeline", "chat", "outlook", "timesheets", "expenses", "projManagement", "tickets", "voip", "crm", "invoices", "contracts", "vendorPayments",
  "approvals", "opps", "sales", "quotes", "quotesNew", "orders", "store", "hr", "newsletter", "services", "projects", "reports", "meetings", "breakroom", "itdr", "hexapulse",
  "unifi", "uniview", "inky", "graphify", "vault", "tv", "devices", "fleet", "documentation",
];

const DERIVED: Record<string, string> = { todo: "planned", doing: "doing", blocked: "doing", done: "done" };
const PRIORITY: Record<string, "low" | "normal" | "high" | "urgent"> = { low: "low", medium: "normal", high: "high", critical: "urgent" };

/** Who is looking: the person and the rights of the request (an API key may carry fewer rights than its owner). */
export type Viewer = { id: string; permissions: readonly string[] };
const KIND_RIGHT: Record<string, string> = { task: "pipeline.view", list: "pipeline.view", sop: "sops.view", kb: "kb.view" };
const may = (v: Viewer, kind: string) => !KIND_RIGHT[kind] || v.permissions.includes(KIND_RIGHT[kind]!);

/** What a link points to now (label), or null when the target is gone or no longer visible to the viewer. */
async function labelsOf(viewer: Viewer, links: { kind: string; ref: string }[]): Promise<Map<string, string | null>> {
  const d = db();
  const viewerId = viewer.id;
  const out = new Map<string, string | null>();
  const key = (l: { kind: string; ref: string }) => `${l.kind}:${l.ref}`;
  const refs = (kind: string) => !may(viewer, kind) ? [] : [...new Set(links.filter((l) => l.kind === kind).map((l) => l.ref))];
  const uuids = (kind: string) => refs(kind).filter((r) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r));
  for (const l of links) {
    if (l.kind === "module") out.set(key(l), MODULE_KEYS.includes(l.ref) ? l.ref : null);
    else if (l.kind === "workflow") out.set(key(l), WORKFLOWS.some((w) => w.key === l.ref) ? l.ref : null);
    else if (l.kind === "url") out.set(key(l), l.ref);
    else out.set(key(l), null);
  }
  if (uuids("sop").length) for (const r of await d.select({ id: schema.sops.id, title: schema.sops.title }).from(schema.sops).where(and(inArray(schema.sops.id, uuids("sop")), or(eq(schema.sops.status, "published"), eq(schema.sops.createdBy, viewerId))))) out.set(`sop:${r.id}`, r.title);
  if (uuids("kb").length) for (const r of await d.select({ id: schema.kbArticles.id, title: schema.kbArticles.title }).from(schema.kbArticles).where(and(inArray(schema.kbArticles.id, uuids("kb")), or(eq(schema.kbArticles.published, true), eq(schema.kbArticles.createdBy, viewerId))))) out.set(`kb:${r.id}`, r.title);
  if (uuids("task").length) for (const r of await d.select({ id: schema.pipelineTasks.id, title: schema.pipelineTasks.title }).from(schema.pipelineTasks).where(and(inArray(schema.pipelineTasks.id, uuids("task")), seenBy(viewerId)))) out.set(`task:${r.id}`, r.title);
  if (uuids("list").length) for (const r of await d.select({ id: schema.pipelineLists.id, name: schema.pipelineLists.name }).from(schema.pipelineLists).where(and(inArray(schema.pipelineLists.id, uuids("list")), visibleLists(viewerId)))) out.set(`list:${r.id}`, r.name);
  return out;
}

export async function loadMap(viewer: Viewer): Promise<MapView> {
  const d = db();
  const viewerId = viewer.id;
  const canTasks = may(viewer, "task");
  const rows = await d.select().from(schema.processNodes).orderBy(asc(schema.processNodes.position), asc(schema.processNodes.createdAt));
  const edges = await d.select().from(schema.processEdges);
  const ideas = await d.select().from(schema.processIdeas).orderBy(asc(schema.processIdeas.position), asc(schema.processIdeas.createdAt));
  const links = await d.select().from(schema.processLinks).orderBy(asc(schema.processLinks.createdAt));
  const taskIds = ideas.map((i) => i.taskId).filter((x): x is string => Boolean(x));
  const tasks = taskIds.length && canTasks ? await d.select({ id: schema.pipelineTasks.id, status: schema.pipelineTasks.status }).from(schema.pipelineTasks).where(and(inArray(schema.pipelineTasks.id, taskIds), seenBy(viewerId))) : [];
  const taskStatus = new Map(tasks.map((t) => [t.id, t.status]));
  const labels = await labelsOf(viewer, links);
  const ideaViews: IdeaView[] = ideas.map((i) => {
    const st = i.taskId ? taskStatus.get(i.taskId) : undefined;
    return { ...i, statusShown: st ? (DERIVED[st] ?? i.status) : i.status, taskVisible: Boolean(st) };
  });
  const linkViews: LinkView[] = links.map((l) => {
    const label = labels.get(`${l.kind}:${l.ref}`);
    return { ...l, label: label ?? "", missing: label == null };
  });
  const nodes: NodeView[] = rows.map((n) => ({ ...n, ideas: ideaViews.filter((i) => i.nodeId === n.id), links: linkViews.filter((l) => l.nodeId === n.id) }));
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
    const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.processNodes).where(eq(schema.processNodes.parentId, parent.id));
    set.position = n;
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

function isUniqueViolation(e: unknown): boolean {
  let cur: any = e;
  for (let i = 0; cur && i < 4; i++, cur = cur.cause) if (cur.code === "23505") return true;
  return false;
}

export async function createEdge(p: { sourceId: string; targetId: string; kind?: string; label?: string | null }) {
  if (p.sourceId === p.targetId) throw err(400, "edge_self");
  const found = await db().select({ id: schema.processNodes.id }).from(schema.processNodes).where(inArray(schema.processNodes.id, [p.sourceId, p.targetId]));
  if (found.length < 2) throw err(404, "not_found");
  const kind = p.kind ?? "flow";
  const [dup] = await db().select({ id: schema.processEdges.id }).from(schema.processEdges).where(sql`${schema.processEdges.sourceId} = ${p.sourceId} and ${schema.processEdges.targetId} = ${p.targetId} and ${schema.processEdges.kind} = ${kind}`);
  if (dup) throw err(409, "edge_exists");
  try {
    const [row] = await db().insert(schema.processEdges).values({ sourceId: p.sourceId, targetId: p.targetId, kind, label: p.label ?? null }).returning();
    return row!;
  } catch (e) {
    if (isUniqueViolation(e)) throw err(409, "edge_exists");
    throw e;
  }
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
  try {
    const [row] = await db().update(schema.processEdges).set(set).where(eq(schema.processEdges.id, id)).returning();
    return row!;
  } catch (e) {
    if (isUniqueViolation(e)) throw err(409, "edge_exists");
    throw e;
  }
}

export async function deleteEdge(id: string) {
  const r = await db().delete(schema.processEdges).where(eq(schema.processEdges.id, id)).returning({ id: schema.processEdges.id });
  if (!r.length) throw err(404, "not_found");
}

// ---- ideas ----

export type IdeaInput = { title?: string; description?: string; priority?: string; ownerUserId?: string | null; status?: string; gain?: string | null; position?: number };
type IdeaRow = typeof schema.processIdeas.$inferSelect;

async function getIdea(id: string): Promise<IdeaRow> {
  const [i] = await db().select().from(schema.processIdeas).where(eq(schema.processIdeas.id, id));
  if (!i) throw err(404, "not_found");
  return i;
}

export async function createIdea(nodeId: string, p: IdeaInput & { title: string }): Promise<IdeaRow> {
  await getNode(nodeId);
  await assertOwner(p.ownerUserId);
  const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.processIdeas).where(eq(schema.processIdeas.nodeId, nodeId));
  const [row] = await db()
    .insert(schema.processIdeas)
    .values({ nodeId, title: p.title, description: p.description ?? "", priority: p.priority ?? "medium", ownerUserId: p.ownerUserId ?? null, status: p.status ?? "idea", gain: p.gain ?? null, position: n })
    .returning();
  return row!;
}

export async function updateIdea(id: string, p: IdeaInput): Promise<IdeaRow> {
  await getIdea(id);
  if (p.ownerUserId !== undefined) await assertOwner(p.ownerUserId);
  const set: Partial<typeof schema.processIdeas.$inferInsert> = { updatedAt: new Date() };
  for (const k of ["title", "description", "priority", "ownerUserId", "status", "gain", "position"] as const) if (p[k] !== undefined) (set as Record<string, unknown>)[k] = p[k];
  const [row] = await db().update(schema.processIdeas).set(set).where(eq(schema.processIdeas.id, id)).returning();
  return row!;
}

export async function deleteIdea(id: string) {
  const r = await db().delete(schema.processIdeas).where(eq(schema.processIdeas.id, id)).returning({ id: schema.processIdeas.id });
  if (!r.length) throw err(404, "not_found");
}

/** The master administrators (active staff holding the master role, directly or through a group). */
async function masterAdminIds(): Promise<string[]> {
  const d = db();
  const [role] = await d.select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.slug, MASTER_ROLE));
  if (!role) return [];
  const viaGroup = await d.select({ id: schema.userRoles.userId }).from(schema.userRoles).where(eq(schema.userRoles.roleId, role.id));
  const direct = await d.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.roleId, role.id));
  const ids = [...new Set([...direct.map((u) => u.id), ...viaGroup.map((u) => u.id)])];
  if (!ids.length) return [];
  return (await d.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, ids), eq(schema.users.kind, "staff"), eq(schema.users.active, true)))).map((u) => u.id);
}

/**
 * The list "Automatisation" the idea tasks go on: restricted to the master administrators. Its id is kept in the
 * integrations table (never found by name, so a list someone else made with that name is never used).
 */
export async function automationListId(creatorId: string): Promise<string> {
  const d = db();
  const L = schema.pipelineLists;
  const [row] = await d.select().from(schema.integrations).where(eq(schema.integrations.provider, "processMap"));
  const saved = typeof row?.config?.automationListId === "string" ? (row.config.automationListId as string) : null;
  let listId: string | null = null;
  if (saved) {
    const [l] = await d.select({ id: L.id }).from(L).where(and(eq(L.id, saved), eq(L.shared, true)));
    if (l) listId = l.id;
  }
  if (listId) await d.update(L).set({ everyone: false }).where(eq(L.id, listId));
  else {
    [{ id: listId }] = await d.insert(L).values({ name: "Automatisation", shared: true, everyone: false, ownerId: creatorId, position: 0 }).returning({ id: L.id });
    await d.insert(schema.integrations).values({ provider: "processMap", enabled: true, config: { automationListId: listId } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { config: { ...(row?.config ?? {}), automationListId: listId } } });
  }
  const admins = await masterAdminIds();
  // members who are no longer active master administrators leave the list
  const M = schema.pipelineListMembers;
  await d.delete(M).where(admins.length ? and(eq(M.listId, listId), notInArray(M.userId, admins)) : eq(M.listId, listId));
  if (admins.length) await d.insert(M).values(admins.map((userId) => ({ listId: listId!, userId }))).onConflictDoNothing();
  return listId!;
}

async function pathOf(nodeId: string): Promise<string[]> {
  const all = await db().select({ id: schema.processNodes.id, parentId: schema.processNodes.parentId, title: schema.processNodes.title, kind: schema.processNodes.kind }).from(schema.processNodes);
  const by = new Map(all.map((n) => [n.id, n]));
  const out: string[] = [];
  for (let cur = by.get(nodeId), i = 0; cur && i < 20; cur = cur.parentId ? by.get(cur.parentId) : undefined, i++) if (cur.kind !== "root") out.unshift(cur.title);
  return out;
}

const ideaLocks = new Set<string>();

/** An idea as the map shows it (shown status follows its task). */
export async function ideaView(viewer: Viewer, id: string): Promise<IdeaView> {
  const i = await getIdea(id);
  let st: string | undefined;
  if (i.taskId && may(viewer, "task")) [{ status: st } = { status: undefined }] = await db().select({ status: schema.pipelineTasks.status }).from(schema.pipelineTasks).where(and(eq(schema.pipelineTasks.id, i.taskId), seenBy(viewer.id)));
  return { ...i, statusShown: st ? (DERIVED[st] ?? i.status) : i.status, taskVisible: Boolean(st) };
}

/** Makes the pipeline task of an idea (once). The task keeps no tie back except the idea's task_id. */
export async function createIdeaTask(actor: { id: string; name: string }, ideaId: string): Promise<{ idea: IdeaRow; taskId: string }> {
  // one at a time per idea (a single app instance), so a second click never makes a second task, bell or audit
  if (ideaLocks.has(ideaId)) throw err(409, "idea_has_task");
  ideaLocks.add(ideaId);
  try {
    const idea = await getIdea(ideaId);
    if (idea.taskId) throw err(409, "idea_has_task");
    const path = (await pathOf(idea.nodeId)).join(" › ");
    const tail = `\n\nProcessus : ${path}\nCarte : /process-map?node=${idea.nodeId}`;
    const notes = `${idea.description.slice(0, Math.max(0, 8000 - tail.length))}${tail}`.trim();
    const listId = await automationListId(actor.id);
    const [owner] = idea.ownerUserId ? await db().select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, idea.ownerUserId), eq(schema.users.kind, "staff"), eq(schema.users.active, true))) : [];
    const parsed = zCreateTask.safeParse({ title: idea.title, notes, priority: PRIORITY[idea.priority] ?? "normal", assigneeId: owner?.id ?? actor.id, listId });
    if (!parsed.success) throw err(400, "idea_task_invalid");
    const task = await createPipelineTask(actor, parsed.data);
    const [claimed] = await db().update(schema.processIdeas).set({ taskId: task.id, status: "planned", updatedAt: new Date() }).where(eq(schema.processIdeas.id, ideaId)).returning();
    return { idea: claimed!, taskId: task.id };
  } finally {
    ideaLocks.delete(ideaId);
  }
}

// ---- links ----

export const LINK_KINDS = ["module", "sop", "kb", "task", "list", "workflow", "url"] as const;

/** Checks that a link target exists and may be seen by the viewer; 400 link_target_invalid otherwise. Returns its label. */
export async function checkLink(viewer: Viewer, kind: string, ref: string): Promise<string> {
  if (kind === "url") {
    let u: URL | null = null;
    try {
      u = new URL(ref);
    } catch {
      /* invalid */
    }
    if (!u || u.protocol !== "https:") throw err(400, "link_target_invalid");
    return ref;
  }
  const labels = await labelsOf(viewer, [{ kind, ref }]);
  const label = labels.get(`${kind}:${ref}`);
  if (!label) throw err(400, "link_target_invalid");
  return label;
}

export async function createLink(viewer: Viewer, nodeId: string, kind: string, ref: string) {
  await getNode(nodeId);
  const label = await checkLink(viewer, kind, ref);
  const [row] = await db().insert(schema.processLinks).values({ nodeId, kind, ref, label }).returning();
  return { ...row!, missing: false } as LinkView;
}

export async function deleteLink(id: string) {
  const r = await db().delete(schema.processLinks).where(eq(schema.processLinks.id, id)).returning({ id: schema.processLinks.id });
  if (!r.length) throw err(404, "not_found");
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/** Up to 20 things a link of this kind may point to, filtered by the text typed. */
export async function linkTargets(viewer: Viewer, kind: string, q: string): Promise<{ ref: string; label: string }[]> {
  const d = db();
  const viewerId = viewer.id;
  if (!may(viewer, kind)) return [];
  const needle = q.trim();
  const lower = needle.toLowerCase();
  switch (kind) {
    case "module":
      return MODULE_KEYS.filter((k) => k.toLowerCase().includes(lower)).slice(0, 20).map((k) => ({ ref: k, label: k }));
    case "workflow":
      return WORKFLOWS.filter((w) => w.key.includes(lower)).slice(0, 20).map((w) => ({ ref: w.key, label: w.key }));
    case "sop":
      return (await d.select({ ref: schema.sops.id, label: schema.sops.title }).from(schema.sops).where(and(or(eq(schema.sops.status, "published"), eq(schema.sops.createdBy, viewerId)), needle ? ilike(schema.sops.title, like(needle)) : undefined)).orderBy(asc(schema.sops.title)).limit(20));
    case "kb":
      return (await d.select({ ref: schema.kbArticles.id, label: schema.kbArticles.title }).from(schema.kbArticles).where(and(or(eq(schema.kbArticles.published, true), eq(schema.kbArticles.createdBy, viewerId)), needle ? ilike(schema.kbArticles.title, like(needle)) : undefined)).orderBy(asc(schema.kbArticles.title)).limit(20));
    case "task":
      return (await d.select({ ref: schema.pipelineTasks.id, label: schema.pipelineTasks.title }).from(schema.pipelineTasks).where(and(seenBy(viewerId), needle ? ilike(schema.pipelineTasks.title, like(needle)) : undefined)).orderBy(asc(schema.pipelineTasks.title)).limit(20));
    case "list":
      return (await d.select({ ref: schema.pipelineLists.id, label: schema.pipelineLists.name }).from(schema.pipelineLists).where(and(visibleLists(viewerId), needle ? ilike(schema.pipelineLists.name, like(needle)) : undefined)).orderBy(asc(schema.pipelineLists.name)).limit(20));
    default:
      return [];
  }
}
