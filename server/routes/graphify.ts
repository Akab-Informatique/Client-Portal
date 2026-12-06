import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { cleanGraph, cleanReport, GraphTooBig } from "../lib/graphify.ts";

/**
 * Graphify AI: the knowledge graph of the internal Obsidian vault, made by graphify on the owner's PC and uploaded here
 * (a technician reads it, `graphify.manage` uploads, replaces or deletes it; an API key may upload).
 */
const latest = async () => (await db().select().from(schema.graphifyGraphs).orderBy(desc(schema.graphifyGraphs.uploadedAt)).limit(1))[0];

export const graphifyRoutes = new Hono<AppEnv>()
  .use("*", requireStaff)
  .get("/", requirePermission("graphify.view"), async (c) => {
    const r = await latest();
    if (!r) return c.json({ graph: null });
    const [u] = r.uploadedBy ? await db().select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, r.uploadedBy)) : [];
    return c.json({
      graph: r.graph,
      hasReport: Boolean(r.report),
      meta: { nodes: r.nodeCount, edges: r.edgeCount, communities: r.communityCount, version: r.graphifyVersion, uploadedAt: r.uploadedAt, uploadedBy: u?.name ?? null },
    });
  })
  .get("/report", requirePermission("graphify.view"), async (c) => {
    const r = await latest();
    return c.json({ report: r?.report ?? null });
  })
  .put("/", requirePermission("graphify.manage"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`graphify-put:${a.user.id}`, 10, 60 * 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const p = await body(c, z.object({ graph: z.object({ nodes: z.array(z.any()) }).passthrough(), report: z.string().max(2_000_000).optional() }));
    let g;
    try {
      g = cleanGraph(p.graph);
    } catch (e) {
      if (e instanceof GraphTooBig) throw new HTTPException(413, { message: "graph_too_big" });
      throw e;
    }
    if (g.nodes.length === 0) throw new HTTPException(400, { message: "graph_empty" });
    const communities = new Set(g.nodes.map((n) => n.community).filter((x) => x !== null)).size;
    const row = {
      graph: { nodes: g.nodes, links: g.links, hyperedges: g.hyperedges } as Record<string, unknown>,
      report: p.report ? cleanReport(p.report) : null,
      nodeCount: g.nodes.length,
      edgeCount: g.links.length,
      communityCount: communities,
      graphifyVersion: g.graphifyVersion,
      uploadedBy: a.user.id,
      uploadedAt: new Date(),
    };
    await db().transaction(async (tx) => {
      await tx.delete(schema.graphifyGraphs);
      await tx.insert(schema.graphifyGraphs).values(row);
    });
    await audit(a.user.id, "graphify.uploaded", null, { nodes: row.nodeCount, edges: row.edgeCount, communities, droppedNodes: p.graph.nodes.length - g.nodes.length });
    return c.json({ ok: true, nodes: row.nodeCount, edges: row.edgeCount, communities });
  })
  .delete("/", requirePermission("graphify.manage"), async (c) => {
    await db().delete(schema.graphifyGraphs);
    await audit(auth(c).user.id, "graphify.deleted", null, {});
    return c.json({ ok: true });
  });
