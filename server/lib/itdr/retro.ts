import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import { M365Error } from "../m365Tenant.ts";
import {
  PRIVILEGED_ROLES,
  SEVERITIES,
  type AuditEvent,
  type CaPolicy,
  type Capability,
  type CapabilityState,
  type DirUser,
  type InboxRule,
  type OAuthGrant,
  type RetroFinding,
  type RetroResult,
  type RetroScanView,
  type Severity,
  type SignIn,
} from "../../../shared/itdr.ts";
import { handleNewAlert } from "./alerting.ts";
import { demoData } from "./demo.ts";
import { detectAll } from "./detect.ts";
import { gAudit, gGrants, gInboxRules, gPolicies, gSignIns, gUsers } from "./graph.ts";
import { computePosture } from "./posture.ts";
import { credsOf, isDemoOwn, tenantView } from "./tenants.ts";

/**
 * Retro scan: re-read the last N days of sign-ins and directory audit of a tenant, run EVERY detection over the whole window and
 * compare with the alerts the live collector raised. A scan only REPORTS: it makes no ticket, pop-up, Teams post or playbook action.
 * Only `promoteFindings` turns chosen findings into real alerts.
 */

const DAY = 86_400_000;
export const RETRO_MAX_DAYS = 30;
const STALE_MS = 30 * 60_000;
const SIGNIN_CAP = 100_000;
const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

type Caps = Partial<Record<Capability, CapabilityState>>;
const errCode = (e: unknown) => (e instanceof M365Error ? e.code : "unreachable");
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export class RetroError extends Error {
  constructor(
    public code: string,
    public status = 400,
  ) {
    super(code);
  }
}

/** The period asked: `days` back from today, or a from-to pick; always inside the 30 days Microsoft keeps. */
export function resolvePeriod(p: { days?: number; from?: string; to?: string }, now: Date = new Date()): { fromDay: string; toDay: string; days: number } {
  const today = dayOf(now.getTime());
  const todayMs = Date.parse(today);
  const earliest = todayMs - (RETRO_MAX_DAYS - 1) * DAY;
  let from: number;
  let to: number;
  if (p.from || p.to) {
    if (!p.from || !p.to || !DAY_RE.test(p.from) || !DAY_RE.test(p.to)) throw new RetroError("period_invalid");
    from = Date.parse(p.from);
    to = Date.parse(p.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) throw new RetroError("period_invalid");
    to = Math.min(to, todayMs);
    from = Math.max(from, earliest);
    if (from > to) throw new RetroError("period_invalid");
  } else {
    const d = Math.min(Math.max(Math.floor(p.days ?? 7), 1), RETRO_MAX_DAYS);
    to = todayMs;
    from = todayMs - (d - 1) * DAY;
  }
  return { fromDay: dayOf(from), toDay: dayOf(to), days: Math.round((to - from) / DAY) + 1 };
}

const emptyMissed = (): Record<Severity, number> => Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;

const view = (r: typeof schema.itdrRetroScans.$inferSelect, withResult: boolean): RetroScanView => ({
  id: r.id,
  tenant: r.tenant,
  fromDay: r.fromDay,
  toDay: r.toDay,
  days: r.days,
  status: r.status as RetroScanView["status"],
  progress: r.progress,
  step: r.step,
  error: r.error,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
  startedBy: r.createdBy ?? null,
  result: withResult ? ((r.result as unknown as RetroResult | null) ?? null) : null,
});

/** A scan stuck "running" (the server restarted) is marked failed */
async function failStale(tenant: string): Promise<void> {
  await db()
    .update(schema.itdrRetroScans)
    .set({ status: "failed", error: "interrupted", step: null, finishedAt: new Date() })
    .where(and(eq(schema.itdrRetroScans.tenant, tenant), eq(schema.itdrRetroScans.status, "running"), lt(schema.itdrRetroScans.startedAt, new Date(Date.now() - STALE_MS))));
}

export async function listScans(tenant: string): Promise<RetroScanView[]> {
  await failStale(tenant);
  const rows = await db().select().from(schema.itdrRetroScans).where(eq(schema.itdrRetroScans.tenant, tenant)).orderBy(desc(schema.itdrRetroScans.startedAt)).limit(10);
  return rows.map((r) => view(r, false));
}

export async function getScan(tenant: string, id: string): Promise<RetroScanView | null> {
  await failStale(tenant);
  const [r] = await db()
    .select()
    .from(schema.itdrRetroScans)
    .where(and(eq(schema.itdrRetroScans.tenant, tenant), eq(schema.itdrRetroScans.id, id)));
  return r ? view(r, true) : null;
}

const running = new Set<string>();

/** Start a scan in the background; one running scan per tenant. Answers at once with the new row. */
export async function startScan(tenant: string, actorId: string, period: { days?: number; from?: string; to?: string }): Promise<RetroScanView> {
  const per = resolvePeriod(period);
  await failStale(tenant);
  if (running.has(tenant)) throw new RetroError("scan_running", 409);
  const [busy] = await db()
    .select({ id: schema.itdrRetroScans.id })
    .from(schema.itdrRetroScans)
    .where(and(eq(schema.itdrRetroScans.tenant, tenant), eq(schema.itdrRetroScans.status, "running")));
  if (busy) throw new RetroError("scan_running", 409);
  const t = await tenantView(tenant).catch(() => null);
  if (!t) throw new RetroError("not_found", 404);
  running.add(tenant);
  let row: typeof schema.itdrRetroScans.$inferSelect;
  try {
    [row] = await db()
      .insert(schema.itdrRetroScans)
      .values({ tenant, fromDay: per.fromDay, toDay: per.toDay, days: per.days, status: "running", progress: 0, step: "Démarrage…", createdBy: actorId })
      .returning();
  } catch (e) {
    running.delete(tenant);
    throw e;
  }
  await audit(actorId, "itdr.retro_started", row.id, { tenant, from: per.fromDay, to: per.toDay, days: per.days }).catch(() => {});
  void runScan(row.id, tenant, per).finally(() => running.delete(tenant));
  return view(row, false);
}

async function progress(id: string, pct: number, step: string): Promise<void> {
  await db()
    .update(schema.itdrRetroScans)
    .set({ progress: Math.max(0, Math.min(99, Math.round(pct))), step })
    .where(eq(schema.itdrRetroScans.id, id))
    .catch(() => {});
}

function targetsOf(users: DirUser[]): { id: string; upn: string }[] {
  const out: { id: string; upn: string }[] = [];
  const seen = new Set<string>();
  const add = (u: DirUser) => {
    if (seen.has(u.id) || !u.enabled) return;
    seen.add(u.id);
    out.push({ id: u.id, upn: u.upn });
  };
  for (const u of users) if (u.roles.some((r) => PRIVILEGED_ROLES.includes(r))) add(u);
  for (const u of users) if (u.riskLevel === "low" || u.riskLevel === "medium" || u.riskLevel === "high") add(u);
  for (const u of users) if (out.length < 150 && !u.isGuest) add(u);
  return out;
}

/** The first date found in a finding's evidence (its first sign-in or audit event), else the fallback day */
function evidenceDay(detail: unknown, fallback: string): string {
  let best = "";
  const walk = (v: unknown, depth: number) => {
    if (depth > 4 || v == null) return;
    if (typeof v === "string") {
      if (/^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v))) {
        const d = v.slice(0, 10);
        if (!best || d < best) best = d;
      }
    } else if (Array.isArray(v)) v.slice(0, 50).forEach((x) => walk(x, depth + 1));
    else if (typeof v === "object") Object.values(v as Record<string, unknown>).slice(0, 50).forEach((x) => walk(x, depth + 1));
  };
  walk(detail, 0);
  return best || fallback;
}

async function runScan(id: string, tenant: string, per: { fromDay: string; toDay: string; days: number }): Promise<void> {
  try {
    const startMs = Date.parse(per.fromDay);
    const endMs = Math.min(Date.parse(per.toDay) + DAY - 1, Date.now());
    const now = new Date(endMs);
    const sinceIso = new Date(startMs).toISOString();
    const caps: Caps = {};
    const soft = async <T>(key: Capability, fallback: T, run: () => Promise<T>): Promise<T> => {
      try {
        const v = await run();
        caps[key] = { ok: true };
        return v;
      } catch (e) {
        caps[key] = { ok: false, error: errCode(e) };
        return fallback;
      }
    };

    let users: DirUser[];
    let signIns: SignIn[];
    let auditEv: AuditEvent[];
    let rules: InboxRule[];
    let grants: OAuthGrant[];
    let policies: CaPolicy[];

    await progress(id, 3, "Lecture des comptes…");
    if (tenant === "own" && (await isDemoOwn())) {
      const d = demoData(new Date());
      users = d.users;
      signIns = d.signIns;
      auditEv = d.audit;
      rules = d.rules;
      grants = d.grants;
      policies = d.policies;
      Object.assign(caps, d.capabilities);
    } else {
      const c = await credsOf(tenant);
      if (!c) throw new RetroError("tenant_not_ready");
      users = await gUsers(c, caps);
      caps.users = { ok: true };
      await progress(id, 8, "Lecture des connexions (0)…");
      let lastTick = 0;
      signIns = await soft<SignIn[]>("signins", [], () =>
        gSignIns(c, sinceIso, SIGNIN_CAP, {
          maxPages: 260,
          onPage: (n) => {
            const t = Date.now();
            if (t - lastTick > 1500) {
              lastTick = t;
              void progress(id, 8 + Math.min(52, (n / SIGNIN_CAP) * 52 * 4), `Lecture des connexions (${n.toLocaleString("fr-CA")})…`);
            }
          },
        }),
      );
      await progress(id, 62, "Lecture du journal d'audit…");
      auditEv = await soft<AuditEvent[]>("audit", [], () => gAudit(c, sinceIso, { max: 50_000, maxPages: 260 }));
      await progress(id, 72, "Lecture des politiques et des applications…");
      policies = await soft<CaPolicy[]>("policies", [], () => gPolicies(c));
      grants = await soft<OAuthGrant[]>("apps", [], () => gGrants(c));
      await progress(id, 78, "Lecture des règles de boîte…");
      rules = await soft<InboxRule[]>("mail_rules", [], () => gInboxRules(c, targetsOf(users)));
    }

    signIns = signIns.filter((s) => {
      const t = Date.parse(s.at);
      return Number.isFinite(t) && t >= startMs && t <= endMs;
    });
    auditEv = auditEv.filter((a) => {
      const t = Date.parse(a.at);
      return Number.isFinite(t) && t >= startMs && t <= endMs;
    });

    await progress(id, 86, "Analyse des détections…");
    const findings = detectAll({ now, users, signIns, audit: auditEv, rules, grants, policies });
    computePosture({ users, signIns, rules, grants, policies, capabilities: caps, now });

    await progress(id, 94, "Comparaison avec les alertes existantes…");
    const alerts = await db().select({ id: schema.itdrAlerts.id, fingerprint: schema.itdrAlerts.fingerprint }).from(schema.itdrAlerts).where(eq(schema.itdrAlerts.tenant, tenant));
    const byFp = new Map(alerts.map((a) => [a.fingerprint, a.id]));

    const out: RetroFinding[] = findings.map((f) => {
      let day = evidenceDay(f.detail, per.toDay);
      if (day < per.fromDay) day = per.fromDay;
      if (day > per.toDay) day = per.toDay;
      const aid = byFp.get(f.fingerprint) ?? null;
      return { kind: f.kind, severity: f.severity, title: f.title, userId: f.userId, upn: f.upn, detail: f.detail, fingerprint: f.fingerprint, day, alreadyAlerted: !!aid, alertId: aid, promoted: false };
    });
    out.sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.day.localeCompare(b.day));

    const missed = emptyMissed();
    for (const f of out) if (!f.alreadyAlerted) missed[f.severity]++;

    const perDay: RetroResult["perDay"] = [];
    const idx = new Map<string, number>();
    for (let d = startMs; d <= Date.parse(per.toDay); d += DAY) {
      idx.set(dayOf(d), perDay.length);
      perDay.push({ day: dayOf(d), signIns: 0, failed: 0, findings: 0 });
    }
    for (const s of signIns) {
      const r = perDay[idx.get(s.at.slice(0, 10)) ?? -1];
      if (!r) continue;
      r.signIns++;
      if (!s.ok) r.failed++;
    }
    for (const f of out) {
      const r = perDay[idx.get(f.day) ?? -1];
      if (r) r.findings++;
    }

    const topMap = new Map<string, { userId: string; upn: string; findings: number; worst: Severity }>();
    for (const f of out) {
      if (!f.userId) continue;
      const cur = topMap.get(f.userId) ?? { userId: f.userId, upn: f.upn ?? "", findings: 0, worst: f.severity };
      cur.findings++;
      if (SEV_RANK[f.severity] < SEV_RANK[cur.worst]) cur.worst = f.severity;
      topMap.set(f.userId, cur);
    }
    const topUsers = [...topMap.values()].sort((a, b) => b.findings - a.findings || SEV_RANK[a.worst] - SEV_RANK[b.worst]).slice(0, 15);

    const times = [...signIns.map((s) => s.at), ...auditEv.map((a) => a.at)].filter(Boolean).sort();
    const result: RetroResult = {
      read: { signIns: signIns.length, auditEvents: auditEv.length, users: users.length, rules: rules.length, grants: grants.length, firstEventAt: times[0] ?? null, lastEventAt: times[times.length - 1] ?? null },
      unavailable: (Object.entries(caps) as [Capability, CapabilityState][]).filter(([, v]) => !v.ok).map(([k]) => k),
      findings: out,
      missed,
      perDay,
      topUsers,
    };
    await db()
      .update(schema.itdrRetroScans)
      .set({ status: "done", progress: 100, step: null, error: null, result: result as unknown as Record<string, unknown>, finishedAt: new Date() })
      .where(eq(schema.itdrRetroScans.id, id));
  } catch (e) {
    console.warn("[itdr] retro scan failed:", e instanceof Error ? e.message : e);
    await db()
      .update(schema.itdrRetroScans)
      .set({ status: "failed", step: null, error: (e instanceof RetroError ? e.code : errCode(e)).slice(0, 60), finishedAt: new Date() })
      .where(eq(schema.itdrRetroScans.id, id))
      .catch(() => {});
  }
}

/** Turn chosen missed findings into real alerts (open, no duplicate), then announce them like any alert (ticket / pop-up / Teams per the tenant's thresholds) */
export async function promoteFindings(actorId: string, tenant: string, scanId: string, fingerprints: string[]): Promise<{ promoted: number; skipped: number; alertIds: string[] }> {
  const scan = await getScan(tenant, scanId);
  if (!scan) throw new RetroError("not_found", 404);
  if (scan.status !== "done" || !scan.result) throw new RetroError("scan_not_done", 409);
  const want = new Set(fingerprints);
  const result = scan.result;
  const alertIds: string[] = [];
  let skipped = 0;
  const now = new Date();
  for (const f of result.findings) {
    if (!want.has(f.fingerprint)) continue;
    if (f.promoted || f.alreadyAlerted) {
      skipped++;
      continue;
    }
    const [made] = await db()
      .insert(schema.itdrAlerts)
      .values({ tenant, kind: f.kind, severity: f.severity, status: "open", title: f.title, userId: f.userId, upn: f.upn, detail: { ...f.detail, retroScan: scanId }, fingerprint: f.fingerprint, count: 1, firstSeenAt: new Date(`${f.day}T00:00:00Z`), lastSeenAt: now })
      .onConflictDoNothing()
      .returning({ id: schema.itdrAlerts.id });
    if (made) {
      alertIds.push(made.id);
      f.alertId = made.id;
      f.promoted = true;
      await handleNewAlert(made.id).catch((e) => console.warn("[itdr] retro promote announce:", e instanceof Error ? e.message : e));
    } else {
      // the collector raised it meanwhile
      const [ex] = await db()
        .select({ id: schema.itdrAlerts.id })
        .from(schema.itdrAlerts)
        .where(and(eq(schema.itdrAlerts.tenant, tenant), inArray(schema.itdrAlerts.fingerprint, [f.fingerprint])));
      f.alreadyAlerted = true;
      f.alertId = ex?.id ?? null;
      skipped++;
    }
  }
  const missed = emptyMissed();
  for (const f of result.findings) if (!f.alreadyAlerted && !f.promoted) missed[f.severity]++;
  result.missed = missed;
  await db()
    .update(schema.itdrRetroScans)
    .set({ result: result as unknown as Record<string, unknown> })
    .where(eq(schema.itdrRetroScans.id, scanId));
  await audit(actorId, "itdr.retro_promoted", scanId, { tenant, requested: fingerprints.length, promoted: alertIds.length, skipped }).catch(() => {});
  return { promoted: alertIds.length, skipped, alertIds };
}
