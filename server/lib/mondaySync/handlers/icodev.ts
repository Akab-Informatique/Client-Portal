import type { StatusKind } from "../../ticketSource.ts";
import type { MondayHandler, MondayItem, SyncCtx } from "../types.ts";

/**
 * Corporation Icodev Inc. and its child companies: the Monday board « Guichet Interne ».
 * Only the items whose category is « Support TI/Monday » come over (closed ones too, so the history of old requests is
 * here). Both ways: Monday → ticket (title, status, due day), ticket → Monday (title, status).
 *
 * Columns are found by their TITLE on the board (accents and case ignored), not by id, so a renamed id never breaks it:
 * category (title with « catégorie »), status (the first status column that is not the category or the priority),
 * priority (« priorité »), due day (a date column titled échéance / date), company (« entreprise / compagnie / client »).
 */
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const WANTED = norm("Support TI/Monday");
const CLOSED = /(termin|ferm|complet|done|resolu|closed|fini|livre|annul|cancel|archiv)/;
const WORKING = /(cours|working|progress|travail|traitement)/;
const WAITING = /(attente|waiting|stuck|bloqu|pause)/;
const NEW = /(nouve|new|a faire|to do|todo|^$)/;

const find = (item: MondayItem, title: RegExp, type?: string) => Object.entries(item.columns).find(([, c]) => title.test(norm(c.title)) && (!type || c.type === type));

/** Is this item one of the « Support TI/Monday » ones? */
export const isSupportTi = (item: MondayItem) => {
  const cat = find(item, /categor/);
  return Boolean(cat && norm(cat[1].text ?? "").includes(WANTED));
};

const statusCol = (item: MondayItem) =>
  find(item, /(statut|status|etat)/, "status") ?? Object.entries(item.columns).find(([, c]) => c.type === "status" && !/(categor|priorit)/.test(norm(c.title)));

/** The text that says where an item stands: its status column, else (a board that uses groups as statuses) its group title */
const stateText = (item: MondayItem) => {
  const col = statusCol(item);
  return col ? col[1].text : (item.group?.title ?? null);
};

/** The kind of ticket status a Monday status label means */
export function kindOfLabel(label: string | null | undefined): StatusKind {
  const l = norm(label ?? "");
  if (CLOSED.test(l)) return "complete";
  if (WAITING.test(l)) return "waitingCustomer";
  if (WORKING.test(l)) return "inProgress";
  if (NEW.test(l)) return "new";
  return "inProgress";
}

/** The ticket's status kind, from the portal's own list */
const kindOfTicket = (status: string, ctx: SyncCtx): StatusKind => ctx.statuses.find((s) => s.value === status || s.label === status)?.kind ?? "other";

/** The portal status (value) to use for a kind: a visible one of that kind, the first of the list */
const statusFor = (kind: StatusKind, ctx: SyncCtx) => (ctx.statuses.find((s) => s.kind === kind && !s.hidden) ?? ctx.statuses.find((s) => s.kind === kind))?.value ?? null;

/** The Monday label to write for a kind, from the labels the board offers */
const labelFor = (kind: StatusKind, labels: string[]) => {
  const pick = (re: RegExp) => labels.find((l) => re.test(norm(l)));
  if (kind === "complete") return pick(CLOSED);
  if (kind === "inProgress" || kind === "needsAttention" || kind === "scheduled") return pick(WORKING);
  if (kind === "waitingCustomer" || kind === "waitingVendor") return pick(WAITING);
  return pick(NEW);
};

const dueOf = (item: MondayItem) => {
  const col = find(item, /(echeance|due|livraison)/, "date") ?? find(item, /^date/, "date");
  return col?.[1].text?.slice(0, 10) || "";
};

export const icodevHandler: MondayHandler = {
  // the parent company; its children are reached through the company column of the board
  match: (c) => norm(c.name).includes("icodev"),
  boards: [],
  boardNames: ["Guichet Interne"],
  everyMinutes: 10,
  syncNotes: true,
  isOpen: (item) => kindOfLabel(stateText(item)) !== "complete",
  syncMap: [
    { key: "creation", direction: "both" },
    { key: "title", direction: "both" },
    { key: "status", direction: "both" },
    { key: "priority", direction: "onCreate" },
    { key: "due", direction: "onCreate" },
    { key: "company", direction: "onCreate" }, // the company column, else the requester's email domain
    { key: "description", direction: "onCreate" },
    { key: "notes", direction: "both" },
    { key: "internalNotes", direction: "none" },
    { key: "time", direction: "none" },
    { key: "files", direction: "none" },
    { key: "assignee", direction: "none" },
    { key: "contact", direction: "onCreate" }, // the requester's email → the company contact with it
    { key: "checklist", direction: "none" },
  ],
  // the whole history comes over, 100 tickets at a time
  maxItems: 2000,
  maxCreates: 100,
  companyHint(item) {
    const col = find(item, /(entreprise|compagnie|company|client|societe)/);
    return col?.[1].text?.trim() || null;
  },
  // no company named on the item: the domain of the person who asked says which one
  domainCompanies: {
    "icodev.co": /icodev/,
    "loca6.com": /locas?6/,
    "deva6.com": /deva6/,
  },
  requesterEmail(item) {
    const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
    const cols = Object.values(item.columns);
    // an email column first, then a column that says who asked, then any text holding an address
    for (const c of cols.filter((c) => c.type === "email")) {
      const v = (c.value as { email?: string } | null)?.email ?? c.text;
      const m = v ? EMAIL.exec(v) : null;
      if (m) return m[0];
    }
    const asked = cols.filter((c) => /(demand|requer|request|courriel|email|e mail|contact)/.test(norm(c.title)));
    for (const c of [...asked, ...cols]) {
      const m = c.text ? EMAIL.exec(c.text) : null;
      if (m) return m[0];
    }
    return item.creatorEmail ?? null;
  },
  toTicket(item) {
    if (!isSupportTi(item)) return null;
    const prio = norm(find(item, /priorit/)?.[1].text ?? "");
    const longText = (find(item, /description/)?.[1].text ?? Object.values(item.columns).find((c) => c.type === "long_text")?.text) ?? "";
    const tid = find(item, /ticket id/)?.[1].text;
    return {
      title: item.name.slice(0, 200),
      description: [longText, tid ? `Monday : ${tid}` : "", item.url].filter(Boolean).join("\n\n"),
      contactId: null,
      assigneeId: null,
      priority: /(urgent|critique|critical)/.test(prio) ? "critical" : /(haute|high|eleve)/.test(prio) ? "high" : /(basse|low|faible)/.test(prio) ? "low" : "medium",
      dueDate: dueOf(item) || new Date().toISOString().slice(0, 10),
    };
  },
  toPatch(item, ticket, ctx) {
    if (!isSupportTi(item)) return null;
    const out: Record<string, string> = {};
    if (item.name.slice(0, 200) !== ticket.title) out.title = item.name.slice(0, 200);
    if (stateText(item) !== null) {
      const kind = kindOfLabel(stateText(item));
      // only when the kind really differs: « new » and « needs attention » are not flipped back and forth
      if (kind !== kindOfTicket(ticket.status, ctx)) {
        const next = statusFor(kind, ctx);
        if (next && next !== ticket.status) out.status = next;
      }
    }
    return Object.keys(out).length ? out : null;
  },
  toNewItem(ticket, board, ctx) {
    const values: Record<string, unknown> = {};
    const col = (re: RegExp, type?: string) => board.columns.find((c) => re.test(norm(c.title)) && (!type || c.type === type));
    // the category that makes an item one of the « Support TI/Monday » ones
    const cat = col(/categor/);
    const catLabel = cat?.labels.find((l) => norm(l).includes(WANTED));
    if (cat && catLabel) values[cat.id] = { label: catLabel };
    // the company column when it is a text (a status or dropdown would need a label we cannot guess)
    const company = col(/(entreprise|compagnie|company|client|societe)/, "text");
    if (company) values[company.id] = ticket.company.name;
    const long = col(/description/, "long_text");
    if (long && ticket.description) values[long.id] = { text: ticket.description.slice(0, 2000) };
    const prio = col(/priorit/, "status");
    if (prio) {
      const want = ctx.priorities?.find((p) => p.value === ticket.priority)?.kind ?? ticket.priority;
      const pick = (re: RegExp) => prio.labels.find((l) => re.test(norm(l)));
      const label = /critical|urgent/.test(norm(want)) ? pick(/(urgent|critique|critical)/) : /high|haute/.test(norm(want)) ? pick(/(haute|high|eleve)/) : /low|basse/.test(norm(want)) ? pick(/(basse|low|faible)/) : pick(/(moyenne|medium|normal)/);
      if (label) values[prio.id] = { label };
    }
    const due = col(/(echeance|due|livraison)/, "date");
    if (due && ticket.dueAt) values[due.id] = { date: ticket.dueAt.slice(0, 10) };
    // the status: a column when the board has one, else the group (as the board uses its groups)
    const kind = kindOfTicket(ticket.status, ctx);
    const sCol = board.columns.find((c) => c.type === "status" && /(statut|status|etat)/.test(norm(c.title))) ?? board.columns.find((c) => c.type === "status" && !/(categor|priorit)/.test(norm(c.title)));
    let groupId: string | undefined;
    if (sCol) {
      const label = labelFor(kind, sCol.labels);
      if (label) values[sCol.id] = { label };
    } else {
      groupId = board.groups.find((g) => kindOfLabel(g.title) === kind && (kind !== "inProgress" || WORKING.test(norm(g.title))))?.id;
    }
    return { columnValues: values, groupId };
  },
  toMonday(ticket, item, ctx) {
    if (!isSupportTi(item)) return null;
    const values: Record<string, unknown> = {};
    if (ticket.title !== item.name.slice(0, 200)) values.name = ticket.title;
    const col = statusCol(item);
    let moveToGroup: string | undefined;
    const kind = kindOfTicket(ticket.status, ctx);
    if (col) {
      if (kind !== kindOfLabel(col[1].text)) {
        const label = labelFor(kind, col[1].labels ?? []);
        if (label) values[col[0]] = { label };
      }
    } else if (item.group && kind !== kindOfLabel(item.group.title)) {
      // no status column: the group is the status
      const want = (item.boardGroups ?? []).find((g) => kindOfLabel(g.title) === kind && (kind !== "inProgress" || WORKING.test(norm(g.title))));
      if (want) moveToGroup = want.id;
    }
    return Object.keys(values).length || moveToGroup ? { columnValues: values, moveToGroup } : null;
  },
};
