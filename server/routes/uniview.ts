import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { saveUniviewSettings, testUniview, UniviewError, univiewOverview, univiewReady, univiewSettings, type UniviewSettings } from "../lib/uniview.ts";

const adminView = (s: UniviewSettings) => ({ enabled: s.enabled, clientId: s.clientId, hasSecret: Boolean(s.clientSecret), ready: univiewReady(s), lastTest: s.lastTest ?? null });

/** Admin › Intégrations › Uniview (admin.integrations): the secret key is sealed and never sent back */
export const univiewAdminRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/", async (c) => c.json(adminView(await univiewSettings())))
  .put("/", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        enabled: z.boolean(),
        clientId: z.string().trim().max(200).optional(),
        /** only sent when it changes */
        clientSecret: z.string().trim().min(8).max(300).optional(),
      }),
    );
    const now = await univiewSettings();
    const clientId = p.clientId ?? now.clientId;
    const clientSecret = p.clientSecret ?? now.clientSecret;
    if (p.enabled && (!clientId || !clientSecret)) throw new HTTPException(400, { message: "uniview_incomplete" });
    await saveUniviewSettings(a.user.id, { enabled: p.enabled, clientId, clientSecret });
    await audit(a.user.id, "integration.uniview.updated", null, { enabled: p.enabled, secretChanged: Boolean(p.clientSecret) });
    return c.json(adminView(await univiewSettings()));
  })
  .post("/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`uniview-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await univiewSettings();
    if (!s.clientId || !s.clientSecret) throw new HTTPException(409, { message: "uniview_incomplete" });
    const r = await testUniview(a.user.id);
    await audit(a.user.id, "integration.uniview.tested", null, { ok: r.ok, devices: r.devices ?? null });
    return c.json(r);
  });

/** The Uniview page (uniview.view) */
export const univiewRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("uniview.view"))
  .get("/status", async (c) => {
    const s = await univiewSettings();
    return c.json({ configured: Boolean(s.clientId && s.clientSecret), enabled: s.enabled, ready: univiewReady(s), lastTest: s.lastTest ?? null });
  })
  .get("/overview", async (c) => {
    const a = auth(c);
    if (!rateLimit(`uniview-ov:${a.user.id}`, 20, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    try {
      return c.json(await univiewOverview());
    } catch (e) {
      if (e instanceof UniviewError) {
        if (e.code === "uniview_not_configured") throw new HTTPException(409, { message: e.code });
        throw new HTTPException(e.code === "uniview_rate_limited" ? 429 : e.code === "uniview_unauthorized" ? 401 : 502, { message: e.code });
      }
      throw e;
    }
  });
