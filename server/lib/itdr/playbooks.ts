import { and, eq, gte, inArray, ne, count } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import { isGuid } from "../m365Tenant.ts";
import { SEVERITIES, type DirUser, type ResponseAction, type Severity } from "../../../shared/itdr.ts";
import { credsOf } from "./tenants.ts";
import { gAction, isPrivileged } from "./graph.ts";
import { looksBreakGlass, logAction } from "./actions.ts";
import { getSettings, ticketNote } from "./alerting.ts";

/**
 * Automatic containment. Off by default. In `watch` mode it only writes what it WOULD do; in `act` mode it runs the configured actions
 * for the kind of the alert, with the same guards as the manual buttons plus: severity, privileged accounts, a per-hour cap, one run per alert.
 * Never throws: a failure here must never block the alert.
 */
const NOT_AUTOMATIC: ResponseAction[] = ["force_password_change", "enable_account"]; // a temporary password nobody sees, or undoing a containment
const running = new Set<string>();
const sevRank = (s: string) => {
  const i = (SEVERITIES as string[]).indexOf(s);
  return i < 0 ? 99 : i; // critical = 0 … info = 4; lower = more severe
};
export const atLeast = (severity: string, min: Severity) => sevRank(severity) <= sevRank(min);

export async function runPlaybooks(alertId: string): Promise<void> {
  if (!isGuid(alertId) || running.has(alertId)) return;
  running.add(alertId);
  try {
    await run(alertId);
  } catch (e) {
    console.warn("[itdr] playbook failed", e instanceof Error ? e.message : e);
  } finally {
    running.delete(alertId);
  }
}

async function run(alertId: string): Promise<void> {
  const [alert] = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.id, alertId));
  if (!alert) return;
  const tenant = alert.tenant;
  const { playbooks: pb, alerting } = await getSettings(tenant);
  if (!pb.enabled || alerting.previewMode) return; // preview mode: nothing is done, nothing is logged
  if (!atLeast(alert.severity, pb.minSeverity)) return;
  const steps = (pb.rules[alert.kind as keyof typeof pb.rules] ?? []).filter((x): x is ResponseAction => typeof x === "string");
  if (steps.length === 0) return;

  // one run per alert
  const [prev] = await db()
    .select({ n: count() })
    .from(schema.itdrActionLog)
    .where(and(eq(schema.itdrActionLog.alertId, alertId), inArray(schema.itdrActionLog.mode, ["watch", "act"])));
  if ((prev?.n ?? 0) > 0) return;

  const mode = pb.mode === "act" ? "act" : "watch";
  const base = { tenant, alertId, mode } as const;
  const lines: string[] = [];
  const note = async () => {
    try {
      if (lines.length) await ticketNote(alertId, `${mode === "act" ? "Playbook automatique" : "Playbook (surveillance, rien n'a été fait)"} :\n${lines.join("\n")}`);
    } catch {
      /* the ticket note is a bonus */
    }
    await audit(null, "itdr.playbook", tenant, { alert: alertId, kind: alert.kind, mode, steps: lines.length });
  };
  const skip = async (reason: string, upn?: string | null) => {
    await logAction({ ...base, userId: alert.userId, upn: upn ?? alert.upn, action: "skip", ok: false, error: reason, detail: { kind: alert.kind, steps } });
    lines.push(`- Aucune action : ${reason}`);
    await note();
  };

  // the account must be one we know, and not an emergency or privileged one
  const snap = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, tenant)).limit(1))[0];
  const user = alert.userId && isGuid(alert.userId) ? ((snap?.users ?? []) as DirUser[]).find((u) => u.id.toLowerCase() === alert.userId!.toLowerCase()) : undefined;
  if (!user) return skip("user_not_in_snapshot");
  if (looksBreakGlass(user.upn)) return skip("protected_account", user.upn);
  if (isPrivileged(user.roles) && !pb.includePrivileged) return skip("privileged_account", user.upn);

  const creds = mode === "act" ? await credsOf(tenant) : null;
  const since = new Date(Date.now() - 3_600_000);
  const [recent] = await db()
    .select({ n: count() })
    .from(schema.itdrActionLog)
    .where(and(eq(schema.itdrActionLog.tenant, tenant), eq(schema.itdrActionLog.mode, "act"), gte(schema.itdrActionLog.at, since), ne(schema.itdrActionLog.action, "skip")));
  let used = recent?.n ?? 0;

  for (const action of steps) {
    const log = (ok: boolean, error: string | null, detail: Record<string, unknown> = {}) => logAction({ ...base, userId: user.id, upn: user.upn, action, ok, error, detail: { kind: alert.kind, ...detail } });
    if (NOT_AUTOMATIC.includes(action)) {
      await log(false, "not_automatic");
      lines.push(`- ${action} : ignorée (jamais automatique)`);
      continue;
    }
    let ruleId: string | undefined;
    if (action === "delete_inbox_rule") {
      const r = (alert.detail as Record<string, unknown> | null)?.ruleId;
      if (typeof r !== "string" || !/^[A-Za-z0-9_=+-]{1,300}$/.test(r)) {
        await log(false, "no_rule_id");
        lines.push(`- ${action} : ignorée (règle inconnue)`);
        continue;
      }
      ruleId = r;
    }
    if (mode === "watch") {
      await log(true, null, { wouldDo: true, ...(ruleId ? { ruleId } : {}) });
      lines.push(`- ${action} sur ${user.upn} : serait exécutée`);
      continue;
    }
    if (used >= pb.maxPerHour) {
      await log(false, "rate_limited", { maxPerHour: pb.maxPerHour });
      lines.push(`- ${action} : limite de ${pb.maxPerHour} par heure atteinte`);
      break;
    }
    if (!creds) {
      await log(false, "tenant_not_ready");
      lines.push(`- ${action} : locataire non prêt`);
      break;
    }
    used++;
    try {
      await gAction(creds, action, user.id, { ruleId, upn: user.upn });
      await log(true, null, ruleId ? { ruleId } : {});
      lines.push(`- ${action} sur ${user.upn} : faite`);
    } catch (e) {
      const code = (e as { code?: string })?.code ?? "failed";
      await log(false, code, ruleId ? { ruleId } : {});
      lines.push(`- ${action} sur ${user.upn} : échec (${code})`);
    }
  }
  await note();
}
