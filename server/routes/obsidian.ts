import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import { cleanCouchUrl, obsidianReady, obsidianSettings, saveObsidianSettings, testVault, validDatabase, type ObsidianSettings } from "../lib/obsidianVault.ts";

/** Admin > Integrations > Obsidian (LiveSync): the secrets are sealed and never sent back */
const view = (s: ObsidianSettings) => ({
  enabled: s.enabled,
  url: s.url,
  database: s.database,
  username: s.username,
  hasPassword: Boolean(s.password),
  hasPassphrase: Boolean(s.passphrase),
  intervalMin: s.intervalMin,
  ready: obsidianReady(s),
  lastTest: s.lastTest ?? null,
  lastBuild: s.lastBuild ?? null,
});

export const obsidianAdminRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/", async (c) => c.json(view(await obsidianSettings())))
  .put("/", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        enabled: z.boolean(),
        url: z.string().trim().max(300).optional(),
        database: z.string().trim().max(100).optional(),
        username: z.string().trim().max(200).optional(),
        /** only sent when they change */
        password: z.string().min(1).max(300).optional(),
        passphrase: z.string().min(1).max(300).optional(),
        intervalMin: z.number().int().min(5).max(1440).optional(),
      }),
    );
    const now = await obsidianSettings();
    const url = p.url !== undefined ? cleanCouchUrl(p.url) : now.url;
    if (!url) throw new HTTPException(400, { message: "obsidian_bad_url" });
    const database = p.database ?? now.database;
    if (!validDatabase(database)) throw new HTTPException(400, { message: "obsidian_bad_database" });
    const next = { enabled: p.enabled, url, database, username: p.username ?? now.username, password: p.password ?? now.password, passphrase: p.passphrase ?? now.passphrase, intervalMin: p.intervalMin ?? now.intervalMin };
    if (p.enabled && !(next.username && next.password && next.passphrase)) throw new HTTPException(400, { message: "obsidian_incomplete" });
    await saveObsidianSettings(a.user.id, next);
    await audit(a.user.id, "integration.obsidian.updated", null, { enabled: p.enabled, passwordChanged: Boolean(p.password), passphraseChanged: Boolean(p.passphrase) });
    return c.json(view(await obsidianSettings()));
  })
  .post("/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`obsidian-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await obsidianSettings();
    if (!s.username || !s.password || !s.passphrase) throw new HTTPException(409, { message: "obsidian_incomplete" });
    const r = await testVault(s);
    await saveObsidianSettings(a.user.id, { lastTest: { ok: r.ok, at: new Date().toISOString(), error: r.error, notes: r.notes } });
    await audit(a.user.id, "integration.obsidian.tested", null, { ok: r.ok, notes: r.notes ?? null, error: r.error ?? null });
    return c.json(r);
  });
