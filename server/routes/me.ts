import { WHATS_NEW } from "../../shared/whatsnew.ts";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.ts";
import { auth, requireAuth, type AppEnv, type AuthContext } from "../lib/auth.ts";
import { body, zName, zOptText, zPhone } from "../lib/validate.ts";
import { o365Ready } from "../lib/o365.ts";
import { SYSTEM_ROLES } from "../../shared/permissions.ts";
import { companiesOf } from "../lib/clientGrants.ts";

/** A client user's companies (home first) when they may enter more than one; null otherwise. */
async function clientCompaniesOf(a: AuthContext) {
  if (a.viewAs || a.realUser.kind !== "client") return null;
  const companies = await companiesOf(a.realUser);
  return companies.length > 1 ? companies : null;
}

export type Me = Awaited<ReturnType<typeof loadMe>>;

export async function loadMe(a: AuthContext) {
  const u = a.user;
  const d = db();
  const [role] = u.roleId ? await d.select().from(schema.roles).where(eq(schema.roles.id, u.roleId)) : [];
  const [client] = u.clientId ? await d.select().from(schema.clients).where(eq(schema.clients.id, u.clientId)) : [];
  const [prefs] = await d.select().from(schema.userPreferences).where(eq(schema.userPreferences.userId, u.id));
  const sys = role?.slug ? SYSTEM_ROLES.find((r) => r.slug === role.slug) : undefined;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    kind: u.kind,
    title: u.title,
    phone: u.phone,
    mobile: u.mobile,
    /** Outlook calendar: allowed by an admin, and the integration on */
    o365: a.permissions.includes("tickets.o365") ? { mailbox: u.o365Email ?? u.email, active: u.kind === "staff" && (await o365Ready()) } : null,
    locale: u.locale,
    notifyEmail: u.notifyEmail,
    mfaEnabled: u.mfaEnabled,
    role: role ? { id: role.id, slug: role.slug, name: role.name, nameEn: sys?.name.en ?? role.name } : null,
    client: client ? { id: client.id, name: client.name } : null,
    permissions: a.permissions,
    isAdmin: a.isAdmin,
    /** Set while a technician views the portal as a client (read only). */
    viewAs: a.viewAs,
    realUser: a.viewAs ? { name: a.realUser.name, email: a.realUser.email } : null,
    /** Fills in a weekly timesheet (otherwise the Timesheets entry is hidden, unless they manage everyone's) */
    timesheetRequired: u.timesheetRequired,
    /** The company the session works as now (a client user who entered another company through a grant; the home one otherwise) */
    activeClientId: u.clientId ?? null,
    /** The companies a client user may enter (home first), only when there are more than one */
    clientCompanies: await clientCompaniesOf(a),
    preferences: { sortDefaults: prefs?.sortDefaults ?? {}, dashboard: prefs?.dashboard ?? null, theme: prefs?.theme ?? "dark", outlook: prefs?.outlook ?? false, bankHours: prefs?.bankHoursDefault ?? false, ticketLayout: prefs?.ticketLayout ?? null, notify: prefs?.notifyDefaults ?? { email: true, sms: false, teams: false }, pushDetails: prefs?.pushDetails ?? false, navFavorites: prefs?.navFavorites ?? [], launcherPins: prefs?.launcherPins ?? [], look: prefs?.look ?? null },
  };
}

const widget = z.object({
  id: z.string().min(1).max(60),
  type: z.string().min(1).max(60),
  size: z.enum(["sm", "md", "lg"]),
});

export const meRoutes = new Hono<AppEnv>()
  .use(requireAuth)
  .get("/", async (c) => c.json(await loadMe(auth(c))))

  .patch("/", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        name: zName.optional(),
        title: zOptText(120),
        phone: zOptText(40),
        mobile: zPhone,
        locale: z.enum(["fr", "en"]).optional(),
        notifyEmail: z.boolean().optional(),
      }),
    );
    await db()
      .update(schema.users)
      .set({ ...p, updatedAt: new Date() })
      .where(eq(schema.users.id, a.user.id));
    return c.json({ ok: true });
  })

  /** What's new: the revisions (shared/whatsnew.ts) and the newest one this person has read */
  .get("/whatsnew", async (c) => {
    const a = auth(c);
    const [p] = await db().select({ seen: schema.userPreferences.whatsNewSeen }).from(schema.userPreferences).where(eq(schema.userPreferences.userId, a.user.id));
    return c.json({ entries: WHATS_NEW, latest: WHATS_NEW[0]?.id ?? null, seen: p?.seen ?? null });
  })

  .put("/whatsnew/seen", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ id: z.string().max(40) }));
    if (!WHATS_NEW.some((e) => e.id === p.id)) throw new HTTPException(400, { message: "unknown_revision" });
    await db()
      .insert(schema.userPreferences)
      .values({ userId: a.user.id, whatsNewSeen: p.id })
      .onConflictDoUpdate({ target: schema.userPreferences.userId, set: { whatsNewSeen: p.id, updatedAt: new Date() } });
    return c.json({ ok: true });
  })

  .put("/preferences", async (c) => {
    const a = auth(c);
    const p = await body(
      c,
      z.object({
        dashboard: z.array(widget).max(40).nullable().optional(),
        theme: z.enum(["dark", "light", "system"]).optional(),
        outlook: z.boolean().optional(),
        /** Hours worked are banked by default */
        bankHours: z.boolean().optional(),
        /** Channels ticked by default when notifying a technician */
        notify: z.object({ email: z.boolean(), sms: z.boolean(), teams: z.boolean() }).optional(),
        /** The phone's lock screen shows the detail of a notification */
        pushDetails: z.boolean().optional(),
        /** The tickets list's default view */
        ticketLayout: z.enum(["standard", "kanban", "compact"]).optional(),
        /** Sidebar favourites: module keys, in order (unknown keys are only hidden by the sidebar) */
        navFavorites: z.array(z.string().regex(/^[a-z][a-zA-Z0-9-]{0,39}$/)).max(30).optional(),
        /** The launcher's own pinned apps (Mes apps) */
        launcherPins: z.array(z.string().regex(/^[a-z][a-zA-Z0-9-]{0,39}$/)).max(60).optional(),
        /** The look opened by default on this account */
        look: z.enum(["classic", "launcher"]).optional(),
        /** The sort a list opens on, by view (a null value goes back to the default, the checkpoint) */
        sortDefaults: z.record(z.string().regex(/^[a-z][a-zA-Z0-9.:_-]{0,59}$/), z.string().max(40).nullable()).optional(),
      }),
    );
    if (p.outlook && !a.permissions.includes("outlook.view")) throw new HTTPException(403, { message: "forbidden" });
    let sortDefaults: Record<string, string> | undefined;
    if (p.sortDefaults) {
      const [cur] = await db().select({ s: schema.userPreferences.sortDefaults }).from(schema.userPreferences).where(eq(schema.userPreferences.userId, a.user.id));
      sortDefaults = { ...(cur?.s ?? {}) };
      for (const [k, v] of Object.entries(p.sortDefaults)) if (v === null) delete sortDefaults[k];
      else sortDefaults[k] = v;
      if (Object.keys(sortDefaults).length > 60) throw new HTTPException(400, { message: "too_many" });
    }
    await db()
      .insert(schema.userPreferences)
      .values({ userId: a.user.id, dashboard: p.dashboard ?? null, theme: p.theme ?? null, outlook: p.outlook ?? false, bankHoursDefault: p.bankHours ?? false, ...(p.notify ? { notifyDefaults: p.notify } : {}), ...(p.pushDetails !== undefined ? { pushDetails: p.pushDetails } : {}), ...(p.ticketLayout !== undefined ? { ticketLayout: p.ticketLayout } : {}), ...(p.navFavorites ? { navFavorites: [...new Set(p.navFavorites)] } : {}), ...(p.launcherPins ? { launcherPins: [...new Set(p.launcherPins)] } : {}), ...(p.look ? { look: p.look } : {}), ...(sortDefaults ? { sortDefaults } : {}) })
      .onConflictDoUpdate({
        target: schema.userPreferences.userId,
        set: {
          ...(p.dashboard !== undefined ? { dashboard: p.dashboard } : {}),
          ...(p.theme !== undefined ? { theme: p.theme } : {}),
          ...(p.outlook !== undefined ? { outlook: p.outlook } : {}),
          ...(p.bankHours !== undefined ? { bankHoursDefault: p.bankHours } : {}),
          ...(p.notify !== undefined ? { notifyDefaults: p.notify } : {}),
          ...(p.pushDetails !== undefined ? { pushDetails: p.pushDetails } : {}),
          ...(p.ticketLayout !== undefined ? { ticketLayout: p.ticketLayout } : {}),
          ...(p.navFavorites !== undefined ? { navFavorites: [...new Set(p.navFavorites)] } : {}),
          ...(p.launcherPins !== undefined ? { launcherPins: [...new Set(p.launcherPins)] } : {}),
          ...(p.look !== undefined ? { look: p.look } : {}),
          ...(sortDefaults ? { sortDefaults } : {}),
          updatedAt: new Date(),
        },
      });
    return c.json({ ok: true });
  })
  /** The order the person put the items of a list in (their own "custom" sort): keys, first to last */
  .get("/sort-order", async (c) => {
    const a = auth(c);
    const scope = z.string().min(1).max(120).parse(c.req.query("scope"));
    const rows = await db().select({ k: schema.userSortOrders.itemKey }).from(schema.userSortOrders).where(and(eq(schema.userSortOrders.userId, a.user.id), eq(schema.userSortOrders.scope, scope))).orderBy(asc(schema.userSortOrders.position));
    return c.json({ keys: rows.map((r) => r.k) });
  })
  .put("/sort-order", async (c) => {
    const a = auth(c);
    const p = await body(c, z.object({ scope: z.string().min(1).max(120), keys: z.array(z.string().min(1).max(80)).max(500) }));
    const keys = [...new Set(p.keys)];
    await db().transaction(async (tx) => {
      await tx.delete(schema.userSortOrders).where(and(eq(schema.userSortOrders.userId, a.user.id), eq(schema.userSortOrders.scope, p.scope)));
      if (keys.length) await tx.insert(schema.userSortOrders).values(keys.map((itemKey, position) => ({ userId: a.user.id, scope: p.scope, itemKey, position })));
    });
    return c.json({ keys });
  });
