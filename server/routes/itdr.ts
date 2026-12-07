import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { and, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body, zName } from "../lib/validate.ts";
import { db, schema } from "../db/index.ts";
import { isGuid } from "../lib/m365Tenant.ts";
import { addTenant, credsOf, listTenants, probeTenant, removeTenant, tenantView, updateTenant } from "../lib/itdr/tenants.ts";
import { collectOnce } from "../lib/itdr/collect.ts";
import { ticketNote } from "../lib/itdr/alerting.ts";
import { gUserMethods } from "../lib/itdr/graph.ts";
import { asHttp, runAction } from "../lib/itdr/actions.ts";
import {
  LEGACY_CLIENTS,
  OWN_TENANT,
  PRIVILEGED_ROLES,
  RESPONSE_ACTIONS,
  SEVERITIES,
  type AlertStatus,
  type AlertView,
  type CaPolicy,
  type DetectionKind,
  type DirUser,
  type InboxRule,
  type OAuthGrant,
  type Overview,
  type PostureCheck,
  type ResponseAction,
  type SignIn,
  type Severity,
  type TenantView,
} from "../../shared/itdr.ts";

/** AKAB ITDR: identities, sign-ins, alerts and posture of the watched Microsoft 365 tenants, and the response actions. Staff only. */

const STATUSES = ["open", "ack", "resolved", "false_positive"] as const;
const DAY = 86_400_000;

const readLimit = (c: Context<AppEnv>) => {
  if (!rateLimit(`itdr:read:${auth(c).user.id}`, 600, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};
const writeLimit = (c: Context<AppEnv>, what = "write", perHour = 60) => {
  if (!rateLimit(`itdr:${what}:${auth(c).user.id}`, perHour, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};

/** `own` or a linked tenant's uuid, resolved here: unknown = 404 */
async function tenantOf(c: Context<AppEnv>): Promise<TenantView> {
  const id = c.req.param("t") ?? "";
  if (id !== OWN_TENANT && !isGuid(id)) throw new HTTPException(404, { message: "not_found" });
  const t = await tenantView(id).catch(() => null);
  if (!t) throw new HTTPException(404, { message: "not_found" });
  return t;
}

async function snapshot(tenant: string) {
  const row = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, tenant)).limit(1))[0];
  return {
    at: row?.at ?? null,
    users: (row?.users ?? []) as DirUser[],
    rules: (row?.rules ?? []) as InboxRule[],
    grants: (row?.grants ?? []) as OAuthGrant[],
    policies: (row?.policies ?? []) as CaPolicy[],
    checks: (row?.checks ?? []) as PostureCheck[],
    score: row?.score ?? null,
  };
}

const alertView = (r: typeof schema.itdrAlerts.$inferSelect, acks: string[] = []): AlertView => ({
  id: r.id,
  tenantId: r.tenant,
  kind: r.kind as DetectionKind,
  severity: r.severity as Severity,
  status: r.status as AlertStatus,
  title: r.title,
  userId: r.userId,
  upn: r.upn,
  detail: (r.detail ?? {}) as Record<string, unknown>,
  firstSeenAt: r.firstSeenAt.toISOString(),
  lastSeenAt: r.lastSeenAt.toISOString(),
  count: r.count,
  note: r.note,
  handledBy: r.handledBy,
  handledAt: r.handledAt?.toISOString() ?? null,
  ticketId: r.ticketId ?? null,
  ticketNumber: r.ticketNumber ?? null,
  assignedTo: r.assignedTo ?? null,
  takenBy: r.takenBy ?? null,
  acknowledgedBy: acks,
});

/** alert id -> ids of the technicians who pressed "seen" */
async function acksOf(ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const rows = await db().select().from(schema.itdrAlertAcks).where(inArray(schema.itdrAlertAcks.alertId, ids));
  for (const r of rows) out.set(r.alertId, [...(out.get(r.alertId) ?? []), r.userId]);
  return out;
}

const signInView = (r: typeof schema.itdrSignins.$inferSelect): SignIn => ({ ...(r.data as unknown as SignIn), id: r.id, at: r.at.toISOString(), userId: r.userId, upn: r.upn, ok: r.ok, country: r.country, ip: r.ip });

/** What to do first, per kind of alert (the screen offers these as buttons) */
export const RECOMMENDED: Record<DetectionKind, ResponseAction[]> = {
  impossible_travel: ["revoke_sessions", "confirm_compromised"],
  new_country: ["revoke_sessions"],
  password_spray: [],
  brute_force: ["revoke_sessions"],
  legacy_auth: ["revoke_sessions"],
  mfa_method_added: ["revoke_sessions", "confirm_compromised"],
  mfa_disabled_admin: [],
  admin_role_assigned: [],
  inbox_rule_forward: ["delete_inbox_rule", "revoke_sessions", "force_password_change"],
  oauth_risky_consent: ["revoke_sessions"],
  conditional_access_changed: [],
  risky_user: ["revoke_sessions", "confirm_compromised", "dismiss_risk"],
  risky_signin: ["revoke_sessions", "confirm_compromised"],
  user_created_admin: [],
  token_anomaly: ["revoke_sessions", "confirm_compromised"],
};

const page = (c: Context<AppEnv>, def = 50, max = 200) => ({
  limit: Math.min(Math.max(Number.parseInt(c.req.query("limit") ?? "", 10) || def, 1), max),
  offset: Math.max(Number.parseInt(c.req.query("offset") ?? "", 10) || 0, 0),
});
const text = (c: Context<AppEnv>, k: string, max = 80) => (c.req.query(k) ?? "").trim().slice(0, max);
const esc = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

const rank: Record<string, number> = { none: 0, unknown: 0, low: 1, medium: 2, high: 3 };

export const itdrRoutes = new Hono<AppEnv>()
  .use("*", requirePermission("itdr.view"))

  // ---------- tenants ----------
  .get("/tenants", async (c) => {
    readLimit(c);
    return c.json({ tenants: await listTenants() });
  })
  .post("/tenants", requirePermission("itdr.manage"), async (c) => {
    writeLimit(c, "tenants", 30);
    const p = await body(
      c,
      z.object({
        name: zName,
        clientId: z.uuid().nullish(),
        tenantId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{2,99}$/),
        appId: z.string().trim().refine(isGuid, "invalid"),
        secret: z.string().min(8).max(400),
      }),
    );
    try {
      const view = await addTenant(auth(c).user.id, { name: p.name, clientId: p.clientId ?? null, tenantId: p.tenantId, appId: p.appId, secret: p.secret });
      return c.json(view, 201);
    } catch (e) {
      return asHttp(e);
    }
  })
  .patch("/tenants/:t", requirePermission("itdr.manage"), async (c) => {
    const t = await tenantOf(c);
    writeLimit(c, "tenants", 30);
    const p = await body(c, z.object({ name: zName.optional(), enabled: z.boolean().optional(), secret: z.string().min(8).max(400).optional() }));
    if (t.kind === "own" && p.secret !== undefined) throw new HTTPException(400, { message: "own_tenant" });
    try {
      const view = await updateTenant(auth(c).user.id, t.id, p);
      return c.json(view);
    } catch (e) {
      return asHttp(e);
    }
  })
  .delete("/tenants/:t", requirePermission("itdr.manage"), async (c) => {
    const t = await tenantOf(c);
    if (t.kind === "own") throw new HTTPException(400, { message: "own_tenant" });
    writeLimit(c, "tenants", 30);
    try {
      await removeTenant(auth(c).user.id, t.id);
    } catch (e) {
      return asHttp(e);
    }
    return c.json({ ok: true });
  })
  .post("/tenants/:t/test", requirePermission("itdr.manage"), async (c) => {
    const t = await tenantOf(c);
    writeLimit(c, "test", 30);
    try {
      return c.json({ capabilities: await probeTenant(t.id) });
    } catch (e) {
      return asHttp(e);
    }
  })
  .post("/tenants/:t/collect", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantOf(c);
    writeLimit(c, "collect", 6);
    if (!(await collectOnce(t.id))) throw new HTTPException(409, { message: "collect_running" });
    return c.json((await tenantView(t.id)) ?? t);
  })

  // ---------- overview and posture ----------
  .get("/tenants/:t/overview", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const snap = await snapshot(t.id);
    const now = Date.now();
    const rows = await db()
      .select({ at: schema.itdrSignins.at, ok: schema.itdrSignins.ok, country: schema.itdrSignins.country, client: sql<string>`coalesce(${schema.itdrSignins.data}->>'client', '')` })
      .from(schema.itdrSignins)
      .where(and(eq(schema.itdrSignins.tenant, t.id), gte(schema.itdrSignins.at, new Date(now - 30 * DAY))));
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const trend = new Map<string, { day: string; signIns: number; failed: number; alerts: number }>();
    for (let i = 13; i >= 0; i--) trend.set(day(now - i * DAY), { day: day(now - i * DAY), signIns: 0, failed: 0, alerts: 0 });
    const legacy = new Set(LEGACY_CLIENTS);
    let signIns24h = 0;
    let failed24h = 0;
    let legacy24h = 0;
    const countries = new Map<string, { country: string; signIns: number; failed: number }>();
    for (const r of rows) {
      const ms = r.at.getTime();
      const d = trend.get(day(ms));
      if (d) {
        d.signIns++;
        if (!r.ok) d.failed++;
      }
      if (ms >= now - DAY) {
        signIns24h++;
        if (!r.ok) failed24h++;
        if (r.ok && legacy.has(r.client)) legacy24h++;
      }
      if (r.country) {
        const k = countries.get(r.country) ?? { country: r.country, signIns: 0, failed: 0 };
        k.signIns++;
        if (!r.ok) k.failed++;
        countries.set(r.country, k);
      }
    }
    const alerts = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.tenant, t.id));
    const alertsBySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
    for (const a of alerts) {
      const d = trend.get(day(a.firstSeenAt.getTime()));
      if (d) d.alerts++;
      if (a.status === "open" && a.severity in alertsBySeverity) alertsBySeverity[a.severity as Severity]++;
    }
    const latest = alerts
      .filter((a) => a.status === "open")
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
      .slice(0, 8)
      .map((x) => alertView(x));
    const users = snap.users;
    const overview: Overview = {
      tenant: t,
      score: snap.score ?? t.score,
      checks: snap.checks,
      counts: {
        users: users.length,
        enabled: users.filter((u) => u.enabled).length,
        guests: users.filter((u) => u.isGuest).length,
        admins: users.filter((u) => u.roles.some((r) => PRIVILEGED_ROLES.includes(r))).length,
        mfaRegistered: users.filter((u) => u.mfaRegistered).length,
        riskyUsers: users.filter((u) => (rank[u.riskLevel] ?? 0) >= 1).length,
        signIns24h,
        failed24h,
        legacy24h,
      },
      alertsBySeverity,
      trend: [...trend.values()],
      countries: [...countries.values()].sort((a, b) => b.signIns - a.signIns).slice(0, 10),
      latestAlerts: latest,
    };
    return c.json(overview);
  })
  .get("/tenants/:t/posture", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const s = await snapshot(t.id);
    return c.json({ score: s.score, checks: s.checks });
  })

  // ---------- alerts ----------
  .get("/tenants/:t/alerts", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const status = c.req.query("status") ?? "open";
    const severity = text(c, "severity", 20);
    const kind = text(c, "kind", 40);
    const q = text(c, "q");
    const conds: SQL[] = [eq(schema.itdrAlerts.tenant, t.id)];
    if (status !== "all") {
      if (!(STATUSES as readonly string[]).includes(status)) throw new HTTPException(400, { message: "invalid_status" });
      conds.push(eq(schema.itdrAlerts.status, status));
    }
    if (severity) conds.push(eq(schema.itdrAlerts.severity, severity));
    if (kind) conds.push(eq(schema.itdrAlerts.kind, kind));
    if (q) conds.push(or(ilike(schema.itdrAlerts.title, `%${esc(q)}%`), ilike(schema.itdrAlerts.upn, `%${esc(q)}%`))!);
    const { limit, offset } = page(c);
    const where = and(...conds);
    const total = (await db().select({ n: sql<number>`count(*)::int` }).from(schema.itdrAlerts).where(where))[0]?.n ?? 0;
    const items = await db().select().from(schema.itdrAlerts).where(where).orderBy(sql`case ${schema.itdrAlerts.severity} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`, desc(schema.itdrAlerts.lastSeenAt)).limit(limit).offset(offset);
    const acks = await acksOf(items.map((i) => i.id));
    return c.json({ items: items.map((i) => alertView(i, acks.get(i.id) ?? [])), total });
  })
  .get("/tenants/:t/alerts/:id", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const id = c.req.param("id");
    if (!isGuid(id)) throw new HTTPException(404, { message: "not_found" });
    const row = (await db().select().from(schema.itdrAlerts).where(and(eq(schema.itdrAlerts.id, id), eq(schema.itdrAlerts.tenant, t.id))).limit(1))[0];
    if (!row) throw new HTTPException(404, { message: "not_found" });
    let signIns: SignIn[] = [];
    if (row.userId) {
      const rel = await db()
        .select()
        .from(schema.itdrSignins)
        .where(and(eq(schema.itdrSignins.tenant, t.id), eq(schema.itdrSignins.userId, row.userId), gte(schema.itdrSignins.at, new Date(row.firstSeenAt.getTime() - DAY)), lte(schema.itdrSignins.at, new Date(row.lastSeenAt.getTime() + DAY))))
        .orderBy(desc(schema.itdrSignins.at))
        .limit(50);
      signIns = rel.map(signInView);
    }
    const kind = row.kind as DetectionKind;
    return c.json({ alert: alertView(row, (await acksOf([row.id])).get(row.id) ?? []), signIns, events: [], recommended: row.userId ? (RECOMMENDED[kind] ?? []) : [] });
  })
  .patch("/tenants/:t/alerts/:id", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantOf(c);
    writeLimit(c);
    const id = c.req.param("id");
    if (!isGuid(id)) throw new HTTPException(404, { message: "not_found" });
    const p = await body(c, z.object({ status: z.enum(STATUSES).optional(), note: z.string().trim().max(2000).nullable().optional() }));
    if (p.status === undefined && p.note === undefined) throw new HTTPException(400, { message: "nothing_to_do" });
    const row = (await db().select().from(schema.itdrAlerts).where(and(eq(schema.itdrAlerts.id, id), eq(schema.itdrAlerts.tenant, t.id))).limit(1))[0];
    if (!row) throw new HTTPException(404, { message: "not_found" });
    const a = auth(c);
    const set: Partial<typeof schema.itdrAlerts.$inferInsert> = { handledBy: a.user.id, handledAt: new Date() };
    if (p.status !== undefined) set.status = p.status;
    if (p.note !== undefined) set.note = p.note || null;
    const [upd] = await db().update(schema.itdrAlerts).set(set).where(eq(schema.itdrAlerts.id, id)).returning();
    await audit(a.user.id, "itdr.alert_updated", t.id, { alert: id, kind: row.kind, from: row.status, status: p.status ?? row.status, noteChanged: p.note !== undefined });
    if (p.status !== undefined && p.status !== row.status && (p.status === "resolved" || p.status === "false_positive")) {
      await ticketNote(id, `Alerte ${p.status === "resolved" ? "résolue" : "classée comme faux positif"} dans ITDR par ${a.user.name}. Le billet reste ouvert pour vérification.`);
    }
    return c.json(alertView(upd, (await acksOf([upd.id])).get(upd.id) ?? []));
  })

  // ---------- users ----------
  .get("/tenants/:t/users", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const snap = await snapshot(t.id);
    const q = text(c, "q").toLowerCase();
    const risk = text(c, "risk", 20);
    const mfa = c.req.query("mfa");
    const role = c.req.query("role");
    let items = snap.users;
    if (q) items = items.filter((u) => u.name.toLowerCase().includes(q) || u.upn.toLowerCase().includes(q));
    if (risk === "risky") items = items.filter((u) => (rank[u.riskLevel] ?? 0) >= 1);
    else if (risk) items = items.filter((u) => u.riskLevel === risk);
    if (mfa === "yes") items = items.filter((u) => u.mfaRegistered === true);
    else if (mfa === "no") items = items.filter((u) => u.mfaRegistered !== true);
    if (role === "privileged") items = items.filter((u) => u.roles.some((r) => PRIVILEGED_ROLES.includes(r)));
    else if (role === "guest") items = items.filter((u) => u.isGuest);
    items = [...items].sort((a, b) => a.name.localeCompare(b.name));
    const { limit, offset } = page(c);
    return c.json({ items: items.slice(offset, offset + limit), total: items.length });
  })
  .get("/tenants/:t/users/:id", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const id = c.req.param("id");
    if (!isGuid(id)) throw new HTTPException(404, { message: "not_found" });
    const snap = await snapshot(t.id);
    const user = snap.users.find((u) => u.id.toLowerCase() === id.toLowerCase());
    if (!user) throw new HTTPException(404, { message: "not_found" });
    const signIns = (await db().select().from(schema.itdrSignins).where(and(eq(schema.itdrSignins.tenant, t.id), eq(schema.itdrSignins.userId, user.id))).orderBy(desc(schema.itdrSignins.at)).limit(50)).map(signInView);
    const alerts = (await db().select().from(schema.itdrAlerts).where(and(eq(schema.itdrAlerts.tenant, t.id), eq(schema.itdrAlerts.userId, user.id))).orderBy(desc(schema.itdrAlerts.lastSeenAt)).limit(50)).map((x) => alertView(x));
    const rules = snap.rules.filter((r) => r.userId.toLowerCase() === user.id.toLowerCase());
    const grants = snap.grants.filter((g) => [user.upn.toLowerCase(), user.id.toLowerCase()].includes(g.user.toLowerCase()));
    let methods: { id: string; type: string; detail: string }[] = user.methods.map((m) => ({ id: m, type: m, detail: "" }));
    if (t.capabilities.methods?.ok) {
      const creds = await credsOf(t.id).catch(() => null);
      if (creds) methods = await gUserMethods(creds, user.id).catch(() => methods);
    }
    return c.json({ user, signIns, rules, grants, alerts, methods });
  })

  // ---------- sign-ins ----------
  .get("/tenants/:t/signins", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const conds: SQL[] = [eq(schema.itdrSignins.tenant, t.id)];
    const q = text(c, "q");
    if (q) conds.push(or(ilike(schema.itdrSignins.upn, `%${esc(q)}%`), ilike(schema.itdrSignins.ip, `%${esc(q)}%`))!);
    const ok = c.req.query("ok");
    if (ok === "1") conds.push(eq(schema.itdrSignins.ok, true));
    else if (ok === "0") conds.push(eq(schema.itdrSignins.ok, false));
    const country = text(c, "country", 2).toUpperCase();
    if (country) conds.push(eq(schema.itdrSignins.country, country));
    const risk = text(c, "risk", 10);
    if (risk) conds.push(sql`${schema.itdrSignins.data}->>'riskLevel' = ${risk}`);
    if (c.req.query("legacy") === "1") conds.push(inArray(sql`${schema.itdrSignins.data}->>'client'`, LEGACY_CLIENTS));
    const hours = Number.parseInt(c.req.query("hours") ?? "", 10);
    if (hours > 0) conds.push(gte(schema.itdrSignins.at, new Date(Date.now() - Math.min(hours, 720) * 3_600_000)));
    const { limit, offset } = page(c, 100, 500);
    const where = and(...conds);
    const total = (await db().select({ n: sql<number>`count(*)::int` }).from(schema.itdrSignins).where(where))[0]?.n ?? 0;
    const items = await db().select().from(schema.itdrSignins).where(where).orderBy(desc(schema.itdrSignins.at)).limit(limit).offset(offset);
    return c.json({ items: items.map(signInView), total });
  })

  // ---------- rules, grants, policies ----------
  .get("/tenants/:t/rules", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    return c.json((await snapshot(t.id)).rules);
  })
  .get("/tenants/:t/grants", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    return c.json((await snapshot(t.id)).grants);
  })
  .get("/tenants/:t/policies", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    return c.json((await snapshot(t.id)).policies);
  })

  // ---------- response ----------
  .post("/tenants/:t/users/:id/actions/:action", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantOf(c);
    const a = auth(c);
    writeLimit(c, "action", 60);
    const action = c.req.param("action") as ResponseAction;
    if (!(RESPONSE_ACTIONS as readonly string[]).includes(action)) throw new HTTPException(404, { message: "not_found" });
    const id = c.req.param("id");
    if (!isGuid(id)) throw new HTTPException(400, { message: "invalid_user" });
    const p = await body(c, z.object({ confirm: z.boolean().optional(), ruleId: z.string().trim().max(300).regex(/^[A-Za-z0-9_=+-]+$/).optional(), force: z.boolean().optional() }));
    if (p.confirm !== true) throw new HTTPException(400, { message: "confirm_required" });
    const res = await runAction({ actorId: a.user.id, actorEmail: a.user.email, tenant: t.id, userId: id, action, ruleId: p.ruleId, force: p.force });
    return c.json(res);
  });
