import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { rateLimit } from "../lib/http.ts";
import {
  addAllow,
  addBlock,
  addVip,
  checkTeam,
  InkyError,
  inkyLists,
  inkyMessages,
  inkyQuarantine,
  inkyOverview,
  inkyReady,
  inkyReported,
  inkySettings,
  inkyTeamList,
  inkyUsage,
  removeAllow,
  removeBlock,
  removeVip,
  saveInkySettings,
  testInky,
  type InkySettings,
} from "../lib/inky.ts";

const adminView = (s: InkySettings) => ({ enabled: s.enabled, hasKey: Boolean(s.apiKey), ready: inkyReady(s), region: s.region, ownTeamId: s.ownTeamId, lastTest: s.lastTest ?? null });

/** Admin › Intégrations › INKY (admin.integrations): the API key is sealed and never sent back */
export const inkyAdminRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("admin.integrations"))
  .get("/", async (c) => c.json(adminView(await inkySettings())))
  .put("/", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        enabled: z.boolean(),
        region: z.enum(["us", "eu"]).default("us"),
        /** only sent when it changes */
        apiKey: z.string().trim().min(8).max(400).regex(/^[!-~]+$/, "inky_key_invalid").optional(),
        /** AKAB's own team, shown first on the page; null = found by itself */
        ownTeamId: z.string().trim().max(120).nullable().optional(),
      }),
    );
    const now = await inkySettings();
    const key = p.apiKey ?? now.apiKey;
    if (p.enabled && !key) throw new HTTPException(400, { message: "inky_incomplete" });
    await saveInkySettings(a.user.id, { enabled: p.enabled, region: p.region, apiKey: key, ownTeamId: p.ownTeamId === undefined ? now.ownTeamId : p.ownTeamId });
    await audit(a.user.id, "integration.inky.updated", null, { enabled: p.enabled, region: p.region, keyChanged: Boolean(p.apiKey) });
    return c.json(adminView(await inkySettings()));
  })
  /** The teams the key sees, to pick AKAB's own */
  .get("/teams", async (c) => {
    const s = await inkySettings();
    try {
      return c.json(await inkyTeamList(s));
    } catch (e) {
      throw fail(e);
    }
  })
  .post("/test", async (c) => {
    const a = auth(c);
    if (!rateLimit(`inky-test:${a.user.id}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const s = await inkySettings();
    if (!s.apiKey) throw new HTTPException(409, { message: "inky_incomplete" });
    const r = await testInky(a.user.id);
    await audit(a.user.id, "integration.inky.tested", null, { ok: r.ok, teams: r.teams ?? null });
    return c.json(r);
  });

function fail(e: unknown): HTTPException | never {
  if (e instanceof InkyError) return new HTTPException(e.status as 401 | 403 | 404 | 409 | 422 | 429 | 502, { message: e.code });
  throw e;
}

/** The settings, only when INKY is on; the team of the address must be one of the key's teams */
async function ready(c: Context<AppEnv>, limit = 60) {
  const a = auth(c);
  if (!rateLimit(`inky:${a.user.id}`, limit, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
  const s = await inkySettings();
  if (!inkyReady(s)) throw new HTTPException(409, { message: "inky_not_configured" });
  return { a, s };
}
async function team(c: Context<AppEnv>, limit?: number) {
  const { a, s } = await ready(c, limit);
  const id = c.req.param("team") ?? "";
  if (!/^\$?[A-Za-z0-9._-]{1,120}$/.test(id)) throw new HTTPException(400, { message: "inky_invalid" });
  const t = await checkTeam(s, id).catch((e) => {
    throw fail(e);
  });
  return { a, s, t };
}

const email = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
const domain = z.string().trim().toLowerCase().max(253).regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/);
const ip = z.string().trim().max(45).regex(/^[0-9a-fA-F:.]+$/);

/** The page (inky.view reads, inky.manage changes the lists) */
export const inkyRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("inky.view"))
  .get("/status", async (c) => {
    const s = await inkySettings();
    return c.json({ configured: Boolean(s.apiKey), enabled: s.enabled, ready: inkyReady(s), region: s.region, lastTest: s.lastTest ?? null });
  })
  .get("/teams", async (c) => {
    const { s } = await ready(c);
    try {
      return c.json(await inkyTeamList(s));
    } catch (e) {
      throw fail(e);
    }
  })
  .get("/usage", async (c) => {
    const { s } = await ready(c, 20);
    try {
      return c.json(await inkyUsage(s));
    } catch (e) {
      throw fail(e);
    }
  })
  .get("/teams/:team/overview", async (c) => {
    const { s, t } = await team(c, 40);
    const days = Math.min(90, Math.max(7, Number(c.req.query("days")) || 30));
    try {
      return c.json(await inkyOverview(s, t.id, days));
    } catch (e) {
      throw fail(e);
    }
  })
  .get("/teams/:team/messages", async (c) => {
    const { s, t } = await team(c, 40);
    const q = c.req.query();
    const iso = z.string().datetime({ offset: true }).optional();
    const f = z
      .object({ since: iso, until: iso, recipient: email.optional(), sender: email.optional(), fromDomain: domain.optional(), threat: z.string().max(20).optional(), delivery: z.string().max(30).optional(), reported: z.enum(["true", "false"]).optional(), cursor: z.string().max(600).optional() })
      .safeParse({ since: q.since || undefined, until: q.until || undefined, recipient: q.recipient?.trim().toLowerCase() || undefined, sender: q.sender?.trim().toLowerCase() || undefined, fromDomain: q.fromDomain?.trim().toLowerCase() || undefined, threat: q.threat || undefined, delivery: q.delivery || undefined, reported: q.reported || undefined, cursor: q.cursor || undefined });
    if (!f.success) throw new HTTPException(400, { message: "inky_invalid" });
    try {
      return c.json(await inkyMessages(s, t.id, { ...f.data, reported: f.data.reported === undefined ? undefined : f.data.reported === "true" }));
    } catch (e) {
      throw fail(e);
    }
  })
  .get("/teams/:team/quarantine", async (c) => {
    const { s, t } = await team(c, 30);
    const days = Math.min(30, Math.max(1, Number(c.req.query("days")) || 7));
    try {
      return c.json(await inkyQuarantine(s, t.id, days));
    } catch (e) {
      throw fail(e);
    }
  })
  .get("/teams/:team/reported", async (c) => {
    const { s, t } = await team(c, 40);
    try {
      return c.json(await inkyReported(s, t.id, c.req.query("cursor")?.slice(0, 600) || undefined));
    } catch (e) {
      throw fail(e);
    }
  })
  .get("/teams/:team/lists", async (c) => {
    const { s, t } = await team(c, 40);
    try {
      return c.json(await inkyLists(s, t.id));
    } catch (e) {
      throw fail(e);
    }
  })
  // ── changes: the lists of one team (inky.manage), always audited
  .post("/teams/:team/vips", requirePermission("inky.manage"), async (c) => {
    const { a, s, t } = await team(c, 30);
    const p = await body(c, z.object({ firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80), email }));
    try {
      await addVip(s, t.id, p);
    } catch (e) {
      throw fail(e);
    }
    await audit(a.user.id, "inky.vip_added", null, { team: t.id, email: p.email });
    return c.json({ ok: true }, 201);
  })
  .delete("/teams/:team/vips/:id", requirePermission("inky.manage"), async (c) => {
    const { a, s, t } = await team(c, 30);
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) throw new HTTPException(400, { message: "inky_invalid" });
    try {
      await removeVip(s, t.id, id);
    } catch (e) {
      throw fail(e);
    }
    await audit(a.user.id, "inky.vip_removed", null, { team: t.id, id });
    return c.json({ ok: true });
  })
  .post("/teams/:team/block", requirePermission("inky.manage"), async (c) => {
    const { a, s, t } = await team(c, 30);
    const p = await body(
      c,
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("email"), value: email, resultType: z.enum(["blocked_sender", "spam_content", "phishing_content"]).default("blocked_sender") }),
        z.object({ kind: z.literal("domain"), value: domain, resultType: z.enum(["blocked_sender", "spam_content", "phishing_content"]).default("blocked_sender") }),
        z.object({ kind: z.literal("ip"), value: ip, resultType: z.enum(["blocked_sender", "spam_content", "phishing_content"]).default("blocked_sender") }),
      ]),
    );
    try {
      await addBlock(s, t.id, p);
    } catch (e) {
      throw fail(e);
    }
    await audit(a.user.id, "inky.block_added", null, { team: t.id, kind: p.kind, value: p.value });
    return c.json({ ok: true }, 201);
  })
  .delete("/teams/:team/block/:id", requirePermission("inky.manage"), async (c) => {
    const { a, s, t } = await team(c, 30);
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) throw new HTTPException(400, { message: "inky_invalid" });
    try {
      await removeBlock(s, t.id, id);
    } catch (e) {
      throw fail(e);
    }
    await audit(a.user.id, "inky.block_removed", null, { team: t.id, id });
    return c.json({ ok: true });
  })
  .post("/teams/:team/allow", requirePermission("inky.manage"), async (c) => {
    const { a, s, t } = await team(c, 30);
    const p = await body(
      c,
      z.discriminatedUnion("kind", [z.object({ kind: z.literal("sender"), value: email, subdomains: z.boolean().default(false) }), z.object({ kind: z.literal("domain"), value: domain, subdomains: z.boolean().default(false) })]),
    );
    try {
      await addAllow(s, t.id, p);
    } catch (e) {
      throw fail(e);
    }
    await audit(a.user.id, "inky.allow_added", null, { team: t.id, kind: p.kind, value: p.value });
    return c.json({ ok: true }, 201);
  })
  .delete("/teams/:team/allow/:id", requirePermission("inky.manage"), async (c) => {
    const { a, s, t } = await team(c, 30);
    const id = c.req.param("id");
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(id)) throw new HTTPException(400, { message: "inky_invalid" });
    try {
      await removeAllow(s, t.id, id);
    } catch (e) {
      throw fail(e);
    }
    await audit(a.user.id, "inky.allow_removed", null, { team: t.id, id });
    return c.json({ ok: true });
  });
