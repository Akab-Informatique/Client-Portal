import { and, asc, eq, inArray, isNull, like, or } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { audit } from "./audit.ts";
import { billingSettings } from "./billing.ts";
import { contractTypes } from "./contracts.ts";
import { recordContractEvent } from "./contractEvents.ts";
import { importArchiveProject, archiveProjects } from "./projBilling.ts";
import { ticketsLocal } from "./localTickets.ts";
import { ticketSource, dueIso } from "./ticketSource.ts";
import { ownCompany } from "./mailIntake.ts";
import { NO_EXPIRY } from "../../shared/bank.ts";

/**
 * Projects are being removed: every project (archive `projects` and new format `proj_projects`, open or closed) becomes a
 * long-term ticket, keeping everything. A dry run (`planConversion`) says what would happen; `applyConversion` does it, one project
 * at a time, once each (`converted_ticket_id`).
 *
 * Hours are never lost and never billed twice: the project's timesheet rows become ticket time entries marked already billed
 * (so they never become work to bill), the hours sold become a prepaid hours bank tied to the ticket (no billing item), and the
 * lines already in Approbation (`project:<id>…`) are never touched.
 */

type Proj = typeof schema.projProjects.$inferSelect;

export const TARGET_KIND: Record<string, string> = {
  planning: "new",
  active: "inProgress",
  waiting_customer: "waitingCustomer",
  waiting_vendor: "waitingVendor",
  delivered: "complete",
  done: "complete",
  cancelled: "complete",
};

export type PlanRow = {
  system: "new" | "archive";
  id: string;
  number: string;
  name: string;
  client: string;
  noClient: boolean;
  status: string;
  targetKind: string;
  lead: string | null;
  members: number;
  tasks: { done: number; total: number };
  notes: number;
  files: number;
  charges: { total: number; locked: number };
  time: { entries: number; hours: number; alreadyOnTicket: number };
  billingLines: { sourceId: string; status: string; amountCents: number }[];
  banks: number;
  soldHours: number;
  bank: { mode: "new" | "existing" | "none"; bought: number; used: number; left: number };
  /** Hours before: the project's timesheet hours + the hours sold */
  hoursBefore: number;
  /** Hours after: the hours on the ticket + the bank bought; and whether the time is flagged billed */
  hoursAfter: { ticket: number; bankBought: number; total: number; billedFlag: boolean };
  balanced: boolean;
  skipped: boolean;
  warnings: string[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const minutesOfX100 = (x100: number) => Math.round(x100 * 0.6);

/** The hours sold of a project: an archive project only counts them when it was sold fixed or as a bank (its budget is otherwise a plan) */
function soldHoursOf(p: Proj): number {
  if (p.legacyId && p.billingMode !== "fixed" && p.billingMode !== "bank") return 0;
  return (p.soldHoursX100 ?? 0) / 100;
}

async function timeOf(p: { id: string; legacyId?: string | null }) {
  const cond = p.legacyId
    ? or(eq(schema.timesheetEntries.projId, p.id), eq(schema.timesheetEntries.projectId, p.legacyId))
    : eq(schema.timesheetEntries.projId, p.id);
  const rows = await db().select().from(schema.timesheetEntries).where(cond);
  const mine = rows.filter((r) => r.ticketTimeId == null);
  return { entries: mine, alreadyOnTicket: rows.length - mine.length };
}

async function banksScopedTo(projId: string) {
  return db().select().from(schema.clientContracts).where(and(eq(schema.clientContracts.scopeProjId, projId), eq(schema.clientContracts.bankPrepaid, true)));
}

async function describeProj(p: Proj): Promise<PlanRow> {
  const d = db();
  const warnings: string[] = [];
  const [client] = p.clientId ? await d.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, p.clientId)) : [];
  const lead = p.leadId ? (await d.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, p.leadId)))[0]?.name ?? null : null;
  const members = await d.select({ n: schema.projMembers.userId }).from(schema.projMembers).where(eq(schema.projMembers.projectId, p.id));
  const tasks = await d.select({ status: schema.projTasks.status }).from(schema.projTasks).where(eq(schema.projTasks.projectId, p.id));
  const notes = await d.select({ id: schema.projNotes.id }).from(schema.projNotes).where(eq(schema.projNotes.projectId, p.id));
  const files = await d.select({ id: schema.projFiles.id }).from(schema.projFiles).where(eq(schema.projFiles.projectId, p.id));
  const chargeCond = p.legacyId ? or(eq(schema.ticketCharges.projId, p.id), eq(schema.ticketCharges.projectId, p.legacyId)) : eq(schema.ticketCharges.projId, p.id);
  const charges = await d.select({ id: schema.ticketCharges.id, billed: schema.ticketCharges.billed }).from(schema.ticketCharges).where(chargeCond);
  const chargeItems = charges.length ? await d.select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status }).from(schema.billingItems).where(inArray(schema.billingItems.sourceId, charges.map((c) => `pcharge:${c.id}`))) : [];
  const locked = charges.filter((c) => c.billed || chargeItems.some((i) => i.sourceId === `pcharge:${c.id}` && i.status !== "pending")).length;
  const time = await timeOf(p);
  const hours = round2(time.entries.reduce((n, e) => n + e.hoursX100, 0) / 100);
  const lineCond = p.legacyId ? or(like(schema.billingItems.sourceId, `project:${p.id}%`), like(schema.billingItems.sourceId, `project:${p.legacyId}%`)) : like(schema.billingItems.sourceId, `project:${p.id}%`);
  const lines = await d.select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status, amountCents: schema.billingItems.amountCents }).from(schema.billingItems).where(lineCond);
  const banks = await banksScopedTo(p.id);
  const sold = soldHoursOf(p) > 0 || p.billingMode === "bank" ? soldHoursOf(p) : 0;
  const existing = banks[0];
  const bankHours = existing ? (existing.bankedHoursX100 ?? 0) / 100 : 0;
  const bankBought = existing ? bankHours : sold;
  const soldBefore = sold > 0 ? sold : bankHours;
  const bankMode: PlanRow["bank"]["mode"] = existing ? "existing" : sold > 0 ? "new" : "none";
  const bankUsed = bankMode === "none" ? 0 : hours;
  const before = round2(hours + soldBefore);
  const after = round2(hours + bankBought);
  if (!p.clientId) warnings.push("sans client : le billet ira chez AKAB");
  if (p.legacyId) warnings.push("projet d'archive déjà importé : converti par sa copie");
  if (time.alreadyOnTicket) warnings.push(`${time.alreadyOnTicket} entrée(s) de temps déjà sur un billet : laissées telles quelles`);
  if (soldBefore > 0 && !lines.some((l) => l.sourceId?.startsWith("project:")) && !(existing && (await d.select({ id: schema.billingItems.id }).from(schema.billingItems).where(like(schema.billingItems.sourceId, `hourbank:${existing.id}%`))).length)) {
    warnings.push("heures vendues pas encore facturées — à vérifier");
  }
  if (existing && sold > 0 && Math.abs(bankHours - sold) > 0.01) warnings.push(`banque existante de ${bankHours} h différente des heures vendues (${sold} h)`);
  return {
    system: "new",
    id: p.id,
    number: p.number,
    name: p.name,
    client: client?.name ?? "sans client",
    noClient: !p.clientId,
    status: p.status,
    targetKind: TARGET_KIND[p.status] ?? "inProgress",
    lead,
    members: members.length,
    tasks: { done: tasks.filter((t) => t.status === "done").length, total: tasks.length },
    notes: notes.length,
    files: files.length,
    charges: { total: charges.length, locked },
    time: { entries: time.entries.length, hours, alreadyOnTicket: time.alreadyOnTicket },
    billingLines: lines.map((l) => ({ sourceId: l.sourceId ?? "", status: l.status, amountCents: l.amountCents })),
    banks: banks.length,
    soldHours: sold,
    bank: { mode: bankMode, bought: bankBought, used: bankUsed, left: round2(Math.max(0, bankBought - bankUsed)) },
    hoursBefore: before,
    hoursAfter: { ticket: hours, bankBought, total: after, billedFlag: time.entries.length > 0 },
    balanced: Math.abs(before - after) < 0.01,
    skipped: false,
    warnings,
  };
}

/** Dry run: nothing is written */
export async function planConversion() {
  const d = db();
  const rows: PlanRow[] = [];
  for (const p of await d.select().from(schema.projProjects).where(isNull(schema.projProjects.convertedTicketId)).orderBy(asc(schema.projProjects.number))) rows.push(await describeProj(p));
  // archive projects with no copy in the new format: they are imported (no billing line is made) then converted
  for (const a of await archiveProjects()) {
    if (a.imported) continue;
    const [old] = await d.select().from(schema.projects).where(eq(schema.projects.id, a.id));
    if (!old || old.convertedTicketId) continue;
    const [client] = old.clientId ? await d.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, old.clientId)) : [];
    const entries = await d.select({ h: schema.timesheetEntries.hoursX100 }).from(schema.timesheetEntries).where(and(eq(schema.timesheetEntries.projectId, old.id), isNull(schema.timesheetEntries.ticketTimeId)));
    const hours = round2(entries.reduce((n, e) => n + e.h, 0) / 100);
    const sold = (old.billingMode === "fixed" || old.billingMode === "bank") && old.budgetHoursX100 ? old.budgetHoursX100 / 100 : 0;
    const lines = await d.select({ sourceId: schema.billingItems.sourceId, status: schema.billingItems.status, amountCents: schema.billingItems.amountCents }).from(schema.billingItems).where(like(schema.billingItems.sourceId, `project:${old.id}%`));
    const warnings: string[] = [];
    if (a.skipped) warnings.push("supprimé volontairement : non converti (à vérifier)");
    if (!old.clientId) warnings.push("sans client : le billet ira chez AKAB");
    if (sold > 0 && !lines.length) warnings.push("heures vendues pas encore facturées — à vérifier");
    rows.push({
      system: "archive",
      id: old.id,
      number: old.number,
      name: old.name,
      client: client?.name ?? "sans client",
      noClient: !old.clientId,
      status: old.status,
      targetKind: TARGET_KIND[old.status === "on_hold" ? "active" : old.status] ?? "inProgress",
      lead: null,
      members: 0,
      tasks: { done: 0, total: a.tasks },
      notes: a.notes,
      files: a.files,
      charges: { total: 0, locked: 0 },
      time: { entries: entries.length, hours, alreadyOnTicket: 0 },
      billingLines: lines.map((l) => ({ sourceId: l.sourceId ?? "", status: l.status, amountCents: l.amountCents })),
      banks: 0,
      soldHours: sold,
      bank: { mode: sold > 0 ? "new" : "none", bought: sold, used: sold > 0 ? hours : 0, left: round2(Math.max(0, sold - hours)) },
      hoursBefore: round2(hours + sold),
      hoursAfter: { ticket: hours, bankBought: sold, total: round2(hours + sold), billedFlag: entries.length > 0 },
      balanced: true,
      skipped: a.skipped,
      warnings,
    });
  }
  const sum = (f: (r: PlanRow) => number) => round2(rows.reduce((n, r) => n + f(r), 0));
  return {
    rows,
    totals: {
      projects: rows.length,
      toConvert: rows.filter((r) => !r.skipped).length,
      tasks: sum((r) => r.tasks.total),
      notes: sum((r) => r.notes),
      files: sum((r) => r.files),
      charges: sum((r) => r.charges.total),
      timeHours: sum((r) => r.time.hours),
      billingLines: sum((r) => r.billingLines.length),
      hoursBefore: sum((r) => r.hoursBefore),
      hoursAfter: sum((r) => r.hoursAfter.total),
      balanced: rows.every((r) => r.balanced),
      withWarnings: rows.filter((r) => r.warnings.length).length,
    },
  };
}

const isUuid = (s: string | null | undefined): s is string => Boolean(s && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s));
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const todayQc = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });

export type Converted = { number: string; name: string; ticketId: number; ticketNumber: string; hours: number; billingLinesKept: boolean };

/** One project into a long-term ticket. Throws on failure, leaving nothing half made (the ticket made is removed). */
async function convertOne(p: Proj, actorId: string): Promise<Converted> {
  const d = db();
  const src = await ticketSource({ all: true });
  const opts = await src.options();
  // 1. what is read
  const [client] = p.clientId ? await d.select().from(schema.clients).where(eq(schema.clients.id, p.clientId)) : [];
  let companyId: number | null = client?.autotaskId ?? null;
  const own = companyId == null ? await ownCompany() : null;
  if (companyId == null) companyId = own?.id ?? null;
  if (companyId == null) throw new Error("company_not_found");
  const [contact] = p.contactId ? await d.select().from(schema.clientContacts).where(eq(schema.clientContacts.id, p.contactId)) : [];
  const lineCond = p.legacyId ? or(like(schema.billingItems.sourceId, `project:${p.id}%`), like(schema.billingItems.sourceId, `project:${p.legacyId}%`)) : like(schema.billingItems.sourceId, `project:${p.id}%`);
  const linesBefore = await d.select({ id: schema.billingItems.id, status: schema.billingItems.status, amountCents: schema.billingItems.amountCents, sourceId: schema.billingItems.sourceId }).from(schema.billingItems).where(lineCond);
  const staff = (await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(and(eq(schema.users.kind, "staff"), eq(schema.users.active, true))));
  const staffById = new Map(staff.map((s) => [s.id, s.name]));
  const memberIds = (await d.select({ id: schema.projMembers.userId }).from(schema.projMembers).where(eq(schema.projMembers.projectId, p.id))).map((m) => m.id);
  const leadId = isUuid(p.leadId) && staffById.has(p.leadId) ? p.leadId : null;
  const secondary = memberIds.filter((m) => m !== leadId && staffById.has(m)).map((m) => ({ id: m, name: staffById.get(m)! }));
  const [quote] = p.quoteId ? await d.select({ number: schema.quotes.number }).from(schema.quotes).where(eq(schema.quotes.id, p.quoteId)) : [];
  const tasks = await d.select().from(schema.projTasks).where(eq(schema.projTasks.projectId, p.id)).orderBy(asc(schema.projTasks.position));
  const notes = await d.select().from(schema.projNotes).where(eq(schema.projNotes.projectId, p.id)).orderBy(asc(schema.projNotes.createdAt));
  const noteTasks = notes.length ? await d.select().from(schema.projNoteTasks).where(inArray(schema.projNoteTasks.noteId, notes.map((n) => n.id))) : [];
  const files = await d.select().from(schema.projFiles).where(eq(schema.projFiles.projectId, p.id));
  const chargeCond = p.legacyId ? or(eq(schema.ticketCharges.projId, p.id), eq(schema.ticketCharges.projectId, p.legacyId)) : eq(schema.ticketCharges.projId, p.id);
  const charges = await d.select({ id: schema.ticketCharges.id }).from(schema.ticketCharges).where(chargeCond);
  const time = await timeOf(p);
  const userNames = new Map((await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)).map((u) => [u.id, u.name]));
  const existingBanks = await banksScopedTo(p.id);
  const sold = soldHoursOf(p);
  const needsBank = existingBanks.length === 0 && sold > 0 && Boolean(client);
  const bankType = needsBank ? (await contractTypes()).find((t) => t.kind === "banked" && t.active) : undefined;
  const usual = Math.round((await billingSettings()).rates.hourly * 100);
  const newBankRate = p.fixedPriceCents && sold > 0 && (p.billingMode === "fixed" || p.billingMode === "bank") ? Math.round(p.fixedPriceCents / sold) : (p.hourlyRateCents ?? usual);
  const projectContract = p.contractId && client ? (await d.select().from(schema.clientContracts).where(and(eq(schema.clientContracts.id, p.contractId), eq(schema.clientContracts.clientId, client.id), eq(schema.clientContracts.active, true))))[0] : undefined;

  // 2. the ticket
  const priority = (opts.priorities.find((x) => x.kind === "medium") ?? opts.priorities[0])?.value ?? "";
  const description = [
    p.description,
    "",
    `Converti depuis le projet ${p.number}.`,
    quote ? `Soumission : ${quote.number}` : null,
    sold > 0 ? `Heures vendues : ${sold} h` : null,
    `Facturation : ${p.billingMode}${p.hourlyRateCents ? ` (${(p.hourlyRateCents / 100).toFixed(2)} $/h)` : ""}${p.fixedPriceCents ? ` (prix ${(p.fixedPriceCents / 100).toFixed(2)} $)` : ""}`,
    `Début : ${p.startDate ?? "—"} · Échéance : ${p.dueDate ?? "—"} · Ancien statut : ${p.status}`,
    p.clientId ? null : "Projet sans client : placé chez AKAB.",
  ].filter((x) => x != null).join("\n").slice(0, 8000);
  const dueDate = p.dueDate ?? (p.doneAt ? dayOf(p.doneAt) : todayQc());
  const input = { title: `${p.number} — ${p.name}`.slice(0, 250), description, companyId, contactId: contact?.autotaskId ?? null, priority, queue: "", assigneeId: leadId, dueDate, contractId: null as string | null, source: "phone" };
  let made: { id: number; number: string };
  try {
    made = await src.createSystem(input);
  } catch (e) {
    if (input.contactId && (e instanceof Error) && /invalid_contact/.test(e.message)) made = await src.createSystem({ ...input, contactId: null });
    else throw e;
  }
  const bankAutotaskId = `local-${crypto.randomUUID()}`;
  const bankId = crypto.randomUUID();
  let hours = 0;
  try {
    const pick = (kind: string) => (opts.statuses.find((s) => s.kind === kind && !s.hidden) ?? opts.statuses.find((s) => s.kind === kind))?.value ?? opts.statuses[0]!.value;
    const kind = TARGET_KIND[p.status] ?? "inProgress";
    const closed = kind === "complete";
    const now = new Date();
    await d
      .update(schema.tickets)
      .set({ status: pick(kind), completedAt: closed ? (p.doneAt ?? p.deliveredAt ?? now) : null, secondary, akabTakenAt: now, assigneeId: leadId, assigneeName: leadId ? staffById.get(leadId)! : null, updatedAt: now })
      .where(eq(schema.tickets.id, made.id));
    const contractForTicket = projectContract?.id ?? null;
    await d
      .insert(schema.ticketMeta)
      .values({ ticketId: made.id, term: "long", source: "phone", contractId: contractForTicket, updatedBy: isUuid(actorId) ? actorId : null })
      .onConflictDoUpdate({ target: schema.ticketMeta.ticketId, set: { term: "long", source: "phone", contractId: contractForTicket, updatedAt: new Date() } });
    if (tasks.length) {
      await d.insert(schema.ticketChecklist).values(
        tasks.map((t, n) => ({
          ticketId: made.id,
          text: [t.title, [t.assigneeId ? userNames.get(t.assigneeId) : null, t.status === "doing" ? "en cours" : null, t.dueDate ? `échéance ${t.dueDate}` : null].filter(Boolean).join(", ")].filter(Boolean).join(" — ").slice(0, 600),
          position: n,
          done: t.status === "done",
          doneAt: t.status === "done" ? (t.doneAt ?? now) : null,
        })),
      );
    }
    const taskTitle = new Map(tasks.map((t) => [t.id, t.title]));
    for (const n of notes) {
      const tagged = noteTasks.filter((x) => x.noteId === n.id).map((x) => taskTitle.get(x.taskId)).filter(Boolean);
      const head = [tagged.length ? `[Tâches : ${tagged.join(", ")}]` : "", !n.internal && n.emailedTo?.length ? `[Envoyé à ${n.emailedTo.join(", ")}]` : ""].filter(Boolean).join(" ");
      await d.insert(schema.ticketNotes).values({ ticketId: made.id, author: (n.authorId ? userNames.get(n.authorId) : null) ?? "", userId: n.authorId, text: `${head ? `${head}\n` : ""}${n.text}`.slice(0, 8000), internal: n.internal, system: false, createdAt: n.createdAt });
    }
    if (files.length) {
      await d.insert(schema.ticketAttachments).values(files.map((f) => ({ ticketId: made.id, name: f.name, contentType: f.contentType, size: f.size, data: f.data, internal: true, author: f.author, source: "upload", createdAt: f.createdAt })));
    }
    hours = round2(time.entries.reduce((n, e) => n + e.hoursX100, 0) / 100);
    const byPerson = new Map<string, number>();
    for (const e of time.entries) byPerson.set(userNames.get(e.userId) ?? "—", (byPerson.get(userNames.get(e.userId) ?? "—") ?? 0) + e.hoursX100 / 100);
    const info = [`Temps travaillé sur le projet ${p.number} : ${hours} h (${time.entries.length} entrées${byPerson.size ? `, par personne : ${[...byPerson].map(([n, h]) => `${n} ${round2(h)} h`).join(", ")}` : ""}). Ces heures sont maintenant sur ce billet.`];
    if (p.deliveredAt) info.push(`Projet livré le ${dayOf(p.deliveredAt)}.`);
    await d.insert(schema.ticketNotes).values({ ticketId: made.id, author: "", userId: isUuid(actorId) ? actorId : null, text: info.join("\n"), internal: true, system: false });

    // 3. what moves, all or nothing: the charges, the time, the bank, the marks
    const bankCreated = needsBank;
    await d.transaction(async (tx) => {
      let bankContract: { id: string; autotaskId: string | null } | null = existingBanks[0] ? { id: existingBanks[0].id, autotaskId: existingBanks[0].autotaskId } : null;
      if (bankCreated) {
        await tx.insert(schema.clientContracts).values({
          id: bankId,
          clientId: client!.id,
          autotaskId: bankAutotaskId,
          name: `Banque d'heures prépayée (${sold} h) — ${made.number}`.slice(0, 200),
          type: bankType?.name ?? "Banque d'heures",
          typeKey: bankType?.key ?? "banked",
          billingMode: "banked",
          billingPeriod: "monthly",
          startDate: todayQc(),
          endDate: NO_EXPIRY,
          bankedHoursX100: Math.round(sold * 100),
          bankRateCents: newBankRate,
          bankRollover: "lose",
          bankPrepaid: true,
          scopeTicketId: made.id,
          scopeProjId: null,
          syncedAt: new Date(),
        });
        bankContract = { id: bankId, autotaskId: bankAutotaskId };
      } else if (existingBanks[0]) {
        await tx.update(schema.clientContracts).set({ scopeTicketId: made.id, scopeProjId: null, updatedAt: new Date() }).where(eq(schema.clientContracts.id, existingBanks[0].id));
      }
      if (bankContract) await tx.update(schema.ticketMeta).set({ contractId: bankContract.id, updatedAt: new Date() }).where(eq(schema.ticketMeta.ticketId, made.id));
      const ticketContractText = bankContract?.autotaskId ?? projectContract?.autotaskId ?? null;
      for (const e of time.entries) {
        const startedAt = new Date(dueIso(e.date, "12:00"));
        const [row] = await tx
          .insert(schema.ticketTimeEntries)
          .values({
            ticketId: made.id,
            userId: e.userId,
            author: userNames.get(e.userId) ?? "",
            startedAt,
            minutes: minutesOfX100(e.hoursX100),
            summary: `[Projet ${p.number}] ${e.note ?? ""}`.trim().slice(0, 2000),
            internalText: "",
            billable: (e.billableX100 ?? 0) > 0,
            contractId: ticketContractText,
            // already accounted for (the project's price / hours sold, or the bank): never work to bill
            billed: true,
          })
          .returning({ id: schema.ticketTimeEntries.id });
        await tx
          .update(schema.timesheetEntries)
          .set({ ticketId: made.id, ticketNumber: made.number, ticketTitle: input.title, ticketTimeId: row!.id, ...(bankContract ? { contractId: bankContract.id } : {}) })
          .where(eq(schema.timesheetEntries.id, e.id));
      }
      if (charges.length) await tx.update(schema.ticketCharges).set({ ticketId: made.id, projId: null, projectId: null }).where(inArray(schema.ticketCharges.id, charges.map((c) => c.id)));
      await tx.update(schema.projProjects).set({ convertedTicketId: made.id, convertedAt: new Date() }).where(eq(schema.projProjects.id, p.id));
      if (p.legacyId) await tx.update(schema.projects).set({ convertedTicketId: made.id, convertedAt: new Date() }).where(eq(schema.projects.id, p.legacyId));
    });
    if (bankCreated) await recordContractEvent(bankId, "created", { name: "Banque prépayée (conversion)", prepaid: true, hours: sold, ticket: made.number }, { userId: isUuid(actorId) ? actorId : null }).catch(() => undefined);
  } catch (e) {
    // nothing half made: the ticket and what hangs on it go (the charges and time did not move: they were in the transaction)
    await d.delete(schema.ticketChecklist).where(eq(schema.ticketChecklist.ticketId, made.id));
    await d.delete(schema.ticketMeta).where(eq(schema.ticketMeta.ticketId, made.id));
    await d.delete(schema.tickets).where(eq(schema.tickets.id, made.id));
    throw e;
  }
  // the lines already in Approbation were not touched: checked
  const linesAfter = await d.select({ id: schema.billingItems.id, status: schema.billingItems.status, amountCents: schema.billingItems.amountCents }).from(schema.billingItems).where(lineCond);
  const kept = linesBefore.length === linesAfter.length && linesBefore.every((l) => linesAfter.some((a) => a.id === l.id && a.status === l.status && a.amountCents === l.amountCents));
  await audit(isUuid(actorId) ? actorId : null, "project.converted_to_ticket", p.id, { project: p.number, ticket: made.number, hours, tasks: tasks.length, notes: notes.length, files: files.length, charges: charges.length });
  return { number: p.number, name: p.name, ticketId: made.id, ticketNumber: made.number, hours, billingLinesKept: kept };
}

let running = false;

/** Does it, one project at a time; a failure never stops the others. Archive projects without a copy are imported first (no billing line is made). */
export async function applyConversion(actorId: string) {
  if (!(await ticketsLocal())) throw new Error("tickets_not_local");
  if (running) throw new Error("conversion_busy");
  running = true;
  try {
    const plan = await planConversion();
    const converted: Converted[] = [];
    const failures: { number: string; error: string }[] = [];
    for (const r of plan.rows) {
      if (r.skipped) continue;
      try {
        let id = r.id;
        if (r.system === "archive") id = (await importArchiveProject(r.id, actorId)).id;
        const [p] = await db().select().from(schema.projProjects).where(eq(schema.projProjects.id, id));
        if (!p || p.convertedTicketId) continue;
        converted.push(await convertOne(p, actorId));
      } catch (e) {
        failures.push({ number: r.number, error: e instanceof Error ? e.message : String(e) });
      }
    }
    // charges moved: their pending lines take the ticket's number
    try {
      const { syncBillablesNow } = await import("./billables.ts");
      await syncBillablesNow();
    } catch (e) {
      console.warn("[projToTicket] sync:", e instanceof Error ? e.message : e);
    }
    return { converted, failures };
  } finally {
    running = false;
  }
}


