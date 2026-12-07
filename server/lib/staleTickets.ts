import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { config } from "../config.ts";
import { db, schema } from "../db/index.ts";
import { holidaysBetween } from "../../shared/holidays.ts";
import { pipelineSettings, type PipelineSettings } from "./pipeline.ts";
import { sendTeamsCard, teamsReady, type CardAction } from "./teams.ts";
import { ticketSource, type TicketSource } from "./ticketSource.ts";
import { tenantView } from "./itdr/tenants.ts";

/**
 * New tickets nobody touched: still status "new", no technician and no activity for N BUSINESS hours (work hours of
 * Admin › PSA › Opérations, lunch off, Mon–Fri, not Québec holidays). One digest card per run in the Teams channel, never
 * one post per ticket; each ticket is warned once (`stale_ticket_warnings`), nothing outside business hours, at most one
 * post per 30 minutes. Tickets of self-managed clients our staff cannot see are out (staff-scoped ticket source); monitoring
 * alerts are out except the ITDR ones nobody took charge of.
 */
export type StaleSettings = { enabled: boolean; hours: number; businessHoursOnly: boolean; repeatEveryHours: number; includeItdr: boolean; lastPostAt?: string | null };
export const DEFAULT_STALE: StaleSettings = { enabled: true, hours: 3, businessHoursOnly: true, repeatEveryHours: 0, includeItdr: true };
export type WorkHours = Pick<PipelineSettings, "workStart" | "workEnd" | "lunchStart" | "lunchEnd">;
const PROVIDER = "teams.stale";
const MIN_GAP_MS = 30 * 60_000;
const MAX_LISTED = 10;
const TZ = "America/Toronto";

const int = (v: unknown, def: number, lo: number, hi: number) => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : def);
export function cleanStale(c: Partial<StaleSettings> | null | undefined): StaleSettings {
  const x = c ?? {};
  return {
    enabled: typeof x.enabled === "boolean" ? x.enabled : DEFAULT_STALE.enabled,
    hours: int(x.hours, DEFAULT_STALE.hours, 1, 48),
    businessHoursOnly: typeof x.businessHoursOnly === "boolean" ? x.businessHoursOnly : DEFAULT_STALE.businessHoursOnly,
    repeatEveryHours: int(x.repeatEveryHours, DEFAULT_STALE.repeatEveryHours, 0, 72),
    includeItdr: typeof x.includeItdr === "boolean" ? x.includeItdr : DEFAULT_STALE.includeItdr,
    lastPostAt: typeof x.lastPostAt === "string" ? x.lastPostAt : null,
  };
}
export async function staleSettings(): Promise<StaleSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, PROVIDER));
  return cleanStale(row?.config as Partial<StaleSettings> | undefined);
}
export async function saveStaleSettings(actorId: string | null, p: Partial<StaleSettings>): Promise<StaleSettings> {
  const next = cleanStale({ ...(await staleSettings()), ...p });
  await db()
    .insert(schema.integrations)
    .values({ provider: PROVIDER, enabled: true, config: next, updatedBy: actorId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: next, updatedBy: actorId, updatedAt: new Date() } });
  return next;
}

// ───────────────────────── business-hour maths (pure) ─────────────────────────
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
function parts(at: Date): { day: string; minute: number } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { day: `${g("year")}-${g("month")}-${g("day")}`, minute: Number(g("hour")) * 60 + Number(g("minute")) };
}
const nextDay = (d: string) => new Date(new Date(`${d}T12:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
function segments(h: WorkHours): [number, number][] {
  const ws = mins(h.workStart);
  const we = mins(h.workEnd);
  const ls = mins(h.lunchStart);
  const le = mins(h.lunchEnd);
  if (le > ls && ls > ws && le < we) return [[ws, ls], [le, we]];
  return we > ws ? [[ws, we]] : [];
}
const isWorkDay = (day: string, holidays: Map<string, unknown>) => {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return dow >= 1 && dow <= 5 && !holidays.has(day);
};

/** Minutes of work time (Québec clock, work hours less lunch, Mon–Fri, not holidays) between two instants; 0 when `b` <= `a` */
export function businessMinutesBetween(a: Date, b: Date, h: WorkHours): number {
  if (!(b.getTime() > a.getTime())) return 0;
  const A = parts(a);
  const B = parts(b);
  const holidays = holidaysBetween(A.day, B.day);
  const segs = segments(h);
  let total = 0;
  for (let day = A.day; day <= B.day; day = nextDay(day)) {
    if (!isWorkDay(day, holidays)) continue;
    const from = day === A.day ? A.minute : 0;
    const to = day === B.day ? B.minute : 1440;
    for (const [s, e] of segs) total += Math.max(0, Math.min(e, to) - Math.max(s, from));
  }
  return total;
}

/** True during work hours (lunch included) of a working day */
export function isBusinessNow(now: Date, h: WorkHours): boolean {
  const { day, minute } = parts(now);
  return isWorkDay(day, holidaysBetween(day, day)) && minute >= mins(h.workStart) && minute < mins(h.workEnd);
}

// ───────────────────────── collecting ─────────────────────────
export type StaleItem = { id: number; number: string; client: string; title: string; priority: string; ageMinutes: number; itdr: boolean };
type Source = Pick<TicketSource, "list" | "options">;
export type CollectDeps = { source?: Source; hours?: WorkHours };

const ageOf = (last: Date, now: Date, s: StaleSettings, h: WorkHours) => (s.businessHoursOnly ? businessMinutesBetween(last, now, h) : Math.max(0, Math.round((now.getTime() - last.getTime()) / 60_000)));

export async function collectStale(now: Date, s: StaleSettings, deps: CollectDeps = {}): Promise<StaleItem[]> {
  const hours = deps.hours ?? (await pipelineSettings());
  const limit = s.hours * 60;
  const src = deps.source ?? (await ticketSource());
  const [all, opts] = await Promise.all([src.list(), src.options()]);
  const { lookup, isAlert } = await import("../routes/tickets.ts");
  const L = lookup(opts);
  const alert = isAlert(L);
  const cand = all.filter((t) => !t.assignee && L.statusKind(t.status) === "new" && !alert(t));
  const last = new Map<number, Date>();
  const keep = (id: number, d: Date | string | null | undefined) => {
    if (!d) return;
    const x = new Date(d);
    if (!Number.isNaN(x.getTime()) && x > (last.get(id) ?? new Date(0))) last.set(id, x);
  };
  for (const t of cand) {
    keep(t.id, t.createdAt);
    keep(t.id, t.updatedAt);
  }
  const ids = cand.map((t) => t.id);
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const [notes, times] = await Promise.all([
      db().select({ id: schema.ticketNotes.ticketId, at: sql<Date>`max(${schema.ticketNotes.createdAt})` }).from(schema.ticketNotes).where(inArray(schema.ticketNotes.ticketId, chunk)).groupBy(schema.ticketNotes.ticketId),
      db().select({ id: schema.ticketTimeEntries.ticketId, at: sql<Date>`max(${schema.ticketTimeEntries.createdAt})` }).from(schema.ticketTimeEntries).where(inArray(schema.ticketTimeEntries.ticketId, chunk)).groupBy(schema.ticketTimeEntries.ticketId),
    ]);
    for (const r of [...notes, ...times]) keep(r.id, r.at);
  }
  const items: StaleItem[] = [];
  for (const t of cand) {
    const at = last.get(t.id);
    if (!at) continue;
    const age = ageOf(at, now, s, hours);
    if (age >= limit) items.push({ id: t.id, number: t.number, client: t.company.name, title: t.title, priority: L.priorityLabel(t.priority) ?? L.priorityKind(t.priority), ageMinutes: age, itdr: false });
  }
  if (s.includeItdr) {
    const rows = await db()
      .select()
      .from(schema.itdrAlerts)
      .where(and(eq(schema.itdrAlerts.status, "open"), isNull(schema.itdrAlerts.takenBy)));
    for (const a of rows) {
      if (!a.ticketId) continue;
      const age = ageOf(a.firstSeenAt, now, s, hours);
      if (age < limit) continue;
      const tenant = (await tenantView(a.tenant).catch(() => null))?.name ?? a.tenant;
      items.push({ id: a.ticketId, number: a.ticketNumber ?? `ITDR`, client: tenant, title: `Alerte ITDR non prise en charge : ${a.title}`, priority: a.severity, ageMinutes: age, itdr: true });
    }
  }
  // each ticket is warned once (again only after repeatEveryHours, when set)
  const warned = new Map<number, Date>();
  const wids = items.map((i) => i.id);
  for (let i = 0; i < wids.length; i += 500) {
    for (const r of await db().select().from(schema.staleTicketWarnings).where(inArray(schema.staleTicketWarnings.ticketId, wids.slice(i, i + 500)))) warned.set(r.ticketId, r.warnedAt);
  }
  const fresh = items.filter((i) => {
    const w = warned.get(i.id);
    if (!w) return true;
    return s.repeatEveryHours > 0 && now.getTime() - w.getTime() >= s.repeatEveryHours * 3_600_000;
  });
  const seen = new Set<number>();
  return fresh.filter((i) => !seen.has(i.id) && seen.add(i.id)).sort((a, b) => b.ageMinutes - a.ageMinutes);
}

// ───────────────────────── the digest ─────────────────────────
const clip = (v: string, n: number) => (v.length > n ? `${v.slice(0, n - 1)}…` : v);
export const ageText = (m: number) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h} h${r ? ` ${String(r).padStart(2, "0")}` : ""}` : `${r} min`;
};

export async function postStaleDigest(items: StaleItem[], s: StaleSettings, opts: { test?: boolean } = {}): Promise<void> {
  const root = config.publicUrl ? config.publicUrl.replace(/\/+$/, "") : null;
  const actions: CardAction[] = [];
  if (root) {
    if (items.length === 1) actions.push({ title: "Ouvrir", url: `${root}/tickets?t=${items[0]!.id}`, style: "positive" });
    actions.push({ title: "Voir les billets non assignés", url: `${root}/tickets?view=unassigned&statusKind=new` });
  } else console.warn("[stale tickets] Teams digest without buttons: PUBLIC_URL is not set");
  const n = items.length;
  const shown = items.slice(0, MAX_LISTED);
  const lines = shown.map((i) => `${i.itdr ? "[ITDR] " : ""}${i.number} · ${clip(i.client, 30)} · ${clip(i.title, 60)} · ${ageText(i.ageMinutes)} · ${i.priority}`);
  if (n > shown.length) lines.push(`… et ${n - shown.length} autre${n - shown.length > 1 ? "s" : ""}`);
  const title = n
    ? `${opts.test ? "TEST — " : ""}${n} billet${n > 1 ? "s" : ""} neuf${n > 1 ? "s" : ""} sans suite depuis plus de ${s.hours} h`
    : "TEST — Avertissement billets neufs sans suite : aucun billet à signaler pour le moment";
  await sendTeamsCard({ title, severity: n ? "medium" : undefined, lines: n ? lines : ["Ceci est un message d'essai : la carte ressemblera à cela dès qu'un billet neuf restera sans suite."], actions });
}

let running = false;
/** Every 5 minutes: the digest of what nobody touched, when it is business time and Teams is ready */
export async function staleTick(now: Date = new Date(), deps: CollectDeps = {}): Promise<{ posted: number }> {
  if (running) return { posted: 0 };
  running = true;
  try {
    const s = await staleSettings();
    if (!s.enabled) return { posted: 0 };
    const hours = deps.hours ?? (await pipelineSettings());
    if (s.businessHoursOnly && !isBusinessNow(now, hours)) return { posted: 0 };
    if (s.lastPostAt && now.getTime() - new Date(s.lastPostAt).getTime() < MIN_GAP_MS) return { posted: 0 };
    if (!(await teamsReady().catch(() => false))) return { posted: 0 };
    const items = await collectStale(now, s, { ...deps, hours });
    if (!items.length) return { posted: 0 };
    await postStaleDigest(items, s);
    // everything the digest named (also the "et N autres") is warned: once
    for (const i of items) {
      await db()
        .insert(schema.staleTicketWarnings)
        .values({ ticketId: i.id, warnedAt: now })
        .onConflictDoUpdate({ target: schema.staleTicketWarnings.ticketId, set: { warnedAt: now, count: sql`${schema.staleTicketWarnings.count} + 1` } });
    }
    await saveStaleSettings(null, { lastPostAt: now.toISOString() });
    return { posted: items.length };
  } finally {
    running = false;
  }
}
