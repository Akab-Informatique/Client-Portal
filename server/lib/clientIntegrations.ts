import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";
import { GoogleError, google } from "./googleWorkspace.ts";

/**
 * Integrations a CLIENT can have (each company with its own credentials, never shared). To add one: an entry in CLIENT_INTEGRATIONS
 * (its fields, a test, and optionally what it shows in the client portal) and its texts under `clientIntegrations.types.<key>`.
 */
export type FieldDef = { key: string; label: { fr: string; en: string }; secret: boolean; required: boolean; placeholder?: string };
export type TestResult = { ok: boolean; verified: boolean; detail?: string };
export type Def = {
  key: string;
  name: string;
  description: { fr: string; en: string };
  fields: FieldDef[];
  /** Checks the company's values; `verified` is false when only the shape could be checked (no call to the service) */
  test(values: Record<string, string>): Promise<TestResult>;
  /** What the company's portal shows (read only), when the integration is on and connected */
  data?(values: Record<string, string>): Promise<unknown>;
};

const MONDAY_API = "https://api.monday.com/v2";
async function monday(token: string, query: string): Promise<{ data?: Record<string, unknown>; errors?: { message: string }[] }> {
  const res = await fetch(MONDAY_API, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", authorization: token, "API-Version": "2024-10" },
    body: JSON.stringify({ query }),
  });
  if (res.status === 401 || res.status === 403) throw new Error("unauthorized");
  if (!res.ok) throw new Error(`http_${res.status}`);
  return (await res.json()) as { data?: Record<string, unknown>; errors?: { message: string }[] };
}

/** A GET to a service with the company's own credentials: JSON back, 401/403 = refused, anything else unusable = unreachable. */
async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000), headers: { accept: "application/json", ...headers } });
  if (res.status === 401 || res.status === 403) throw new Error("unauthorized");
  if (!res.ok) throw new Error(`http_${res.status}`);
  return res.json();
}
const asTest = (e: unknown): TestResult => ({ ok: false, verified: true, detail: (e as Error).message === "unauthorized" ? "unauthorized" : "unreachable" });
type Item = { id: string; name: string; detail?: string };
const day = (iso?: string | null) => (iso ? String(iso).slice(0, 10) : undefined);

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const GODADDY_HOST = { prod: "https://api.godaddy.com", test: "https://api.ote-godaddy.com" };
const NAMECHEAP_HOST = { prod: "https://api.namecheap.com", test: "https://api.sandbox.namecheap.com" };
const namecheapUrl = (v: Record<string, string>, command: string) => {
  const q = new URLSearchParams({ ApiUser: v.apiUser ?? "", ApiKey: v.apiKey ?? "", UserName: v.userName || v.apiUser || "", ClientIp: v.clientIp ?? "", Command: command, PageSize: "100" });
  return `${v.sandbox === "yes" ? NAMECHEAP_HOST.test : NAMECHEAP_HOST.prod}/xml.response?${q}`;
};
async function namecheapDomains(v: Record<string, string>): Promise<Item[]> {
  const res = await fetch(namecheapUrl(v, "namecheap.domains.getList"), { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`http_${res.status}`);
  const xml = await res.text();
  if (/<ApiResponse[^>]*Status="ERROR"/i.test(xml)) throw new Error("unauthorized");
  return [...xml.matchAll(/<Domain\s[^>]*?Name="([^"]+)"[^>]*>/g)].map((m) => ({ id: m[1], name: m[1], detail: day(m[0].match(/Expires="([^"]+)"/)?.[1]) }));
}

const GRAPH = "https://graph.microsoft.com/v1.0";
const TENANT = /^[A-Za-z0-9][A-Za-z0-9.-]{2,99}$/;
async function graphToken(v: Record<string, string>): Promise<string> {
  if (!TENANT.test(v.tenantId ?? "")) throw new Error("bad_tenant");
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(v.tenantId)}/oauth2/v2.0/token`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: v.clientId ?? "", client_secret: v.clientSecret ?? "", scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error("unauthorized");
  if (!res.ok) throw new Error(`http_${res.status}`);
  const token = ((await res.json()) as { access_token?: string }).access_token;
  if (!token) throw new Error("unauthorized");
  return token;
}

export const CLIENT_INTEGRATIONS: Def[] = [
  {
    key: "microsoft365",
    name: "Microsoft 365",
    description: { fr: "Votre propre locataire Microsoft 365 (inscription d'application Entra de votre entreprise).", en: "Your own Microsoft 365 tenant (your company's Entra app registration)." },
    fields: [
      { key: "tenantId", label: { fr: "ID du locataire (tenant)", en: "Tenant ID" }, secret: false, required: true, placeholder: "00000000-0000-0000-0000-000000000000" },
      { key: "clientId", label: { fr: "ID de l'application (client)", en: "Application (client) ID" }, secret: false, required: true },
      { key: "clientSecret", label: { fr: "Secret client", en: "Client secret" }, secret: true, required: true },
    ],
    async test(v) {
      try {
        await graphToken(v);
        return { ok: true, verified: true };
      } catch (e) {
        const m = (e as Error).message;
        return { ok: false, verified: true, detail: m === "unauthorized" ? "unauthorized" : m === "bad_tenant" ? "bad_tenant" : "unreachable" };
      }
    },
    async data(v) {
      const token = await graphToken(v);
      const r = await getJson(`${GRAPH}/organization`, { authorization: `Bearer ${token}` });
      const items: Item[] = ((r?.value as { id: string; displayName?: string; verifiedDomains?: { name: string; isDefault?: boolean }[] }[]) ?? []).map((o) => ({ id: String(o.id), name: String(o.displayName ?? o.id), detail: o.verifiedDomains?.find((d) => d.isDefault)?.name }));
      return { kind: "organization", items };
    },
  },
  {
    key: "cloudflare",
    name: "Cloudflare",
    description: { fr: "Vos zones Cloudflare (DNS, sécurité) avec votre propre jeton d'API.", en: "Your Cloudflare zones (DNS, security) with your own API token." },
    fields: [{ key: "apiToken", label: { fr: "Jeton d'API Cloudflare", en: "Cloudflare API token" }, secret: true, required: true, placeholder: "…" }],
    async test(v) {
      try {
        const r = await getJson(`${CLOUDFLARE_API}/user/tokens/verify`, { authorization: `Bearer ${v.apiToken}` });
        return { ok: r?.success === true && r?.result?.status === "active", verified: true, detail: r?.success ? undefined : "unauthorized" };
      } catch (e) {
        return asTest(e);
      }
    },
    async data(v) {
      const r = await getJson(`${CLOUDFLARE_API}/zones?per_page=50`, { authorization: `Bearer ${v.apiToken}` });
      const items: Item[] = ((r?.result as { id: string; name: string; status?: string }[]) ?? []).map((z) => ({ id: String(z.id), name: String(z.name), detail: z.status }));
      return { kind: "zones", items };
    },
  },
  {
    key: "godaddy",
    name: "GoDaddy",
    description: { fr: "Vos noms de domaine GoDaddy avec votre propre clé d'API.", en: "Your GoDaddy domains with your own API key." },
    fields: [
      { key: "apiKey", label: { fr: "Clé d'API GoDaddy", en: "GoDaddy API key" }, secret: false, required: true, placeholder: "…" },
      { key: "apiSecret", label: { fr: "Secret d'API GoDaddy", en: "GoDaddy API secret" }, secret: true, required: true },
      { key: "sandbox", label: { fr: "Environnement de test (yes pour l'activer)", en: "Test environment (yes to use it)" }, secret: false, required: false, placeholder: "yes" },
    ],
    async test(v) {
      try {
        await getJson(`${v.sandbox === "yes" ? GODADDY_HOST.test : GODADDY_HOST.prod}/v1/domains?limit=1`, { authorization: `sso-key ${v.apiKey}:${v.apiSecret}` });
        return { ok: true, verified: true };
      } catch (e) {
        return asTest(e);
      }
    },
    async data(v) {
      const r = await getJson(`${v.sandbox === "yes" ? GODADDY_HOST.test : GODADDY_HOST.prod}/v1/domains?limit=100&statuses=ACTIVE`, { authorization: `sso-key ${v.apiKey}:${v.apiSecret}` });
      const items: Item[] = ((r as { domain: string; expires?: string }[]) ?? []).map((d) => ({ id: String(d.domain), name: String(d.domain), detail: day(d.expires) }));
      return { kind: "domains", items };
    },
  },
  {
    key: "namecheap",
    name: "Namecheap",
    description: { fr: "Vos noms de domaine Namecheap avec votre propre accès API (l'adresse IP du portail doit être autorisée chez Namecheap).", en: "Your Namecheap domains with your own API access (the portal's IP address must be allowed at Namecheap)." },
    fields: [
      { key: "apiUser", label: { fr: "Usager d'API Namecheap", en: "Namecheap API user" }, secret: false, required: true },
      { key: "apiKey", label: { fr: "Clé d'API Namecheap", en: "Namecheap API key" }, secret: true, required: true },
      { key: "userName", label: { fr: "Nom d'usager du compte (si différent)", en: "Account username (if different)" }, secret: false, required: false },
      { key: "clientIp", label: { fr: "Adresse IP autorisée chez Namecheap", en: "IP address allowed at Namecheap" }, secret: false, required: true, placeholder: "203.0.113.10" },
      { key: "sandbox", label: { fr: "Environnement de test (yes pour l'activer)", en: "Test environment (yes to use it)" }, secret: false, required: false, placeholder: "yes" },
    ],
    async test(v) {
      try {
        await namecheapDomains(v);
        return { ok: true, verified: true };
      } catch (e) {
        return asTest(e);
      }
    },
    async data(v) {
      return { kind: "domains", items: await namecheapDomains(v) };
    },
  },
  {
    key: "monday",
    name: "Monday",
    description: { fr: "Vos tableaux Monday (CRM, projets) avec votre propre compte.", en: "Your Monday boards (CRM, projects) with your own account." },
    fields: [{ key: "apiToken", label: { fr: "Jeton d'API Monday", en: "Monday API token" }, secret: true, required: true, placeholder: "eyJ…" }],
    async test(v) {
      try {
        const r = await monday(v.apiToken ?? "", "{ me { name account { name } } }");
        if (r.errors?.length) return { ok: false, verified: true, detail: "unauthorized" };
        const me = r.data?.me as { name?: string; account?: { name?: string } } | undefined;
        return { ok: Boolean(me), verified: true, detail: me ? [me.name, me.account?.name].filter(Boolean).join(" — ") : "unauthorized" };
      } catch (e) {
        return { ok: false, verified: true, detail: (e as Error).message === "unauthorized" ? "unauthorized" : "unreachable" };
      }
    },
    async data(v) {
      const r = await monday(v.apiToken ?? "", "{ boards(limit: 25, order_by: used_at) { id name state board_kind } }");
      const boards = (r.data?.boards as { id: string; name: string; state: string; board_kind: string }[] | undefined) ?? [];
      return { boards: boards.filter((b) => b.state === "active").map((b) => ({ id: String(b.id), name: String(b.name), kind: String(b.board_kind) })) };
    },
  },
  {
    key: "google",
    name: "Google Workspace",
    description: { fr: "Votre propre Google Workspace : utilisateurs, groupes, licences et disques partagés, gérés depuis le portail.", en: "Your own Google Workspace: users, groups, licenses and shared drives, managed from the portal." },
    fields: [
      { key: "serviceAccountKey", label: { fr: "Clé du compte de service (fichier JSON)", en: "Service account key (JSON file)" }, secret: true, required: true, placeholder: '{"type":"service_account", …}' },
      { key: "adminEmail", label: { fr: "Courriel de l'administrateur délégué", en: "Delegated administrator email" }, secret: false, required: true, placeholder: "admin@exemple.com" },
      { key: "domain", label: { fr: "Domaine principal (facultatif)", en: "Primary domain (optional)" }, secret: false, required: false, placeholder: "exemple.com" },
    ],
    // A real call: a token for the delegated admin, then one user of the domain
    async test(v) {
      try {
        await google.ping({ serviceAccountKey: v.serviceAccountKey, adminEmail: v.adminEmail });
        return { ok: true, verified: true };
      } catch (e) {
        const code = e instanceof GoogleError ? e.code : "unreachable";
        return { ok: false, verified: true, detail: ["bad_key", "bad_admin_email", "not_delegated", "unauthorized", "forbidden"].includes(code) ? code : "unreachable" };
      }
    },
  },
];
const AVAIL_PROVIDER = "client.integrations";
/** Types that start unavailable to clients until AKAB switches them on (the others start available; each client still needs to be offered it). */
const DEFAULT_OFF = new Set(["cloudflare", "godaddy", "namecheap", "microsoft365"]);
/** Types AKAB made unavailable to every client: hidden from the clients, kept in the admin. */
export async function offTypes(): Promise<string[]> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, AVAIL_PROVIDER));
  const cfg = (row?.config ?? {}) as { off?: unknown; on?: unknown };
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
  const off = new Set(list(cfg.off));
  const on = new Set(list(cfg.on));
  return CLIENT_INTEGRATIONS.map((d) => d.key).filter((k) => !(on.has(k) || (!off.has(k) && !DEFAULT_OFF.has(k))));
}
export async function setTypeAvailable(type: string, available: boolean, actorId: string): Promise<void> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, AVAIL_PROVIDER));
  const cfg = (row?.config ?? {}) as { off?: string[]; on?: string[] };
  const off = new Set(cfg.off ?? []);
  const on = new Set(cfg.on ?? []);
  if (available) {
    off.delete(type);
    on.add(type);
  } else {
    on.delete(type);
    off.add(type);
  }
  const config = { off: [...off], on: [...on] };
  await db().insert(schema.integrations).values({ provider: AVAIL_PROVIDER, enabled: true, config, updatedBy: actorId }).onConflictDoUpdate({ target: schema.integrations.provider, set: { config, updatedBy: actorId, updatedAt: new Date() } });
}

// ── AKAB's own account of the same services (Admin › Intégrations): the same fields, stored apart from any client's ──
const ownProvider = (type: string) => `own.${type}`;
type OwnCfg = { values?: Record<string, string>; lastTest?: Row["lastTest"] };
async function ownRaw(def: Def) {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, ownProvider(def.key)));
  return row;
}
/** The company-style row of AKAB's own integration, so viewOf / valuesOf / the test work unchanged */
function asRow(row: Awaited<ReturnType<typeof ownRaw>>): Row | undefined {
  if (!row) return undefined;
  const cfg = row.config as OwnCfg;
  return { clientId: "", type: "", assigned: true, enabled: row.enabled, config: cfg.values ?? {}, secret: row.secret, lastTest: cfg.lastTest ?? null, assignedBy: null, updatedBy: row.updatedBy, createdAt: row.updatedAt, updatedAt: row.updatedAt } as unknown as Row;
}
/** AKAB's own saved values (secret ones too) and its on / off switch — for server-side calls only, never sent to a browser */
export async function ownValues(type: string): Promise<{ enabled: boolean; values: Record<string, string> }> {
  const def = defOf(type);
  if (!def) return { enabled: false, values: {} };
  const row = await ownRaw(def);
  return { enabled: row?.enabled ?? false, values: valuesOf(asRow(row)) };
}
export async function ownView(def: Def) {
  return viewOf(def, asRow(await ownRaw(def)));
}
export async function ownSave(def: Def, actorId: string, input: { values?: Record<string, string>; enabled?: boolean }) {
  const cur = await ownRaw(def);
  const curRow = asRow(cur);
  const values = { ...(curRow?.config ?? {}) };
  const secrets = secretsOf(curRow);
  for (const f of def.fields) {
    const v = input.values?.[f.key]?.trim();
    if (v === undefined) continue;
    if (f.secret) {
      if (v) secrets[f.key] = v;
    } else if (v) values[f.key] = v;
    else delete values[f.key];
  }
  const changed = input.values && Object.keys(input.values).length > 0;
  const config: OwnCfg = { values, lastTest: changed ? null : (curRow?.lastTest ?? null) };
  const row = { enabled: input.enabled ?? cur?.enabled ?? false, config: config as Record<string, unknown>, secret: Object.keys(secrets).length ? seal(JSON.stringify(secrets)) : null, updatedBy: actorId, updatedAt: new Date() };
  await db().insert(schema.integrations).values({ provider: ownProvider(def.key), ...row }).onConflictDoUpdate({ target: schema.integrations.provider, set: row });
  return ownView(def);
}
export async function ownClear(def: Def, actorId: string) {
  await db().delete(schema.integrations).where(eq(schema.integrations.provider, ownProvider(def.key)));
  void actorId;
  return ownView(def);
}
export async function ownTest(def: Def): Promise<TestResult> {
  const cur = await ownRaw(def);
  const row = asRow(cur);
  const values = valuesOf(row);
  const result = connected(def, values) ? await def.test(values) : { ok: false, verified: false, detail: "incomplete" };
  if (cur) {
    const cfg = { ...(cur.config as OwnCfg), lastTest: { ok: result.ok, at: new Date().toISOString(), verified: result.verified, detail: result.detail } };
    await db().update(schema.integrations).set({ config: cfg as Record<string, unknown> }).where(eq(schema.integrations.provider, ownProvider(def.key)));
  }
  return result;
}
export const defOf = (type: string) => CLIENT_INTEGRATIONS.find((d) => d.key === type);

type Row = typeof schema.clientIntegrations.$inferSelect;
const secretsOf = (row: Row | undefined): Record<string, string> => {
  try {
    const raw = unseal(row?.secret);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
};
/** Every value of a company's integration (secret ones too) — for calls to the service only, never sent to a browser */
export function valuesOf(row: Row | undefined): Record<string, string> {
  return { ...(row?.config ?? {}), ...secretsOf(row) };
}
const connected = (def: Def, values: Record<string, string>) => def.fields.filter((f) => f.required).every((f) => Boolean(values[f.key]));

/** What a company (or the admin) sees of one integration: the fields with their non-secret values, and which secrets are set. Never a secret. */
export function viewOf(def: Def, row: Row | undefined, inheritedFrom: { id: string; name: string } | null = null) {
  const values = valuesOf(row);
  return {
    /** a parent company shares it with its children (the switch is on the parent's card) */
    shareWithChildren: !inheritedFrom && row?.config?.shareWithChildren === "1",
    /** the company uses its parent's: the name of that parent (read only here, nothing of it is shown) */
    inheritedFrom: inheritedFrom?.name ?? null,
    type: def.key,
    name: def.name,
    description: def.description,
    assigned: inheritedFrom ? true : Boolean(row?.assigned),
    enabled: Boolean(row?.enabled),
    connected: connected(def, values),
    fields: def.fields.map((f) => ({ key: f.key, label: f.label, secret: f.secret, required: f.required, placeholder: f.placeholder ?? null, value: f.secret || inheritedFrom ? null : (values[f.key] ?? ""), hasValue: Boolean(values[f.key]) })),
    lastTest: row?.lastTest ?? null,
    hasData: Boolean(def.data),
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function rowOf(clientId: string, type: string): Promise<Row | undefined> {
  const [row] = await db().select().from(schema.clientIntegrations).where(and(eq(schema.clientIntegrations.clientId, clientId), eq(schema.clientIntegrations.type, type)));
  return row;
}

/**
 * A company's integration as it really applies: its own when it has one connected, else the one of the nearest parent company that
 * shares it with its children (a parent set up once serves every child; each child still syncs its own tickets). `from` names that parent.
 */
export async function effectiveRow(clientId: string, type: string): Promise<{ row: Row | undefined; from: { id: string; name: string } | null }> {
  const own = await rowOf(clientId, type);
  const def = defOf(type);
  if (!def || (own?.assigned && connected(def, valuesOf(own)))) return { row: own, from: null };
  let cur = clientId;
  for (let i = 0; i < 5; i++) {
    const [me] = await db().select({ parentId: schema.clients.parentId }).from(schema.clients).where(eq(schema.clients.id, cur));
    if (!me?.parentId) break;
    cur = me.parentId;
    const row = await rowOf(cur, type);
    if (row?.assigned && row.config?.shareWithChildren === "1" && connected(def, valuesOf(row))) {
      const [p] = await db().select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, cur));
      return { row, from: { id: cur, name: p?.name ?? "" } };
    }
  }
  return { row: own, from: null };
}

/** Saves the values the company typed: a secret left empty keeps the saved one, a non-secret left empty clears it. */
export async function saveValues(clientId: string, def: Def, actorId: string, input: { values?: Record<string, string>; enabled?: boolean }): Promise<Row> {
  const cur = await rowOf(clientId, def.key);
  const config = { ...(cur?.config ?? {}) };
  const secrets = secretsOf(cur);
  for (const f of def.fields) {
    const v = input.values?.[f.key];
    if (v === undefined) continue;
    const t = v.trim();
    if (f.secret) {
      if (t) secrets[f.key] = t;
    } else if (t) config[f.key] = t;
    else delete config[f.key];
  }
  const changed = input.values && Object.keys(input.values).length > 0;
  const next = {
    config,
    secret: Object.keys(secrets).length ? seal(JSON.stringify(secrets)) : null,
    enabled: input.enabled ?? cur?.enabled ?? false,
    // what was tested no longer applies once the values change
    lastTest: changed ? null : (cur?.lastTest ?? null),
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  const [row] = await db()
    .insert(schema.clientIntegrations)
    .values({ clientId, type: def.key, assigned: cur?.assigned ?? false, ...next })
    .onConflictDoUpdate({ target: [schema.clientIntegrations.clientId, schema.clientIntegrations.type], set: next })
    .returning();
  return row;
}

export async function clearValues(clientId: string, type: string, actorId: string): Promise<void> {
  await db()
    .update(schema.clientIntegrations)
    .set({ config: {}, secret: null, enabled: false, lastTest: null, updatedBy: actorId, updatedAt: new Date() })
    .where(and(eq(schema.clientIntegrations.clientId, clientId), eq(schema.clientIntegrations.type, type)));
}

export async function runTest(clientId: string, def: Def): Promise<TestResult> {
  const row = await rowOf(clientId, def.key);
  const values = valuesOf(row);
  const result = connected(def, values) ? await def.test(values) : { ok: false, verified: false, detail: "incomplete" };
  await db()
    .update(schema.clientIntegrations)
    .set({ lastTest: { ok: result.ok, at: new Date().toISOString(), verified: result.verified, detail: result.detail } })
    .where(and(eq(schema.clientIntegrations.clientId, clientId), eq(schema.clientIntegrations.type, def.key)));
  return result;
}
