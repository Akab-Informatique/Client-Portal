import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";

/**
 * INKY (email security, a Kaseya company), the External API (https://docs.inkyphishfence.com, spec at /v1/openapi.json).
 * One key made in the INKY console (Admin Center › API Keys) at the ROOT organization sees every client team under it.
 * Fixed hosts only (US or EU, chosen in the settings, nothing typed in the browser reaches a URL), header `X-API-Key`,
 * the key is sealed and never sent back. Reads are kept 60 s in memory. Writes are limited to the allow list, the block
 * list and the VIP list (never reported-mail actions, never console admins).
 *
 * `/v1` is stable (teams, usage); `/beta` (messages, statistics, lists, reported mail) may change: a field that comes back
 * named differently is left empty instead of failing.
 */
export const INKY_PROVIDER = "inky";
export const INKY_HOSTS = { us: "https://api.inkyphishfence.com", eu: "https://api.eu.inkyphishfence.com" } as const;
export type InkyRegion = keyof typeof INKY_HOSTS;
const TTL = 60_000;

/** Why a call never got an answer, in a few harmless words (never the key) */
function why(e: unknown, key: string): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const raw = [err?.cause?.code, err?.cause?.message, err?.name, err?.message].filter(Boolean).join(" · ");
  return (key ? raw.split(key).join("***") : raw).slice(0, 160);
}

export class InkyError extends Error {
  constructor(
    public code: string,
    public status = 502,
    public detail?: string,
  ) {
    super(code);
  }
}

export type InkyTest = { ok: boolean; at: string; error?: string; detail?: string; teams?: number; scope?: string };
export type InkySettings = { enabled: boolean; apiKey: string | null; region: InkyRegion; ownTeamId: string | null; lastTest?: InkyTest };

export async function inkySettings(): Promise<InkySettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, INKY_PROVIDER));
  const c = (row?.config ?? {}) as { region?: string; ownTeamId?: string | null; lastTest?: InkyTest };
  let key: string | null = null;
  try {
    key = row?.secret ? unseal(row.secret) : null;
  } catch {
    key = null;
  }
  return { enabled: row?.enabled ?? false, apiKey: key, region: c.region === "eu" ? "eu" : "us", ownTeamId: c.ownTeamId ?? null, lastTest: c.lastTest };
}

const cache = new Map<string, { at: number; value: unknown }>();
export const forgetInkyCache = () => cache.clear();

export async function saveInkySettings(actorId: string | null, p: Partial<InkySettings>) {
  const next = { ...(await inkySettings()), ...p };
  const values = {
    enabled: next.enabled,
    config: { region: next.region, ownTeamId: next.ownTeamId, lastTest: next.lastTest },
    secret: next.apiKey ? seal(next.apiKey) : null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.integrations)
    .values({ provider: INKY_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
  cache.clear();
}

export const inkyReady = (s: InkySettings) => s.enabled && Boolean(s.apiKey);

type Query = Record<string, string | number | boolean | undefined | null>;
const qs = (q?: Query) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q ?? {})) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

async function call<T>(s: InkySettings, method: "GET" | "POST" | "DELETE", path: string, q?: Query, body?: unknown): Promise<T> {
  if (!s.apiKey) throw new InkyError("inky_not_configured", 409);
  const url = `${INKY_HOSTS[s.region]}${path}${qs(q)}`;
  const ck = `${s.region}|${s.apiKey.slice(-6)}|${url}`;
  if (method === "GET") {
    const hit = cache.get(ck);
    if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { "x-api-key": s.apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new InkyError("inky_unreachable", 502, why(e, s.apiKey));
  }
  if (res.status === 401) throw new InkyError("inky_unauthorized", 401);
  if (res.status === 403) throw new InkyError("inky_forbidden", 403);
  if (res.status === 404) throw new InkyError("inky_not_found", 404);
  if (res.status === 409) throw new InkyError("inky_conflict", 409);
  if (res.status === 400 || res.status === 422) throw new InkyError("inky_invalid", 422);
  if (res.status === 429) throw new InkyError("inky_rate_limited", 429);
  if (!res.ok) throw new InkyError(`inky_http_${res.status}`);
  if (method !== "GET") {
    cache.clear();
    return (res.status === 204 ? {} : await res.json().catch(() => ({}))) as T;
  }
  const value = (await res.json()) as T;
  cache.set(ck, { at: Date.now(), value });
  return value;
}

export const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strOrNull = (v: unknown): string | null => str(v) || null;

/** Every page of a collection (cursor until `next_cursor` is null), at most `max` pages */
async function pages(s: InkySettings, path: string, key: string, q: Query = {}, limit = 100, max = 20): Promise<unknown[]> {
  const out: unknown[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < max; i++) {
    const j: Record<string, unknown> = await call(s, "GET", path, { ...q, limit, cursor });
    out.push(...arr(j[key]));
    cursor = strOrNull(rec(j.pagination).next_cursor);
    if (!cursor) break;
  }
  return out;
}

export type InkyTeam = { id: string; kind: "org" | "team"; parentId: string | null; label: string; disabled: boolean; domains: string[] };

const mapTeam = (r: unknown): InkyTeam => {
  const t = rec(r);
  const id = str(t.team_id);
  return { id, kind: t.kind === "org" ? "org" : "team", parentId: strOrNull(t.parent_team_id), label: str(t.team_label) || str(t.teamid) || id.replace(/^\$/, ""), disabled: t.disabled === true, domains: arr(t.domains).map(str).filter(Boolean) };
};

export async function inkyMe(s: InkySettings) {
  const j = rec(await call(s, "GET", "/v1/me"));
  return { teamId: str(j.team_id), scope: j.scope_type === "org" ? ("org" as const) : ("team" as const), keyName: strOrNull(j.key_name), keyType: str(j.key_type), permissions: rec(j.permissions), expiresAt: strOrNull(j.expires_at), status: str(j.status) };
}

export const inkyTeams = async (s: InkySettings): Promise<InkyTeam[]> => (await pages(s, "/v1/teams", "teams")).map(mapTeam);

/** The team a page call is about must be one of this key's teams: an id from the browser is never trusted as it is */
export async function checkTeam(s: InkySettings, id: string): Promise<InkyTeam> {
  const t = (await inkyTeams(s)).find((x) => x.id === id);
  if (!t) throw new InkyError("inky_not_found", 404);
  return t;
}

const norm = (v: string) => v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");

/** AKAB's own account: the one picked in the settings, else the team named akab / owning akab.ca, else the first team */
export function ownTeamOf(teams: InkyTeam[], picked: string | null): InkyTeam | null {
  const usable = teams.filter((t) => t.kind === "team" && !t.disabled);
  return (
    (picked ? teams.find((t) => t.id === picked) : null) ??
    usable.find((t) => norm(t.id) === "akab" || norm(t.label) === "akab") ??
    usable.find((t) => t.domains.some((d) => d.toLowerCase() === "akab.ca")) ??
    usable[0] ??
    null
  );
}

export async function inkyTeamList(s: InkySettings) {
  const teams = await inkyTeams(s);
  const own = ownTeamOf(teams, s.ownTeamId);
  return { own: own?.id ?? null, teams };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** One team, last N days: daily verdict counts, the finer categories, open reported mail and billable mailboxes */
export async function inkyOverview(s: InkySettings, teamId: string, days: number) {
  const until = new Date(Date.now() - 86_400_000);
  const since = new Date(until.getTime() - (days - 1) * 86_400_000);
  const range = { since: day(since), until: day(until) };
  const [stats, cats, reported, usage] = await Promise.all([
    call<Record<string, unknown>>(s, "GET", `/beta/teams/${encodeURIComponent(teamId)}/statistics`, range),
    call<Record<string, unknown>>(s, "GET", `/beta/teams/${encodeURIComponent(teamId)}/statistics/result_categories`, range),
    call<Record<string, unknown>>(s, "GET", `/beta/teams/${encodeURIComponent(teamId)}/reported_mail`, { limit: 100 }).catch(() => null),
    pages(s, "/v1/usage", "teams", {}, 100, 5).catch(() => []),
  ]);
  const daysOut = arr(stats.days).map((d) => {
    const r = rec(d);
    return { date: str(r.date), neutral: num(r.neutral), caution: num(r.caution), danger: num(r.danger) };
  });
  const totals = daysOut.reduce((a, d) => ({ neutral: a.neutral + d.neutral, caution: a.caution + d.caution, danger: a.danger + d.danger }), { neutral: 0, caution: 0, danger: 0 });
  const byCat = new Map<string, number>();
  for (const c of arr(cats.result_categories)) {
    const r = rec(c);
    const k = str(r.result_category) || "other";
    byCat.set(k, (byCat.get(k) ?? 0) + num(r.count));
  }
  const records = arr(rec(reported).records);
  const mine = usage.map(rec).find((u) => str(u.team_id) === teamId);
  return {
    teamId,
    range,
    days: daysOut,
    totals: { ...totals, total: totals.neutral + totals.caution + totals.danger },
    categories: [...byCat.entries()].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
    reportedOpen: records.filter((r) => rec(r).status === "open").length,
    reportedKnown: reported !== null,
    mailboxes: mine ? num(mine.billable_mailbox_count) : null,
    fetchedAt: new Date().toISOString(),
  };
}

export type MessageFilter = { limit?: number; since?: string; until?: string; recipient?: string; sender?: string; fromDomain?: string; threat?: string; delivery?: string; reported?: boolean; cursor?: string };
const THREATS = ["danger", "caution", "neutral"];
const DELIVERIES = ["inbox", "junk", "user_quarantine", "admin_quarantine"];

export async function inkyMessages(s: InkySettings, teamId: string, f: MessageFilter) {
  const j = rec(
    await call(s, "GET", `/beta/teams/${encodeURIComponent(teamId)}/messages`, {
      since: f.since,
      until: f.until,
      recipient: f.recipient,
      sender: f.sender,
      from_domain: f.fromDomain,
      threat_level: f.threat && THREATS.includes(f.threat) ? f.threat : undefined,
      delivery_target: f.delivery && DELIVERIES.includes(f.delivery) ? f.delivery : undefined,
      reported: f.reported,
      cursor: f.cursor,
      limit: f.limit ?? 50,
    }),
  );
  return {
    messages: arr(j.messages).map((m) => {
      const r = rec(m);
      const sender = rec(r.sender);
      return {
        id: str(r.rfc822_message_id) || `${str(r.mailbox)}|${str(r.received_at)}`,
        receivedAt: strOrNull(r.received_at),
        subject: str(r.subject),
        senderEmail: str(sender.email),
        senderName: str(sender.display_name),
        recipients: arr(r.recipients).map(str),
        threat: str(r.threat_level) || null,
        reasons: arr(r.reasons).map((x) => str(rec(x).label) || str(rec(x).code)).filter(Boolean),
        delivery: str(r.delivery_target) || null,
        attachments: r.has_attachments === true,
        links: num(r.link_count),
        reports: { open: num(rec(r.reports).open), confirmed: num(rec(r.reports).confirmed), rejected: num(rec(r.reports).rejected) },
      };
    }),
    next: strOrNull(rec(j.pagination).next_cursor),
  };
}

export async function inkyReported(s: InkySettings, teamId: string, cursor?: string) {
  const j = rec(await call(s, "GET", `/beta/teams/${encodeURIComponent(teamId)}/reported_mail`, { limit: 50, cursor }));
  return {
    records: arr(j.records).map((x) => {
      const r = rec(x);
      const items = arr(r.items).map(rec);
      const reports = items.flatMap((i) => arr(i.reports).map(rec));
      const ext = rec(r.external_ticket);
      return {
        id: str(r.id),
        title: str(r.title),
        status: str(r.status),
        resolution: strOrNull(r.resolution),
        severity: str(r.severity),
        priority: str(r.priority),
        route: strOrNull(r.queue_route),
        createdAt: strOrNull(r.created_at),
        updatedAt: strOrNull(r.updated_at),
        sender: str(items[0]?.sender),
        count: num(r.item_count) || items.length,
        reporters: [...new Set(reports.map((p) => str(p.contact_email)).filter(Boolean))],
        labels: [...new Set(reports.map((p) => str(p.label)).filter(Boolean))],
        comments: reports.map((p) => str(p.comment)).filter(Boolean).slice(0, 3),
        ticket: ext.ticket_id ? { number: str(ext.ticket_number) || str(ext.ticket_id), url: strOrNull(ext.url) } : null,
      };
    }),
    next: strOrNull(rec(j.pagination).next_cursor),
  };
}

const ruleBase = (r: Record<string, unknown>) => ({ id: str(r.id), type: str(r.result_type_label) || str(r.result_type), enabled: r.enabled !== false, inherited: r.inherited === true, mailbox: strOrNull(r.user_email), updatedAt: strOrNull(r.updated_at), updatedBy: strOrNull(r.updated_by) });

export async function inkyLists(s: InkySettings, teamId: string) {
  const id = encodeURIComponent(teamId);
  const [allow, block, vips] = await Promise.all([pages(s, `/beta/teams/${id}/allow_list`, "allow_list"), pages(s, `/beta/teams/${id}/block_list`, "block_list"), pages(s, `/beta/teams/${id}/vips`, "vips")]);
  return {
    allow: allow.map((x) => {
      const r = rec(x);
      // the value is the first criterion the rule carries
      const value = ["sender", "domain", "from_email", "sender_ip", "email_address", "display_name", "full_url", "url_domain", "filename", "sender_domain", "observed_domain", "target_domain", "visible_domain", "replyto_domain", "replyto_email", "sender_address", "top_level_domain", "sha256_hash"].map((k) => str(r[k])).find(Boolean) ?? "";
      return { ...ruleBase(r), value, subdomains: r.include_subdomains === true };
    }),
    block: block.map((x) => {
      const r = rec(x);
      return { ...ruleBase(r), value: str(r.from_email) || str(r.from_domain) || str(r.sender_ip) };
    }),
    vips: vips.map((x) => {
      const r = rec(x);
      return { id: str(r.id), name: `${str(r.first_name)} ${str(r.last_name)}`.trim(), email: str(r.email), updatedAt: strOrNull(r.updated_at), updatedBy: strOrNull(r.updated_by) };
    }),
  };
}

/** All teams' billable mailboxes (an organization key only) */
export async function inkyUsage(s: InkySettings) {
  const j = rec(await call(s, "GET", "/v1/usage", { limit: 100 }));
  const list = await pages(s, "/v1/usage", "teams");
  return {
    total: num(rec(j.summary).total_billable_mailboxes),
    trial: j.is_trial === true,
    trialEnd: strOrNull(j.trial_end),
    asOf: strOrNull(j.data_as_of),
    teams: list.map((x) => {
      const r = rec(x);
      return { id: str(r.team_id), name: str(r.team_name), mailboxes: num(r.billable_mailbox_count), skus: arr(r.product_skus).map(str) };
    }),
  };
}

// ── Writes: allow list, block list and VIPs of one team
const tid = (id: string) => encodeURIComponent(id);
export const addVip = (s: InkySettings, team: string, v: { firstName: string; lastName: string; email: string }) => call(s, "POST", `/beta/teams/${tid(team)}/vips`, undefined, { first_name: v.firstName, last_name: v.lastName, email: v.email });
export const removeVip = (s: InkySettings, team: string, id: string) => call(s, "DELETE", `/beta/teams/${tid(team)}/vips/${encodeURIComponent(id)}`);
export const addBlock = (s: InkySettings, team: string, v: { kind: "email" | "domain" | "ip"; value: string; resultType: string }) =>
  call(s, "POST", `/beta/teams/${tid(team)}/block_list`, undefined, { result_type: v.resultType, from_email: v.kind === "email" ? v.value : null, from_domain: v.kind === "domain" ? v.value : null, sender_ip: v.kind === "ip" ? v.value : null, if_unauthenticated: false, enabled: true });
export const removeBlock = (s: InkySettings, team: string, id: string) => call(s, "DELETE", `/beta/teams/${tid(team)}/block_list/${encodeURIComponent(id)}`);
/** A "never block" rule on one sender (email address) or domain: the allow-anything rule (`*`) */
export const addAllow = (s: InkySettings, team: string, v: { kind: "sender" | "domain"; value: string; subdomains: boolean }) =>
  call(s, "POST", `/beta/teams/${tid(team)}/allow_list`, undefined, { result_type: "*", sender: v.kind === "sender" ? v.value : null, domain: v.kind === "domain" ? v.value : null, include_subdomains: v.subdomains, if_authenticated: true, enabled: true });
export const removeAllow = (s: InkySettings, team: string, id: string) => call(s, "DELETE", `/beta/teams/${tid(team)}/allow_list/${encodeURIComponent(id)}`);

export async function testInky(actorId: string | null) {
  const s = await inkySettings();
  if (!s.apiKey) throw new InkyError("inky_incomplete", 409);
  let lastTest: InkyTest;
  try {
    forgetInkyCache();
    const me = await inkyMe(s);
    const teams = await inkyTeams(s);
    lastTest = { ok: true, at: new Date().toISOString(), teams: teams.filter((t) => t.kind === "team").length, scope: me.scope };
  } catch (e) {
    lastTest = { ok: false, at: new Date().toISOString(), error: e instanceof InkyError ? e.code : "inky_unreachable", detail: e instanceof InkyError ? e.detail : undefined };
  }
  await saveInkySettings(actorId, { lastTest });
  return lastTest;
}

/** What INKY holds back for one team: messages delivered to the user's or the admin's quarantine, newest first. Read only (INKY's API has no release or delete). */
export async function inkyQuarantine(s: InkySettings, teamId: string, days: number) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const [user, admin] = await Promise.all(
    (["user_quarantine", "admin_quarantine"] as const).map(async (delivery) => {
      const r = await inkyMessages(s, teamId, { since, delivery, limit: 100 });
      return r;
    }),
  );
  const all = [...user.messages, ...admin.messages].sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""));
  return { messages: all, user: user.messages.length, admin: admin.messages.length, more: Boolean(user.next || admin.next), days };
}
