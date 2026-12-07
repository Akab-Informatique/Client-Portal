import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body } from "../lib/validate.ts";
import { forgetSources, forgetStatuses, sources, withStatusConfig } from "../lib/queues.ts";
import { ticketSource, type TicketSource } from "../lib/ticketSource.ts";
import { run } from "./tickets.ts";
import { config } from "../config.ts";
import { rateLimit } from "../lib/http.ts";
import { teamsReady } from "../lib/teams.ts";
import { collectStale, postStaleDigest, saveStaleSettings, staleSettings } from "../lib/staleTickets.ts";

/**
 * Admin › Billets (admin.tickets): where tickets come from (phone, text, email,
 * in person… and your own), and how the statuses are named, ordered and offered.
 */
const zName = z.string().trim().min(1).max(40);
const KINDS = ["new", "inProgress", "needsAttention", "waitingCustomer", "waitingVendor", "scheduled", "complete", "other"] as const;
const slug = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30) || "source";

/** The source's own options, without the portal's wording over them. */
const baseOptions = (src: TicketSource) => (Object.getPrototypeOf(src) as TicketSource).options();

export const ticketSetupRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .use(requirePermission("admin.tickets"))

  /** Starts the "no activity" count again on every open ticket, task / to-do and project at once, so nothing flashes (their own delays are kept) */
  .post("/watch/reset-all", async (c) => {
    const a = auth(c);
    const d = db();
    const count = async (q: ReturnType<typeof sql>) => Number(((await d.execute(q)) as unknown as { rows?: { n: number }[] }).rows?.[0]?.n ?? 0);
    await d.execute(sql`insert into watch_state (kind, item_id, reset_at) select 'ticket', id::text, now() from tickets where completed_at is null on conflict (kind, item_id) do update set reset_at = now()`);
    await d.execute(sql`insert into watch_state (kind, item_id, reset_at) select 'task', id::text, now() from pipeline_tasks where status <> 'done' on conflict (kind, item_id) do update set reset_at = now()`);
    await d.execute(sql`insert into watch_state (kind, item_id, reset_at) select 'proj', id::text, now() from proj_projects where status in ('planning', 'active') on conflict (kind, item_id) do update set reset_at = now()`);
    const counts = {
      tickets: await count(sql`select count(*)::int as n from watch_state where kind = 'ticket'`),
      tasks: await count(sql`select count(*)::int as n from watch_state where kind = 'task'`),
      projects: await count(sql`select count(*)::int as n from watch_state where kind = 'proj'`),
    };
    await audit(a.user.id, "watch.reset_all", "all", counts);
    return c.json({ ok: true, ...counts });
  })

  // ── Teams warning: new tickets nobody touched (settings in integrations provider teams.stale) ──
  .get("/teams-warnings", async (c) => {
    const settings = await staleSettings();
    const items = await collectStale(new Date(), settings).catch(() => []);
    const { lastPostAt: _l, ...shown } = settings;
    return c.json({ settings: shown, teamsReady: await teamsReady().catch(() => false), publicUrl: Boolean(config.publicUrl), pendingNow: items.length });
  })
  .put("/teams-warnings", async (c) => {
    const p = await body(c, z.object({ enabled: z.boolean().optional(), hours: z.number().int().min(1).max(48).optional(), businessHoursOnly: z.boolean().optional(), repeatEveryHours: z.number().int().min(0).max(72).optional(), includeItdr: z.boolean().optional() }));
    const next = await saveStaleSettings(auth(c).user.id, p);
    await audit(auth(c).user.id, "teams.stale_settings", "teams.stale", { ...p });
    const { lastPostAt: _l, ...shown } = next;
    return c.json({ settings: shown });
  })
  .post("/teams-warnings/test", async (c) => {
    if (!rateLimit(`stale-test:${auth(c).user.id}`, 3, 60_000).ok) throw new HTTPException(429, { message: "rate_limited" });
    if (!(await teamsReady().catch(() => false))) throw new HTTPException(409, { message: "teams_not_ready" });
    const settings = await staleSettings();
    const items = await collectStale(new Date(), settings).catch(() => []);
    try {
      await postStaleDigest(items, settings, { test: true });
    } catch {
      throw new HTTPException(502, { message: "teams_failed" });
    }
    await audit(auth(c).user.id, "teams.stale_test", "teams.stale", { tickets: items.length });
    return c.json({ ok: true, tickets: items.length });
  })

  // ── Sources ──
  .get("/sources", async (c) => {
    const src = await ticketSource();
    const [list, tickets] = await run(() => Promise.all([sources(), src.list()]));
    const n = new Map<string, number>();
    for (const t of tickets) n.set(t.source, (n.get(t.source) ?? 0) + 1);
    return c.json(list.map((s) => ({ key: s.key, name: s.name, position: s.position, tickets: n.get(s.key) ?? 0 })));
  })

  .post("/sources", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ name: zName }));
    const list = await sources();
    if (list.some((s) => s.name.toLowerCase() === p.name.toLowerCase())) throw new HTTPException(409, { message: "source_exists" });
    let key = slug(p.name);
    for (let i = 2; list.some((s) => s.key === key); i++) key = `${slug(p.name)}-${i}`;
    await db().insert(schema.ticketSources).values({ key, name: p.name, position: list.length });
    forgetSources();
    await audit(a.user.id, "ticket_source.created", key, { name: p.name });
    return c.json({ key }, 201);
  })

  .patch("/sources/:key", async (c) => {
    const a = auth(c);
    const cur = await sourceOf(c.req.param("key"));
    const p = await body(c, z.object({ name: zName }));
    if ((await sources()).some((s) => s.key !== cur.key && s.name.toLowerCase() === p.name.toLowerCase())) throw new HTTPException(409, { message: "source_exists" });
    await db().update(schema.ticketSources).set({ name: p.name, updatedAt: new Date() }).where(eq(schema.ticketSources.key, cur.key));
    forgetSources();
    await audit(a.user.id, "ticket_source.updated", cur.key, { name: p.name });
    return c.json({ ok: true });
  })

  .post("/sources/:key/move", async (c) => {
    const a = auth(c);
    const cur = await sourceOf(c.req.param("key"));
    const p = await body(c, z.object({ direction: z.enum(["up", "down"]) }));
    const keys = (await sources()).map((s) => s.key);
    const i = keys.indexOf(cur.key);
    const j = p.direction === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= keys.length) return c.json({ ok: true });
    [keys[i], keys[j]] = [keys[j], keys[i]];
    await db().transaction(async (tx) => {
      for (const [n, key] of keys.entries()) await tx.update(schema.ticketSources).set({ position: n }).where(eq(schema.ticketSources.key, key));
    });
    forgetSources();
    await audit(a.user.id, "ticket_source.moved", cur.key, { direction: p.direction });
    return c.json({ ok: true });
  })

  /** Its tickets go back to the usual way (worked out from the source, else phone); the last one cannot go. */
  .delete("/sources/:key", async (c) => {
    const a = auth(c);
    const cur = await sourceOf(c.req.param("key"));
    if ((await sources()).length <= 1) throw new HTTPException(409, { message: "source_last" });
    await db().transaction(async (tx) => {
      await tx.update(schema.ticketMeta).set({ source: null }).where(eq(schema.ticketMeta.source, cur.key));
      await tx.delete(schema.ticketSources).where(eq(schema.ticketSources.key, cur.key));
    });
    forgetSources();
    await audit(a.user.id, "ticket_source.deleted", cur.key, { name: cur.name });
    return c.json({ ok: true });
  })

  // ── Statuses ──
  /** The source's statuses with the portal's wording over them, in order, with their tickets. */
  .get("/statuses", async (c) => {
    const src = await ticketSource();
    const [base, tickets] = await run(() => Promise.all([baseOptions(src), src.list()]));
    const n = new Map<string, number>();
    for (const t of tickets) n.set(t.status, (n.get(t.status) ?? 0) + 1);
    const shown = await withStatusConfig(base.statuses);
    const own = new Map(base.statuses.map((s) => [s.value, s]));
    return c.json({
      kinds: KINDS,
      items: shown.map((s) => ({ value: s.value, sourceLabel: own.get(s.value)?.label ?? s.value, sourceKind: own.get(s.value)?.kind ?? "other", label: s.label, kind: s.kind, hidden: Boolean(s.hidden), tickets: n.get(s.value) ?? 0 })),
    });
  })

  /** The whole list, in order: wording (empty = the source's), kind, and whether it is still offered. */
  .put("/statuses", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        items: z
          .array(z.object({ value: z.string().min(1).max(60), label: z.string().trim().max(60).nullable(), kind: z.enum(KINDS).nullable(), hidden: z.boolean() }))
          .min(1)
          .max(100),
      }),
    );
    const src = await ticketSource();
    const base = await run(() => baseOptions(src));
    const known = new Set(base.statuses.map((s) => s.value));
    if (p.items.some((i) => !known.has(i.value))) throw new HTTPException(400, { message: "invalid_value" });
    // someone must be able to close a ticket: at least one complete status stays offered
    const kindOf = new Map(base.statuses.map((s) => [s.value, s.kind]));
    const stillClosing = p.items.some((i) => (i.kind ?? kindOf.get(i.value)) === "complete" && !i.hidden);
    if (!stillClosing) throw new HTTPException(409, { message: "status_no_complete" });
    await db().transaction(async (tx) => {
      for (const [position, i] of p.items.entries()) {
        const row = { label: i.label || null, kind: i.kind, position, hidden: i.hidden, updatedAt: new Date() };
        await tx.insert(schema.ticketStatuses).values({ value: i.value, ...row }).onConflictDoUpdate({ target: schema.ticketStatuses.value, set: row });
      }
    });
    forgetStatuses();
    await audit(a.user.id, "ticket_statuses.updated", null, { count: p.items.length });
    return c.json({ ok: true });
  });

async function sourceOf(key: string) {
  const [s] = await db().select().from(schema.ticketSources).where(and(eq(schema.ticketSources.key, key), ne(schema.ticketSources.key, "")));
  if (!s) throw new HTTPException(404, { message: "not_found" });
  return s;
}
