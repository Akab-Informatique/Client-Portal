import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";
import { isGuid } from "../lib/m365Tenant.ts";
import { tenantView } from "../lib/itdr/tenants.ts";
import { getScan, listScans, promoteFindings, RetroError, startScan } from "../lib/itdr/retro.ts";
import { suspectsFor } from "../lib/itdr/suspects.ts";
import { OWN_TENANT } from "../../shared/itdr.ts";

/** ITDR retro scan (past days, what the live collector may have missed) and the current-suspects analysis. Mounted at /api/itdr. */

const limit = (c: Context<AppEnv>, what: string, n: number, windowMs = 3_600_000) => {
  if (!rateLimit(`itdr:${what}:${auth(c).user.id}`, n, windowMs).ok) throw new HTTPException(429, { message: "rate_limited" });
};

async function tenantId(c: Context<AppEnv>): Promise<string> {
  const id = c.req.param("t") ?? "";
  if (id !== OWN_TENANT && !isGuid(id)) throw new HTTPException(404, { message: "not_found" });
  const t = await tenantView(id).catch(() => null);
  if (!t) throw new HTTPException(404, { message: "not_found" });
  return t.id;
}

const wrap = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    if (e instanceof RetroError) throw new HTTPException(e.status as 400 | 404 | 409, { message: e.code });
    throw e;
  }
};

const startBody = z
  .object({
    days: z.number().int().min(1).max(30).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .refine((v) => (v.from ? !!v.to : !v.to), { message: "period_invalid" });

export const itdrRetroRoutes = new Hono<AppEnv>()
  .get("/tenants/:t/suspects", requirePermission("itdr.view"), async (c) => {
    limit(c, "suspects", 300);
    const t = await tenantId(c);
    const min = Math.min(Math.max(Number.parseInt(c.req.query("minScore") ?? "", 10) || 0, 0), 100);
    return c.json(await suspectsFor(t, min));
  })
  .get("/tenants/:t/retro", requirePermission("itdr.respond"), async (c) => {
    limit(c, "retroread", 600);
    return c.json({ items: await listScans(await tenantId(c)) });
  })
  .post("/tenants/:t/retro", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantId(c);
    limit(c, "retrostart", 3);
    const p = await body(c, startBody);
    const scan = await wrap(() => startScan(t, auth(c).user.id, p));
    return c.json(scan, 202);
  })
  .get("/tenants/:t/retro/:id", requirePermission("itdr.respond"), async (c) => {
    limit(c, "retroread", 600);
    const sid = c.req.param("id");
    if (!isGuid(sid)) throw new HTTPException(404, { message: "not_found" });
    const scan = await getScan(await tenantId(c), sid);
    if (!scan) throw new HTTPException(404, { message: "not_found" });
    return c.json(scan);
  })
  .post("/tenants/:t/retro/:id/promote", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantId(c);
    limit(c, "retropromote", 60);
    if (!isGuid(c.req.param("id"))) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ fingerprints: z.array(z.string().min(1).max(300)).min(1).max(50) }));
    return c.json(await wrap(() => promoteFindings(auth(c).user.id, t, c.req.param("id"), p.fingerprints)));
  });
