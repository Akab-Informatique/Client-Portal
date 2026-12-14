import { and, eq, isNull, like, sql } from "drizzle-orm";
import { ensureProcessRoot } from "../lib/processMap.ts";
import { clientRoleId, ensureAllClientRoles } from "../lib/clientRoles.ts";
import { ensureBuiltinReports } from "../lib/reports.ts";
import { db, schema } from "./index.ts";
import { config } from "../config.ts";
import { hashPassword, temporaryPassword, passwordProblem } from "../lib/crypto.ts";
import { TECH_TIME_SKU } from "../../shared/quotes.ts";
import { MASTER_ONLY, MASTER_ROLE, SYSTEM_ROLES, permissionsFor } from "../../shared/permissions.ts";

/**
 * Idempotent startup tasks:
 * - predefined roles exist (Administrator always gets every staff right, so
 *   new modules are granted to admins automatically)
 * - a first administrator exists (ADMIN_EMAIL / ADMIN_PASSWORD, or a random
 *   one-time password printed to the log)
 * - development only: demo clients, users and messages
 */
/** Names shown in the UI come from i18n (dashboards.builtin.<slug>). */
/** Built-in dashboards, in menu order. "akab" is everyone's default. */
export const BUILTIN_DASHBOARDS = [
  { slug: "akab", name: "Akab", visibility: "team" },
  { slug: "security", name: "Sécurité", visibility: "admins" },
  { slug: "clients", name: "Clients", visibility: "admins" },
  { slug: "finance", name: "Finances", visibility: "admins" },
] as const;

export async function seed(): Promise<void> {
  const d = db();
  // the product that marks technician hours on a quote (its SKU is what "hours sold" is read from when a quote becomes a project)
  await d
    .insert(schema.storeProducts)
    .values({ sku: TECH_TIME_SKU, name: "Temps de technicien", description: "Heures de travail des techniciens (heures vendues au projet)", category: "Services", priceCents: 10000 })
    .onConflictDoNothing();
  for (const r of SYSTEM_ROLES) {
    // client roles are per client (made by ensureAllClientRoles below): these are only their starting point
    if (r.audience === "client") continue;
    const [existing] = await d.select().from(schema.roles).where(and(eq(schema.roles.slug, r.slug), isNull(schema.roles.clientId)));
    if (!existing) {
      await d.insert(schema.roles).values({
        slug: r.slug,
        audience: r.audience,
        name: r.name.fr,
        description: r.description.fr,
        permissions: r.permissions,
        defaultsApplied: r.permissions,
        isSystem: true,
        locked: r.locked,
      });
    } else if (r.slug === MASTER_ROLE) {
      await d
        .update(schema.roles)
        // every right, and its name (it cannot be edited)
        .set({ name: r.name.fr, description: r.description.fr, permissions: permissionsFor("staff"), defaultsApplied: permissionsFor("staff"), locked: true, updatedAt: new Date() })
        .where(eq(schema.roles.id, existing.id));
    } else {
      // A right added to this role's defaults (e.g. texts for technicians) is
      // given once; a right an admin removed is not given back.
      const applied = new Set(existing.defaultsApplied ?? []);
      const added = r.permissions.filter((p) => !applied.has(p) && !existing.permissions.includes(p));
      if (added.length || !existing.defaultsApplied) {
        await d
          .update(schema.roles)
          .set({ permissions: [...existing.permissions, ...added], defaultsApplied: r.permissions, updatedAt: new Date() })
          .where(eq(schema.roles.id, existing.id));
      }
    }
  }

  // every client has its own client roles (and users of the old shared ones move to them)
  await ensureAllClientRoles();

  // Projects are archived for now: only administrators keep any project right, clients none
  await lockProjectsToAdmins();
  await lockMasterRights();
  await ensureProcessRoot();
  // dev only: a demo fleet to look at the HexaPulse page (never in tests or production)
  if (config.seedDemo && !config.production && process.env.NODE_ENV !== "test") await seedFleetDemo();

  // Built-in dashboards: empty, administrators only until an admin shares them
  for (const b of BUILTIN_DASHBOARDS) {
    const [existing] = await d.select({ id: schema.dashboards.id }).from(schema.dashboards).where(eq(schema.dashboards.slug, b.slug));
    if (!existing) await d.insert(schema.dashboards).values({ slug: b.slug, name: b.name, visibility: b.visibility });
  }

  // Built-in reports (the portal usage, monthly, no channels): made once, in production as well
  await ensureBuiltinReports();

  const [{ count }] = await d
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.users)
    .where(eq(schema.users.kind, "staff"));
  if (count > 0) return;

  const adminRole = await roleBySlug(MASTER_ROLE);
  const demo = config.seedDemo && !config.production;
  const email = config.bootstrap.email || "admin@akab.local";
  if (config.bootstrap.password && config.production && passwordProblem(config.bootstrap.password)) {
    throw new Error("ADMIN_PASSWORD is too short (12 characters minimum): leave it empty to get a one-time password in the log");
  }
  const password = config.bootstrap.password || (demo ? "akab-dev-password" : temporaryPassword());
  await d.insert(schema.users).values({
    email,
    name: config.bootstrap.name,
    kind: "staff",
    roleId: adminRole,
    passwordHash: await hashPassword(password),
    // ADMIN_PASSWORD stays in .env: it is only a first password, changed at the first sign-in
    mustChangePassword: !demo,
    title: "Administrateur",
  });
  if (config.bootstrap.password) {
    console.log(`[seed] first administrator created: ${email} (password from ADMIN_PASSWORD)`);
  } else {
    console.log(`[seed] first administrator created: ${email}  one-time password: ${password}`);
    console.log("[seed] sign in, set up MFA and change the password, then clear your log history.");
  }

  if (demo) {
    await seedDemo(adminRole);
    if (process.env.NODE_ENV !== "test") await seedFleetDemo();
  }
}

/** True for the rights of the Projets module (staff `projects.*`, client `clientProjects.*`). */
const isProjectRight = (p: string) => p.startsWith("projects.") || p.startsWith("clientProjects.");

/**
 * The projects are an archive while they are rethought: only the administrators (master and global) keep
 * `projects.*`, and clients keep no `clientProjects.*` at all. Run at every start, so a right given back
 * by hand to another role or user is taken away again until this is lifted.
 */
export async function lockProjectsToAdmins(): Promise<void> {
  const d = db();
  const rows = await d.select({ id: schema.roles.id, slug: schema.roles.slug, clientId: schema.roles.clientId, permissions: schema.roles.permissions, defaultsApplied: schema.roles.defaultsApplied }).from(schema.roles);
  const adminIds = new Set<string>();
  for (const r of rows) {
    const admin = !r.clientId && (r.slug === MASTER_ROLE || r.slug === "global-admin");
    if (admin) {
      adminIds.add(r.id);
      continue;
    }
    if (r.permissions.some(isProjectRight)) {
      await d.update(schema.roles).set({ permissions: r.permissions.filter((p) => !isProjectRight(p)), updatedAt: new Date() }).where(eq(schema.roles.id, r.id));
    }
  }
  // rights given to a person directly: the administrators keep theirs, nobody else
  const grants = await d
    .select({ userId: schema.userPermissions.userId, permission: schema.userPermissions.permission, roleId: schema.users.roleId })
    .from(schema.userPermissions)
    .innerJoin(schema.users, eq(schema.users.id, schema.userPermissions.userId));
  for (const g of grants) {
    if (isProjectRight(g.permission) && !(g.roleId && adminIds.has(g.roleId))) {
      await d.delete(schema.userPermissions).where(and(eq(schema.userPermissions.userId, g.userId), eq(schema.userPermissions.permission, g.permission)));
    }
  }
}


/** Rights that can take the portal over stay with the master administrators only: no other role and no personal grant keeps them. */
export async function lockMasterRights(): Promise<void> {
  const d = db();
  const masterIds = new Set<string>();
  for (const r of await d.select({ id: schema.roles.id, slug: schema.roles.slug, clientId: schema.roles.clientId, permissions: schema.roles.permissions }).from(schema.roles)) {
    if (!r.clientId && r.slug === MASTER_ROLE) {
      masterIds.add(r.id);
      continue;
    }
    if (r.permissions.some((p) => MASTER_ONLY.includes(p as never))) {
      await d.update(schema.roles).set({ permissions: r.permissions.filter((p) => !MASTER_ONLY.includes(p as never)), updatedAt: new Date() }).where(eq(schema.roles.id, r.id));
    }
  }
  const grants = await d
    .select({ userId: schema.userPermissions.userId, permission: schema.userPermissions.permission, roleId: schema.users.roleId })
    .from(schema.userPermissions)
    .innerJoin(schema.users, eq(schema.users.id, schema.userPermissions.userId));
  for (const g of grants) {
    if (MASTER_ONLY.includes(g.permission as never) && !(g.roleId && masterIds.has(g.roleId))) {
      await d.delete(schema.userPermissions).where(and(eq(schema.userPermissions.userId, g.userId), eq(schema.userPermissions.permission, g.permission)));
    }
  }
}
async function roleBySlug(slug: string): Promise<string> {
  const [r] = await db().select({ id: schema.roles.id }).from(schema.roles).where(and(eq(schema.roles.slug, slug), isNull(schema.roles.clientId)));
  if (!r) throw new Error(`role ${slug} missing`);
  return r.id;
}

async function seedDemo(adminRoleId: string): Promise<void> {
  const d = db();
  const devPassword = await hashPassword("akab-dev-password");
  const tech = await roleBySlug("technician");
  void adminRoleId;

  await d.insert(schema.users).values({
    email: "tech@akab.local",
    name: "Alex Tremblay",
    kind: "staff",
    roleId: tech,
    passwordHash: devPassword,
    title: "Technicien",
  });

  const demoClients = [
    { name: "Boulangerie Lanaudière", code: "BLAN", email: "info@boulangerie.example", phone: "450-555-0101", portalEnabled: true },
    { name: "Clinique Rawdon", code: "CRAW", email: "admin@clinique.example", phone: "450-555-0102", portalEnabled: true },
    { name: "Transport Joliette", code: "TJOL", email: "it@transport.example", phone: "450-555-0103", portalEnabled: true },
  ];
  const created = await d.insert(schema.clients).values(demoClients).returning();
  for (const [i, cl] of created.entries()) {
    // each client has its own roles
    const clientAdmin = await clientRoleId(cl.id, "client-admin");
    const clientUser = await clientRoleId(cl.id, "client-user");
    await d.insert(schema.users).values([
      {
        email: `responsable${i + 1}@client.example`,
        name: ["Marie Gagnon", "Luc Bergeron", "Sophie Roy"][i],
        kind: "client",
        clientId: cl.id,
        roleId: clientAdmin,
        passwordHash: devPassword,
        title: "Responsable TI",
      },
      {
        email: `employe${i + 1}@client.example`,
        name: ["Jean Côté", "Nadia Fortin", "Paul Ouellet"][i],
        kind: "client",
        clientId: cl.id,
        roleId: clientUser,
        passwordHash: devPassword,
        notifyEmail: false,
      },
    ]);
  }
  const [admin] = await d.select().from(schema.users).where(eq(schema.users.email, config.bootstrap.email || "admin@akab.local"));
  await d.insert(schema.messages).values([
    {
      title: "Bienvenue sur le portail AKAB",
      body: "Votre nouveau portail est en ligne. Vous y trouverez les annonces importantes de votre équipe TI.",
      pinned: true,
      audience: "all",
      authorId: admin?.id,
    },
    {
      title: "Maintenance planifiée — samedi 22 h",
      body: "Mise à jour des pare-feu entre 22 h et minuit. Courte interruption possible de l'accès à distance.",
      pinned: false,
      audience: "all",
      authorId: admin?.id,
    },
  ]);
  console.log("[seed] demo data created (dev). Users: admin@akab.local / tech@akab.local, password akab-dev-password");
}

/**
 * Development only (never in tests or production): a small demo fleet so the HexaPulse page can be looked at — Datto-only, HexaPulse-only,
 * both, offline for days, a nearly full disk, patches waiting, and one agent waiting for its install. Made once (the `demo-` sites mark it).
 */
export async function seedFleetDemo(): Promise<void> {
  const d = db();
  const clients = await d.select({ id: schema.clients.id, code: schema.clients.code }).from(schema.clients);
  const byCode = new Map(clients.map((c) => [c.code, c.id]));
  const [a, b, c] = [byCode.get("BLAN"), byCode.get("CRAW"), byCode.get("TJOL")];
  if (!a || !b || !c) return;
  const [seen] = await d.select({ id: schema.rmmSites.id }).from(schema.rmmSites).where(like(schema.rmmSites.uid, "demo-%")).limit(1);
  if (seen) return;
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  await d.insert(schema.rmmSites).values([
    { uid: "demo-site-blan", name: "Boulangerie — Siège", clientId: a, deviceCount: 3, syncedAt: ago(8) },
    { uid: "demo-site-craw", name: "Clinique — Rawdon", clientId: b, deviceCount: 2, syncedAt: ago(8) },
    { uid: "demo-site-tjol", name: "Transport — Joliette", clientId: c, deviceCount: 1, syncedAt: ago(8) },
  ]);
  const win = { os: "Windows 11 Pro", patchStatus: "FullyPatched", antivirus: "Microsoft Defender", antivirusStatus: "Running" };
  await d.insert(schema.rmmDevices).values([
    { uid: "demo-d1", siteUid: "demo-site-blan", hostname: "BLAN-COMPTA-01", ...win, ip: "192.168.10.21", lastUser: "mgagnon", category: "Desktop", kind: "Workstation", online: true, lastSeen: ago(2), lastReboot: ago(3 * 1440), syncedAt: ago(8) },
    { uid: "demo-d2", siteUid: "demo-site-blan", hostname: "BLAN-SRV-FICHIERS", os: "Windows Server 2019", ip: "192.168.10.5", lastUser: "SYSTEM", category: "Server", kind: "Server", online: false, lastSeen: ago(9 * 1440), patchStatus: "ApprovedPending", patchesPending: 7, rebootRequired: true, antivirus: "", syncedAt: ago(8) },
    { uid: "demo-d3", siteUid: "demo-site-blan", hostname: "BLAN-CAISSE-02", ...win, ip: "192.168.10.34", lastUser: "caisse", category: "Desktop", kind: "Workstation", online: true, lastSeen: ago(1), syncedAt: ago(8) },
    { uid: "demo-d4", siteUid: "demo-site-craw", hostname: "CRAW-RECEPTION", ...win, ip: "10.0.5.12", lastUser: "lbergeron", category: "Laptop", kind: "Laptop", online: true, lastSeen: ago(4), patchStatus: "ApprovedPending", patchesPending: 2, syncedAt: ago(8) },
    { uid: "demo-d5", siteUid: "demo-site-craw", hostname: "CRAW-DOC-PORTABLE", ...win, ip: "10.0.5.40", lastUser: "dr.fortin", category: "Laptop", kind: "Laptop", online: false, lastSeen: ago(2 * 1440), syncedAt: ago(8) },
    { uid: "demo-d6", siteUid: "demo-site-tjol", hostname: "TJOL-REPARTITION", os: "Windows 10 Pro", ip: "172.16.0.9", lastUser: "sroy", category: "Desktop", kind: "Workstation", online: true, lastSeen: ago(6), patchStatus: "FullyPatched", antivirus: "Microsoft Defender", antivirusStatus: "Running", syncedAt: ago(8) },
  ]);
  const agent = { agentVersion: "0.1.0", platform: "Windows", arch: "x64", os: "Windows", osVersion: "11 Pro 23H2" };
  await d.insert(schema.hexapulseAgents).values([
    // the same computers as Datto's d1 and d4: "both" (matched by client + host name)
    { clientId: a, hostname: "blan-compta-01", ...agent, ip: "192.168.10.21", lastUser: "mgagnon", kind: "Workstation", cpu: "Intel Core i5-12500", ramMb: 16384, diskTotalGb: 512, diskFreeGb: 211, lastSeen: ago(0.5) },
    { clientId: b, hostname: "CRAW-RECEPTION", ...agent, ip: "10.0.5.12", lastUser: "lbergeron", kind: "Laptop", cpu: "Intel Core i7-1355U", ramMb: 16384, diskTotalGb: 512, diskFreeGb: 38, lastSeen: ago(1) },
    // HexaPulse only: no Datto agent on it (and a nearly full disk)
    { clientId: b, hostname: "CRAW-MAC-ADMIN", agentVersion: "0.1.0", platform: "macOS", arch: "arm64", os: "macOS", osVersion: "15.1", ip: "10.0.5.77", lastUser: "admin", kind: "Laptop", cpu: "Apple M3", ramMb: 16384, diskTotalGb: 500, diskFreeGb: 22, lastSeen: ago(2) },
    { clientId: c, hostname: "TJOL-LINUX-BACKUP", agentVersion: "0.1.0", platform: "Linux", arch: "x64", os: "Ubuntu", osVersion: "24.04", ip: "172.16.0.20", lastUser: "root", kind: "Server", cpu: "AMD EPYC 7302", ramMb: 32768, diskTotalGb: 2000, diskFreeGb: 900, lastSeen: ago(3) },
    // made in the portal, waiting for the install
    { clientId: c, hostname: "TJOL-NOUVEAU-POSTE", platform: "Windows", os: "Windows", tokenHash: "demo-pending-not-a-real-code" },
  ]);
  console.log("[seed] demo fleet created (dev): Datto + HexaPulse devices for the demo clients");
}
