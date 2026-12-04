import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { SYSTEM_ROLES } from "../../shared/permissions.ts";

/**
 * Client roles belong to one client. Each client has its own copy of the
 * built-in client roles (same slug: client-admin, client-user…) and its own
 * custom ones, so what "client administrator" allows at one client says nothing
 * of another. The built-in definitions in `shared/permissions.ts` are only the
 * starting point of a copy.
 */
/**
 * Every client has one default group that all its users are in, whatever other groups they have (it cannot be taken off
 * anyone). Its rights are what a person of the company can do by default: read the message board and see their own tickets.
 */
export const DEFAULT_CLIENT_ROLE = {
  slug: "client-default",
  name: "Défaut — tous les usagers",
  description: "Groupe de base de tous les usagers : le babillard et leurs propres billets",
  permissions: ["board.view", "clientTickets.view"],
};

export async function ensureDefaultRole(clientId: string): Promise<void> {
  await db()
    .insert(schema.roles)
    .values({
      slug: DEFAULT_CLIENT_ROLE.slug,
      audience: "client",
      clientId,
      name: DEFAULT_CLIENT_ROLE.name,
      description: DEFAULT_CLIENT_ROLE.description,
      permissions: DEFAULT_CLIENT_ROLE.permissions,
      defaultsApplied: DEFAULT_CLIENT_ROLE.permissions,
      isSystem: true,
      locked: false,
    })
    .onConflictDoNothing();
}

/** The rights every group of a client user gives, added up: the default group of the company, the user's own role and their extra groups. */
export async function groupPermissions(userId: string, clientId: string | null, roleId: string | null): Promise<string[]> {
  const d = db();
  const ids = new Set<string>();
  if (roleId) ids.add(roleId);
  for (const r of await d.select({ id: schema.userRoles.roleId }).from(schema.userRoles).where(eq(schema.userRoles.userId, userId))) ids.add(r.id);
  if (clientId) {
    const [def] = await d.select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.clientId, clientId), eq(schema.roles.slug, DEFAULT_CLIENT_ROLE.slug)));
    if (def) ids.add(def.id);
  }
  if (!ids.size) return [];
  const roles = await d.select().from(schema.roles).where(inArray(schema.roles.id, [...ids]));
  return [...new Set(roles.filter((r) => r.audience === "client").flatMap((r) => r.permissions ?? []))];
}

export const CLIENT_TEMPLATES = SYSTEM_ROLES.filter((r) => r.audience === "client");
type Role = typeof schema.roles.$inferSelect;

/**
 * The client's built-in roles exist (made from the starting point, or from what
 * the old shared role allowed so nothing is lost), and a right added to a
 * default since is given once — one an admin took away is not given back.
 */
/**
 * Client roles are no longer made automatically (they are created by hand in Admin › Roles and users › Clients;
 * migration 0205 removed the old ones). The automatic copy only runs in the test suite, whose scenarios rely on the starter roles.
 */
let autoRoles = Boolean(process.env.VITEST);
export function setAutoClientRoles(on: boolean): void {
  autoRoles = on;
}

export async function ensureClientRoles(clientId: string, legacy?: Map<string, Role>): Promise<void> {
  await ensureDefaultRole(clientId);
  if (!autoRoles) return;
  const d = db();
  const mine = await d.select().from(schema.roles).where(eq(schema.roles.clientId, clientId));
  const bySlug = new Map(mine.filter((r) => r.slug).map((r) => [r.slug!, r]));
  for (const tpl of CLIENT_TEMPLATES) {
    const have = bySlug.get(tpl.slug);
    if (!have) {
      const old = legacy?.get(tpl.slug);
      await d
        .insert(schema.roles)
        .values({
          slug: tpl.slug,
          audience: "client",
          clientId,
          name: tpl.name.fr,
          description: tpl.description.fr,
          permissions: old?.permissions ?? tpl.permissions,
          defaultsApplied: tpl.permissions,
          isSystem: true,
          locked: false,
        })
        .onConflictDoNothing();
      continue;
    }
    const applied = new Set(have.defaultsApplied ?? []);
    const added = tpl.permissions.filter((p) => !applied.has(p) && !have.permissions.includes(p));
    if (added.length || !have.defaultsApplied) {
      await d
        .update(schema.roles)
        .set({ permissions: [...have.permissions, ...added], defaultsApplied: tpl.permissions, updatedAt: new Date() })
        .where(eq(schema.roles.id, have.id));
    }
  }
}

/** The id of a client's built-in role (made when missing). */
export async function clientRoleId(clientId: string, slug = "client-user"): Promise<string | null> {
  const find = async () => (await db().select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.clientId, clientId), eq(schema.roles.slug, slug))))[0]?.id ?? null;
  return (await find()) ?? (await ensureClientRoles(clientId).then(find));
}

/**
 * Startup: every client has its roles, and the users who still hold an old
 * shared client role (before roles were per client) move to their own client's
 * copy — a custom shared role is copied into each client that used it. The old
 * shared roles are then removed.
 */
export async function ensureAllClientRoles(): Promise<void> {
  const d = db();
  // every client has its default group (made for the existing clients at startup, for a new one when it is made)
  for (const c of await d.select({ id: schema.clients.id }).from(schema.clients)) await ensureDefaultRole(c.id);
  if (!autoRoles) return;
  const legacy = await d.select().from(schema.roles).where(and(eq(schema.roles.audience, "client"), isNull(schema.roles.clientId)));
  const legacyBySlug = new Map(legacy.filter((r) => r.slug).map((r) => [r.slug!, r]));
  for (const c of await d.select({ id: schema.clients.id }).from(schema.clients)) await ensureClientRoles(c.id, legacyBySlug);
  if (!legacy.length) return;

  for (const old of legacy) {
    const users = await d.select({ id: schema.users.id, clientId: schema.users.clientId }).from(schema.users).where(eq(schema.users.roleId, old.id));
    const byClient = new Map<string, string[]>();
    for (const u of users) if (u.clientId) byClient.set(u.clientId, [...(byClient.get(u.clientId) ?? []), u.id]);
    for (const [clientId, ids] of byClient) {
      let target = old.slug
        ? (await d.select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.clientId, clientId), eq(schema.roles.slug, old.slug))))[0]?.id
        : (await d.select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.clientId, clientId), eq(schema.roles.name, old.name))))[0]?.id;
      if (!target) {
        [{ id: target }] = await d
          .insert(schema.roles)
          .values({ slug: old.slug, audience: "client", clientId, name: old.name, description: old.description, permissions: old.permissions, isSystem: Boolean(old.slug), defaultsApplied: old.defaultsApplied })
          .returning({ id: schema.roles.id });
      }
      await d.update(schema.users).set({ roleId: target }).where(inArray(schema.users.id, ids));
    }
  }
  // the shared client roles nobody holds any more
  await d.delete(schema.roles).where(and(eq(schema.roles.audience, "client"), isNull(schema.roles.clientId), notExists(d.select({ one: sql`1` }).from(schema.users).where(eq(schema.users.roleId, schema.roles.id)))));
}
