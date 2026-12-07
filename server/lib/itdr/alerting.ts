import { and, eq, gte, inArray, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { config } from "../../config.ts";
import { db, schema } from "../../db/index.ts";
import { audit } from "../audit.ts";
import { permissionsOf, type AuthContext } from "../auth.ts";
import { ownCompany } from "../mailIntake.ts";
import { usersWith } from "../notify.ts";
import { notifyTechs } from "../techNotify.ts";
import { ticketSource } from "../ticketSource.ts";
import { isGuid } from "../m365Tenant.ts";
import { tenantView } from "./tenants.ts";
import {
  DEFAULT_ALERTING,
  DEFAULT_PLAYBOOKS,
  DETECTION_KINDS,
  OWN_TENANT,
  RESPONSE_ACTIONS,
  SEVERITIES,
  type DetectionKind,
  type PlaybookSettings,
  type PopupAlert,
  type PopupData,
  type ResponseAction,
  type Severity,
  type TenantSettings,
} from "../../../shared/itdr.ts";

/**
 * ITDR alerting: the alert ticket (queue Alertes), the bell / email / text / Teams, the pop-up of the technicians
 * (seen, assigned, taken in charge) and the per-tenant settings. Same idea as the Uniview backup alerts.
 */
const AUTHOR = "AKAB ITDR";
const DAY = 86_400_000;
const POPUP_WINDOW_DAYS = 7;

type AlertRow = typeof schema.itdrAlerts.$inferSelect;

/** critical (0) … info (4): true when `sev` is at least as severe as `min` */
const atLeast = (sev: string, min: Severity) => {
  const a = SEVERITIES.indexOf(sev as Severity);
  return a >= 0 && a <= SEVERITIES.indexOf(min);
};
const isSeverity = (s: unknown): s is Severity => typeof s === "string" && (SEVERITIES as string[]).includes(s);

// ───────────────────────────── settings ─────────────────────────────

function fill(row: { alerting: Record<string, unknown>; playbooks: Record<string, unknown>; purgeEnabled: boolean } | undefined): TenantSettings {
  const a = (row?.alerting ?? {}) as Partial<TenantSettings["alerting"]>;
  const p = (row?.playbooks ?? {}) as Partial<PlaybookSettings>;
  return {
    alerting: {
      enabled: typeof a.enabled === "boolean" ? a.enabled : DEFAULT_ALERTING.enabled,
      ticketMinSeverity: isSeverity(a.ticketMinSeverity) ? a.ticketMinSeverity : DEFAULT_ALERTING.ticketMinSeverity,
      popupMinSeverity: isSeverity(a.popupMinSeverity) ? a.popupMinSeverity : DEFAULT_ALERTING.popupMinSeverity,
      channels: { ...DEFAULT_ALERTING.channels, ...(a.channels ?? {}) },
      teamsMinSeverity: isSeverity(a.teamsMinSeverity) ? a.teamsMinSeverity : DEFAULT_ALERTING.teamsMinSeverity,
      previewMode: typeof a.previewMode === "boolean" ? a.previewMode : DEFAULT_ALERTING.previewMode,
      recipients: Array.isArray(a.recipients) ? a.recipients.filter((x): x is string => typeof x === "string") : [],
    },
    playbooks: {
      enabled: typeof p.enabled === "boolean" ? p.enabled : DEFAULT_PLAYBOOKS.enabled,
      mode: p.mode === "act" ? "act" : "watch",
      minSeverity: isSeverity(p.minSeverity) ? p.minSeverity : DEFAULT_PLAYBOOKS.minSeverity,
      maxPerHour: Number.isInteger(p.maxPerHour) && (p.maxPerHour as number) >= 1 ? Math.min(p.maxPerHour as number, 100) : DEFAULT_PLAYBOOKS.maxPerHour,
      includePrivileged: typeof p.includePrivileged === "boolean" ? p.includePrivileged : DEFAULT_PLAYBOOKS.includePrivileged,
      rules: p.rules && typeof p.rules === "object" ? (p.rules as PlaybookSettings["rules"]) : { ...DEFAULT_PLAYBOOKS.rules },
    },
    purgeEnabled: Boolean(row?.purgeEnabled),
  };
}

export async function getSettings(tenant: string): Promise<TenantSettings> {
  const [row] = await db().select().from(schema.itdrTenantSettings).where(eq(schema.itdrTenantSettings.tenant, tenant));
  return fill(row);
}

const bad = (message = "invalid_settings") => new HTTPException(400, { message });

export async function saveSettings(actorId: string, tenant: string, p: Partial<TenantSettings>): Promise<TenantSettings> {
  const cur = await getSettings(tenant);
  const next: TenantSettings = { alerting: { ...cur.alerting, channels: { ...cur.alerting.channels } }, playbooks: { ...cur.playbooks, rules: { ...cur.playbooks.rules } }, purgeEnabled: cur.purgeEnabled };
  if (p.alerting) {
    const a = p.alerting;
    if (a.enabled !== undefined) {
      if (typeof a.enabled !== "boolean") throw bad();
      next.alerting.enabled = a.enabled;
    }
    if (a.previewMode !== undefined) {
      if (typeof a.previewMode !== "boolean") throw bad();
      next.alerting.previewMode = a.previewMode;
    }
    for (const k of ["ticketMinSeverity", "popupMinSeverity", "teamsMinSeverity"] as const) {
      if (a[k] !== undefined) {
        if (!isSeverity(a[k])) throw bad();
        next.alerting[k] = a[k];
      }
    }
    if (a.channels) {
      for (const k of ["email", "sms", "teams"] as const) {
        if (a.channels[k] !== undefined) {
          if (typeof a.channels[k] !== "boolean") throw bad();
          next.alerting.channels[k] = a.channels[k];
        }
      }
    }
    if (a.recipients !== undefined) {
      if (!Array.isArray(a.recipients) || a.recipients.length > 100 || a.recipients.some((x) => typeof x !== "string" || !isGuid(x))) throw bad();
      const ids = [...new Set(a.recipients)];
      const ok = ids.length ? await db().select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, ids), eq(schema.users.kind, "staff"), eq(schema.users.active, true))) : [];
      next.alerting.recipients = ok.map((r) => r.id);
    }
  }
  if (p.playbooks) {
    const b = p.playbooks;
    if (b.enabled !== undefined) {
      if (typeof b.enabled !== "boolean") throw bad();
      next.playbooks.enabled = b.enabled;
    }
    if (b.mode !== undefined) {
      if (b.mode !== "watch" && b.mode !== "act") throw bad();
      next.playbooks.mode = b.mode;
    }
    if (b.minSeverity !== undefined) {
      if (!isSeverity(b.minSeverity)) throw bad();
      next.playbooks.minSeverity = b.minSeverity;
    }
    if (b.maxPerHour !== undefined) {
      if (!Number.isInteger(b.maxPerHour) || b.maxPerHour < 1 || b.maxPerHour > 100) throw bad();
      next.playbooks.maxPerHour = b.maxPerHour;
    }
    if (b.includePrivileged !== undefined) {
      if (typeof b.includePrivileged !== "boolean") throw bad();
      next.playbooks.includePrivileged = b.includePrivileged;
    }
    if (b.rules !== undefined) {
      if (typeof b.rules !== "object" || b.rules === null) throw bad();
      const rules: PlaybookSettings["rules"] = {};
      for (const [k, v] of Object.entries(b.rules)) {
        if (!(DETECTION_KINDS as readonly string[]).includes(k) || !Array.isArray(v) || v.length > 5) throw bad();
        if (v.some((x) => !(RESPONSE_ACTIONS as readonly string[]).includes(x))) throw bad();
        rules[k as DetectionKind] = [...new Set(v as ResponseAction[])];
      }
      next.playbooks.rules = rules;
    }
  }
  if (p.purgeEnabled !== undefined) {
    if (typeof p.purgeEnabled !== "boolean") throw bad();
    next.purgeEnabled = p.purgeEnabled;
  }
  const values = { tenant, alerting: next.alerting as unknown as Record<string, unknown>, playbooks: next.playbooks as unknown as Record<string, unknown>, purgeEnabled: next.purgeEnabled, updatedBy: actorId, updatedAt: new Date() };
  await db()
    .insert(schema.itdrTenantSettings)
    .values(values)
    .onConflictDoUpdate({ target: schema.itdrTenantSettings.tenant, set: { alerting: values.alerting, playbooks: values.playbooks, purgeEnabled: values.purgeEnabled, updatedBy: actorId, updatedAt: values.updatedAt } });
  await audit(actorId, "itdr.settings_updated", tenant, { alerting: next.alerting.enabled, ticketMin: next.alerting.ticketMinSeverity, popupMin: next.alerting.popupMinSeverity, playbooks: next.playbooks.enabled, mode: next.playbooks.mode, purgeEnabled: next.purgeEnabled });
  return next;
}

// ───────────────────────────── ticket ─────────────────────────────

/** A note written by the monitoring on the alert's ticket (staff only: internal) */
async function addTicketNote(ticketId: number, text: string): Promise<void> {
  try {
    await db().insert(schema.ticketNotes).values({ ticketId, author: AUTHOR, text, internal: true, system: false });
  } catch {
    try {
      const src = await ticketSource({ all: true });
      await src.addNote(ticketId, { text, internal: true }, { user: { id: "", name: AUTHOR, kind: "staff" }, realUser: { name: AUTHOR } } as unknown as AuthContext);
    } catch (e) {
      console.warn("[itdr] ticket note failed:", e instanceof Error ? e.message : e);
    }
  }
}

export async function ticketNote(alertId: string, text: string): Promise<void> {
  try {
    const [a] = await db().select({ ticketId: schema.itdrAlerts.ticketId }).from(schema.itdrAlerts).where(eq(schema.itdrAlerts.id, alertId));
    if (a?.ticketId) await addTicketNote(a.ticketId, text);
  } catch (e) {
    console.warn("[itdr] ticketNote:", e instanceof Error ? e.message : e);
  }
}

const todayQc = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());
const alertLink = (a: AlertRow) => `/it/itdr?tenant=${encodeURIComponent(a.tenant)}&tab=alerts&alert=${a.id}`;
const actionLink = (alertId: string, d: "ack" | "take" | "assign") => `/alert-action?alert=${alertId}&do=${d}`;
const absolute = (path: string) => (config.publicUrl ? `${config.publicUrl.replace(/\/+$/, "")}${path}` : path);

const ACTION_FR: Record<string, string> = {
  revoke_sessions: "Fermer toutes les sessions de l'utilisateur",
  disable_account: "Désactiver le compte",
  enable_account: "Réactiver le compte",
  force_password_change: "Forcer un changement de mot de passe",
  confirm_compromised: "Confirmer la compromission (Entra ID Protection)",
  dismiss_risk: "Écarter le risque (Entra ID Protection)",
  delete_inbox_rule: "Supprimer la règle de boîte de réception",
};

const short = (v: unknown): string => {
  if (Array.isArray(v)) return v.map(short).join(", ").slice(0, 200);
  if (v && typeof v === "object") return JSON.stringify(v).slice(0, 200);
  return String(v ?? "").slice(0, 200);
};

export async function recommendedFor(kind: string): Promise<string[]> {
  try {
    const { RECOMMENDED } = await import("../../routes/itdr.ts");
    return (RECOMMENDED[kind as DetectionKind] ?? []).map((x) => ACTION_FR[x] ?? x);
  } catch {
    return [];
  }
}

async function describeAlert(a: AlertRow, tenantName: string): Promise<string> {
  const evidence = Object.entries((a.detail ?? {}) as Record<string, unknown>)
    .slice(0, 12)
    .map(([k, v]) => `- ${k} : ${short(v)}`);
  const rec = await recommendedFor(a.kind);
  return [
    `Alerte de sécurité d'identité (ITDR) — gravité ${a.severity}.`,
    "",
    `Locataire Microsoft 365 : ${tenantName}`,
    ...(a.upn ? [`Utilisateur : ${a.upn}`] : []),
    `Détectée : ${new Date(a.firstSeenAt).toLocaleString("fr-CA", { timeZone: "America/Toronto", dateStyle: "long", timeStyle: "short" })}`,
    ...(evidence.length ? ["", "Éléments de preuve :", ...evidence] : []),
    ...(rec.length ? ["", "Actions recommandées :", ...rec.map((r) => `- ${r}`)] : []),
    "",
    `Voir l'alerte dans ITDR : ${absolute(alertLink(a))}`,
  ].join("\n");
}

async function companyFor(tenant: string): Promise<{ id: number; name: string }[]> {
  const out: { id: number; name: string }[] = [];
  if (tenant !== OWN_TENANT && isGuid(tenant)) {
    const [t] = await db().select({ clientId: schema.itdrTenants.clientId }).from(schema.itdrTenants).where(eq(schema.itdrTenants.id, tenant));
    if (t?.clientId) {
      const [c] = await db().select({ id: schema.clients.autotaskId, name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, t.clientId));
      if (c?.id != null) out.push({ id: c.id, name: c.name });
    }
  }
  const own = await ownCompany();
  if (own) out.push(own);
  if (!out.length) {
    const list = await (await ticketSource({ all: true })).companies().catch(() => []);
    if (list[0]) out.push({ id: list[0].id, name: list[0].name });
  }
  return out;
}

async function makeTicket(a: AlertRow, tenantName: string): Promise<{ id: number; number: string; company: string } | null> {
  const src = await ticketSource({ all: true });
  const opts = await src.options();
  const queue = opts.queues.find((q) => q.kind === "alerts")?.value ?? opts.queues[0]?.value ?? "";
  const prio = (a.severity === "critical" ? opts.priorities.find((p) => p.kind === "critical") : undefined)?.value ?? opts.priorities.find((p) => p.kind === "high")?.value ?? opts.priorities.find((p) => p.kind === "critical")?.value ?? opts.priorities[0]?.value ?? "";
  const description = await describeAlert(a, tenantName);
  for (const company of await companyFor(a.tenant)) {
    try {
      const made = await src.createSystem({ title: `[ITDR] ${a.title}`.slice(0, 200), description, companyId: company.id, contactId: null, priority: prio, queue, assigneeId: null, dueDate: todayQc(), source: "monitoring" });
      return { id: made.id, number: made.number, company: company.name };
    } catch (e) {
      console.warn("[itdr] ticket for company", company.id, "failed:", e instanceof Error ? e.message : e);
    }
  }
  return null;
}

/** Who is told: the chosen people, else every active staff member holding itdr.view */
async function recipientsOf(s: TenantSettings): Promise<string[]> {
  const all = await usersWith("staff", "itdr.view");
  return s.alerting.recipients.length ? all.filter((id) => s.alerting.recipients.includes(id)) : all;
}

const inflight = new Set<string>();

/** A new (or reopened) alert: its ticket and the warnings. Idempotent (one ticket per alert) and never throws. */
export async function handleNewAlert(alertId: string): Promise<void> {
  if (inflight.has(alertId)) return;
  inflight.add(alertId);
  try {
    const [a] = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.id, alertId));
    if (!a) return;
    const s = await getSettings(a.tenant);
    if (!s.alerting.enabled || s.alerting.previewMode) return; // preview mode: recorded in the ITDR page only
    const wantsTicket = atLeast(a.severity, s.alerting.ticketMinSeverity);
    const wantsNotice = wantsTicket || atLeast(a.severity, s.alerting.popupMinSeverity);
    if (!wantsNotice) return;
    const tenantName = (await tenantView(a.tenant).catch(() => null))?.name ?? a.tenant;

    if (a.ticketId) {
      await addTicketNote(a.ticketId, `L'alerte est revenue (détectée ${a.count} fois).`);
      return;
    }
    let ticket: { id: number; number: string; company: string } | null = null;
    if (wantsTicket) {
      ticket = await makeTicket(a, tenantName);
      if (ticket) {
        // claimed once: a concurrent run that already stored a ticket wins
        const [done] = await db().update(schema.itdrAlerts).set({ ticketId: ticket.id, ticketNumber: ticket.number }).where(and(eq(schema.itdrAlerts.id, a.id), isNull(schema.itdrAlerts.ticketId))).returning({ id: schema.itdrAlerts.id });
        if (!done) return;
        await audit(null, "itdr.alert_ticket", String(ticket.id), { alert: a.id, kind: a.kind, severity: a.severity, tenant: a.tenant });
      }
    }
    // Teams: ONE card in the channel for the alert (never one post per technician), only from teamsMinSeverity up
    if (s.alerting.channels.teams && atLeast(a.severity, s.alerting.teamsMinSeverity)) {
      const { postAlertCard } = await import("./teamsAlert.ts");
      await postAlertCard(a.id);
    }
    // the bell always, the other channels as set (Teams is the card above, not one message each)
    const ids = await recipientsOf(s);
    if (ids.length) {
      const message = `[ITDR] ${a.severity} — ${a.title}${a.upn ? ` (${a.upn})` : ""}`;
      await notifyTechs(
        { id: ticket?.id ?? 0, number: ticket?.number ?? "ITDR", title: a.title, company: { name: ticket?.company ?? tenantName }, ...(ticket ? {} : { link: alertLink(a) }) },
        { id: "", name: AUTHOR },
        ids,
        message,
        { ...s.alerting.channels, teams: false, bell: true },
      );
    }
  } catch (e) {
    console.warn("[itdr] handleNewAlert:", e instanceof Error ? e.message : e);
  } finally {
    inflight.delete(alertId);
  }
}

// ───────────────────────────── pop-up ─────────────────────────────

export async function popupFor(userId: string): Promise<PopupData> {
  const empty: PopupData = { alerts: [], technicians: [], me: null, canAssign: false };
  const [u] = await db().select().from(schema.users).where(eq(schema.users.id, userId));
  if (!u || u.kind !== "staff" || !u.active) return empty;
  const [hr] = await db().select({ on: schema.hrProfiles.alertPopup }).from(schema.hrProfiles).where(eq(schema.hrProfiles.userId, userId));
  if (hr && !hr.on) return empty;
  const perms = await permissionsOf(u);
  if (!perms.includes("itdr.view")) return empty;
  const canAssign = perms.includes("itdr.respond");

  const t = schema.itdrAlerts;
  const rows = await db()
    .select()
    .from(t)
    .where(and(eq(t.status, "open"), gte(t.lastSeenAt, new Date(Date.now() - POPUP_WINDOW_DAYS * DAY))));
  if (!rows.length) return { ...empty, me: userId, canAssign };
  const settings = new Map<string, TenantSettings>();
  const tenantName = new Map<string, string>();
  for (const tn of new Set(rows.map((r) => r.tenant))) {
    settings.set(tn, await getSettings(tn));
    tenantName.set(tn, (await tenantView(tn).catch(() => null))?.name ?? tn);
  }
  const mine = new Set((await db().select({ id: schema.itdrAlertAcks.alertId }).from(schema.itdrAlertAcks).where(eq(schema.itdrAlertAcks.userId, userId))).map((r) => r.id));
  const shown = rows.filter((r) => {
    const s = settings.get(r.tenant)!;
    if (!s.alerting.enabled || s.alerting.previewMode || !atLeast(r.severity, s.alerting.popupMinSeverity)) return false;
    const assignedToMe = r.assignedTo === userId && !r.takenBy;
    if (r.takenBy) return false; // somebody took charge: it is handled, the pop-up closes for everybody
    return assignedToMe || !mine.has(r.id);
  });
  if (!shown.length) return { ...empty, me: userId, canAssign };
  const ids = shown.map((r) => r.id);
  const acks = await db().select().from(schema.itdrAlertAcks).where(inArray(schema.itdrAlertAcks.alertId, ids));
  const people = new Set<string>([...acks.map((x) => x.userId), ...shown.flatMap((r) => [r.assignedBy, r.takenBy].filter((x): x is string => Boolean(x)))]);
  const names = new Map((people.size ? await db().select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, [...people])) : []).map((x) => [x.id, x.name]));
  const alerts: PopupAlert[] = shown
    .map((r) => ({
      id: r.id,
      tenantId: r.tenant,
      tenantName: tenantName.get(r.tenant) ?? r.tenant,
      kind: r.kind as DetectionKind,
      severity: r.severity as Severity,
      title: r.title,
      upn: r.upn,
      firstSeenAt: r.firstSeenAt.toISOString(),
      ticketId: r.ticketId,
      ticketNumber: r.ticketNumber,
      assignedToMe: r.assignedTo === userId && !r.takenBy,
      assignedByName: r.assignedBy ? (names.get(r.assignedBy) ?? null) : null,
      acknowledgedBy: acks.filter((x) => x.alertId === r.id).map((x) => ({ id: x.userId, name: names.get(x.userId) ?? "", at: x.at.toISOString() })),
      takenByName: r.takenBy ? (names.get(r.takenBy) ?? null) : null,
    }))
    .sort((x, y) => Number(y.assignedToMe) - Number(x.assignedToMe) || SEVERITIES.indexOf(x.severity) - SEVERITIES.indexOf(y.severity) || x.firstSeenAt.localeCompare(y.firstSeenAt))
    .slice(0, 20);
  let technicians: { id: string; name: string }[] = [];
  if (canAssign) technicians = await (await ticketSource({ all: true })).technicians().catch(() => []);
  return { alerts, technicians, me: userId, canAssign };
}

/** One alert for the action page the Teams card links to (any status; 404 unknown). The page only shows; the buttons call the pop-up routes. */
export async function actionFor(userId: string, alertId: string): Promise<{ alert: PopupAlert; technicians: { id: string; name: string }[]; canAssign: boolean; me: string; status: "open" | "taken" | "resolved" }> {
  const r = await alertOf(alertId);
  const [u] = await db().select().from(schema.users).where(eq(schema.users.id, userId));
  const canAssign = u ? (await permissionsOf(u)).includes("itdr.respond") : false;
  const ids = [r.assignedBy, r.takenBy].filter((x): x is string => Boolean(x));
  const acks = await db().select().from(schema.itdrAlertAcks).where(eq(schema.itdrAlertAcks.alertId, r.id));
  const people = [...new Set([...acks.map((x) => x.userId), ...ids])];
  const names = new Map((people.length ? await db().select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, people)) : []).map((x) => [x.id, x.name]));
  const alert: PopupAlert = {
    id: r.id,
    tenantId: r.tenant,
    tenantName: (await tenantView(r.tenant).catch(() => null))?.name ?? r.tenant,
    kind: r.kind as DetectionKind,
    severity: r.severity as Severity,
    title: r.title,
    upn: r.upn,
    firstSeenAt: r.firstSeenAt.toISOString(),
    ticketId: r.ticketId,
    ticketNumber: r.ticketNumber,
    assignedToMe: r.assignedTo === userId && !r.takenBy,
    assignedByName: r.assignedBy ? (names.get(r.assignedBy) ?? null) : null,
    acknowledgedBy: acks.map((x) => ({ id: x.userId, name: names.get(x.userId) ?? "", at: x.at.toISOString() })),
    takenByName: r.takenBy ? (names.get(r.takenBy) ?? null) : null,
  };
  const technicians = canAssign ? await (await ticketSource({ all: true })).technicians().catch(() => []) : [];
  const status = r.takenBy ? "taken" : r.status === "resolved" || r.status === "false_positive" ? "resolved" : "open";
  return { alert, technicians, canAssign, me: userId, status };
}

async function alertOf(alertId: string): Promise<AlertRow> {
  if (!isGuid(alertId)) throw new HTTPException(404, { message: "not_found" });
  const [a] = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.id, alertId));
  if (!a) throw new HTTPException(404, { message: "not_found" });
  return a;
}

const nameOf = async (id: string) => (await db().select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, id)))[0]?.name ?? "";

/** "Pris connaissance": removes the pop-up from this person's screen and tells the ticket (not the same as taking charge) */
export async function ackAlert(userId: string, alertId: string): Promise<void> {
  const a = await alertOf(alertId);
  if (a.assignedTo === userId && !a.takenBy) throw new HTTPException(409, { message: "assigned_must_take" });
  const added = await db().insert(schema.itdrAlertAcks).values({ alertId, userId }).onConflictDoNothing().returning({ id: schema.itdrAlertAcks.alertId });
  if (added.length) {
    await ticketNote(alertId, `Pris connaissance par ${await nameOf(userId)}.`);
    await audit(userId, "itdr.alert_ack", alertId, { kind: a.kind });
  }
}

/** An administrator gives the alert to a technician (the route checks itdr.respond): their pop-up turns into the emergency one */
export async function assignAlert(actor: AuthContext, alertId: string, personId: string): Promise<void> {
  const a = await alertOf(alertId);
  if (a.takenBy) throw new HTTPException(409, { message: "already_taken" });
  if (!isGuid(personId)) throw new HTTPException(400, { message: "person_invalid" });
  const techs = await (await ticketSource({ all: true })).technicians().catch(() => []);
  const [p] = await db().select().from(schema.users).where(and(eq(schema.users.id, personId), eq(schema.users.kind, "staff"), eq(schema.users.active, true)));
  if (!p || (techs.length && !techs.some((t) => t.id === personId))) throw new HTTPException(400, { message: "person_invalid" });
  await db().update(schema.itdrAlerts).set({ assignedTo: personId, assignedBy: actor.user.id, assignedAt: new Date() }).where(eq(schema.itdrAlerts.id, alertId));
  await ticketNote(alertId, `Alerte assignée à ${p.name} par ${actor.user.name}. En attente de prise en charge.`);
  await audit(actor.user.id, "itdr.alert_assigned", alertId, { personId, kind: a.kind });
  // told AT ONCE (never blocks the assignment): the bell even when their pop-up is off, an email, a text when their profile asks
  // for it, and a message in their own Teams chat written with the assigner's sign-in. Teams channel: one short line.
  try {
    const [pref] = await db().select({ n: schema.userPreferences.notifyDefaults }).from(schema.userPreferences).where(eq(schema.userPreferences.userId, personId));
    const number = a.ticketNumber ?? "ITDR";
    const message = `Urgence : l'alerte ${number} vous est assignée par ${actor.user.name}. Prenez-la en charge : ${absolute(actionLink(a.id, "take"))}`;
    await notifyTechs(
      { id: a.ticketId ?? 0, number, title: a.title, company: { name: "ITDR" }, link: actionLink(a.id, "take"), headFull: `Urgence : l'alerte ${number} (${a.title}) vous est assignée par ${actor.user.name}`, bellMessage: "Urgence : on vous a assigné cette alerte de sécurité. Prenez-la en charge." },
      { id: actor.user.id, name: actor.user.name },
      [personId],
      message,
      { email: pref?.n?.email ?? true, sms: pref?.n?.sms ?? false, teams: false, bell: true, chat: true },
    );
  } catch (e) {
    console.warn("[itdr] assign notice:", e instanceof Error ? e.message : e);
  }
  const { postAlertUpdate } = await import("./teamsAlert.ts");
  await postAlertUpdate(alertId, `assignée à ${p.name} par ${actor.user.name}`);
}

/** Take charge: acknowledges the alert and makes the person the ticket's technician; the pop-up of the others becomes informational */
export async function takeAlert(actor: AuthContext, alertId: string): Promise<{ ticketId: number | null }> {
  const a = await alertOf(alertId);
  if (a.takenBy) {
    if (a.takenBy === actor.user.id) return { ticketId: a.ticketId };
    throw new HTTPException(409, { message: "already_taken" });
  }
  if (a.assignedTo && a.assignedTo !== actor.user.id) throw new HTTPException(403, { message: "assigned_to_other" });
  const [claimed] = await db()
    .update(schema.itdrAlerts)
    .set({ takenBy: actor.user.id, takenAt: new Date() })
    .where(and(eq(schema.itdrAlerts.id, alertId), isNull(schema.itdrAlerts.takenBy)))
    .returning({ id: schema.itdrAlerts.id });
  if (!claimed) throw new HTTPException(409, { message: "already_taken" });
  await db().insert(schema.itdrAlertAcks).values({ alertId, userId: actor.user.id }).onConflictDoNothing();
  if (a.ticketId) {
    try {
      const src = await ticketSource({ all: true });
      const me = await src.meId(actor).catch(() => null);
      const opts = await src.options();
      const open = opts.statuses.filter((s) => !s.hidden);
      const status = (open.find((s) => /prise? en charge|en charge|in charge|taken|assum/i.test(s.label ?? "")) ?? open.find((s) => s.kind === "inProgress"))?.value;
      await src.update(a.ticketId, { ...(me ? { assigneeId: me } : {}), ...(status ? { status } : {}) }, actor);
    } catch (e) {
      console.warn("[itdr] take: ticket update failed:", e instanceof Error ? e.message : e);
    }
    await addTicketNote(a.ticketId, `Pris en charge par ${actor.user.name}.`);
  }
  await audit(actor.user.id, "itdr.alert_taken", alertId, { kind: a.kind, assigned: a.assignedTo === actor.user.id });
  const { postAlertUpdate } = await import("./teamsAlert.ts");
  await postAlertUpdate(alertId, `prise en charge par ${actor.user.name}`);
  return { ticketId: a.ticketId };
}
