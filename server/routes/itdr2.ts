import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { and, eq, gte, sql } from "drizzle-orm";
import { auth, requirePermission, type AppEnv } from "../lib/auth.ts";
import { audit } from "../lib/audit.ts";
import { rateLimit } from "../lib/http.ts";
import { body } from "../lib/validate.ts";
import { db, schema } from "../db/index.ts";
import { isGuid } from "../lib/m365Tenant.ts";
import { listTenants, tenantView } from "../lib/itdr/tenants.ts";
import { getSettings, ticketNote } from "../lib/itdr/alerting.ts";
import { OWN_TENANT, type Capability, type TenantView } from "../../shared/itdr.ts";
import type { HomeView } from "../../shared/itdr2.ts";
import { DAY, STATUS_FOR, fixOf, groupAlerts, incidentDetail, incidentList, reportingOf, snapshotOf, statusOf } from "../lib/itdr2/incidents.ts";

/** AKAB ITDR V2 ("Petra look"): read model over V1's tables. Mounted at /api/itdr/v2. Never changes V1. */

const readLimit = (c: Context<AppEnv>) => {
  if (!rateLimit(`itdr2:read:${auth(c).user.id}`, 600, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};
const writeLimit = (c: Context<AppEnv>) => {
  if (!rateLimit(`itdr2:write:${auth(c).user.id}`, 60, 3_600_000).ok) throw new HTTPException(429, { message: "rate_limited" });
};

/** Same check as V1: `own` or a linked tenant's uuid, resolved here; unknown = 404 */
async function tenantOf(c: Context<AppEnv>): Promise<TenantView> {
  const id = c.req.param("t") ?? "";
  if (id !== OWN_TENANT && !isGuid(id)) throw new HTTPException(404, { message: "not_found" });
  const t = await tenantView(id).catch(() => null);
  if (!t) throw new HTTPException(404, { message: "not_found" });
  return t;
}

const UNCOMMON_KINDS = ["new_country", "impossible_travel", "legacy_auth"];
const SOURCES: { key: HomeView["sources"][number]["key"]; caps: Capability[] }[] = [
  { key: "entra", caps: ["signins"] },
  { key: "exchange", caps: ["mail_rules"] },
  { key: "directory", caps: ["users", "audit"] },
  { key: "apps", caps: ["apps"] },
  { key: "risk", caps: ["risk"] },
];

export const itdr2Routes = new Hono<AppEnv>()
  .use("*", requirePermission("itdr.view"))

  .get("/home", async (c) => {
    readLimit(c);
    const tenants = await listTenants();
    const since = new Date(Date.now() - 30 * DAY);
    const sign = await db()
      .select({ tenant: schema.itdrSignins.tenant, ok: schema.itdrSignins.ok, n: sql<number>`count(*)::int` })
      .from(schema.itdrSignins)
      .where(gte(schema.itdrSignins.at, since))
      .groupBy(schema.itdrSignins.tenant, schema.itdrSignins.ok);
    const alerts = await db().select().from(schema.itdrAlerts);
    const ids = new Set(tenants.map((t) => t.id));
    let signIns30d = 0;
    let failed30d = 0;
    let signCount = 0;
    for (const r of sign) {
      if (!ids.has(r.tenant)) continue;
      signIns30d += r.n;
      if (!r.ok) failed30d += r.n;
      signCount += r.n;
    }
    const perTenant = new Map<string, number>();
    let openIncidents = 0;
    let uncommon30d = 0;
    for (const t of tenants) {
      const mine = alerts.filter((a) => a.tenant === t.id);
      const open = [...groupAlerts(mine).values()].filter((g) => statusOf(g) === "open").length;
      perTenant.set(t.id, open);
      openIncidents += open;
      uncommon30d += mine.filter((a) => UNCOMMON_KINDS.includes(a.kind) && a.lastSeenAt >= since).length;
    }

    const snaps = await Promise.all(tenants.map(async (t) => ({ t, s: await snapshotOf(t.id) })));
    const settings = await Promise.all(tenants.map((t) => getSettings(t.id)));
    const sources = SOURCES.map((s) => ({
      key: s.key,
      count:
        s.key === "entra" ? signCount :
        s.key === "exchange" ? snaps.reduce((n, x) => n + x.s.rules.length, 0) :
        s.key === "directory" ? snaps.reduce((n, x) => n + x.s.users.length, 0) :
        s.key === "apps" ? snaps.reduce((n, x) => n + x.s.grants.length, 0) :
        snaps.reduce((n, x) => n + x.s.users.filter((u) => u.riskLevel === "low" || u.riskLevel === "medium" || u.riskLevel === "high").length, 0),
      live: tenants.some((t) => s.caps.some((k) => t.capabilities[k]?.ok === true)),
    }));
    const view: HomeView = {
      stats: { signIns30d, failedAttacks30d: failed30d, uncommon30d, openIncidents },
      sources,
      response: {
        tenantsWithPlaybooks: settings.filter((x) => x.playbooks.enabled).length,
        tenants: tenants.length,
        channels: { email: settings.some((x) => x.alerting.channels.email), sms: settings.some((x) => x.alerting.channels.sms), teams: settings.some((x) => x.alerting.channels.teams), ticket: settings.some((x) => x.alerting.enabled) },
      },
      tenants: snaps.map(({ t, s }, i) => {
        const caps = Object.values(t.capabilities);
        // off = switched off / not ready; error = last collect failed; partial = some data source missing; monitoring = all fine
        const status = !t.enabled || !t.ready ? "off" : t.lastError ? "error" : caps.length === 0 || caps.some((k) => !k?.ok) ? "partial" : "monitoring";
        return { ...t, users: s.users.length, status, openIncidents: perTenant.get(t.id) ?? 0, playbooksOn: settings[i].playbooks.enabled };
      }),
    };
    return c.json(view);
  })

  .get("/tenants/:t/incidents", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const status = c.req.query("status") ?? "open";
    if (!["open", "closed", "all"].includes(status)) throw new HTTPException(400, { message: "invalid_status" });
    return c.json({ items: await incidentList(t, status as "open" | "closed" | "all") });
  })
  .get("/tenants/:t/incidents/:key", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const d = await incidentDetail(t, decodeURIComponent(c.req.param("key")));
    if (!d) throw new HTTPException(404, { message: "not_found" });
    return c.json(d);
  })
  .patch("/tenants/:t/incidents/:key", requirePermission("itdr.respond"), async (c) => {
    const t = await tenantOf(c);
    writeLimit(c);
    const key = decodeURIComponent(c.req.param("key"));
    const p = await body(c, z.object({ status: z.enum(["remediated", "benign", "open"]) }));
    const all = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.tenant, t.id));
    const rows = groupAlerts(all).get(key);
    if (!rows) throw new HTTPException(404, { message: "not_found" });
    const a = auth(c);
    const to = STATUS_FOR[p.status];
    // same write as V1's PATCH /tenants/:t/alerts/:id (handledBy / handledAt, audit, note on the alert ticket)
    for (const row of rows) {
      if (row.status === to) continue;
      await db().update(schema.itdrAlerts).set({ status: to, handledBy: a.user.id, handledAt: new Date() }).where(and(eq(schema.itdrAlerts.id, row.id), eq(schema.itdrAlerts.tenant, t.id)));
      await audit(a.user.id, "itdr.alert_updated", t.id, { alert: row.id, kind: row.kind, from: row.status, status: to, noteChanged: false, via: "incident" });
      if (to === "resolved" || to === "false_positive") await ticketNote(row.id, `Alerte ${to === "resolved" ? "résolue" : "classée comme faux positif"} dans ITDR par ${a.user.name}. Le billet reste ouvert pour vérification.`);
    }
    return c.json(await incidentDetail(t, key));
  })

  .get("/tenants/:t/reporting", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const days = Math.min(Math.max(Number.parseInt(c.req.query("days") ?? "", 10) || 30, 1), 90);
    return c.json(await reportingOf(t, days));
  })
  .get("/tenants/:t/fix", async (c) => {
    const t = await tenantOf(c);
    readLimit(c);
    const s = await snapshotOf(t.id);
    return c.json(fixOf(s.checks, s.score ?? t.score));
  });
