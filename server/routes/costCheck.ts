import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { body, zUuid } from "../lib/validate.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { godaddyReady, godaddySettings, syncGoDaddy } from "../lib/godaddy.ts";
import { costReport, costTargets, targetBelongs } from "../lib/costCheck.ts";

/** Accounting › Suivi du cash flow › Coûts vs facturation (`accounting.view`; `accounting.manage` to link). Read only towards vendors and QuickBooks. */
export const costCheckRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .use(requirePermission("accounting.view"))

  .get("/report", async (c) => {
    const n = Number(c.req.query("days") ?? 90);
    return c.json(await costReport({ days: Number.isFinite(n) ? n : 90 }));
  })

  .get("/targets", async (c) => {
    const clientId = zUuid.safeParse(c.req.query("clientId"));
    if (!clientId.success) throw new HTTPException(400, { message: "client_required" });
    return c.json(await costTargets(clientId.data));
  })

  // GoDaddy domains: the key is pasted in Admin › Intégrations › GoDaddy; here only the read-only copy is refreshed
  .get("/godaddy", async (c) => {
    const s = await godaddySettings();
    return c.json({ ready: godaddyReady(s), lastSync: s.lastSync ?? null });
  })
  .post("/godaddy/sync", requirePermission("accounting.manage"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`godaddy-sync:${a.user.id}`, 6, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    if (!godaddyReady(await godaddySettings())) throw new HTTPException(409, { message: "godaddy_incomplete" });
    const r = await syncGoDaddy(a.user.id);
    await audit(a.user.id, "integration.godaddy.synced", null, { ok: r.ok, domains: r.domains ?? null, removed: r.removed ?? null });
    return c.json(r);
  })

  .post("/links", requirePermission("accounting.manage"), async (c) => {
    const p = await body(
      c,
      z.object({
        itemKey: z.string().trim().min(1).max(120).optional(),
        vendorKey: z.string().trim().min(1).max(120).optional(),
        kind: z.enum(["contract_service", "charge", "contract", "internal"]),
        clientId: zUuid.optional(),
        targetId: z.string().trim().min(1).max(60).optional(),
        shareCents: z.number().int().min(0).max(10_000_000_000).optional(),
        note: z.string().trim().max(500).optional(),
      }),
    );
    if (!!p.itemKey === !!p.vendorKey) throw new HTTPException(400, { message: "item_or_vendor" });
    if (p.kind !== "internal") {
      if (!p.clientId) throw new HTTPException(400, { message: "client_required" });
      if (!p.targetId) throw new HTTPException(400, { message: "target_invalid" });
      const [cl] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, p.clientId));
      if (!cl) throw new HTTPException(400, { message: "client_required" });
      if (!(await targetBelongs(p.kind, p.targetId, p.clientId))) throw new HTTPException(400, { message: "target_invalid" });
    }
    const a = auth(c);
    const [row] = await db()
      .insert(schema.vendorCostLinks)
      .values({
        itemKey: p.itemKey ?? null,
        vendorKey: p.vendorKey ?? null,
        kind: p.kind,
        clientId: p.clientId ?? null,
        targetId: p.kind === "internal" ? null : (p.targetId ?? null),
        shareCents: p.shareCents ?? null,
        note: p.note || null,
        createdBy: a.user.id,
      })
      .returning();
    await audit(a.user.id, "cost_check.linked", row.id, { itemKey: row.itemKey, vendorKey: row.vendorKey, kind: row.kind, clientId: row.clientId, targetId: row.targetId });
    return c.json(row, 201);
  })

  .delete("/links/:id", requirePermission("accounting.manage"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const [row] = await db().delete(schema.vendorCostLinks).where(eq(schema.vendorCostLinks.id, id)).returning();
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(auth(c).user.id, "cost_check.unlinked", id, { itemKey: row.itemKey, vendorKey: row.vendorKey, kind: row.kind });
    return c.json({ ok: true });
  });
