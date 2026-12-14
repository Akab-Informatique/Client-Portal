import { Hono } from "hono";
import { z } from "zod";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body, zUuid } from "../lib/validate.ts";
import { HTTPException } from "hono/http-exception";
import { createEdge, createNode, deleteEdge, deleteNode, ensureProcessRoot, loadMap, saveLayout, updateEdge, updateNode } from "../lib/processMap.ts";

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

const idOf = (v: string) => {
  const r = zUuid.safeParse(v);
  if (!r.success) throw new HTTPException(404, { message: "not_found" });
  return r.data;
};

processMapRoutes.get("/", requirePermission("processMap.view"), async (c) => {
  await ensureProcessRoot();
  return c.json(await loadMap(auth(c).realUser.id));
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
