import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { asc } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { godaddyReady, godaddySettings, saveGoDaddySettings, syncGoDaddy, testGoDaddy, type GoDaddySettings } from "../lib/godaddy.ts";

const view = (s: GoDaddySettings) => ({ enabled: s.enabled, hasToken: Boolean(s.token), customerNumber: s.customerNumber, ready: godaddyReady(s), lastTest: s.lastTest ?? null, lastSync: s.lastSync ?? null });

/** Admin › Intégrations › GoDaddy (admin.integrations): the token is sealed and never sent back. Read only. */
export const godaddyAdminRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/", async (c) => c.json(view(await godaddySettings())))
  .put("/", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ enabled: z.boolean(), token: z.string().trim().min(8).max(500).optional(), customerNumber: z.string().trim().max(40).optional() }));
    const now = await godaddySettings();
    const token = p.token ?? now.token;
    if (p.enabled && !token) throw new HTTPException(400, { message: "godaddy_incomplete" });
    await saveGoDaddySettings(a.user.id, { enabled: p.enabled, token, customerNumber: p.customerNumber ?? now.customerNumber });
    await audit(a.user.id, "integration.godaddy.updated", null, { enabled: p.enabled, tokenChanged: Boolean(p.token) });
    return c.json(view(await godaddySettings()));
  })
  .post("/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`godaddy-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    if (!(await godaddySettings()).token) throw new HTTPException(409, { message: "godaddy_incomplete" });
    const r = await testGoDaddy(a.user.id);
    await audit(a.user.id, "integration.godaddy.tested", null, { ok: r.ok, domains: r.domains ?? null });
    return c.json(r);
  })
  .post("/sync", async (c) => {
    const a = auth(c);
    if (!rateLimit(`godaddy-sync:${a.user.id}`, 6, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    if (!(await godaddySettings()).token) throw new HTTPException(409, { message: "godaddy_incomplete" });
    const r = await syncGoDaddy(a.user.id);
    await audit(a.user.id, "integration.godaddy.synced", null, { ok: r.ok, domains: r.domains ?? null, removed: r.removed ?? null });
    return c.json(r);
  })
  .get("/items", async (c) => c.json({ items: await db().select().from(schema.godaddyItems).orderBy(asc(schema.godaddyItems.expiresOn)) }));
