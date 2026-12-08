import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { audit } from "../lib/audit.ts";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { rateLimit } from "../lib/http.ts";
import { body, zUuid } from "../lib/validate.ts";
import { ENROL_MS, enrol, hashOf, newDeployKey, pulseFleet, report } from "../lib/hexapulse.ts";
import { clientIp } from "../lib/http.ts";

/** My IT tools › HexaPulse: the fleet, Datto RMM and the HexaPulse agent side by side (hexapulse.view); preparing an install needs hexapulse.manage */
export const hexapulseRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("hexapulse.view"))
  .get("/overview", async (c) => {
    const { devices, datto, agents } = await pulseFleet();
    // the client drop-down: every client that has at least one computer, with its count ("none" = not tied to a client yet)
    const byClient = new Map<string, { id: string; name: string; count: number; offline: number }>();
    for (const d of devices) {
      const id = d.clientId ?? "none";
      const row = byClient.get(id) ?? { id, name: d.clientName ?? "", count: 0, offline: 0 };
      row.count += 1;
      if (!d.online) row.offline += 1;
      byClient.set(id, row);
    }
    const wanted = c.req.query("clientId");
    const list = wanted ? devices.filter((d) => (d.clientId ?? "none") === wanted) : devices;
    const sources = { datto: 0, hexapulse: 0, both: 0 };
    for (const d of list) sources[d.source] += 1;
    return c.json({ datto, agents, sources, clients: [...byClient.values()].sort((a, b) => a.name.localeCompare(b.name)), devices: list, publicUrl: config.publicUrl });
  })
  /** Every active client, for the "add a device" window */
  .get("/clients", requirePermission("hexapulse.manage"), async (c) => {
    const rows = await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.active, true)).orderBy(asc(schema.clients.name));
    return c.json({ clients: rows });
  })
  /**
   * Prepares the install of the agent on a computer: an agent row waiting for its first report, and a one-time enrolment code shown once
   * (only its SHA-256 is kept, in token_hash; the real device token will replace it when the agent enrols).
   */
  .post("/agents", requirePermission("hexapulse.manage"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`hexapulse-add:${a.user.id}`, 30, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const p = await body(c, z.object({ clientId: zUuid, hostname: z.string().trim().max(80).default(""), platform: z.enum(["Windows", "macOS", "Linux"]).default("Windows") }));
    const [cl] = await db().select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(and(eq(schema.clients.id, p.clientId), eq(schema.clients.active, true)));
    if (!cl) throw new HTTPException(404, { message: "client_not_found" });
    const code = `hp_${randomBytes(32).toString("base64url")}`;
    const [row] = await db()
      .insert(schema.hexapulseAgents)
      .values({ clientId: cl.id, hostname: p.hostname, platform: p.platform, os: p.platform, tokenHash: createHash("sha256").update(code).digest("hex") })
      .returning({ id: schema.hexapulseAgents.id });
    await audit(a.user.id, "hexapulse.agent_added", row.id, { clientId: cl.id, platform: p.platform });
    return c.json({ id: row.id, code, server: config.publicUrl, expiresAt: new Date(Date.now() + ENROL_MS).toISOString() }, 201);
  })
  /** Moves a computer to another client (the HexaPulse side; a Datto-only device follows its Datto site, mapped in Admin › Intégrations) */
  .patch("/agents/:id", requirePermission("hexapulse.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.safeParse(c.req.param("id"));
    if (!id.success) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ clientId: zUuid }));
    const [cl] = await db().select({ id: schema.clients.id }).from(schema.clients).where(and(eq(schema.clients.id, p.clientId), eq(schema.clients.active, true)));
    if (!cl) throw new HTTPException(404, { message: "client_not_found" });
    const [cur] = await db().select({ clientId: schema.hexapulseAgents.clientId }).from(schema.hexapulseAgents).where(eq(schema.hexapulseAgents.id, id.data));
    if (!cur) throw new HTTPException(404, { message: "not_found" });
    // a computer Datto also knows stays tied to its Datto device after the move (the match by client and host name would no longer hold)
    const tied = (await pulseFleet()).devices.find((d) => d.agent?.id === id.data)?.datto?.uid;
    await db()
      .update(schema.hexapulseAgents)
      .set({ clientId: cl.id, ...(tied ? { rmmDeviceUid: tied } : {}) })
      .where(eq(schema.hexapulseAgents.id, id.data));
    await audit(a.user.id, "hexapulse.agent_moved", id.data, { from: cur.clientId, to: cl.id });
    return c.json({ ok: true });
  })
  /** A client's deployment keys (never the key itself: only its start) */
  .get("/keys", requirePermission("hexapulse.manage"), async (c) => {
    const id = zUuid.safeParse(c.req.query("clientId"));
    if (!id.success) throw new HTTPException(400, { message: "client_required" });
    const rows = await db().select().from(schema.hexapulseDeployKeys).where(eq(schema.hexapulseDeployKeys.clientId, id.data)).orderBy(desc(schema.hexapulseDeployKeys.createdAt));
    const now = Date.now();
    return c.json({
      keys: rows.map((k) => ({
        id: k.id,
        name: k.name,
        prefix: k.prefix,
        uses: k.uses,
        maxUses: k.maxUses,
        expiresAt: k.expiresAt?.toISOString() ?? null,
        createdAt: k.createdAt.toISOString(),
        state: k.revokedAt ? "revoked" : k.expiresAt && k.expiresAt.getTime() <= now ? "expired" : k.maxUses !== null && k.uses >= k.maxUses ? "full" : "active",
      })),
    });
  })
  /** Makes a reusable key for one client; shown once */
  .post("/keys", requirePermission("hexapulse.manage"), async (c) => {
    const a = auth(c);
    if (!rateLimit(`hexapulse-key:${a.user.id}`, 20, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const p = await body(c, z.object({ clientId: zUuid, name: z.string().trim().max(80).default(""), maxUses: z.number().int().min(1).max(10000).nullable().default(null), expiresInDays: z.number().int().min(1).max(365).nullable().default(30) }));
    const [cl] = await db().select({ id: schema.clients.id }).from(schema.clients).where(and(eq(schema.clients.id, p.clientId), eq(schema.clients.active, true)));
    if (!cl) throw new HTTPException(404, { message: "client_not_found" });
    const key = newDeployKey();
    const expiresAt = p.expiresInDays ? new Date(Date.now() + p.expiresInDays * 86_400_000) : null;
    const [row] = await db().insert(schema.hexapulseDeployKeys).values({ clientId: cl.id, name: p.name, keyHash: hashOf(key), prefix: key.slice(0, 10), maxUses: p.maxUses, expiresAt, createdBy: a.user.id }).returning({ id: schema.hexapulseDeployKeys.id });
    await audit(a.user.id, "hexapulse.key_created", row.id, { clientId: cl.id, maxUses: p.maxUses, expiresInDays: p.expiresInDays });
    return c.json({ id: row.id, key, server: config.publicUrl, expiresAt: expiresAt?.toISOString() ?? null }, 201);
  })
  /** Stops a key: no new install; computers already enrolled keep working */
  .delete("/keys/:id", requirePermission("hexapulse.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.safeParse(c.req.param("id"));
    if (!id.success) throw new HTTPException(404, { message: "not_found" });
    const r = await db().update(schema.hexapulseDeployKeys).set({ revokedAt: new Date() }).where(and(eq(schema.hexapulseDeployKeys.id, id.data), isNull(schema.hexapulseDeployKeys.revokedAt))).returning({ id: schema.hexapulseDeployKeys.id });
    if (!r.length) throw new HTTPException(404, { message: "not_found" });
    await audit(a.user.id, "hexapulse.key_revoked", id.data);
    return c.json({ ok: true });
  })
  /** Removes an agent (the computer is forgotten here; a real agent would have to enrol again) */
  .delete("/agents/:id", requirePermission("hexapulse.manage"), async (c) => {
    const a = auth(c);
    const id = zUuid.safeParse(c.req.param("id"));
    if (!id.success) throw new HTTPException(404, { message: "not_found" });
    const gone = await db().delete(schema.hexapulseAgents).where(eq(schema.hexapulseAgents.id, id.data)).returning({ id: schema.hexapulseAgents.id });
    if (!gone.length) throw new HTTPException(404, { message: "not_found" });
    await audit(a.user.id, "hexapulse.agent_removed", id.data);
    return c.json({ ok: true });
  });

const text = (n: number) => z.string().trim().max(n).optional();
const factsSchema = z.object({
  hostname: text(120), os: text(80), osVersion: text(80), arch: text(20), platform: z.enum(["Windows", "macOS", "Linux"]).optional(), kind: text(40), agentVersion: text(30),
  ip: text(60), lastUser: text(120), cpu: text(120),
  ramMb: z.number().int().min(0).max(100_000_000).optional(), diskTotalGb: z.number().int().min(0).max(100_000_000).optional(), diskFreeGb: z.number().int().min(0).max(100_000_000).optional(), rebootRequired: z.boolean().optional(),
});

/**
 * What the agent calls (no session: the code or the device token is the proof). Not a browser, so no Origin; JSON only.
 * Rate limited by address; a wrong code counts harder, and the answer never says which part was wrong.
 */
export const agentApiRoutes = new Hono<AppEnv>()
  .post("/enroll", async (c) => {
    const ip = clientIp(c);
    if (!rateLimit(`agent-enroll:${ip}`, 30, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const p = await body(c, factsSchema.extend({ code: z.string().trim().min(10).max(120) }));
    const { code, ...f } = p;
    const r = await enrol(code, f);
    if (!r) {
      // a miss costs more: ten wrong codes a minute from one address, then 429
      if (!rateLimit(`agent-enroll-bad:${ip}`, 10, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
      throw new HTTPException(401, { message: "invalid_code" });
    }
    await audit(null, "hexapulse.agent_enrolled", r.agentId, { clientId: r.clientId, via: code.startsWith("hpk_") ? "client_key" : "computer_code" });
    return c.json({ agentId: r.agentId, token: r.token });
  })
  .post("/report", async (c) => {
    const ip = clientIp(c);
    const bearer = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
    if (!rateLimit(`agent-report:${ip}`, 600, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    const f = await body(c, factsSchema);
    if (!(await report(bearer, f))) throw new HTTPException(401, { message: "invalid_token" });
    return c.json({ ok: true });
  });
