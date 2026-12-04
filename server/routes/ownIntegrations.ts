import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";
import { defOf, ownClear, ownSave, ownTest, ownView } from "../lib/clientIntegrations.ts";

/** AKAB's own accounts with the services clients can also hold (Cloudflare, GoDaddy, Namecheap): same fields, sealed, never sent back. Master administrators. */
const known = (type: string) => {
  const def = defOf(type);
  if (!def || def.key === "monday" || def.key === "google" || def.key === "microsoft365") throw new HTTPException(404, { message: "not_found" });
  return def;
};
export const ownIntegrationRoutes = new Hono<AppEnv>()
  .get("/:type", requirePermission("admin.integrations"), async (c) => c.json(await ownView(known(c.req.param("type")))))
  .put("/:type", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    const def = known(c.req.param("type"));
    const p = await body(c, z.object({ values: z.record(z.string().max(100), z.string().max(4000)).optional(), enabled: z.boolean().optional() }));
    if (p.values) for (const k of Object.keys(p.values)) if (!def.fields.some((f) => f.key === k)) throw new HTTPException(400, { message: "unknown_field" });
    const view = await ownSave(def, a.user.id, p);
    await audit(a.user.id, `integration.${def.key}.updated`, null, { fields: p.values ? Object.keys(p.values) : undefined, enabled: p.enabled });
    return c.json(view);
  })
  .post("/:type/test", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`own-integration-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const def = known(c.req.param("type"));
    const result = await ownTest(def);
    await audit(a.user.id, `integration.${def.key}.tested`, null, { ok: result.ok });
    return c.json({ ...result, view: await ownView(def) });
  })
  .delete("/:type", requirePermission("admin.integrations"), async (c) => {
    const a = auth(c);
    const def = known(c.req.param("type"));
    const view = await ownClear(def, a.user.id);
    await audit(a.user.id, `integration.${def.key}.cleared`, null);
    return c.json(view);
  });
