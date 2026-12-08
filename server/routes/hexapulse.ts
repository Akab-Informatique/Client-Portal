import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { audit } from "../lib/audit.ts";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { rateLimit } from "../lib/http.ts";
import { body, zUuid } from "../lib/validate.ts";
import { ENROL_MS, pulseFleet } from "../lib/hexapulse.ts";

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
