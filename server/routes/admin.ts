import { revokeDevices } from "../lib/pushAuth.ts";
import { revokeUserApiKeys } from "../lib/apiKeys.ts";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { config } from "../config.ts";
import { auth, permissionsOf, requirePermission, revokeUserSessions, type AppEnv, type AuthContext } from "../lib/auth.ts";
import { asConnection, listCalendars, O365Error, o365Ready } from "../lib/o365.ts";
import { hashPassword, temporaryPassword } from "../lib/crypto.ts";
import { audit } from "../lib/audit.ts";
import { mailConfigured } from "../lib/mail.ts";
import { forgetPasswordLinks, sendPasswordLink } from "../lib/passwordLinks.ts";
import { ticketSource } from "../lib/ticketSource.ts";
import { rememberContact } from "../lib/crm.ts";
import { ensureClientRoles } from "../lib/clientRoles.ts";
import { ancestorsOf } from "../lib/clientGrants.ts";
import { DEFAULT_CLIENT_ROLE } from "../lib/clientRoles.ts";
import { chainOf, grantsOf } from "../lib/clientGrants.ts";
import { body, zEmail, zName, zOptText, zPhone, zUuid } from "../lib/validate.ts";
import {
  effectivePermissions,
  isPermissionKey,
  MODULES,
  MASTER_ROLE,
  permissionsFor,
  type Audience,
  type Override,
  type PermissionKey,
  MASTER_ONLY,
} from "../../shared/permissions.ts";

type UserRow = typeof schema.users.$inferSelect;

/** The grants of a client user: home, the granted companies, and the companies of the chain they could be given. */
async function grantsView(target: UserRow) {
  const d = db();
  const home = target.clientId!;
  const [homeClient] = await d.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, home));
  const [homeRole] = target.roleId ? await d.select({ name: schema.roles.name }).from(schema.roles).where(eq(schema.roles.id, target.roleId)) : [];
  const candidates = [];
  const rolePerms = new Map<string, string[]>();
  for (const link of await chainOf(home)) {
    const [company] = await d.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, link.id));
    if (!company) continue;
    const roles = await d
      .select({ id: schema.roles.id, name: schema.roles.name, permissions: schema.roles.permissions })
      .from(schema.roles)
      .where(and(eq(schema.roles.clientId, link.id), eq(schema.roles.audience, "client")))
      .orderBy(asc(schema.roles.name));
    for (const r of roles) rolePerms.set(r.id, (r.permissions as string[]) ?? []);
    candidates.push({ id: link.id, name: company.name, relation: link.relation, roles: roles.map((r) => ({ ...r, permissions: rolePerms.get(r.id) ?? [] })) });
  }
  const grants = await grantsOf(target.id);
  const overrides = await d.select().from(schema.clientGrantOverrides).where(eq(schema.clientGrantOverrides.userId, target.id));
  return {
    home: { clientId: home, clientName: homeClient?.name ?? null, roleId: target.roleId, roleName: homeRole?.name ?? null },
    grants: grants.map((g) => ({ clientId: g.clientId, clientName: g.clientName, roleId: g.roleId, roleName: g.roleName, overrides: overrides.filter((o) => o.clientId === g.clientId).map((o) => ({ permission: o.permission, effect: o.effect })) })),
    /** Everything the user holds in their home company: what they inherit in every other company unless adjusted there */
    homePermissions: await permissionsOf(target),
    candidates,
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────
function publicUser(u: UserRow, overrides: { permission: string; effect: "allow" | "deny" }[] = []) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    kind: u.kind,
    clientId: u.clientId,
    roleId: u.roleId,
    active: u.active,
    title: u.title,
    phone: u.phone,
    mobile: u.mobile,
    o365Email: u.o365Email,
    locale: u.locale,
    notifyEmail: u.notifyEmail,
    timesheetRequired: u.timesheetRequired,
    mfaEnabled: u.mfaEnabled,
    mustChangePassword: u.mustChangePassword,
    locked: Boolean(u.lockedUntil && u.lockedUntil > new Date()),
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    overrides,
  };
}

async function withOverrides(rows: UserRow[]) {
  if (!rows.length) return [];
  const ov = await db()
    .select()
    .from(schema.userPermissions)
    .where(inArray(schema.userPermissions.userId, rows.map((r) => r.id)));
  const extra = await db()
    .select()
    .from(schema.userRoles)
    .where(inArray(schema.userRoles.userId, rows.map((r) => r.id)));
  return rows.map((u) => ({
    ...publicUser(
      u,
      ov.filter((o) => o.userId === u.id).map((o) => ({ permission: o.permission, effect: o.effect })),
    ),
    /** every group the person was given (the company's default group is implied and not listed) */
    groupIds: [...new Set([...(u.roleId ? [u.roleId] : []), ...extra.filter((e) => e.userId === u.id).map((e) => e.roleId)])],
  }));
}

async function getUser(id: string): Promise<UserRow> {
  const [u] = await db().select().from(schema.users).where(eq(schema.users.id, id));
  if (!u) throw new HTTPException(404, { message: "not_found" });
  return u;
}

/** The master administrator role's id. */
async function masterRoleId(): Promise<string | null> {
  const [r] = await db().select({ id: schema.roles.id }).from(schema.roles).where(eq(schema.roles.slug, MASTER_ROLE));
  return r?.id ?? null;
}
/**
 * A global admin manages technicians but cannot make anyone master
 * administrator (themselves included), nor change, reset or disable one.
 * Same for the master-only rights themselves (roles, integrations, mail
 * server, Microsoft 365, any mailbox): a role carrying one is given only by a
 * master, and whoever holds one — through a custom role or their own rights —
 * is changed, reset or disabled only by a master.
 */
async function assertMasterGuard(a: AuthContext, p: { target?: UserRow; roleId?: string | null }) {
  const master = await masterRoleId();
  if (!master || a.realUser.roleId === master) return;
  if (p.target?.roleId === master || (p.roleId !== undefined && p.roleId === master)) throw new HTTPException(403, { message: "master_only" });
  const masterOnly = (keys: readonly string[]) => keys.some((k) => (MASTER_ONLY as readonly string[]).includes(k));
  if (p.roleId) {
    const [role] = await db().select({ permissions: schema.roles.permissions }).from(schema.roles).where(eq(schema.roles.id, p.roleId));
    if (role && masterOnly(role.permissions)) throw new HTTPException(403, { message: "master_only" });
  }
  if (p.target && masterOnly(await permissionsOf(p.target))) throw new HTTPException(403, { message: "master_only" });
}

async function staffTarget(id: string | undefined): Promise<UserRow> {
  const target = await getUser(zUuid.parse(id));
  if (target.kind !== "staff") throw new HTTPException(400, { message: "staff_only" });
  return target;
}
async function signInOf(userId: string) {
  if (!zUuid.safeParse(userId).success) return null;
  const [conn] = await db().select().from(schema.msConnections).where(eq(schema.msConnections.userId, userId));
  return conn ?? null;
}
async function calendarLink(id: string | undefined) {
  const [l] = await db().select().from(schema.calendarLinks).where(eq(schema.calendarLinks.id, zUuid.parse(id)));
  if (!l) throw new HTTPException(404, { message: "not_found" });
  return l;
}
/** What the admin panel shows for a technician's Microsoft 365. */
async function o365View(target: UserRow) {
  const links = await db().select().from(schema.calendarLinks).where(eq(schema.calendarLinks.technicianId, target.id)).orderBy(asc(schema.calendarLinks.createdAt));
  const conns = await db().select({ userId: schema.msConnections.userId, email: schema.msConnections.email, lastError: schema.msConnections.lastError }).from(schema.msConnections);
  const staff = await db().select({ id: schema.users.id, name: schema.users.name, email: schema.users.email }).from(schema.users).where(and(eq(schema.users.kind, "staff"), eq(schema.users.active, true))).orderBy(asc(schema.users.name));
  const signIn = (id: string | null) => conns.find((x) => x.userId === id) ?? null;
  return {
    enabled: (await permissionsOf(target)).includes("tickets.o365"),
    mailbox: target.o365Email,
    integrationReady: await o365Ready(),
    signIn: signIn(target.id) ? { email: signIn(target.id)!.email, needsReconnect: signIn(target.id)!.lastError === "reconnect" } : null,
    links: links.map((l) => ({
      id: l.id,
      source: l.source,
      ownerId: l.ownerId,
      mailbox: l.source === "user" ? (signIn(l.ownerId)?.email ?? null) : l.mailbox,
      calendarName: l.calendarName,
      label: l.label,
      display: l.display,
      push: l.push,
      signedIn: l.source === "app" || Boolean(signIn(l.ownerId)),
    })),
    /** Technicians whose own sign-in can lend their calendar */
    people: staff.map((u) => ({ id: u.id, name: u.name, email: u.email, signedIn: Boolean(signIn(u.id)) })),
  };
}

/** Managing a user needs admin.staff (technicians) or admin.clients (client users). */
function assertCanManage(perms: PermissionKey[], kind: Audience) {
  const needed: PermissionKey = kind === "staff" ? "admin.staff" : "admin.clients";
  if (!perms.includes(needed)) throw new HTTPException(403, { message: "Forbidden" });
}

/** A technician role is managed with the roles right; a client's role with the clients right (or the roles right). */
function assertCanManageRole(perms: PermissionKey[], role: { audience: Audience }) {
  const ok = role.audience === "staff" ? perms.includes("admin.roles") : perms.includes("admin.clients") || perms.includes("admin.roles");
  if (!ok) throw new HTTPException(403, { message: "Forbidden" });
}

/** The role fits the person: a technician role for a technician; for a client user, a role of that same client. */
async function assertRoleFor(roleId: string | null | undefined, audience: Audience, clientId?: string | null) {
  if (!roleId) return;
  const [r] = await db().select().from(schema.roles).where(eq(schema.roles.id, roleId));
  if (!r || r.audience !== audience) throw new HTTPException(400, { message: "invalid_role" });
  if (audience === "client") {
    // the company's own roles, or a role of one of its parent companies (a parent's roles also serve its children)
    const ok = r.clientId != null && clientId != null && (r.clientId === clientId || (await ancestorsOf(clientId)).includes(r.clientId));
    if (!ok) throw new HTTPException(400, { message: "invalid_role" });
  } else if (r.clientId != null) throw new HTTPException(400, { message: "invalid_role" });
}

export async function emailTaken(email: string, exceptId?: string): Promise<boolean> {
  const rows = await db()
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${email.toLowerCase()}`);
  return rows.some((r) => r.id !== exceptId);
}

/**
 * Lock-out guard: after a pending change, at least one active technician must
 * still hold both admin.staff and admin.roles (able to repair access).
 */
async function assertAdminRemains(change: {
  userId?: string;
  active?: boolean;
  roleId?: string | null;
  overrides?: Override[];
  role?: { id: string; permissions: string[] };
}) {
  const d = db();
  const staff = await d.select().from(schema.users).where(eq(schema.users.kind, "staff"));
  const roles = await d.select().from(schema.roles);
  const ovs = await d.select().from(schema.userPermissions);
  const ok = staff.some((u) => {
    const pending = u.id === change.userId;
    const active = pending && change.active !== undefined ? change.active : u.active;
    if (!active) return false;
    const roleId = pending && change.roleId !== undefined ? change.roleId : u.roleId;
    const role = roles.find((r) => r.id === roleId);
    const rolePerms =
      change.role && role && role.id === change.role.id ? change.role.permissions : (role?.permissions ?? []);
    const overrides: Override[] =
      pending && change.overrides
        ? change.overrides
        : ovs
            .filter((o) => o.userId === u.id && isPermissionKey(o.permission))
            .map((o) => ({ key: o.permission as PermissionKey, effect: o.effect }));
    const perms = effectivePermissions("staff", role?.audience === "staff" ? rolePerms : [], overrides);
    return perms.includes("admin.staff") && perms.includes("admin.roles");
  });
  if (!ok) throw new HTTPException(409, { message: "last_admin" });
}

export const userInput = {
  email: zEmail,
  name: zName,
  title: zOptText(120),
  phone: zOptText(40),
  roleId: zUuid.nullable().optional(),
  locale: z.enum(["fr", "en"]).optional(),
  notifyEmail: z.boolean().optional(),
  /** Email a "choose your password" link (welcome template) */
  sendWelcome: z.boolean().optional(),
};

export async function createUser(
  actorId: string,
  kind: Audience,
  clientId: string | null,
  p: {
    email: string;
    name: string;
    title?: string | null;
    phone?: string | null;
    roleId?: string | null;
    locale?: "fr" | "en";
    notifyEmail?: boolean;
    sendWelcome?: boolean;
  },
  c?: Context,
) {
  if (await emailTaken(p.email)) throw new HTTPException(409, { message: "email_taken" });
  await assertRoleFor(p.roleId, kind, clientId);
  const password = temporaryPassword();
  const [u] = await db()
    .insert(schema.users)
    .values({
      email: p.email,
      name: p.name,
      kind,
      clientId,
      roleId: p.roleId ?? null,
      title: p.title ?? null,
      phone: p.phone ?? null,
      locale: p.locale ?? "fr",
      notifyEmail: p.notifyEmail ?? true,
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
    })
    .returning();
  await audit(actorId, `${kind}.created`, u.id, { email: u.email, clientId });
  const welcomeSent = p.sendWelcome ? await sendPasswordLink(u, "welcome", c) : false;
  if (welcomeSent) await audit(actorId, "user.welcome_sent", u.id);
  return { user: publicUser(u), temporaryPassword: password, welcomeSent };
}

/**
 * A client user made by hand is also a contact of the company (so tickets can
 * name them), tied to the account. An existing contact with that email is
 * linked instead; a failure never undoes the account.
 */
export async function linkContactOf(client: typeof schema.clients.$inferSelect, user: UserRow, a: AuthContext) {
  try {
    const d = db();
    const email = user.email.toLowerCase();
    const [hit] = await d
      .select()
      .from(schema.clientContacts)
      .where(and(eq(schema.clientContacts.clientId, client.id), sql`lower(${schema.clientContacts.email}) = ${email}`));
    if (hit) {
      if (!hit.userId) await d.update(schema.clientContacts).set({ userId: user.id, updatedAt: new Date() }).where(eq(schema.clientContacts.id, hit.id));
      return;
    }
    const [first, ...rest] = user.name.trim().split(/\s+/);
    const fields = { firstName: first || email, lastName: rest.join(" ") || first || email, email, phone: user.phone ?? null, mobile: user.mobile ?? null, title: user.title ?? null };
    if (client.autotaskId != null) {
      const made = await (await ticketSource()).addContact(client.autotaskId, fields, a);
      await rememberContact(client.autotaskId, { id: made.id, ...fields });
    } else {
      await d.insert(schema.clientContacts).values({ clientId: client.id, ...fields });
    }
    // the account that was just made is the one the new contact is tied to
    await d.update(schema.clientContacts).set({ userId: user.id, updatedAt: new Date() }).where(and(eq(schema.clientContacts.clientId, client.id), sql`lower(${schema.clientContacts.email}) = ${email}`, isNull(schema.clientContacts.userId)));
  } catch (e) {
    console.warn("[admin] contact of a client user:", e instanceof Error ? e.message : e);
  }
}

// ── routes ───────────────────────────────────────────────────────────────────
export const adminRoutes = new Hono<AppEnv>()
  // Technicians
  .get("/staff", requirePermission("admin.staff"), async (c) => {
    const rows = await db().select().from(schema.users).where(eq(schema.users.kind, "staff")).orderBy(asc(schema.users.name));
    return c.json(await withOverrides(rows));
  })
  .post("/staff", requirePermission("admin.staff"), async (c) => {
    const p = await body(c, z.object(userInput));
    await assertMasterGuard(auth(c), { roleId: p.roleId });
    return c.json(await createUser(auth(c).user.id, "staff", null, p, c), 201);
  })

  // Clients
  .get("/clients", requirePermission("admin.clients"), async (c) => {
    const rows = await db()
      .select({
        client: schema.clients,
        userCount: sql<number>`(select count(*)::int from users u where u.client_id = "clients"."id")`,
      })
      .from(schema.clients)
      .orderBy(asc(schema.clients.name));
    return c.json(rows.map((r) => ({ ...r.client, userCount: r.userCount })));
  })
  .post("/clients", requirePermission("admin.clients"), async (c) => {
    const p = await body(
      c,
      z.object({
        name: zName,
        code: zOptText(20),
        email: zOptText(254),
        phone: zOptText(40),
        address: zOptText(300),
        notes: zOptText(2000),
      }),
    );
    const [row] = await db().insert(schema.clients).values(p).returning();
    await ensureClientRoles(row.id);
    await audit(auth(c).user.id, "client.created", row.id, { name: row.name });
    return c.json({ ...row, userCount: 0 }, 201);
  })
  .patch("/clients/:id", requirePermission("admin.clients"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const p = await body(
      c,
      z.object({
        name: zName.optional(),
        code: zOptText(20),
        email: zOptText(254),
        phone: zOptText(40),
        address: zOptText(300),
        notes: zOptText(2000),
        active: z.boolean().optional(),
      }),
    );
    const [row] = await db()
      .update(schema.clients)
      .set({ ...p, updatedAt: new Date() })
      .where(eq(schema.clients.id, id))
      .returning();
    if (!row) throw new HTTPException(404, { message: "not_found" });
    if (p.active === false) {
      const members = await db().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.clientId, id));
      for (const m of members) {
        await revokeUserSessions(m.id);
        await forgetPasswordLinks(m.id);
      }
    }
    await audit(auth(c).user.id, "client.updated", id, p);
    return c.json(row);
  })
  .get("/clients/:id/users", requirePermission("admin.clients"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const rows = await db().select().from(schema.users).where(eq(schema.users.clientId, id)).orderBy(asc(schema.users.name));
    return c.json(await withOverrides(rows));
  })
  /** Replaces the groups of a client user (the company's default group is always theirs and is not part of the list). */
  .put("/users/:id/groups", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    if (target.kind !== "client" || !target.clientId) throw new HTTPException(400, { message: "not_client_user" });
    const { roleIds } = await body(c, z.object({ roleIds: z.array(zUuid).max(30) }));
    const ids = [...new Set(roleIds)];
    for (const id of ids) {
      await assertRoleFor(id, "client", target.clientId);
      const [r] = await db().select({ slug: schema.roles.slug }).from(schema.roles).where(eq(schema.roles.id, id));
      if (r?.slug === DEFAULT_CLIENT_ROLE.slug) throw new HTTPException(400, { message: "invalid_role" });
    }
    const before = (await withOverrides([target]))[0].groupIds;
    await db().transaction(async (tx) => {
      await tx.update(schema.users).set({ roleId: ids[0] ?? null, updatedAt: new Date() }).where(eq(schema.users.id, target.id));
      await tx.delete(schema.userRoles).where(eq(schema.userRoles.userId, target.id));
      if (ids.length > 1) await tx.insert(schema.userRoles).values(ids.slice(1).map((roleId) => ({ userId: target.id, roleId })));
    });
    await audit(a.user.id, "user.groups_set", target.id, { before, after: ids });
    const [fresh] = await db().select().from(schema.users).where(eq(schema.users.id, target.id));
    return c.json((await withOverrides([fresh]))[0]);
  })
  .post("/clients/:id/users", requirePermission("admin.clients"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const [client] = await db().select().from(schema.clients).where(eq(schema.clients.id, id));
    if (!client) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object(userInput));
    // while the company's portal is closed nobody can use a link: the welcome waits for the switch
    const made = await createUser(auth(c).user.id, "client", id, { ...p, sendWelcome: p.sendWelcome && client.portalEnabled }, c);
    const [row] = await db().select().from(schema.users).where(eq(schema.users.id, made.user.id));
    if (row) await linkContactOf(client, row, auth(c));
    return c.json({ ...made, dormant: !client.portalEnabled }, 201);
  })

  // Any user (technician or client user)
  .patch("/users/:id", async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    assertCanManage(a.permissions, target.kind);
    await assertMasterGuard(a, { target });
    const p = await body(
      c,
      z.object({
        email: zEmail.optional(),
        name: zName.optional(),
        title: zOptText(120),
        phone: zOptText(40),
        mobile: zPhone,
        roleId: zUuid.nullable().optional(),
        locale: z.enum(["fr", "en"]).optional(),
        notifyEmail: z.boolean().optional(),
        timesheetRequired: z.boolean().optional(),
        active: z.boolean().optional(),
        unlock: z.boolean().optional(),
      }),
    );
    if (p.email && (await emailTaken(p.email, target.id))) throw new HTTPException(409, { message: "email_taken" });
    if (p.roleId !== undefined) await assertRoleFor(p.roleId, target.kind, target.clientId);
    await assertMasterGuard(a, { roleId: p.roleId });
    if (target.id === a.user.id && p.active === false) throw new HTTPException(409, { message: "cannot_disable_self" });
    if (target.kind === "staff" && (p.active !== undefined || p.roleId !== undefined)) {
      await assertAdminRemains({ userId: target.id, active: p.active, roleId: p.roleId });
    }
    const { unlock, ...fields } = p;
    const [u] = await db()
      .update(schema.users)
      .set({ ...fields, ...(unlock ? { lockedUntil: null, failedLogins: 0 } : {}), updatedAt: new Date() })
      .where(eq(schema.users.id, target.id))
      .returning();
    if (p.active === false) {
      await revokeUserSessions(target.id);
      await revokeUserApiKeys(target.id, "deactivated", a.user.id);
    }
    // a link sent to the old address, or to someone turned off, no longer works
    if (p.active === false || (p.email && p.email.toLowerCase() !== target.email.toLowerCase())) await forgetPasswordLinks(target.id);
    await audit(a.user.id, "user.updated", target.id, { ...fields, unlock });
    return c.json((await withOverrides([u]))[0]);
  })
  .post("/users/:id/reset-password", async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    assertCanManage(a.permissions, target.kind);
    await assertMasterGuard(a, { target });
    const password = temporaryPassword();
    await db()
      .update(schema.users)
      .set({ passwordHash: await hashPassword(password), mustChangePassword: true, lockedUntil: null, failedLogins: 0, updatedAt: new Date() })
      .where(eq(schema.users.id, target.id));
    await revokeUserSessions(target.id);
    await revokeUserApiKeys(target.id, "password_reset", a.user.id);
    await forgetPasswordLinks(target.id);
    await audit(a.user.id, "user.password_reset", target.id);
    return c.json({ temporaryPassword: password });
  })
  /** Email a password reset link (the person chooses the new password). */
  .post("/users/:id/send-reset-link", async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    assertCanManage(a.permissions, target.kind);
    await assertMasterGuard(a, { target });
    if (!target.active) throw new HTTPException(409, { message: "user_inactive" });
    // Development without a mail server prints the email to the console
    if (config.production && !(await mailConfigured())) throw new HTTPException(409, { message: "mail_not_configured" });
    if (!(await sendPasswordLink(target, "reset", c))) throw new HTTPException(502, { message: "mail_failed" });
    await audit(a.user.id, "user.reset_link_sent", target.id);
    return c.json({ ok: true });
  })
  .post("/users/:id/reset-mfa", async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    assertCanManage(a.permissions, target.kind);
    await assertMasterGuard(a, { target });
    await db()
      .update(schema.users)
      .set({ mfaEnabled: false, mfaSecret: null, mfaLastStep: null, updatedAt: new Date() })
      .where(eq(schema.users.id, target.id));
    await revokeUserSessions(target.id);
    await revokeUserApiKeys(target.id, "mfa_reset", a.user.id);
    // the phones that approved sign-ins are removed with it (a lost phone is the usual reason)
    await revokeDevices(target.id);
    await audit(a.user.id, "user.mfa_reset", target.id);
    return c.json({ ok: true });
  })
  /**
   * Microsoft 365 for a technician (master administrators: the organisation
   * access reads any calendar of AKAB): sync on / off (the right
   * tickets.o365 on top of the role), and the calendars shown in their
   * planning with what each shows.
   */
  .get("/users/:id/o365", requirePermission("admin.o365"), async (c) => {
    const target = await staffTarget(c.req.param("id"));
    return c.json(await o365View(target));
  })
  .put("/users/:id/o365", requirePermission("admin.o365"), async (c) => {
    const a = auth(c);
    const target = await staffTarget(c.req.param("id"));
    const p = await body(c, z.object({ enabled: z.boolean(), mailbox: zEmail.nullable().optional() }));
    // the role decides by default; the switch adds or removes the right for this person only
    await db().delete(schema.userPermissions).where(and(eq(schema.userPermissions.userId, target.id), eq(schema.userPermissions.permission, "tickets.o365")));
    const byRole = (await permissionsOf(target)).includes("tickets.o365");
    if (p.enabled !== byRole) await db().insert(schema.userPermissions).values({ userId: target.id, permission: "tickets.o365", effect: p.enabled ? "allow" : "deny" });
    if (p.mailbox !== undefined) await db().update(schema.users).set({ o365Email: p.mailbox, updatedAt: new Date() }).where(eq(schema.users.id, target.id));
    await audit(a.user.id, "user.o365", target.id, { enabled: p.enabled, mailbox: p.mailbox });
    return c.json(await o365View(await getUser(target.id)));
  })
  /** The calendars of a mailbox, to choose one: through its owner's sign-in, or the organisation access. */
  .get("/users/:id/o365/calendars", requirePermission("admin.o365"), async (c) => {
    await staffTarget(c.req.param("id"));
    const q = z.object({ source: z.enum(["user", "app"]), ownerId: zUuid.optional(), mailbox: zEmail.optional() }).parse(c.req.query());
    try {
      if (q.source === "user") {
        const conn = await signInOf(q.ownerId ?? "");
        if (!conn) throw new HTTPException(409, { message: "o365_not_signed_in" });
        return c.json(await asConnection(q.ownerId!, () => listCalendars(conn.email)));
      }
      if (!q.mailbox) throw new HTTPException(400, { message: "Validation failed" });
      return c.json(await listCalendars(q.mailbox));
    } catch (err) {
      if (err instanceof O365Error) throw new HTTPException(err.code === "not_found" ? 404 : 502, { message: `o365_${err.code}` });
      throw err;
    }
  })
  /** Show a calendar in this technician's planning. */
  .post("/users/:id/calendar-links", requirePermission("admin.o365"), async (c) => {
    const a = auth(c);
    const target = await staffTarget(c.req.param("id"));
    const p = await body(
      c,
      z.object({
        source: z.enum(["user", "app"]),
        ownerId: zUuid.optional(),
        mailbox: zEmail.optional(),
        calendarId: z.string().min(1).max(400).nullable().optional(),
        calendarName: z.string().trim().max(200).nullable().optional(),
        display: z.enum(["details", "busy"]),
        push: z.boolean().default(false),
      }),
    );
    let label: string;
    if (p.source === "user") {
      const owner = p.ownerId ? await getUser(p.ownerId).catch(() => null) : null;
      if (!owner || owner.kind !== "staff") throw new HTTPException(400, { message: "Validation failed" });
      if (!(await signInOf(owner.id))) throw new HTTPException(409, { message: "o365_not_signed_in" });
      label = owner.name;
    } else {
      if (!p.mailbox) throw new HTTPException(400, { message: "Validation failed" });
      if (!(await o365Ready())) throw new HTTPException(409, { message: "o365_not_configured" });
      const [owner] = await db().select().from(schema.users).where(sql`lower(${schema.users.email}) = ${p.mailbox.toLowerCase()} or lower(${schema.users.o365Email}) = ${p.mailbox.toLowerCase()}`);
      label = owner?.name ?? p.mailbox;
      p.ownerId = owner?.id;
    }
    const [{ n }] = await db().select({ n: sql<number>`count(*)::int` }).from(schema.calendarLinks).where(eq(schema.calendarLinks.technicianId, target.id));
    if (n >= 20) throw new HTTPException(409, { message: "too_many" });
    // one calendar receives the technician's blocks
    if (p.push) await db().update(schema.calendarLinks).set({ push: false }).where(eq(schema.calendarLinks.technicianId, target.id));
    const [row] = await db()
      .insert(schema.calendarLinks)
      .values({
        technicianId: target.id,
        source: p.source,
        ownerId: p.ownerId ?? null,
        mailbox: p.source === "app" ? p.mailbox!.toLowerCase() : null,
        calendarId: p.calendarId ?? null,
        calendarName: p.calendarName ?? null,
        label,
        display: p.display,
        push: p.push,
        createdBy: a.user.id,
      })
      .returning();
    await audit(a.user.id, "calendar.linked", target.id, { linkId: row.id, source: row.source, ownerId: row.ownerId, mailbox: row.mailbox, display: row.display, push: row.push });
    return c.json(await o365View(target), 201);
  })
  .patch("/calendar-links/:linkId", requirePermission("admin.o365"), async (c) => {
    const a = auth(c);
    const link = await calendarLink(c.req.param("linkId"));
    const p = await body(c, z.object({ display: z.enum(["details", "busy"]).optional(), push: z.boolean().optional() }));
    if (p.push) await db().update(schema.calendarLinks).set({ push: false }).where(eq(schema.calendarLinks.technicianId, link.technicianId));
    await db().update(schema.calendarLinks).set({ ...p, updatedAt: new Date() }).where(eq(schema.calendarLinks.id, link.id));
    await audit(a.user.id, "calendar.link_updated", link.technicianId, { linkId: link.id, ...p });
    return c.json(await o365View(await getUser(link.technicianId)));
  })
  .delete("/calendar-links/:linkId", requirePermission("admin.o365"), async (c) => {
    const a = auth(c);
    const link = await calendarLink(c.req.param("linkId"));
    await db().delete(schema.calendarLinks).where(eq(schema.calendarLinks.id, link.id));
    await audit(a.user.id, "calendar.unlinked", link.technicianId, { linkId: link.id });
    return c.json(await o365View(await getUser(link.technicianId)));
  })

  /** A client user's other companies (of their chain) they may enter, and the companies they could be given (lib/clientGrants.ts). */
  .get("/users/:id/grants", requirePermission("admin.clients"), async (c) => {
    const target = await getUser(zUuid.parse(c.req.param("id")));
    if (target.kind !== "client" || !target.clientId) throw new HTTPException(400, { message: "not_client_user" });
    return c.json(await grantsView(target));
  })

  /** Replaces the whole set of companies a client user may enter: each in their chain, with a role of that company. */
  .put("/users/:id/grants", requirePermission("admin.clients"), async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    if (target.kind !== "client" || !target.clientId) throw new HTTPException(400, { message: "not_client_user" });
    const { grants } = await body(c, z.object({ grants: z.array(z.object({ clientId: zUuid, roleId: zUuid, overrides: z.array(z.object({ permission: z.string().max(100), effect: z.enum(["allow", "deny"]) })).max(400).default([]) })).max(20) }));
    const ids = grants.map((g) => g.clientId);
    if (new Set(ids).size !== ids.length) throw new HTTPException(400, { message: "duplicate_company" });
    const d = db();
    for (const g of grants) {
      const [company] = await d.select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, g.clientId));
      const [role] = await d.select().from(schema.roles).where(eq(schema.roles.id, g.roleId));
      if (!company || !role) throw new HTTPException(404, { message: "not_found" });
      if (g.clientId === target.clientId) throw new HTTPException(400, { message: "is_home_company" });
      if (role.audience !== "client" || !role.clientId || (role.clientId !== g.clientId && !(await ancestorsOf(g.clientId)).includes(role.clientId))) throw new HTTPException(400, { message: "invalid_role" });
    }
    const chain = await chainOf(target.clientId);
    if (grants.some((g) => !chain.some((x) => x.id === g.clientId))) throw new HTTPException(400, { message: "company_not_in_chain" });
    // manual adjustments: only real client rights, once each
    const clientKeys = new Set(MODULES.filter((m) => m.audience === "client").flatMap((m) => m.permissions.map((p) => p.key as string)));
    for (const g of grants) {
      const keys = g.overrides.map((o) => o.permission);
      if (new Set(keys).size !== keys.length || keys.some((k) => !clientKeys.has(k))) throw new HTTPException(400, { message: "invalid_permission" });
    }
    const before = (await grantsOf(target.id)).map((g) => ({ clientId: g.clientId, roleId: g.roleId }));
    await d.transaction(async (tx) => {
      await tx.delete(schema.clientUserGrants).where(eq(schema.clientUserGrants.userId, target.id));
      await tx.delete(schema.clientGrantOverrides).where(eq(schema.clientGrantOverrides.userId, target.id));
      const adj = grants.flatMap((g) => g.overrides.map((o) => ({ userId: target.id, clientId: g.clientId, permission: o.permission, effect: o.effect })));
      if (adj.length) await tx.insert(schema.clientGrantOverrides).values(adj);
      if (grants.length) {
        await tx.insert(schema.clientUserGrants).values(grants.map((g) => ({ userId: target.id, clientId: g.clientId, roleId: g.roleId, createdBy: a.user.id })));
      }
      // a session working as a company no longer granted goes back home on its next request
      const keep = new Set(ids);
      const sessions = await tx.select({ id: schema.sessions.id, active: schema.sessions.activeClientId }).from(schema.sessions).where(eq(schema.sessions.userId, target.id));
      for (const s of sessions) {
        if (s.active && !keep.has(s.active)) await tx.update(schema.sessions).set({ activeClientId: null }).where(eq(schema.sessions.id, s.id));
      }
    });
    await audit(a.user.id, "admin.grants_set", target.id, { before, after: grants.map((g) => ({ clientId: g.clientId, roleId: g.roleId, overrides: g.overrides })) });
    return c.json(await grantsView(target));
  })

  /** Rights granted or denied directly to this user (on top of the role). */
  .put("/users/:id/permissions", requirePermission("admin.roles", "admin.clients"), async (c) => {
    const a = auth(c);
    const target = await getUser(zUuid.parse(c.req.param("id")));
    assertCanManage(a.permissions, target.kind);
    // a technician's rights are for who manages roles; a client user's, for who manages the clients
    if (target.kind === "staff" && !a.permissions.includes("admin.roles")) throw new HTTPException(403, { message: "Forbidden" });
    await assertMasterGuard(a, { target });
    const { overrides } = await body(
      c,
      z.object({
        overrides: z
          .array(z.object({ key: z.string(), effect: z.enum(["allow", "deny"]) }))
          .max(200),
      }),
    );
    const allowed = new Set<string>(permissionsFor(target.kind));
    const clean: Override[] = [];
    for (const o of overrides) {
      if (!isPermissionKey(o.key) || !allowed.has(o.key)) throw new HTTPException(400, { message: "invalid_permission" });
      clean.push({ key: o.key, effect: o.effect });
    }
    if (target.kind === "staff") await assertAdminRemains({ userId: target.id, overrides: clean });
    await db().delete(schema.userPermissions).where(eq(schema.userPermissions.userId, target.id));
    if (clean.length) {
      await db()
        .insert(schema.userPermissions)
        .values(clean.map((o) => ({ userId: target.id, permission: o.key, effect: o.effect })));
    }
    await audit(a.user.id, "user.permissions", target.id, { overrides: clean });
    return c.json({ ok: true });
  })

  // Roles
  .get("/roles", requirePermission("admin.roles", "admin.staff", "admin.clients"), async (c) => {
    const rows = await db()
      .select({
        role: schema.roles,
        userCount: sql<number>`(select count(*)::int from users u where case when "roles"."slug" = 'client-default' then u.client_id = "roles"."client_id" else (u.role_id = "roles"."id" or exists (select 1 from user_roles ur where ur.user_id = u.id and ur.role_id = "roles"."id")) end)`,
      })
      .from(schema.roles)
      .orderBy(desc(schema.roles.isSystem), asc(schema.roles.name));
    return c.json(rows.map((r) => ({ ...r.role, userCount: r.userCount })));
  })
  /** A client's own roles (made from the built-in ones the first time), with how many people hold each. */
  .get("/clients/:id/roles", requirePermission("admin.clients"), async (c) => {
    const id = zUuid.parse(c.req.param("id"));
    const [client] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, id));
    if (!client) throw new HTTPException(404, { message: "not_found" });
    await ensureClientRoles(id);
    // its own roles, then the ones of its parent companies (shared down to it, edited at the parent)
    const owners = [id, ...(await ancestorsOf(id))];
    const rows = await db()
      .select({ role: schema.roles, owner: schema.clients.name, userCount: sql<number>`(select count(*)::int from users u where case when "roles"."slug" = 'client-default' then u.client_id = "roles"."client_id" else (u.role_id = "roles"."id" or exists (select 1 from user_roles ur where ur.user_id = u.id and ur.role_id = "roles"."id")) end)` })
      .from(schema.roles)
      .innerJoin(schema.clients, eq(schema.clients.id, schema.roles.clientId))
      .where(inArray(schema.roles.clientId, owners))
      .orderBy(desc(schema.roles.isSystem), asc(schema.roles.name));
    const out = rows.map((r) => ({ ...r.role, userCount: r.userCount, inherited: r.role.clientId !== id, ownerName: r.owner }));
    return c.json([...out.filter((r) => !r.inherited), ...out.filter((r) => r.inherited)]);
  })
  .post("/roles", requirePermission("admin.roles", "admin.clients"), async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        name: zName,
        description: zOptText(300),
        audience: z.enum(["staff", "client"]),
        /** A client role belongs to one client */
        clientId: zUuid.optional(),
        permissions: z.array(z.string()).max(200),
      }),
    );
    // technician roles: who manages roles · a client's roles: who manages clients
    if (p.audience === "staff") {
      if (!a.permissions.includes("admin.roles")) throw new HTTPException(403, { message: "Forbidden" });
      if (p.clientId) throw new HTTPException(400, { message: "invalid_role" });
    } else {
      if (!a.permissions.includes("admin.clients")) throw new HTTPException(403, { message: "Forbidden" });
      if (!p.clientId) throw new HTTPException(400, { message: "invalid_role" });
    }
    if (p.clientId) {
      const [client] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, p.clientId));
      if (!client) throw new HTTPException(404, { message: "not_found" });
    }
    const allowed = new Set<string>(permissionsFor(p.audience));
    if (p.permissions.some((k) => !allowed.has(k))) throw new HTTPException(400, { message: "invalid_permission" });
    const [row] = await db()
      .insert(schema.roles)
      .values({ name: p.name, description: p.description ?? null, audience: p.audience, clientId: p.clientId ?? null, permissions: [...new Set(p.permissions)] })
      .returning();
    await audit(a.user.id, "role.created", row.id, { name: row.name, permissions: row.permissions, clientId: row.clientId });
    return c.json({ ...row, userCount: 0 }, 201);
  })
  .patch("/roles/:id", requirePermission("admin.roles", "admin.clients"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, id));
    if (!role) throw new HTTPException(404, { message: "not_found" });
    assertCanManageRole(a.permissions, role);
    if (role.locked) throw new HTTPException(409, { message: "role_locked" });
    const p = await body(
      c,
      z.object({
        name: zName.optional(),
        description: zOptText(300),
        permissions: z.array(z.string()).max(200).optional(),
      }),
    );
    if (p.permissions) {
      const allowed = new Set<string>(permissionsFor(role.audience));
      if (p.permissions.some((k) => !allowed.has(k))) throw new HTTPException(400, { message: "invalid_permission" });
      p.permissions = [...new Set(p.permissions)];
      if (role.audience === "staff") await assertAdminRemains({ role: { id: role.id, permissions: p.permissions } });
    }
    const [row] = await db()
      .update(schema.roles)
      .set({ ...p, updatedAt: new Date() })
      .where(eq(schema.roles.id, id))
      .returning();
    await audit(a.user.id, "role.updated", id, { ...p, clientId: role.clientId });
    return c.json(row);
  })
  .delete("/roles/:id", requirePermission("admin.roles", "admin.clients"), async (c) => {
    const a = auth(c);
    const id = zUuid.parse(c.req.param("id"));
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.id, id));
    if (!role) throw new HTTPException(404, { message: "not_found" });
    assertCanManageRole(a.permissions, role);
    if (role.isSystem) throw new HTTPException(409, { message: "role_system" });
    const [{ n }] = await db()
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.users)
      .where(sql`${schema.users.roleId} = ${id} or exists (select 1 from user_roles ur where ur.user_id = ${schema.users.id} and ur.role_id = ${id})`);
    if (n > 0) throw new HTTPException(409, { message: "role_in_use" });
    await db().delete(schema.roles).where(and(eq(schema.roles.id, id), eq(schema.roles.isSystem, false)));
    await audit(a.user.id, "role.deleted", id, { name: role.name, clientId: role.clientId });
    return c.json({ ok: true });
  })
  // Activity
  .get("/audit", requirePermission("admin.roles", "admin.staff", "admin.clients", "admin.integrations", "admin.email"), async (c) => {
    const rows = await db()
      .select({ log: schema.auditLog, actor: schema.users.name })
      .from(schema.auditLog)
      .leftJoin(schema.users, eq(schema.users.id, schema.auditLog.actorId))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(100);
    return c.json(rows.map((r) => ({ ...r.log, actorName: r.actor })));
  })
  /** Server health: is the app up, how long, the database, the memory, who is using it, and the last test of each integration. Nothing secret. */
  .get("/health", requirePermission("admin.staff", "admin.integrations"), async (c) => {
    const d = db();
    const t0 = Date.now();
    let dbOk = true;
    let dbMb: number | null = null;
    try {
      const r = await d.execute(sql`select pg_database_size(current_database())::bigint as bytes`);
      const row = ((r as unknown as { rows?: { bytes: string | number }[] }).rows ?? (r as unknown as { bytes: string | number }[]))[0];
      dbMb = row ? Math.round(Number(row.bytes) / 1048576) : null;
    } catch {
      dbOk = false;
    }
    const latencyMs = Date.now() - t0;
    const count = async (q: ReturnType<typeof sql>) => {
      try {
        const r = await d.execute(q);
        const row = ((r as unknown as { rows?: { n: number }[] }).rows ?? (r as unknown as { n: number }[]))[0];
        return Number(row?.n ?? 0);
      } catch {
        return null;
      }
    };
    const integrationRows = await d.select().from(schema.integrations);
    const m = process.memoryUsage();
    return c.json({
      ok: dbOk,
      now: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      node: process.version,
      environment: config.production ? "production" : "development",
      memory: { rssMb: Math.round(m.rss / 1048576), heapUsedMb: Math.round(m.heapUsed / 1048576), heapTotalMb: Math.round(m.heapTotal / 1048576) },
      db: { ok: dbOk, latencyMs, sizeMb: dbMb },
      mailConfigured: await mailConfigured(),
      counts: {
        staff: await count(sql`select count(*)::int as n from users where kind = 'staff' and active`),
        clientUsers: await count(sql`select count(*)::int as n from users where kind = 'client' and active`),
        clients: await count(sql`select count(*)::int as n from clients where active`),
        sessions: await count(sql`select count(*)::int as n from sessions where expires_at > now()`),
      },
      integrations: integrationRows
        .filter((r) => !r.provider.startsWith("workflow:") && !["crm.layout", "billing", "pipeline", "invoice.mail", "time.reports", "vendor.forecast", "proj", "meetings"].includes(r.provider))
        .map((r) => {
          const last = (r.config as { lastTest?: { ok: boolean; at: string; error?: string } } | null)?.lastTest ?? null;
          return { provider: r.provider, enabled: r.enabled, lastTest: last ? { ok: last.ok, at: last.at, error: last.ok ? undefined : (last.error ?? "").slice(0, 160) } : null };
        })
        .sort((x, y) => x.provider.localeCompare(y.provider)),
    });
  });
