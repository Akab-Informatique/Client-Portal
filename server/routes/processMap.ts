import { Hono } from "hono";
import { z } from "zod";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body, zUuid } from "../lib/validate.ts";
import { HTTPException } from "hono/http-exception";
import { createEdge, createIdea, createIdeaTask, createLink, createNode, deleteEdge, deleteIdea, deleteLink, deleteNode, ensureProcessRoot, ideaView, LINK_KINDS, linkTargets, loadMap, saveLayout, updateEdge, updateIdea, updateNode } from "../lib/processMap.ts";

/** Carte des processus: master administrators only (processMap.view / processMap.edit are MASTER_ONLY). */
export const processMapRoutes = new Hono<AppEnv>();
processMapRoutes.use("*", requireStaff);

const zTitle = z.string().trim().min(1).max(120);
const zDesc = z.string().max(8000);
const zShort = z.string().trim().max(500);
const zAuto = z.enum(["manual", "partial", "auto"]).nullable();
const zCoord = z.number().finite().min(-100000).max(100000);
const zFields = {
  description: zDesc.optional(), ownerRole: zShort.optional(), ownerUserId: zUuid.nullable().optional(), tools: zShort.optional(), trigger: zShort.optional(),
  output: zShort.optional(), frequency: zShort.optional(), automation: zAuto.optional(), x: zCoord.optional(), y: zCoord.optional(), color: z.string().trim().max(30).nullable().optional(),
};
const zCreate = z.object({ parentId: zUuid, kind: z.enum(["root", "branch", "process", "step"]), title: zTitle, ...zFields });
const zPatch = z.object({ parentId: zUuid.optional(), title: zTitle.optional(), position: z.number().int().min(0).max(100000).optional(), ...zFields });
const zLayout = z.object({ nodes: z.array(z.object({ id: zUuid, x: zCoord, y: zCoord })).max(500) });
const zEdgeKind = z.enum(["flow", "data", "trigger"]);
const zLabel = z.string().trim().max(80).transform((s) => (s === "" ? null : s)).nullable();
const zEdge = z.object({ sourceId: zUuid, targetId: zUuid, kind: zEdgeKind.optional(), label: zLabel.optional() });
const zEdgePatch = z.object({ kind: zEdgeKind.optional(), label: zLabel.optional() });

const zIdeaFields = {
  description: zDesc.optional(), priority: z.enum(["low", "medium", "high", "critical"]).optional(), ownerUserId: zUuid.nullable().optional(),
  status: z.enum(["idea", "planned", "doing", "done", "dropped"]).optional(), gain: z.string().trim().max(500).nullable().optional(),
};
const zIdea = z.object({ title: z.string().trim().min(1).max(160), ...zIdeaFields });
const zIdeaPatch = z.object({ title: z.string().trim().min(1).max(160).optional(), position: z.number().int().min(0).max(100000).optional(), ...zIdeaFields });
const zLink = z.object({ kind: z.enum(LINK_KINDS), ref: z.string().trim().min(1).max(500) });

const viewerOf = (c: Parameters<typeof auth>[0]) => ({ id: auth(c).realUser.id, permissions: auth(c).permissions as readonly string[] });

const idOf = (v: string) => {
  const r = zUuid.safeParse(v);
  if (!r.success) throw new HTTPException(404, { message: "not_found" });
  return r.data;
};

processMapRoutes.get("/", requirePermission("processMap.view"), async (c) => {
  await ensureProcessRoot();
  return c.json(await loadMap(viewerOf(c)));
});

processMapRoutes.post("/nodes", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const p = await body(c, zCreate);
  const row = await createNode(a.realUser.id, p);
  await audit(a.realUser.id, "process_map.node_created", row.id, { kind: row.kind, parentId: row.parentId });
  return c.json({ ...row, ideas: [], links: [] }, 201);
});

processMapRoutes.patch("/nodes/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  const p = await body(c, zPatch);
  const row = await updateNode(a.realUser.id, id, p);
  await audit(a.realUser.id, "process_map.node_updated", id, { fields: Object.keys(p) });
  return c.json(row);
});

processMapRoutes.delete("/nodes/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  const deleted = await deleteNode(id, c.req.query("cascade") === "1");
  await audit(a.realUser.id, "process_map.node_deleted", id, { deleted });
  return c.json({ deleted });
});

processMapRoutes.put("/layout", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const p = await body(c, zLayout);
  await saveLayout(p.nodes);
  await audit(a.realUser.id, "process_map.layout_saved", null, { count: p.nodes.length });
  return c.json({ ok: true });
});

processMapRoutes.post("/edges", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const row = await createEdge(await body(c, zEdge));
  await audit(a.realUser.id, "process_map.edge_created", row.id, { sourceId: row.sourceId, targetId: row.targetId, kind: row.kind });
  return c.json(row, 201);
});

processMapRoutes.patch("/edges/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  const p = await body(c, zEdgePatch);
  const row = await updateEdge(id, p);
  await audit(a.realUser.id, "process_map.edge_updated", id, { fields: Object.keys(p) });
  return c.json(row);
});

processMapRoutes.delete("/edges/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  await deleteEdge(id);
  await audit(a.realUser.id, "process_map.edge_deleted", id, {});
  return c.json({ ok: true });
});

processMapRoutes.post("/nodes/:id/ideas", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const nodeId = idOf(c.req.param("id"));
  const row = await createIdea(nodeId, await body(c, zIdea));
  await audit(a.realUser.id, "process_map.idea_created", row.id, { nodeId });
  return c.json({ ...row, statusShown: row.status, taskVisible: false }, 201);
});

processMapRoutes.patch("/ideas/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  const p = await body(c, zIdeaPatch);
  const row = await updateIdea(id, p);
  await audit(a.realUser.id, "process_map.idea_updated", id, { fields: Object.keys(p) });
  return c.json(await ideaView(viewerOf(c), row.id));
});

processMapRoutes.delete("/ideas/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  await deleteIdea(id);
  await audit(a.realUser.id, "process_map.idea_deleted", id, {});
  return c.json({ ok: true });
});

processMapRoutes.post("/ideas/:id/task", requirePermission("processMap.edit"), requirePermission("pipeline.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  const { idea, taskId } = await createIdeaTask({ id: a.realUser.id, name: a.realUser.name }, id);
  await audit(a.realUser.id, "process_map.idea_task_created", id, { taskId });
  return c.json({ idea: await ideaView(viewerOf(c), idea.id), taskId }, 201);
});

processMapRoutes.post("/nodes/:id/links", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const nodeId = idOf(c.req.param("id"));
  const p = await body(c, zLink);
  const row = await createLink(viewerOf(c), nodeId, p.kind, p.ref);
  await audit(a.realUser.id, "process_map.link_created", row.id, { nodeId, kind: p.kind });
  return c.json(row, 201);
});

processMapRoutes.delete("/links/:id", requirePermission("processMap.edit"), async (c) => {
  const a = auth(c);
  const id = idOf(c.req.param("id"));
  await deleteLink(id);
  await audit(a.realUser.id, "process_map.link_deleted", id, {});
  return c.json({ ok: true });
});

processMapRoutes.get("/link-targets", requirePermission("processMap.view"), async (c) => {
  const kind = z.enum(LINK_KINDS).safeParse(c.req.query("kind"));
  if (!kind.success) throw new HTTPException(400, { message: "link_kind_invalid" });
  return c.json(await linkTargets(viewerOf(c), kind.data, (c.req.query("q") ?? "").slice(0, 100)));
});
