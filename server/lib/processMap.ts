import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";

/** Process map (Carte des processus): the root, the starting branches and the read model. */
export const STARTER_BRANCHES = ["Marketing", "Vente", "Service", "Finance", "RH", "Administration"] as const;

/** The only root; the starting branches are made only when the map is empty (never again after a deletion). */
export async function ensureProcessRoot(): Promise<string> {
  const d = db();
  const [root] = await d.select({ id: schema.processNodes.id }).from(schema.processNodes).where(eq(schema.processNodes.kind, "root"));
  if (root) return root.id;
  const [{ n }] = await d.select({ n: sql<number>`count(*)::int` }).from(schema.processNodes);
  const [made] = await d.insert(schema.processNodes).values({ kind: "root", title: "AKAB", x: 0, y: 0 }).onConflictDoNothing().returning({ id: schema.processNodes.id });
  if (!made) {
    const [again] = await d.select({ id: schema.processNodes.id }).from(schema.processNodes).where(eq(schema.processNodes.kind, "root"));
    return again!.id;
  }
  if (n === 0) {
    await d.insert(schema.processNodes).values(STARTER_BRANCHES.map((title, i) => ({ kind: "branch", title, parentId: made.id, position: i, x: (i - 2.5) * 320, y: 220 })));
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
