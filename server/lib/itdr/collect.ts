import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { handleNewAlert } from "./alerting.ts";
import { runPlaybooks } from "./playbooks.ts";
import { db, schema } from "../../db/index.ts";
import { M365Error } from "../m365Tenant.ts";
import { PRIVILEGED_ROLES, type AuditEvent, type CaPolicy, type Capability, type CapabilityState, type DirUser, type InboxRule, type OAuthGrant, type Severity, type SignIn } from "../../../shared/itdr.ts";
import { detectAll, type Finding } from "./detect.ts";
import { demoData } from "./demo.ts";
import { gAudit, gGrants, gInboxRules, gPolicies, gSignIns, gUsers } from "./graph.ts";
import { computePosture } from "./posture.ts";
import { collectableTenants, credsOf, isDemoOwn, saveTenantState, tenantView } from "./tenants.ts";

type Caps = Partial<Record<Capability, CapabilityState>>;

const DAY = 86_400_000;
const RETENTION_DAYS = 30;
const FIRST_RUN_DAYS = 7;
const OVERLAP_MS = 60 * 60_000; // sign-in logs arrive late: read again the last hour
const RULE_SAMPLE = 40; // mailboxes read besides the privileged and risky ones
const SEV: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

const errCode = (e: unknown) => (e instanceof M365Error ? e.code : "unreachable");

/** Run a read; a failure marks the capability and gives the fallback, the collection goes on */
async function soft<T>(caps: Caps, key: Capability, fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    const v = await run();
    caps[key] = { ok: true };
    return v;
  } catch (e) {
    caps[key] = { ok: false, error: errCode(e) };
    return fallback;
  }
}

function pickRuleTargets(users: DirUser[]): { id: string; upn: string }[] {
  const seen = new Set<string>();
  const out: { id: string; upn: string }[] = [];
  const add = (u: DirUser) => {
    if (seen.has(u.id) || !u.enabled) return;
    seen.add(u.id);
    out.push({ id: u.id, upn: u.upn });
  };
  for (const u of users) if (u.roles.some((r) => PRIVILEGED_ROLES.includes(r))) add(u);
  for (const u of users) if (u.riskLevel === "low" || u.riskLevel === "medium" || u.riskLevel === "high") add(u);
  const rest = users.filter((u) => !seen.has(u.id) && u.enabled && !u.isGuest);
  // a sample that changes from one run to the next, so every mailbox gets looked at over a few days
  const offset = Math.floor(Date.now() / (15 * 60_000)) % Math.max(1, rest.length);
  for (let i = 0; i < Math.min(RULE_SAMPLE, rest.length); i++) add(rest[(offset + i) % rest.length]);
  return out;
}

async function storeSignIns(tenant: string, list: SignIn[]): Promise<void> {
  for (let i = 0; i < list.length; i += 200) {
    const rows = list
      .slice(i, i + 200)
      .filter((s) => s.id && !Number.isNaN(new Date(s.at).getTime()))
      .map((s) => ({ tenant, id: s.id, at: new Date(s.at), userId: s.userId, upn: s.upn, data: s as unknown as Record<string, unknown>, ok: s.ok, country: s.country, ip: s.ip }));
    if (!rows.length) continue;
    await db()
      .insert(schema.itdrSignins)
      .values(rows)
      .onConflictDoUpdate({
        target: [schema.itdrSignins.tenant, schema.itdrSignins.id],
        set: { at: sql`excluded.at`, userId: sql`excluded.user_id`, upn: sql`excluded.upn`, data: sql`excluded.data`, ok: sql`excluded.ok`, country: sql`excluded.country`, ip: sql`excluded.ip` },
      });
  }
  await db()
    .delete(schema.itdrSignins)
    .where(and(eq(schema.itdrSignins.tenant, tenant), lt(schema.itdrSignins.at, new Date(Date.now() - RETENTION_DAYS * DAY))));
}

async function loadSignIns(tenant: string): Promise<SignIn[]> {
  const rows = await db()
    .select({ data: schema.itdrSignins.data })
    .from(schema.itdrSignins)
    .where(and(eq(schema.itdrSignins.tenant, tenant), gte(schema.itdrSignins.at, new Date(Date.now() - RETENTION_DAYS * DAY))))
    .orderBy(desc(schema.itdrSignins.at))
    .limit(50_000);
  return rows.reverse().map((r) => r.data as unknown as SignIn);
}

async function upsertAlerts(tenant: string, findings: Finding[], now: Date, firstRun = false): Promise<void> {
  const seenFp = new Set<string>();
  for (const f of findings) {
    if (seenFp.has(f.fingerprint)) continue;
    seenFp.add(f.fingerprint);
    const [cur] = await db()
      .select()
      .from(schema.itdrAlerts)
      .where(and(eq(schema.itdrAlerts.tenant, tenant), eq(schema.itdrAlerts.fingerprint, f.fingerprint)));
    if (!cur) {
      const [made] = await db()
        .insert(schema.itdrAlerts)
        .values({ tenant, kind: f.kind, severity: f.severity, status: "open", title: f.title, userId: f.userId, upn: f.upn, detail: f.detail, fingerprint: f.fingerprint, count: 1, firstSeenAt: now, lastSeenAt: now })
        .onConflictDoNothing()
        .returning({ id: schema.itdrAlerts.id });
      // the very first reading of a tenant finds what was already there: only the critical ones are announced (no flood of tickets and emails)
      if (made && (!firstRun || f.severity === "critical")) await announce(made.id);
      continue;
    }
    if (cur.status === "false_positive") continue; // never reopened
    const higher = (SEV[f.severity] ?? 0) > (SEV[cur.severity as Severity] ?? 0);
    if (cur.status === "resolved") {
      // reopened when it comes back worse than what was settled, or when it was settled more than 3 days ago
      const stale = !cur.handledAt || now.getTime() - new Date(cur.handledAt).getTime() > 3 * DAY;
      if (!higher && !stale) continue;
      await db()
        .update(schema.itdrAlerts)
        .set({ status: "open", severity: f.severity, title: f.title, detail: f.detail, count: cur.count + 1, lastSeenAt: now, handledBy: null, handledAt: null })
        .where(eq(schema.itdrAlerts.id, cur.id));
      await announce(cur.id);
      continue;
    }
    await db()
      .update(schema.itdrAlerts)
      .set({ count: cur.count + 1, lastSeenAt: now, detail: f.detail, title: f.title, ...(higher ? { severity: f.severity } : {}) })
      .where(eq(schema.itdrAlerts.id, cur.id));
  }
}

/** Read one tenant, store its sign-ins and snapshot, run the detections and the posture, raise the alerts. Never throws. */
export async function collectTenant(id: string): Promise<void> {
  try {
    const view = await tenantView(id);
    if (!view) return;
    const now = new Date();
    const [snap] = await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, id));
    const cursor = (snap?.cursor ?? {}) as Record<string, string>;
    const caps: Caps = { ...view.capabilities };

    let users: DirUser[];
    let audit: AuditEvent[];
    let rules: InboxRule[];
    let grants: OAuthGrant[];
    let policies: CaPolicy[];
    let newest = cursor.signins ?? "";
    let newestAudit = cursor.audit ?? "";

    if (id === "own" && (await isDemoOwn())) {
      const d = demoData(now);
      users = d.users;
      audit = d.audit;
      rules = d.rules;
      grants = d.grants;
      policies = d.policies;
      Object.assign(caps, d.capabilities);
      await storeSignIns(id, d.signIns);
      for (const s of d.signIns) if (s.at > newest) newest = s.at;
    } else {
      const c = await credsOf(id);
      if (!c) {
        await saveTenantState(id, { lastError: "tenant_not_ready" });
        return;
      }
      try {
        users = await gUsers(c, caps);
        caps.users = { ok: true };
      } catch (e) {
        caps.users = { ok: false, error: errCode(e) };
        await saveTenantState(id, { capabilities: caps, lastError: errCode(e) });
        return;
      }
      const sinceMs = cursor.signins ? new Date(cursor.signins).getTime() - OVERLAP_MS : now.getTime() - FIRST_RUN_DAYS * DAY;
      const since = new Date(Number.isFinite(sinceMs) ? sinceMs : now.getTime() - FIRST_RUN_DAYS * DAY).toISOString();
      const signIns = await soft<SignIn[]>(caps, "signins", [], () => gSignIns(c, since));
      if (signIns.length) await storeSignIns(id, signIns);
      for (const s of signIns) if (s.at > newest) newest = s.at;
      const auditSince = cursor.audit ? new Date(new Date(cursor.audit).getTime() - OVERLAP_MS).toISOString() : new Date(now.getTime() - FIRST_RUN_DAYS * DAY).toISOString();
      audit = await soft<AuditEvent[]>(caps, "audit", [], () => gAudit(c, auditSince));
      for (const a of audit) if (a.at > newestAudit) newestAudit = a.at;
      policies = await soft<CaPolicy[]>(caps, "policies", [], () => gPolicies(c));
      grants = await soft<OAuthGrant[]>(caps, "apps", [], () => gGrants(c));
      rules = await soft<InboxRule[]>(caps, "mail_rules", [], () => gInboxRules(c, pickRuleTargets(users)));
    }

    const signIns = await loadSignIns(id);
    const findings = detectAll({ now, users, signIns, audit, rules, grants, policies });
    const posture = computePosture({ users, signIns, rules, grants, policies, capabilities: caps, now });
    await upsertAlerts(id, findings, now, !snap);

    const nextCursor: Record<string, string> = { ...cursor };
    if (newest) nextCursor.signins = newest;
    if (newestAudit) nextCursor.audit = newestAudit;
    const values = {
      at: now,
      users: users as unknown[],
      rules: rules as unknown[],
      grants: grants as unknown[],
      policies: policies as unknown[],
      checks: posture.checks as unknown[],
      score: posture.score,
      cursor: nextCursor,
    };
    await db()
      .insert(schema.itdrSnapshots)
      .values({ tenant: id, ...values })
      .onConflictDoUpdate({ target: schema.itdrSnapshots.tenant, set: values });
    await saveTenantState(id, { capabilities: caps, lastCollectAt: now, lastError: null });
  } catch (e) {
    console.warn(`[itdr] collect ${id} failed:`, e instanceof Error ? e.message : e);
    try {
      await saveTenantState(id, { lastError: errCode(e) });
    } catch {
      /* nothing more to do */
    }
  }
}

/** A new (or reopened) alert: its ticket, its warnings, then the automatic playbooks. Never throws. */
async function announce(alertId: string): Promise<void> {
  await handleNewAlert(alertId).catch((e) => console.warn("[itdr] alert announce:", e instanceof Error ? e.message : e));
  await runPlaybooks(alertId).catch((e) => console.warn("[itdr] playbooks:", e instanceof Error ? e.message : e));
}

let running = false;
/** Every 15 minutes: each enabled tenant, one at a time (the demo tenant in development) */
/** One collection at a time per tenant (the tick and a manual refresh never overlap) */
const inFlight = new Set<string>();
export async function collectOnce(id: string): Promise<boolean> {
  if (inFlight.has(id)) return false;
  inFlight.add(id);
  try {
    await collectTenant(id);
    return true;
  } finally {
    inFlight.delete(id);
  }
}
export async function itdrTick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (const id of await collectableTenants()) await collectOnce(id);
  } finally {
    running = false;
  }
}
