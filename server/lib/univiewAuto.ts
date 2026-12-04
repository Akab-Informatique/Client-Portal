import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { audit } from "./audit.ts";
import type { AuthContext } from "./auth.ts";
import { normName } from "./itcloud.ts";
import { config } from "../config.ts";
import { notify, usersWith } from "./notify.ts";
import { sendTeams, teamsReady } from "./teams.ts";
import { ticketSource } from "./ticketSource.ts";
import { saveUniviewSettings, univiewOverview, univiewReady, univiewSettings, type UniviewAsset, type UniviewDevice } from "./uniview.ts";

/**
 * Backup alert tickets (Uniview). Off until switched on in Admin › Intégrations › Uniview.
 * A protected system that is in warning / critical on two runs in a row gets ONE ticket, opened under the
 * client's name (matched by name). When the client has no recurring support plan (a managed-services
 * contract), the ticket carries a report of the problem, asks whether we may investigate or call the vendor's
 * support, is put in "waiting for customer" and due the next day. When the system is healthy again on two runs
 * in a row the client is told by email, in the ticket, and the ticket is closed.
 */
const AUTHOR = "Surveillance AKAB";
const STRIKES_TO_OPEN = 2;
const STRIKES_TO_CLOSE = 2;

type Unit = { lineId: string; client: string; device: UniviewDevice; asset: UniviewAsset | null; health: "ok" | "warning" | "critical" | "paused"; reasons: string[] };

/** One unit per protected system (a line with no asset counts for itself), the way the page counts */
export const unitsOf = (devices: UniviewDevice[]): Unit[] =>
  devices.flatMap((d): Unit[] =>
    d.assets.length
      ? d.assets.map((a) => ({ lineId: `${d.id}|${a.id || a.name}`, client: d.client, device: d, asset: a, health: a.health, reasons: a.reasons }))
      : [{ lineId: d.id, client: d.client, device: d, asset: null, health: d.health, reasons: d.reasons }],
  );

/** A recurring (managed services) contract that is running = support included */
export async function hasIncludedSupport(clientId: string): Promise<boolean> {
  const c = schema.clientContracts;
  const rows = await db().select({ typeKey: c.typeKey, billingMode: c.billingMode, active: c.active, endDate: c.endDate }).from(c).where(and(eq(c.clientId, clientId), eq(c.active, true)));
  const today = new Date().toISOString().slice(0, 10);
  return rows.some((r) => (r.typeKey === "recurring" || r.billingMode === "monthly") && (!r.endDate || r.endDate >= today));
}

async function clientByName(name: string): Promise<{ id: string; companyId: number; name: string } | null> {
  const n = normName(name);
  if (!n) return null;
  const rows = await db().select({ id: schema.clients.id, name: schema.clients.name, companyId: schema.clients.autotaskId, active: schema.clients.active }).from(schema.clients);
  const hits = rows.filter((r) => r.active && r.companyId != null && normName(r.name) === n);
  return hits.length === 1 ? { id: hits[0]!.id, name: hits[0]!.name, companyId: hits[0]!.companyId! } : null;
}

async function recipients(clientId: string): Promise<{ to: string[]; name: string | null }> {
  const cc = schema.clientContacts;
  const [client] = await db().select({ invoice: schema.clients.invoice, email: schema.clients.email }).from(schema.clients).where(eq(schema.clients.id, clientId));
  const contacts = await db().select({ first: cc.firstName, last: cc.lastName, email: cc.email, primary: cc.isPrimary }).from(cc).where(and(eq(cc.clientId, clientId), eq(cc.active, true)));
  const main = contacts.find((c) => c.primary && c.email) ?? contacts.find((c) => c.email);
  const billing = ((client?.invoice ?? {}) as { billingEmail?: string }).billingEmail;
  const to = [...new Set([main?.email, billing].filter((x): x is string => Boolean(x?.trim())).map((x) => x.trim().toLowerCase()))];
  return { to, name: main ? `${main.first} ${main.last}`.trim() || null : null };
}

const fr = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-CA", { timeZone: "America/Toronto", dateStyle: "long", timeStyle: "short" }) : "aucune sauvegarde réussie connue");

const REASON: Record<string, string> = {
  backup_failed: "la dernière sauvegarde a échoué",
  backup_warning: "la dernière sauvegarde s'est terminée avec des avertissements",
  replication_failed: "la copie hors site (réplication) a échoué",
  space_low: "l'espace libre sur l'appareil de sauvegarde est faible",
  space_critical: "l'espace libre sur l'appareil de sauvegarde est presque épuisé",
  backup_old: "la dernière sauvegarde est trop ancienne",
  backup_missing: "aucune sauvegarde n'a été trouvée",
  offline: "l'appareil de sauvegarde est hors ligne",
};
const reasonText = (r: string) => REASON[r] ?? r.replace(/_/g, " ");

function reportText(u: Unit, included: boolean, clientContact: string | null): { note: string; mail: string } {
  const a = u.asset;
  const lines = [
    `Système protégé : ${a?.name || u.device.name}`,
    `Appareil de sauvegarde : ${u.device.name}`,
    `État : ${u.health === "critical" ? "critique" : "avertissement"}`,
    `Dernière sauvegarde réussie : ${fr(a?.lastBackup ?? null)}`,
    ...(a?.status ? [`Dernier résultat : ${a.status}`] : []),
    `Constat : ${u.reasons.map(reasonText).join(" ; ") || "à vérifier"}`,
  ];
  void clientContact;
  const ask = included ? "Support inclus au plan du client." : "Le client n'a pas de plan de soutien inclus : demander son autorisation avant d'investiguer ou d'appeler le soutien du fabricant.";
  const note = ["Rapport de surveillance des sauvegardes (automatique)", "", ...lines, "", ask].join("\n");
  return { note, mail: "" };
}

/** A public note written by the portal's monitoring (portal tickets); the sample source has no such table, so it goes through the source's own note */
async function publicNote(ticketId: number, text: string, internal = false) {
  try {
    await db().insert(schema.ticketNotes).values({ ticketId, author: AUTHOR, text, internal, system: false });
  } catch {
    const src = await ticketSource({ all: true });
    await src.addNote(ticketId, { text, internal }, { user: { id: "", kind: "staff" }, realUser: { name: AUTHOR } } as unknown as AuthContext).catch(() => undefined);
  }
}

/** Today in Québec (YYYY-MM-DD): an alert is due the same day */
const todayQc = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());

export type AutoRun = { at: string; ok: boolean; opened: number; closed: number; updated: number; unmatched: string[]; error?: string };

/** One pass: look at every protected system and move its ticket along */
export async function runUniviewAutomation(actorId: string | null = null): Promise<AutoRun> {
  const s = await univiewSettings();
  const out: AutoRun = { at: new Date().toISOString(), ok: true, opened: 0, closed: 0, updated: 0, unmatched: [] };
  if (!univiewReady(s) || !s.automation.enabled) return { ...out, ok: false, error: "off" };
  try {
    const o = await univiewOverview();
    const units = unitsOf(o.devices);
    const seen = new Set(units.map((u) => u.lineId));
    const t = schema.univiewTickets;
    const d = db();
    const known = await d.select().from(t).where(inArray(t.state, ["pending", "open"]));
    const byLine = new Map(known.map((r) => [r.lineId, r]));
    const src = await ticketSource({ all: true });
    const opts = await src.options();
    const queue = opts.queues.find((q) => q.kind === "alerts")?.value ?? opts.queues[0]?.value ?? "";
    const prio = () => opts.priorities.find((p) => p.kind === "critical")?.value ?? opts.priorities.find((p) => p.kind === "high")?.value ?? opts.priorities[0]?.value ?? "";

    for (const u of units) {
      const row = byLine.get(u.lineId);
      const bad = u.health === "warning" || u.health === "critical";
      if (bad) {
        const sig = `${u.health}:${u.reasons.join(",")}`;
        if (!row) {
          await d.insert(t).values({ lineId: u.lineId, state: "pending", strikes: 1, signature: sig });
          continue;
        }
        if (row.state === "pending") {
          if (row.strikes + 1 < STRIKES_TO_OPEN) {
            await d.update(t).set({ strikes: row.strikes + 1, signature: sig }).where(eq(t.id, row.id));
            continue;
          }
          const client = await clientByName(u.client);
          if (!client) {
            out.unmatched.push(u.client);
            await d.update(t).set({ strikes: row.strikes + 1, signature: sig }).where(eq(t.id, row.id));
            continue;
          }
          const included = await hasIncludedSupport(client.id);
          const who = await recipients(client.id);
          const rep = reportText(u, included, who.name);
          const title = `[Sauvegarde] ${u.asset?.name || u.device.name} — ${u.client}`.slice(0, 200);
          const made = await src.createSystem({
            title,
            description: rep.note,
            companyId: client.companyId,
            contactId: null,
            priority: prio(),
            queue,
            assigneeId: null,
            dueDate: todayQc(),
            source: "monitoring",
          });
          await d.update(t).set({ state: "open", ticketId: made.id, clientId: client.id, includedSupport: included, openedAt: new Date(), strikes: row.strikes + 1, healthyStrikes: 0, signature: sig }).where(eq(t.id, row.id));
          await announce(made, title, u, client.name);
          await audit(actorId, "uniview.ticket_opened", String(made.id), { line: u.lineId, client: client.name, included });
          out.opened++;
          continue;
        }
        // open: still bad, the count of good runs starts again
        if (row.healthyStrikes || row.signature !== sig) {
          await d.update(t).set({ healthyStrikes: 0, signature: sig }).where(eq(t.id, row.id));
          out.updated++;
        }
        continue;
      }
      // healthy (or paused)
      if (!row) continue;
      if (row.state === "pending") {
        await d.delete(t).where(eq(t.id, row.id));
        continue;
      }
      if (u.health !== "ok") continue;
      const n = row.healthyStrikes + 1;
      if (n < STRIKES_TO_CLOSE) {
        await d.update(t).set({ healthyStrikes: n }).where(eq(t.id, row.id));
        continue;
      }
      await recovered(row, u);
      out.closed++;
    }

    // a system that no longer exists in Uniview: forget a pending one, leave an open ticket to a person
    for (const r of known) if (!seen.has(r.lineId) && r.state === "pending") await d.delete(t).where(eq(t.id, r.id));
  } catch (e) {
    out.ok = false;
    out.error = e instanceof Error ? e.message.slice(0, 200) : "failed";
  }
  out.unmatched = [...new Set(out.unmatched)].slice(0, 20);
  await saveUniviewSettings(actorId, { automation: { ...s.automation, lastRun: out } });
  return out;
}

async function recovered(row: typeof schema.univiewTickets.$inferSelect, u: Unit) {
  const d = db();
  if (row.ticketId) {
    await publicNote(row.ticketId, `Sauvegarde revenue en bon état (dernière sauvegarde réussie : ${fr(u.asset?.lastBackup ?? null)}). Le billet reste ouvert pour qu'un technicien le vérifie et le ferme.`, true);
    await audit(null, "uniview.ticket_recovered", String(row.ticketId), { line: row.lineId });
  }
  await d.update(schema.univiewTickets).set({ state: "closed", closedAt: new Date(), healthyStrikes: STRIKES_TO_CLOSE }).where(eq(schema.univiewTickets.id, row.id));
}

/** Open Uniview tickets (for the page and the widget): { lineId → ticket id } */
export async function openUniviewTickets(): Promise<{ lineId: string; ticketId: number }[]> {
  const t = schema.univiewTickets;
  const rows = await db().select({ lineId: t.lineId, ticketId: t.ticketId }).from(t).where(and(eq(t.state, "open"), sql`${t.ticketId} is not null`));
  return rows.map((r) => ({ lineId: r.lineId, ticketId: r.ticketId! }));
}

let lastTick = 0;
export async function univiewTick() {
  if (Date.now() - lastTick < 25 * 60_000) return;
  lastTick = Date.now();
  const s = await univiewSettings();
  if (!univiewReady(s) || !s.automation.enabled) return;
  await runUniviewAutomation(null);
}

/** Tell the team: the Teams channel of the webhook (AKAB - Technique) and the bell of every technician; a failure never stops the run */
async function announce(made: { id: number; number: string }, title: string, u: Unit, client: string) {
  const link = `${config.publicUrl}/tickets?t=${made.id}`;
  const why = u.reasons.map(reasonText).join(" ; ") || "à vérifier";
  try {
    if (await teamsReady()) await sendTeams({ title: `🚨 Alerte sauvegarde — ${client}`, text: `${u.asset?.name || u.device.name} : ${why}. Billet ${made.number} (critique, dû aujourd'hui). À prendre en charge au plus vite.`, link: config.publicUrl ? link : undefined });
  } catch (e) {
    console.warn("[uniview] teams:", e instanceof Error ? e.message : e);
  }
  try {
    const ids = await alertUsers();
    await notify(ids, { type: "ticket.notify", data: { number: made.number, title, from: "Surveillance AKAB", company: client, message: `Alerte sauvegarde : ${why}` }, link: `/tickets?t=${made.id}` });
  } catch {
    /* the popup still shows it */
  }
}

/** Technicians who get the alerts (the bell and the popup): the ones chosen in Admin › Uniview, or everyone with the Uniview right when none is chosen */
export async function alertUsers(): Promise<string[]> {
  const all = await usersWith("staff", "uniview.view");
  const chosen = (await univiewSettings()).automation.recipients;
  return chosen ? all.filter((id) => chosen.includes(id)) : all;
}

export type PendingAlert = { id: string; ticketId: number; number: string; title: string; client: string; since: string; reasons: string };

/** Alerts a technician has to look at: open, nobody in charge yet, not already answered "OK" by this person */
export async function pendingAlerts(userId: string): Promise<PendingAlert[]> {
  if (!(await alertUsers()).includes(userId)) return [];
  const t = schema.univiewTickets;
  const rows = await db().select().from(t).where(and(eq(t.state, "open"), sql`${t.ticketId} is not null`));
  if (!rows.length) return [];
  const acked = new Set((await db().select({ id: schema.univiewAcks.alertId }).from(schema.univiewAcks).where(eq(schema.univiewAcks.userId, userId))).map((r) => r.id));
  const src = await ticketSource({ all: true });
  const opts = await src.options();
  const out: PendingAlert[] = [];
  for (const r of rows) {
    if (acked.has(r.id)) continue;
    const tk = await src.get(r.ticketId!).catch(() => null);
    if (!tk || tk.assignee || opts.statuses.find((x) => x.value === tk.status)?.kind === "complete") continue;
    out.push({ id: r.id, ticketId: tk.id, number: tk.number, title: tk.title, client: tk.company.name, since: (r.openedAt ?? r.createdAt).toISOString(), reasons: r.signature.split(":").slice(1).join(":").split(",").filter(Boolean).map(reasonText).join(" ; ") });
  }
  return out;
}

export async function ackAlert(userId: string, alertId: string) {
  await db().insert(schema.univiewAcks).values({ alertId, userId }).onConflictDoNothing();
}

/** Take charge (assigneePerson = me) or give it to a technician: the ticket gets its technician and its "in charge" status, so the alert closes for everyone */
export async function assignAlert(alertId: string, personId: string, a: AuthContext): Promise<{ ticketId: number }> {
  const [row] = await db().select().from(schema.univiewTickets).where(eq(schema.univiewTickets.id, alertId));
  if (!row?.ticketId) throw new Error("not_found");
  const src = await ticketSource({ all: true });
  const opts = await src.options();
  const open = opts.statuses.filter((s) => !s.hidden);
  const status = (open.find((s) => /prise? en charge|en charge|in charge|taken|assum/i.test(s.label ?? "")) ?? open.find((s) => s.kind === "inProgress"))?.value;
  await src.update(row.ticketId, { assigneeId: personId, ...(status ? { status } : {}) }, a);
  return { ticketId: row.ticketId };
}
