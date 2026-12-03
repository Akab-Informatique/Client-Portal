import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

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

export const CLIENT_INTEGRATIONS: Def[] = [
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
    name: "Google",
    description: { fr: "Votre compte Google Workspace, avec vos propres identifiants.", en: "Your Google Workspace account, with your own credentials." },
    fields: [
      { key: "clientId", label: { fr: "ID client OAuth", en: "OAuth client ID" }, secret: false, required: true, placeholder: "123456-abc.apps.googleusercontent.com" },
      { key: "clientSecret", label: { fr: "Secret client OAuth", en: "OAuth client secret" }, secret: true, required: true, placeholder: "GOCSPX-…" },
      { key: "domain", label: { fr: "Domaine Google Workspace (facultatif)", en: "Google Workspace domain (optional)" }, secret: false, required: false, placeholder: "exemple.com" },
    ],
    // Nothing is called at Google yet: only the shape of what was entered is checked
    async test(v) {
      if (!/^[\w-]+(\.[\w-]+)*\.apps\.googleusercontent\.com$/.test(v.clientId ?? "")) return { ok: false, verified: false, detail: "bad_client_id" };
      if ((v.clientSecret ?? "").length < 10) return { ok: false, verified: false, detail: "bad_secret" };
      return { ok: true, verified: false, detail: "saved_not_verified" };
    },
  },
];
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
export function viewOf(def: Def, row: Row | undefined) {
  const values = valuesOf(row);
  return {
    type: def.key,
    name: def.name,
    description: def.description,
    assigned: Boolean(row?.assigned),
    enabled: Boolean(row?.enabled),
    connected: connected(def, values),
    fields: def.fields.map((f) => ({ key: f.key, label: f.label, secret: f.secret, required: f.required, placeholder: f.placeholder ?? null, value: f.secret ? null : (values[f.key] ?? ""), hasValue: Boolean(values[f.key]) })),
    lastTest: row?.lastTest ?? null,
    hasData: Boolean(def.data),
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function rowOf(clientId: string, type: string): Promise<Row | undefined> {
  const [row] = await db().select().from(schema.clientIntegrations).where(and(eq(schema.clientIntegrations.clientId, clientId), eq(schema.clientIntegrations.type, type)));
  return row;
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
