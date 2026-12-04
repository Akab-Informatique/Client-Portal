import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body, zEmail, zName } from "../lib/validate.ts";
import { defOf, effectiveRow, offTypes, valuesOf } from "../lib/clientIntegrations.ts";
import { GoogleError, google, tempPassword, validKey, type GoogleCreds } from "../lib/googleWorkspace.ts";

/**
 * Client portal › Google Workspace: the signed-in company manages ITS OWN Workspace (users, groups, licenses, shared drives) through the
 * service account it entered in Intégrations. Always the company of the session; every right is granular and given by hand.
 */
/** The typed domain when it really is one, else the delegated admin's own domain (a stray value in that optional field used to break the licenses and the domain checks) */
export function domainOf(typed: string | undefined, adminEmail: string): string {
  const d = (typed ?? "").trim().toLowerCase();
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(d) ? d : (adminEmail.split("@")[1] ?? "").toLowerCase();
}
async function workspace(c: Context<AppEnv>): Promise<{ creds: GoogleCreds; clientId: string; domain: string; adminEmail: string; actor: string }> {
  const a = auth(c);
  if (a.user.kind !== "client" || !a.user.clientId || a.viewAs) throw new HTTPException(403, { message: "Forbidden" });
  const def = defOf("google");
  const { row } = await effectiveRow(a.user.clientId, "google");
  if (!def || !row?.assigned || !row.enabled || (await offTypes()).includes("google")) throw new HTTPException(404, { message: "not_found" });
  const v = valuesOf(row);
  if (!v.serviceAccountKey || !v.adminEmail) throw new HTTPException(409, { message: "not_connected" });
  return { creds: { serviceAccountKey: v.serviceAccountKey, adminEmail: v.adminEmail }, clientId: a.user.clientId, domain: domainOf(v.domain, v.adminEmail), adminEmail: v.adminEmail.toLowerCase(), actor: a.user.id };
}
/** Google's errors become short codes for the screen */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof GoogleError) throw new HTTPException(e.status as 400 | 403 | 404 | 409 | 502, { message: `google_${e.code}` });
    throw e;
  }
}
const limit = (c: Context<AppEnv>, what: string, perHour: number) => {
  if (!rateLimit(`client-google:${what}:${auth(c).user.id}`, perHour, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};
const key = (c: Context<AppEnv>, name = "id") => {
  const k = decodeURIComponent(c.req.param(name) ?? "");
  if (!validKey(k)) throw new HTTPException(400, { message: "invalid_key" });
  return k;
};
const inDomain = (email: string, domain: string) => email.toLowerCase().endsWith(`@${domain}`);
/** The delegated admin is the account the portal works through: it is never locked out, signed out or stripped of its security from here */
async function notTheAdmin(w: { creds: GoogleCreds; adminEmail: string }, k: string) {
  const email = await run(() => google.userEmail(w.creds, k));
  if (email === w.adminEmail) throw new HTTPException(409, { message: "google_protected_account" });
  return email;
}
const optText = (max: number) => z.string().trim().max(max).optional();
const DRIVE_ROLES = z.enum(["organizer", "fileOrganizer", "writer", "commenter", "reader"]);

export const clientGoogleRoutes = new Hono<AppEnv>()
  .get("/status", requirePermission("clientGoogle.view"), async (c) => {
    const w = await workspace(c);
    return c.json({ connected: true, domain: w.domain });
  })

  // ── users
  .get("/users", requirePermission("clientGoogle.view"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 600);
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    return c.json(await run(() => google.users(w.creds, { q: q || undefined, pageToken: c.req.query("page") || undefined })));
  })
  .post("/users", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const p = await body(c, z.object({ givenName: zName, familyName: zName, email: zEmail }));
    if (!inDomain(p.email, w.domain)) throw new HTTPException(400, { message: "google_wrong_domain" });
    const password = tempPassword();
    const user = await run(() => google.createUser(w.creds, { email: p.email.toLowerCase(), givenName: p.givenName, familyName: p.familyName, password }));
    await audit(w.actor, "client_google.user_created", w.clientId, { email: user.email });
    // shown once to the person who made the account (they change it at first sign-in); never stored
    return c.json({ user, temporaryPassword: password }, 201);
  })
  .post("/users/:id/reset-password", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    const email = await run(() => google.userEmail(w.creds, k));
    // the delegated admin is the account the portal works through: never locked out from here
    if (email === w.adminEmail) throw new HTTPException(409, { message: "google_protected_account" });
    const password = tempPassword();
    await run(() => google.resetPassword(w.creds, k, password));
    await audit(w.actor, "client_google.password_reset", w.clientId, { email });
    return c.json({ email, temporaryPassword: password });
  })
  .put("/users/:id/suspended", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    const p = await body(c, z.object({ suspended: z.boolean() }));
    const email = await run(() => google.userEmail(w.creds, k));
    if (email === w.adminEmail) throw new HTTPException(409, { message: "google_protected_account" });
    await run(() => google.setSuspended(w.creds, k, p.suspended));
    await audit(w.actor, p.suspended ? "client_google.user_suspended" : "client_google.user_reactivated", w.clientId, { email });
    return c.json({ ok: true });
  })

  // ── groups and distribution lists
  .get("/groups", requirePermission("clientGoogle.view"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 600);
    return c.json(await run(() => google.groups(w.creds)));
  })
  .post("/groups", requirePermission("clientGoogle.manageGroups"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const p = await body(c, z.object({ email: zEmail, name: zName, description: z.string().trim().max(300).optional() }));
    if (!inDomain(p.email, w.domain)) throw new HTTPException(400, { message: "google_wrong_domain" });
    const g = await run(() => google.createGroup(w.creds, { ...p, email: p.email.toLowerCase() }));
    await audit(w.actor, "client_google.group_created", w.clientId, { email: g.email });
    return c.json(g, 201);
  })
  .delete("/groups/:id", requirePermission("clientGoogle.manageGroups"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    await run(() => google.deleteGroup(w.creds, k));
    await audit(w.actor, "client_google.group_deleted", w.clientId, { group: k });
    return c.json({ ok: true });
  })
  .get("/groups/:id/members", requirePermission("clientGoogle.view"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 600);
    return c.json(await run(() => google.members(w.creds, key(c))));
  })
  .post("/groups/:id/members", requirePermission("clientGoogle.manageGroups"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 120);
    const k = key(c);
    const p = await body(c, z.object({ email: zEmail, role: z.enum(["MEMBER", "MANAGER", "OWNER"]).default("MEMBER") }));
    await run(() => google.addMember(w.creds, k, { email: p.email.toLowerCase(), role: p.role }));
    await audit(w.actor, "client_google.member_added", w.clientId, { group: k, email: p.email, role: p.role });
    return c.json({ ok: true }, 201);
  })
  .delete("/groups/:id/members/:member", requirePermission("clientGoogle.manageGroups"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 120);
    const k = key(c);
    const m = key(c, "member");
    await run(() => google.removeMember(w.creds, k, m));
    await audit(w.actor, "client_google.member_removed", w.clientId, { group: k, member: m });
    return c.json({ ok: true });
  })

  // ── licenses and shared drives
  .get("/licenses", requirePermission("clientGoogle.licenses"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 120);
    return c.json(await run(() => google.licenses(w.creds, w.domain)));
  })
  .get("/drives", requirePermission("clientGoogle.drive"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 120);
    return c.json(await run(() => google.sharedDrives(w.creds)));
  })
  .post("/drives", requirePermission("clientGoogle.manageDrives"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 30);
    const p = await body(c, z.object({ name: zName }));
    const d = await run(() => google.createDrive(w.creds, p.name));
    await audit(w.actor, "client_google.drive_created", w.clientId, { drive: d.id, name: d.name });
    return c.json(d, 201);
  })
  .put("/drives/:id", requirePermission("clientGoogle.manageDrives"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    const p = await body(c, z.object({ name: zName }));
    await run(() => google.renameDrive(w.creds, k, p.name));
    await audit(w.actor, "client_google.drive_renamed", w.clientId, { drive: k, name: p.name });
    return c.json({ ok: true });
  })
  .get("/drives/:id/members", requirePermission("clientGoogle.drive"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 300);
    return c.json(await run(() => google.driveMembers(w.creds, key(c))));
  })
  .post("/drives/:id/members", requirePermission("clientGoogle.manageDrives"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 120);
    const k = key(c);
    const p = await body(c, z.object({ email: zEmail, role: DRIVE_ROLES.default("writer"), type: z.enum(["user", "group"]).default("user") }));
    await run(() => google.addDriveMember(w.creds, k, { email: p.email.toLowerCase(), role: p.role, type: p.type }));
    await audit(w.actor, "client_google.drive_member_added", w.clientId, { drive: k, email: p.email, role: p.role });
    return c.json({ ok: true }, 201);
  })
  .put("/drives/:id/members/:member", requirePermission("clientGoogle.manageDrives"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 120);
    const k = key(c);
    const m = key(c, "member");
    const p = await body(c, z.object({ role: DRIVE_ROLES }));
    await run(() => google.setDriveMemberRole(w.creds, k, m, p.role));
    await audit(w.actor, "client_google.drive_member_role", w.clientId, { drive: k, member: m, role: p.role });
    return c.json({ ok: true });
  })
  .delete("/drives/:id/members/:member", requirePermission("clientGoogle.manageDrives"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 120);
    const k = key(c);
    const m = key(c, "member");
    await run(() => google.removeDriveMember(w.creds, k, m));
    await audit(w.actor, "client_google.drive_member_removed", w.clientId, { drive: k, member: m });
    return c.json({ ok: true });
  })

  // ── one user, in detail: information, aliases, groups, security
  .get("/users/:id", requirePermission("clientGoogle.view"), async (c) => {
    const w = await workspace(c);
    limit(c, "read", 600);
    const k = key(c);
    const [user, groups] = await Promise.all([run(() => google.user(w.creds, k)), run(() => google.userGroups(w.creds, k))]);
    return c.json({ user, groups, protectedAccount: user.email.toLowerCase() === w.adminEmail });
  })
  .patch("/users/:id", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 120);
    const k = key(c);
    const p = await body(
      c,
      z.object({
        givenName: z.string().trim().min(1).max(60).optional(),
        familyName: z.string().trim().min(1).max(60).optional(),
        recoveryEmail: z.union([zEmail, z.literal("")]).optional(),
        recoveryPhone: z.string().trim().regex(/^(\+\d{7,15})?$/, "phone").optional(),
        title: optText(120),
        department: optText(120),
        workPhone: optText(40),
        mustChangePassword: z.boolean().optional(),
      }),
    );
    await run(() => google.updateUser(w.creds, k, p));
    await audit(w.actor, "client_google.user_updated", w.clientId, { user: k, fields: Object.keys(p) });
    return c.json({ ok: true });
  })
  .post("/users/:id/aliases", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    const p = await body(c, z.object({ alias: zEmail }));
    if (!inDomain(p.alias, w.domain)) throw new HTTPException(400, { message: "google_wrong_domain" });
    await run(() => google.addAlias(w.creds, k, p.alias.toLowerCase()));
    await audit(w.actor, "client_google.alias_added", w.clientId, { user: k, alias: p.alias });
    return c.json({ ok: true }, 201);
  })
  .delete("/users/:id/aliases/:alias", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    const a = key(c, "alias");
    await run(() => google.removeAlias(w.creds, k, a));
    await audit(w.actor, "client_google.alias_removed", w.clientId, { user: k, alias: a });
    return c.json({ ok: true });
  })
  .post("/users/:id/sign-out", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 60);
    const k = key(c);
    const email = await notTheAdmin(w, k);
    await run(() => google.signOut(w.creds, k));
    await audit(w.actor, "client_google.user_signed_out", w.clientId, { email });
    return c.json({ ok: true });
  })
  .post("/users/:id/two-step/off", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 30);
    const k = key(c);
    const email = await notTheAdmin(w, k);
    await run(() => google.turnOffTwoStep(w.creds, k));
    await audit(w.actor, "client_google.two_step_off", w.clientId, { email });
    return c.json({ ok: true });
  })
  .post("/users/:id/backup-codes", requirePermission("clientGoogle.manageUsers"), async (c) => {
    const w = await workspace(c);
    limit(c, "write", 30);
    const k = key(c);
    const email = await notTheAdmin(w, k);
    const codes = await run(() => google.backupCodes(w.creds, k));
    await audit(w.actor, "client_google.backup_codes", w.clientId, { email });
    // shown once to the person who asked; never stored
    return c.json({ email, codes });
  });
