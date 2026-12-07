import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import { isGuid } from "../m365Tenant.ts";
import { RESPONSE_ACTIONS, type DirUser, type InboxRule, type ResponseAction } from "../../../shared/itdr.ts";
import { credsOf } from "./tenants.ts";
import { gAction } from "./graph.ts";

/** Accounts that look like emergency (break-glass) accounts: never touched without an explicit `force` */
export const looksBreakGlass = (upn: string) => /^(breakglass|break-glass|emergency|bg-)/i.test(upn.trim());

/** Turns a Graph / collector error (with a stable code and status) into an HTTP error; anything else stays as it is */
export function asHttp(e: unknown): never {
  if (e instanceof HTTPException) throw e;
  const x = e as { code?: unknown; status?: unknown } | null;
  if (x && typeof x.code === "string") {
    const status = typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 502;
    throw new HTTPException(status as 400 | 403 | 404 | 409 | 429 | 502, { message: x.code.startsWith("m365_") ? x.code : `m365_${x.code}` });
  }
  throw e;
}

/** Writes one row of what was done (or would have been done in watch mode) in `itdr_action_log`; never throws, never stores a secret */
export async function logAction(r: { tenant: string; alertId?: string | null; userId?: string | null; upn?: string | null; action: string; mode: "watch" | "act" | "manual"; ok: boolean; error?: string | null; actorId?: string | null; detail?: Record<string, unknown> }): Promise<void> {
  try {
    await db()
      .insert(schema.itdrActionLog)
      .values({ tenant: r.tenant, alertId: r.alertId ?? null, userId: r.userId ?? null, upn: r.upn ?? null, action: r.action, mode: r.mode, ok: r.ok, error: r.error ?? null, actorId: r.actorId ?? null, detail: r.detail ?? {} });
  } catch (e) {
    console.warn("[itdr] action log write failed", e);
  }
}

/** Edits the snapshot of a tenant in place (cheap, so the screen shows the new state before the next collect) */
async function patchSnapshot(tenant: string, fn: (s: { users: DirUser[]; rules: InboxRule[] }) => { users?: DirUser[]; rules?: InboxRule[] }) {
  try {
    const row = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, tenant)).limit(1))[0];
    if (!row) return;
    const next = fn({ users: row.users as DirUser[], rules: row.rules as InboxRule[] });
    await db()
      .update(schema.itdrSnapshots)
      .set({ ...(next.users ? { users: next.users } : {}), ...(next.rules ? { rules: next.rules } : {}) })
      .where(eq(schema.itdrSnapshots.tenant, tenant));
  } catch {
    /* the snapshot is only a cache: the next collect fixes it */
  }
}

export async function runAction(a: { actorId: string; actorEmail: string; tenant: string; userId: string; action: ResponseAction; ruleId?: string; force?: boolean }): Promise<{ ok: true; tempPassword?: string }> {
  if (!(RESPONSE_ACTIONS as readonly string[]).includes(a.action)) throw new HTTPException(400, { message: "invalid_action" });
  if (!isGuid(a.userId)) throw new HTTPException(400, { message: "invalid_user" });
  if (a.action === "delete_inbox_rule" && (!a.ruleId || !/^[A-Za-z0-9_=+-]{1,300}$/.test(a.ruleId))) throw new HTTPException(400, { message: "invalid_rule" });
  const creds = await credsOf(a.tenant);
  if (!creds) throw new HTTPException(409, { message: "tenant_not_ready" });

  const snap = (await db().select().from(schema.itdrSnapshots).where(eq(schema.itdrSnapshots.tenant, a.tenant)).limit(1))[0];
  const user = ((snap?.users ?? []) as DirUser[]).find((u) => u.id.toLowerCase() === a.userId.toLowerCase());
  const upn = user?.upn ?? "";
  if (upn && upn.toLowerCase() === a.actorEmail.toLowerCase()) throw new HTTPException(403, { message: "self_action" });
  if (upn && looksBreakGlass(upn) && !a.force) throw new HTTPException(403, { message: "protected_account" });

  let res: { tempPassword?: string } = {};
  let ok = false;
  try {
    res = (await gAction(creds, a.action, a.userId, { ruleId: a.ruleId, upn: upn || undefined })) ?? {};
    ok = true;
  } catch (e) {
    await audit(a.actorId, "itdr.action", a.tenant, { user: a.userId, action: a.action, ok: false, force: !!a.force });
    await logAction({ tenant: a.tenant, userId: a.userId, upn: upn || null, action: a.action, mode: "manual", ok: false, error: (e as { code?: string })?.code ?? "failed", actorId: a.actorId, detail: { force: !!a.force, ...(a.ruleId ? { ruleId: a.ruleId } : {}) } });
    asHttp(e);
  }
  await logAction({ tenant: a.tenant, userId: a.userId, upn: upn || null, action: a.action, mode: "manual", ok: true, actorId: a.actorId, detail: { force: !!a.force, ...(a.ruleId ? { ruleId: a.ruleId } : {}) } });
  await audit(a.actorId, "itdr.action", a.tenant, { user: a.userId, action: a.action, ok, force: !!a.force, ...(a.ruleId ? { ruleId: a.ruleId } : {}) });

  if (a.action === "disable_account" || a.action === "enable_account") {
    await patchSnapshot(a.tenant, (s) => ({ users: s.users.map((u) => (u.id.toLowerCase() === a.userId.toLowerCase() ? { ...u, enabled: a.action === "enable_account" } : u)) }));
  } else if (a.action === "confirm_compromised") {
    await patchSnapshot(a.tenant, (s) => ({ users: s.users.map((u) => (u.id.toLowerCase() === a.userId.toLowerCase() ? { ...u, riskLevel: "high" as const, riskState: "confirmedCompromised" } : u)) }));
  } else if (a.action === "dismiss_risk") {
    await patchSnapshot(a.tenant, (s) => ({ users: s.users.map((u) => (u.id.toLowerCase() === a.userId.toLowerCase() ? { ...u, riskLevel: "none" as const, riskState: "dismissed" } : u)) }));
  } else if (a.action === "delete_inbox_rule") {
    await patchSnapshot(a.tenant, (s) => ({ rules: s.rules.filter((r) => !(r.id === a.ruleId && r.userId.toLowerCase() === a.userId.toLowerCase())) }));
  }
  // the temporary password goes back in the answer only: never stored, never audited
  return { ok: true, ...(res.tempPassword ? { tempPassword: res.tempPassword } : {}) };
}
