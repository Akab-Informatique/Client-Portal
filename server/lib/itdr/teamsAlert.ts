import { eq } from "drizzle-orm";
import { config } from "../../config.ts";
import { db, schema } from "../../db/index.ts";
import { sendTeamsCard, teamsReady, type CardAction } from "../teams.ts";
import { tenantView } from "./tenants.ts";
import { OWN_TENANT, SEVERITIES, type Severity } from "../../../shared/itdr.ts";
import { getSettings, recommendedFor } from "./alerting.ts";

/**
 * The ITDR alert in the Teams channel: ONE card per alert (never one post per technician) with what to do and buttons that
 * open the portal's action page (a Teams incoming webhook cannot call us back, so a button is a link). Only for alerts at
 * least as severe as `teamsMinSeverity`. Nothing is posted when Teams is not ready; never throws.
 */
const base = () => (config.publicUrl ? config.publicUrl.replace(/\/+$/, "") : null);
const atLeast = (sev: string, min: Severity) => {
  const a = SEVERITIES.indexOf(sev as Severity);
  return a >= 0 && a <= SEVERITIES.indexOf(min);
};
const SEV_FR: Record<string, string> = { critical: "CRITIQUE", high: "ÉLEVÉE", medium: "MOYENNE", low: "FAIBLE", info: "INFO" };
const clip = (v: unknown, n = 140): string => {
  const s = Array.isArray(v) ? v.map((x) => String(x)).join(", ") : v && typeof v === "object" ? JSON.stringify(v) : String(v ?? "");
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

export type AlertCardResult = "sent" | "skipped" | "failed";

async function wanted(alertId: string) {
  const [a] = await db().select().from(schema.itdrAlerts).where(eq(schema.itdrAlerts.id, alertId));
  if (!a) return null;
  const s = await getSettings(a.tenant);
  if (!s.alerting.enabled || !s.alerting.channels.teams || !atLeast(a.severity, s.alerting.teamsMinSeverity)) return null;
  if (!(await teamsReady().catch(() => false))) return null;
  return a;
}

/** The first and only card of an alert */
export async function postAlertCard(alertId: string): Promise<AlertCardResult> {
  try {
    const a = await wanted(alertId);
    if (!a) return "skipped";
    const tenantName = (await tenantView(a.tenant).catch(() => null))?.name ?? (a.tenant === OWN_TENANT ? "AKAB" : a.tenant);
    const rec = await recommendedFor(a.kind);
    const evidence = Object.entries((a.detail ?? {}) as Record<string, unknown>)
      .slice(0, 3)
      .map(([k, v]) => `${k} : ${clip(v)}`);
    const todo = rec.length ? `Quoi faire : ${rec[0]}${rec.length > 1 ? ` (puis : ${rec.slice(1).join(" ; ")})` : ""}.` : "Quoi faire : vérifier l'activité du compte et confirmer avec l'utilisateur.";
    const root = base();
    const actions: CardAction[] = [];
    if (root) {
      const act = (d: string) => `${root}/alert-action?alert=${a.id}&do=${d}`;
      actions.push({ title: "Pris connaissance", url: act("ack") }, { title: "Je m'en occupe", url: act("take"), style: "positive" }, { title: "Assigner…", url: act("assign") });
      if (a.ticketId) actions.push({ title: "Ouvrir le billet", url: `${root}/tickets?t=${a.ticketId}` });
    } else console.warn("[itdr] Teams card without buttons: PUBLIC_URL is not set");
    await sendTeamsCard({
      title: `[ITDR] ${SEV_FR[a.severity] ?? a.severity} — ${a.title}`,
      severity: a.severity,
      facts: [{ title: "Locataire", value: tenantName }, ...(a.upn ? [{ title: "Compte", value: a.upn }] : []), ...(a.ticketNumber ? [{ title: "Billet", value: a.ticketNumber }] : [])],
      lines: evidence,
      highlight: todo,
      actions,
    });
    return "sent";
  } catch (e) {
    console.warn("[itdr] Teams alert card:", e instanceof Error ? e.message : e);
    return "failed";
  }
}

/** One short line (no buttons): "T… prise en charge par X" / "T… assignée à Y par Z". Only for alerts that had a card. */
export async function postAlertUpdate(alertId: string, text: string): Promise<AlertCardResult> {
  try {
    const a = await wanted(alertId);
    if (!a) return "skipped";
    await sendTeamsCard({ title: `[ITDR] ${a.ticketNumber ? `${a.ticketNumber} — ` : ""}${text}`.slice(0, 250) });
    return "sent";
  } catch (e) {
    console.warn("[itdr] Teams alert update:", e instanceof Error ? e.message : e);
    return "failed";
  }
}
