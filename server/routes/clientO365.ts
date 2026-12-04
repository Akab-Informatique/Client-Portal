import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body, zName } from "../lib/validate.ts";
import { defOf, offTypes, effectiveRow, valuesOf } from "../lib/clientIntegrations.ts";
import { M365Error, isGuid, m365, tempPassword, validId, type M365Creds } from "../lib/m365Tenant.ts";

/**
 * Client portal › Gestion O365: the signed-in company manages ITS OWN Microsoft 365 tenant (licensed users, paid subscriptions, new users,
 * licenses given or taken back) through the Entra app it entered in Intégrations. Every right is granular and given by hand.
 */
async function tenant(c: Context<AppEnv>): Promise<{ creds: M365Creds; clientId: string; actor: string }> {
  const a = auth(c);
  if (a.user.kind !== "client" || !a.user.clientId || a.viewAs) throw new HTTPException(403, { message: "Forbidden" });
  const def = defOf("microsoft365");
  const row = await effectiveRow(a.user.clientId, "microsoft365").then((x) => x.row);
  if (!def || !row?.assigned || !row.enabled || (await offTypes()).includes("microsoft365")) throw new HTTPException(404, { message: "not_found" });
  const v = valuesOf(row);
  if (!v.tenantId || !v.clientId || !v.clientSecret) throw new HTTPException(409, { message: "not_connected" });
  return { creds: { tenantId: v.tenantId, clientId: v.clientId, clientSecret: v.clientSecret }, clientId: a.user.clientId, actor: a.user.id };
}
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof M365Error) throw new HTTPException(e.status as 400 | 403 | 404 | 409 | 502, { message: `m365_${e.code}` });
    throw e;
  }
}
const limit = (c: Context<AppEnv>, what: string, perHour: number) => {
  if (!rateLimit(`client-o365:${what}:${auth(c).user.id}`, perHour, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};
const loc = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);

export const clientO365Routes = new Hono<AppEnv>()
  .get("/status", requirePermission("clientO365.view"), async (c) => {
    const t = await tenant(c);
    const org = await run(() => m365.organization(t.creds));
    return c.json({ connected: true, name: org.name, domains: org.domains });
  })

  /** The active, licensed users (all active users with ?licensed=0) */
  .get("/users", requirePermission("clientO365.view"), async (c) => {
    const t = await tenant(c);
    limit(c, "read", 600);
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    const token = (c.req.query("page") ?? "").slice(0, 2000);
    return c.json(
      await run(async () => {
        const skus = await m365.skus(t.creds);
        return m365.users(t.creds, { q: q || undefined, token: token || undefined, licensedOnly: c.req.query("licensed") !== "0" }, new Map(skus.map((s) => [s.id, s.name])));
      }),
    );
  })

  /** The subscriptions the company pays for (the free and trial ones are left out) */
  .get("/subscriptions", requirePermission("clientO365.licenses"), async (c) => {
    const t = await tenant(c);
    limit(c, "read", 300);
    const skus = await run(() => m365.skus(t.creds));
    return c.json(skus.filter((s) => !s.free).map(({ free: _free, ...s }) => s));
  })

  /** A new user, optionally with licenses (that part also needs clientO365.manageLicenses); the temporary password is shown once */
  .post("/users", requirePermission("clientO365.manageUsers"), async (c) => {
    const a = auth(c);
    const t = await tenant(c);
    limit(c, "write", 60);
    const p = await body(c, z.object({ displayName: zName, givenName: z.string().trim().max(60).optional(), surname: z.string().trim().max(60).optional(), username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/), domain: z.string().trim().toLowerCase().max(100), usageLocation: loc, skuIds: z.array(z.string()).max(10).default([]) }));
    if (p.skuIds.length && !a.permissions.includes("clientO365.manageLicenses")) throw new HTTPException(403, { message: "Forbidden" });
    const org = await run(() => m365.organization(t.creds));
    if (!org.domains.some((d) => d.name.toLowerCase() === p.domain)) throw new HTTPException(400, { message: "m365_wrong_domain" });
    let paid = new Set<string>();
    if (p.skuIds.length) {
      paid = new Set((await run(() => m365.skus(t.creds))).filter((s) => !s.free).map((s) => s.id));
      if (!p.skuIds.every((id) => isGuid(id) && paid.has(id))) throw new HTTPException(400, { message: "m365_unknown_license" });
    }
    const password = tempPassword();
    const upn = `${p.username}@${p.domain}`;
    const user = await run(() => m365.createUser(t.creds, { displayName: p.displayName, givenName: p.givenName || undefined, surname: p.surname || undefined, upn, usageLocation: p.usageLocation, password }));
    let licenseError: string | null = null;
    if (p.skuIds.length) {
      try {
        await run(() => m365.assign(t.creds, user.id, p.skuIds, []));
      } catch (e) {
        licenseError = e instanceof HTTPException ? e.message : "m365_license_rejected";
      }
    }
    await audit(t.actor, "client_o365.user_created", t.clientId, { upn: user.upn, licenses: p.skuIds.length, licenseError });
    // shown once to the person who made the account; never stored or logged
    return c.json({ user, temporaryPassword: password, licenseError }, 201);
  })

  /** Deletes a user (Microsoft keeps it 30 days, restorable there); the person asking cannot be deleted through their own tenant admin by mistake: the UPN must be typed back */
  .delete("/users/:id", requirePermission("clientO365.deleteUsers"), async (c) => {
    const t = await tenant(c);
    limit(c, "delete", 30);
    const id = decodeURIComponent(c.req.param("id"));
    if (!validId(id)) throw new HTTPException(400, { message: "invalid_key" });
    await run(() => m365.deleteUser(t.creds, id));
    await audit(t.actor, "client_o365.user_deleted", t.clientId, { user: id });
    return c.json({ ok: true });
  })

  /** Gives and / or takes back paid licenses; a usage location is set first when the user has none */
  .post("/users/:id/licenses", requirePermission("clientO365.manageLicenses"), async (c) => {
    const t = await tenant(c);
    limit(c, "write", 120);
    const id = decodeURIComponent(c.req.param("id"));
    if (!validId(id)) throw new HTTPException(400, { message: "invalid_key" });
    const p = await body(c, z.object({ add: z.array(z.string()).max(10).default([]), remove: z.array(z.string()).max(10).default([]), usageLocation: loc.optional() }));
    if (!p.add.length && !p.remove.length) throw new HTTPException(400, { message: "nothing_to_do" });
    const paid = new Set((await run(() => m365.skus(t.creds))).filter((s) => !s.free).map((s) => s.id));
    if (![...p.add, ...p.remove].every((x) => isGuid(x) && paid.has(x))) throw new HTTPException(400, { message: "m365_unknown_license" });
    if (p.add.some((x) => p.remove.includes(x))) throw new HTTPException(400, { message: "nothing_to_do" });
    if (p.usageLocation) await run(() => m365.setUsageLocation(t.creds, id, p.usageLocation!));
    await run(() => m365.assign(t.creds, id, p.add, p.remove));
    await audit(t.actor, "client_o365.licenses_changed", t.clientId, { user: id, add: p.add, remove: p.remove });
    return c.json({ ok: true });
  });
