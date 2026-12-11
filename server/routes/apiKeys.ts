import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, permissionsOf, requirePermission, requireStaff, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { body, zUuid } from "../lib/validate.ts";
import { keyAllowed, newKey } from "../lib/apiKeys.ts";

/**
 * Admin › Intégrations › Clés d'API (admin.integrations, master administrators). A key lets an outside tool
 * (an AI assistant…) read, and optionally write, the portal as the person it is made for (`userId`, else the maker), with only the rights
 * ticked here. Shown once; only its hash is kept. A key cannot manage keys, sign in, reach /api/admin, HR,
 * mailboxes, chats or the vault (see lib/apiKeys.ts).
 */
const zCreate = z.object({
  name: z.string().trim().min(1).max(80),
  permissions: z.array(z.string()).min(1).max(200),
  write: z.boolean().default(false),
  /** The staff member the key acts as; none = the person making it */
  userId: z.string().uuid().optional(),
  expiresInDays: z.number().int().min(1).max(730).nullable().optional(),
});

/** An active staff member a key may act as, else 400 user_invalid */
async function staffOwner(id: string) {
  const [u] = await db().select().from(schema.users).where(eq(schema.users.id, id));
  if (!u || u.kind !== "staff" || !u.active) throw new HTTPException(400, { message: "user_invalid" });
  return u;
}

export const apiKeyRoutes = new Hono<AppEnv>()
  .use(requireStaff)
  .use(requirePermission("admin.integrations"))

  .get("/", async (c) => {
    const a = auth(c);
    const rows = await db().select().from(schema.apiKeys).orderBy(desc(schema.apiKeys.createdAt));
    const people = new Map((await db().select({ id: schema.users.id, name: schema.users.name, active: schema.users.active }).from(schema.users)).map((u) => [u.id, u]));
    return c.json(
      rows.map((r) => ({ ownerId: r.userId, ownerName: people.get(r.userId)?.name ?? null, ownerActive: people.get(r.userId)?.active ?? false, createdByName: people.get(r.createdBy ?? r.userId)?.name ?? null, id: r.id, name: r.name, prefix: r.prefix, permissions: r.permissions, write: r.write, expiresAt: r.expiresAt, lastUsedAt: r.lastUsedAt, lastIp: r.lastIp, revokedAt: r.revokedAt, createdAt: r.createdAt, mine: r.userId === a.user.id, oauth: Boolean(r.oauthClientId) })),
    );
  })

  /** Active staff a key can be made for */
  .get("/people", async (c) => {
    const rows = await db().select({ id: schema.users.id, name: schema.users.name, email: schema.users.email }).from(schema.users).where(and(eq(schema.users.kind, "staff"), eq(schema.users.active, true)));
    return c.json(rows.sort((x, y) => x.name.localeCompare(y.name)));
  })

  /** The rights a new key may carry: those of the person it acts as (`?userId=`, else the maker), minus what a key can never have */
  .get("/rights", async (c) => {
    const uid = c.req.query("userId");
    if (!uid || uid === auth(c).user.id) return c.json(auth(c).permissions.filter(keyAllowed));
    const owner = await staffOwner(zUuid.parse(uid));
    return c.json((await permissionsOf(owner)).filter(keyAllowed));
  })

  .post("/", async (c) => {
    const a = auth(c);
    const p = await body(c, zCreate);
    const owner = p.userId && p.userId !== a.user.id ? await staffOwner(p.userId) : null;
    const mine = new Set<string>(owner ? await permissionsOf(owner) : a.permissions);
    const bad = p.permissions.filter((x) => !keyAllowed(x) || !mine.has(x));
    if (bad.length) throw new HTTPException(400, { message: "right_not_allowed" });
    const { key, hash, prefix } = newKey();
    const [row] = await db()
      .insert(schema.apiKeys)
      .values({ name: p.name, prefix, keyHash: hash, userId: owner ? owner.id : a.user.id, createdBy: a.user.id, permissions: [...new Set(p.permissions)], write: p.write, expiresAt: p.expiresInDays ? new Date(Date.now() + p.expiresInDays * 86400_000) : null })
      .returning();
    await audit(a.user.id, "api_key.created", row.id, { name: p.name, write: p.write, rights: row.permissions.length, ownerId: row.userId, createdBy: a.user.id });
    return c.json({ id: row.id, name: row.name, prefix, key, ownerId: row.userId }, 201);
  })

  /** Change a key that already exists (its rights, write switch, name) without making a new one: the key itself stays the same */
  .patch("/:id", async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(c, zCreate.partial().omit({ expiresInDays: true, userId: true }));
    const [key] = await db().select().from(schema.apiKeys).where(eq(schema.apiKeys.id, id));
    if (!key || key.revokedAt) throw new HTTPException(404, { message: "not_found" });
    const patch: Partial<typeof schema.apiKeys.$inferInsert> = {};
    if (p.name !== undefined) patch.name = p.name;
    if (p.write !== undefined) patch.write = p.write;
    if (p.permissions !== undefined) {
      // never more than the person the key acts as holds today, and never what a key can not carry
      const [owner] = await db().select().from(schema.users).where(eq(schema.users.id, key.userId));
      const held = new Set<string>(owner ? await permissionsOf(owner) : []);
      if (p.permissions.some((x) => !keyAllowed(x) || !held.has(x))) throw new HTTPException(400, { message: "right_not_allowed" });
      patch.permissions = [...new Set(p.permissions)];
    }
    if (!Object.keys(patch).length) return c.json({ ok: true });
    await db().update(schema.apiKeys).set(patch).where(eq(schema.apiKeys.id, id));
    await audit(a.user.id, "api_key.updated", id, { name: patch.name ?? key.name, write: patch.write ?? key.write, rights: (patch.permissions ?? key.permissions).length });
    return c.json({ ok: true });
  })

  .delete("/:id", async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const [row] = await db().update(schema.apiKeys).set({ revokedAt: new Date() }).where(eq(schema.apiKeys.id, id)).returning({ name: schema.apiKeys.name });
    if (!row) throw new HTTPException(404, { message: "not_found" });
    await audit(a.user.id, "api_key.revoked", id, { name: row.name });
    return c.json({ ok: true });
  });
