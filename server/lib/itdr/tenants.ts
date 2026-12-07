import { and, count, eq } from "drizzle-orm";
import { config } from "../../config.ts";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import { seal, unseal } from "../crypto.ts";
import { M365Error, isGuid, m365 } from "../m365Tenant.ts";
import { o365Settings } from "../o365.ts";
import { OWN_TENANT, type Capability, type CapabilityState, type TenantView } from "../../../shared/itdr.ts";
import { gProbe, type TenantCreds } from "./graph.ts";

export type { TenantCreds };
type Caps = Partial<Record<Capability, CapabilityState>>;

const OWN_META = "itdr.own";
const TENANT_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{2,99}$/;

type OwnMeta = { capabilities?: Caps; lastCollectAt?: string | null; lastError?: string | null; domain?: string | null };

async function ownMeta(): Promise<OwnMeta> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, OWN_META));
  return (row?.config ?? {}) as OwnMeta;
}

async function ownReal(): Promise<TenantCreds | null> {
  const s = await o365Settings();
  if (!s.enabled || !s.tenantId || !s.clientId || !s.secret) return null;
  return { tenantId: s.tenantId, clientId: s.clientId, clientSecret: s.secret };
}

/** Outside production, with no real own tenant and no linked tenant, the own tenant runs on sample data */
export async function isDemoOwn(): Promise<boolean> {
  if (config.production) return false;
  if (await ownReal()) return false;
  const [n] = await db().select({ n: count() }).from(schema.itdrTenants);
  return (n?.n ?? 0) === 0;
}

async function alertCounts(tenant: string): Promise<{ open: number; critical: number }> {
  const rows = await db()
    .select({ severity: schema.itdrAlerts.severity, n: count() })
    .from(schema.itdrAlerts)
    .where(and(eq(schema.itdrAlerts.tenant, tenant), eq(schema.itdrAlerts.status, "open")))
    .groupBy(schema.itdrAlerts.severity);
  return { open: rows.reduce((a, r) => a + r.n, 0), critical: rows.find((r) => r.severity === "critical")?.n ?? 0 };
}

async function scoreOf(tenant: string): Promise<{ score: number | null; at: Date | null }> {
  const [r] = await db().select({ score: schema.itdrSnapshots.score, at: schema.itdrSnapshots.at }).from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, tenant));
  return { score: r?.score ?? null, at: r?.at ?? null };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function ownView(): Promise<TenantView> {
  const demo = await isDemoOwn();
  const real = await ownReal();
  const meta = await ownMeta();
  const a = await alertCounts(OWN_TENANT);
  const sc = await scoreOf(OWN_TENANT);
  const allOk: Caps = Object.fromEntries((["users", "signins", "audit", "risk", "methods", "mail_rules", "policies", "apps", "roles", "actions", "mail_forensics", "mail_purge"] as Capability[]).map((k) => [k, { ok: true }]));
  const settings = await o365Settings();
  return {
    id: OWN_TENANT,
    name: demo ? "AKAB (démo)" : "AKAB",
    kind: "own",
    clientId: null,
    clientName: null,
    tenantId: demo ? null : settings.tenantId || null,
    domain: meta.domain ?? null,
    enabled: demo || settings.enabled,
    ready: demo || Boolean(real),
    capabilities: demo ? allOk : (meta.capabilities ?? {}),
    lastCollectAt: meta.lastCollectAt ?? iso(sc.at),
    lastError: demo ? null : (meta.lastError ?? null),
    openAlerts: a.open,
    criticalAlerts: a.critical,
    score: sc.score,
  };
}

async function linkedView(r: typeof schema.itdrTenants.$inferSelect): Promise<TenantView> {
  const a = await alertCounts(r.id);
  const sc = await scoreOf(r.id);
  let clientName: string | null = null;
  if (r.clientId) {
    const [c] = await db().select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, r.clientId));
    clientName = c?.name ?? null;
  }
  return {
    id: r.id,
    name: r.name,
    kind: "linked",
    clientId: r.clientId,
    clientName,
    tenantId: r.tenantId,
    domain: r.domain,
    enabled: r.enabled,
    ready: r.enabled && Boolean(r.secret),
    capabilities: (r.capabilities ?? {}) as Caps,
    lastCollectAt: iso(r.lastCollectAt) ?? iso(sc.at),
    lastError: r.lastError,
    openAlerts: a.open,
    criticalAlerts: a.critical,
    score: sc.score,
  };
}

export async function listTenants(): Promise<TenantView[]> {
  const rows = await db().select().from(schema.itdrTenants).orderBy(schema.itdrTenants.name);
  const out: TenantView[] = [await ownView()];
  for (const r of rows) out.push(await linkedView(r));
  return out;
}

export async function tenantView(id: string): Promise<TenantView | null> {
  if (id === OWN_TENANT) return ownView();
  if (!isGuid(id)) return null;
  const [r] = await db().select().from(schema.itdrTenants).where(eq(schema.itdrTenants.id, id));
  return r ? linkedView(r) : null;
}

/** The credentials of a tenant, or null when it cannot be read now (not set up, switched off, demo) */
export async function credsOf(id: string): Promise<TenantCreds | null> {
  if (id === OWN_TENANT) return ownReal();
  if (!isGuid(id)) return null;
  const [r] = await db().select().from(schema.itdrTenants).where(eq(schema.itdrTenants.id, id));
  if (!r || !r.enabled) return null;
  const secret = unseal(r.secret);
  if (!secret) return null;
  return { tenantId: r.tenantId, clientId: r.appId, clientSecret: secret };
}

/** Kept by the collector and the probe: capabilities, last collect, last error (the own tenant keeps them in `integrations`) */
export async function saveTenantState(id: string, p: { capabilities?: Caps; lastCollectAt?: Date | null; lastError?: string | null; domain?: string | null }): Promise<void> {
  if (id === OWN_TENANT) {
    const cur = await ownMeta();
    const next: OwnMeta = {
      capabilities: p.capabilities ?? cur.capabilities,
      lastCollectAt: p.lastCollectAt !== undefined ? iso(p.lastCollectAt) : cur.lastCollectAt,
      lastError: p.lastError !== undefined ? p.lastError : cur.lastError,
      domain: p.domain !== undefined ? p.domain : cur.domain,
    };
    await db()
      .insert(schema.integrations)
      .values({ provider: OWN_META, enabled: true, config: next as Record<string, unknown> })
      .onConflictDoUpdate({ target: schema.integrations.provider, set: { config: next as Record<string, unknown>, updatedAt: new Date() } });
    return;
  }
  if (!isGuid(id)) return;
  const set: Partial<typeof schema.itdrTenants.$inferInsert> = {};
  if (p.capabilities) set.capabilities = p.capabilities as Record<string, { ok: boolean; error?: string }>;
  if (p.lastCollectAt !== undefined) set.lastCollectAt = p.lastCollectAt;
  if (p.lastError !== undefined) set.lastError = p.lastError;
  if (p.domain !== undefined) set.domain = p.domain;
  if (Object.keys(set).length) await db().update(schema.itdrTenants).set(set).where(eq(schema.itdrTenants.id, id));
}

export async function probeTenant(id: string): Promise<Caps> {
  const c = await credsOf(id);
  if (!c) {
    if (id === OWN_TENANT && (await isDemoOwn())) return (await ownView()).capabilities;
    throw new M365Error("tenant_not_ready", 400);
  }
  const caps = await gProbe(c);
  await saveTenantState(id, { capabilities: caps });
  return caps;
}

async function domainOf(c: TenantCreds): Promise<string | null> {
  try {
    const o = await m365.organization(c);
    return o.domains.find((d) => d.isDefault)?.name ?? o.domains[0]?.name ?? null;
  } catch {
    return null;
  }
}

export async function addTenant(actorId: string, p: { name: string; clientId?: string | null; tenantId: string; appId: string; secret: string }): Promise<TenantView> {
  const name = p.name.trim();
  if (name.length < 1 || name.length > 80) throw new M365Error("name_invalid", 400);
  const tenantId = p.tenantId.trim();
  const appId = p.appId.trim();
  if (!TENANT_RE.test(tenantId)) throw new M365Error("bad_tenant", 400);
  if (!isGuid(appId)) throw new M365Error("bad_app", 400);
  if (!p.secret || p.secret.length > 400) throw new M365Error("bad_secret", 400);
  let clientId: string | null = null;
  if (p.clientId) {
    if (!isGuid(p.clientId)) throw new M365Error("client_invalid", 400);
    const [c] = await db().select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.id, p.clientId));
    if (!c) throw new M365Error("client_invalid", 400);
    clientId = c.id;
  }
  const [dup] = await db().select({ id: schema.itdrTenants.id }).from(schema.itdrTenants).where(eq(schema.itdrTenants.tenantId, tenantId));
  if (dup) throw new M365Error("already_exists", 409);
  const creds: TenantCreds = { tenantId, clientId: appId, clientSecret: p.secret };
  const caps = await gProbe(creds); // throws unauthorized when the app / secret / tenant are wrong
  if (!caps.users?.ok) throw new M365Error(caps.users?.error === "not_permitted" ? "not_permitted" : "unauthorized", 403);
  const domain = await domainOf(creds);
  const [row] = await db()
    .insert(schema.itdrTenants)
    .values({ name, clientId, tenantId, appId, secret: seal(p.secret), domain, capabilities: caps as Record<string, { ok: boolean; error?: string }>, createdBy: actorId })
    .returning();
  await audit(actorId, "itdr.tenant_added", row.id, { name, tenantId });
  return linkedView(row);
}

export async function updateTenant(actorId: string, id: string, p: { name?: string; enabled?: boolean; secret?: string }): Promise<TenantView> {
  if (id === OWN_TENANT) throw new M365Error("own_tenant", 400);
  if (!isGuid(id)) throw new M365Error("not_found", 404);
  const [cur] = await db().select().from(schema.itdrTenants).where(eq(schema.itdrTenants.id, id));
  if (!cur) throw new M365Error("not_found", 404);
  const set: Partial<typeof schema.itdrTenants.$inferInsert> = {};
  if (p.name !== undefined) {
    const n = p.name.trim();
    if (n.length < 1 || n.length > 80) throw new M365Error("name_invalid", 400);
    set.name = n;
  }
  if (p.enabled !== undefined) set.enabled = p.enabled;
  if (p.secret) {
    if (p.secret.length > 400) throw new M365Error("bad_secret", 400);
    const caps = await gProbe({ tenantId: cur.tenantId, clientId: cur.appId, clientSecret: p.secret });
    if (!caps.users?.ok) throw new M365Error("unauthorized", 403);
    set.secret = seal(p.secret);
    set.capabilities = caps as Record<string, { ok: boolean; error?: string }>;
    set.lastError = null;
  }
  if (Object.keys(set).length) await db().update(schema.itdrTenants).set(set).where(eq(schema.itdrTenants.id, id));
  await audit(actorId, "itdr.tenant_updated", id, { name: p.name, enabled: p.enabled, secretChanged: Boolean(p.secret) });
  const v = await tenantView(id);
  if (!v) throw new M365Error("not_found", 404);
  return v;
}

export async function removeTenant(actorId: string, id: string): Promise<void> {
  if (id === OWN_TENANT) throw new M365Error("own_tenant", 400);
  if (!isGuid(id)) throw new M365Error("not_found", 404);
  const [cur] = await db().select().from(schema.itdrTenants).where(eq(schema.itdrTenants.id, id));
  if (!cur) throw new M365Error("not_found", 404);
  await db().delete(schema.itdrSignins).where(eq(schema.itdrSignins.tenant, id));
  await db().delete(schema.itdrAlerts).where(eq(schema.itdrAlerts.tenant, id));
  await db().delete(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, id));
  await db().delete(schema.itdrTenants).where(eq(schema.itdrTenants.id, id));
  await audit(actorId, "itdr.tenant_removed", id, { name: cur.name, tenantId: cur.tenantId });
}

/** Ids the tick should collect: the own tenant when it is real or demo, then every enabled linked tenant */
export async function collectableTenants(): Promise<string[]> {
  const ids: string[] = [];
  if ((await isDemoOwn()) || (await ownReal())) ids.push(OWN_TENANT);
  const rows = await db().select({ id: schema.itdrTenants.id }).from(schema.itdrTenants).where(eq(schema.itdrTenants.enabled, true));
  ids.push(...rows.map((r) => r.id));
  return ids;
}
