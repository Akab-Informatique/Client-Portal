import { STALE_ROW } from "@/components/WatchReminder";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen } from "lucide-react";
import { cn, initials } from "@/lib/utils";
import { shortDate, DUE_BAND } from "@/pages/tickets/shared";
import { DayEdge } from "@/pages/pipeline/DayEdge";
import { useProjectRows, type ProjectRow, type ProjStatus } from "./shared";

/** Which rows the Tickets list shows: both, tickets only, projects only. */
export type ProjKind = "all" | "tickets" | "projects";
export const PROJ_KINDS: ProjKind[] = ["all", "tickets", "projects"];

/** Lower case, accents removed: the word search of the list. */
export function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/**
 * The projects that fit what the list is filtered on. `view` is the tickets' view
 * (mine = lead or team member, unassigned = no lead); `assignee` and `company` are
 * the tickets' own filters, read for projects too; `q` is a word search on the
 * number, the name and the client name.
 */
export function filterProjectRows(
  rows: ProjectRow[],
  o: { q: string; view: string; meId: string; assignee: string[]; company: string[]; companyNames: Map<string, string> },
): ProjectRow[] {
  const words = normalizeText(o.q).split(/\s+/).filter(Boolean);
  const companyNames = o.company.map((c) => normalizeText(o.companyNames.get(c) ?? ""));
  return [...rows].sort((a, b) => (projDue(a) ?? "9999").localeCompare(projDue(b) ?? "9999")).filter((p) => {
    const mine = p.lead?.id === o.meId || p.memberIds.includes(o.meId);
    if (o.view === "mine" && !mine) return false;
    if (o.view === "unassigned" && p.lead) return false;
    if (o.assignee.length && !o.assignee.some((a) => (a === "none" ? !p.lead : p.lead?.id === a || p.memberIds.includes(a)))) return false;
    if (o.company.length) {
      const ok = o.company.some((c, i) => p.client?.id === c || (Boolean(companyNames[i]) && p.client !== null && normalizeText(p.client.name) === companyNames[i]));
      if (!ok) return false;
    }
    if (words.length) {
      const hay = normalizeText([p.number, p.name, p.client?.name ?? ""].join(" "));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

/** Segmented switch Tout / Billets / Projets (kept in the address as `kind`). */
export function KindSwitch({ value, onChange }: { value: ProjKind; onChange: (k: ProjKind) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center rounded-xl border bg-background/40 p-0.5" role="group" aria-label={t("projList.kind.label")}>
      {PROJ_KINDS.map((k) => {
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(k)}
            className={cn(
              "h-7 rounded-lg px-2.5 text-xs font-medium transition-colors",
              on ? (k === "projects" ? "bg-violet-500/20 text-violet-200" : k === "tickets" ? "bg-[color:var(--gold)]/15 text-primary" : "bg-white/10 text-foreground") : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`projList.kind.${k}`)}
          </button>
        );
      })}
    </div>
  );
}

/** T = ticket (amber), P = project (violet): what the two kinds of row look like. */
export function KindLegend() {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
      <span className="flex items-center gap-1" title={t("projList.legend.ticketHint")}>
        <span className="flex size-4 items-center justify-center rounded border border-[color:var(--gold)]/50 bg-[color:var(--gold)]/10 font-mono text-[10px] font-semibold text-primary">T</span>
        {t("projList.legend.ticket")}
      </span>
      <span className="flex items-center gap-1" title={t("projList.legend.projectHint")}>
        <span className="flex size-4 items-center justify-center rounded border border-violet-400/60 bg-violet-500/15 font-mono text-[10px] font-semibold text-violet-200">P</span>
        {t("projList.legend.project")}
      </span>
    </span>
  );
}

export const STATUS_TONE: Record<ProjStatus, string> = {
  planning: "border-teal-500/40 bg-teal-500/10 text-teal-300",
  active: "border-[color:var(--gold)]/40 bg-[color:var(--gold)]/10 text-primary",
  waiting_customer: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  waiting_vendor: "border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-300",
  delivered: "border-teal-400/60 bg-teal-500/15 text-teal-200",
  done: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  cancelled: "border-slate-500/40 text-slate-400",
};

const NUMBER_PILL = "shrink-0 rounded border border-violet-400/50 bg-violet-500/15 px-1.5 font-mono text-[11px] font-semibold text-violet-200";

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The day a project counts for in the lists: the earliest due task, else the project's own due day */
export function projDue(p: ProjectRow): string | null {
  return p.nextTaskDue ?? p.dueDate;
}

/** An open project with no task left to do: it flashes and says so */
export function noTask(p: ProjectRow): boolean {
  return p.status !== "done" && p.status !== "cancelled" && p.status !== "delivered" && (p.taskOpen ?? 1) === 0;
}

function isLate(p: ProjectRow) {
  const due = projDue(p);
  return Boolean(due) && due! < todayIso() && p.status !== "done" && p.status !== "cancelled" && p.status !== "delivered";
}

function hoursText(p: ProjectRow, t: (k: string, o?: Record<string, unknown>) => string) {
  if (p.soldHours == null) return null;
  const f = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return t("projList.hours", { worked: f(p.workedHours), sold: f(p.soldHours) });
}

/** A project as a row of the Tickets table: the same columns (`--o-*` order) as a ticket row, violet. */
export function ProjRow({ p, active, onOpen, band }: { p: ProjectRow; active?: boolean; onOpen: () => void; band?: boolean }) {
  const { t } = useTranslation();
  const others = p.memberIds.filter((id) => id !== p.lead?.id).length;
  const progress = p.taskTotal > 0 ? t("projList.tasks", { done: p.taskDone, total: p.taskTotal }) : null;
  const hours = hoursText(p, t);
  const late = isLate(p);
  return (
    <li className="relative">
      {/* the same left-edge menu as a ticket: add to my day, open… */}
      <DayEdge kind="pproject" id={p.id} number={p.number} title={p.name} violet onOpen={onOpen} className="absolute left-0 top-0 z-10 h-full" />
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          }
        }}
        aria-label={`${p.number} ${p.name}`}
        className={cn(
          "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400/60",
          // a violet tint and a violet left bar (border + 4px less padding keeps the columns aligned with the tickets)
          "group relative isolate grid w-full grid-cols-1 gap-x-3 gap-y-1.5 border-l-4 border-violet-500 bg-[color:var(--gold)]/[0.035] py-2.5 pl-9 pr-5 text-left transition-colors hover:bg-[linear-gradient(90deg,rgba(255,206,26,0.07),transparent_60%)] xl:min-w-[var(--tk-min)] xl:grid-cols-[var(--tk-cols)] xl:items-center",
          band && DUE_BAND,
          active && "bg-[linear-gradient(90deg,rgba(255,206,26,0.1),transparent_70%)]",
          (noTask(p) || (p.stale && p.status !== "done" && p.status !== "cancelled" && p.status !== "delivered")) && STALE_ROW,
        )}
      >
        <span aria-hidden className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-violet-300">
          <FolderOpen className="size-3.5" />
        </span>
        <span className="min-w-0 xl:[order:var(--o-ticket)]">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className={NUMBER_PILL}>{p.number}</span>
            <span className="min-w-0 break-words font-medium">{p.name}</span>
          </span>
          <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            {progress && <span>{progress}</span>}
            {hours && <span className="font-mono tabular-nums">{hours}</span>}
            {noTask(p) && <span className="font-semibold text-amber-300">{t("projList.noTask")}</span>}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2 xl:contents">
          <span className="min-w-0 xl:[order:var(--o-status)]">
            {p.status === "delivered" ? (
              <span className={cn("inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight", STATUS_TONE.delivered)}>
                {t("projDeliver.badge")}
                {p.deliveredAt && <span className="font-mono font-normal opacity-80">{shortDate(p.deliveredAt.slice(0, 10))}</span>}
              </span>
            ) : (
              <span className={cn("inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight", STATUS_TONE[p.status])}>{t(`projList.status.${p.status}`)}</span>
            )}
          </span>
          <span className="min-w-0 text-xs xl:[order:var(--o-company)]">
            {p.client ? <span className="block break-words leading-snug">{p.client.name}</span> : <span className="text-muted-foreground/60">—</span>}
          </span>
          <span className={cn("min-w-0 whitespace-nowrap font-mono text-[11px] tabular-nums xl:[order:var(--o-due)]", late ? "font-semibold text-red-300" : "text-muted-foreground/70")}>{projDue(p) ? shortDate(projDue(p)!) : "—"}</span>
          <span className="min-w-0 text-muted-foreground/60 xl:[order:var(--o-priority)]">—</span>
          <span className="min-w-0 xl:[order:var(--o-assignee)]">
            {p.lead ? (
              <span className="flex min-w-0 items-center gap-2 pr-1 text-xs">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-violet-400/40 bg-violet-500/15 text-[10px] font-semibold text-violet-200">{initials(p.lead.name)}</span>
                <span className="min-w-0 truncate leading-snug" title={p.lead.name}>{p.lead.name}</span>
              </span>
            ) : (
              <span className="pl-1 text-xs italic text-muted-foreground">{t("projList.noLead")}</span>
            )}
          </span>
          <span className="flex min-w-0 items-center text-xs text-muted-foreground xl:[order:var(--o-secondary)]" title={t("projList.membersHint")}>
            {others > 0 ? t("projList.members", { count: others }) : "—"}
          </span>
        </span>
      </div>
    </li>
  );
}

/** A project as a line of the Compact view: the columns are the view's own (`order`, `gridStyle`). */
export function ProjCompactRow({ p, order, gridStyle, onOpen, band }: { p: ProjectRow; order: readonly string[]; gridStyle: CSSProperties; onOpen: () => void; band?: boolean }) {
  const { t } = useTranslation();
  const late = isLate(p);
  const dash = <span className="text-xs text-muted-foreground/60">—</span>;
  const cells: Record<string, ReactNode> = {
    ticket: (
      <span className="flex min-w-0 items-baseline gap-2">
        <span className={NUMBER_PILL}>{p.number}</span>
        <span className="truncate font-medium" title={p.name}>
          {p.name}
        </span>
        {noTask(p) && <span className="shrink-0 text-[11px] font-semibold text-amber-300">{t("projList.noTask")}</span>}
      </span>
    ),
    company: <span className="truncate text-xs text-muted-foreground">{p.client?.name ?? "—"}</span>,
    priority: dash,
    milestone: dash,
    assignee: <span className="truncate text-xs text-muted-foreground">{p.lead?.name ?? "—"}</span>,
    secondary: dash,
    due: <span className={cn("whitespace-nowrap font-mono text-[11px] tabular-nums", late ? "font-semibold text-red-300" : "text-muted-foreground/70")}>{projDue(p) ? shortDate(projDue(p)!) : "—"}</span>,
    status: <span className={cn("inline-flex max-w-full items-center truncate rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight", STATUS_TONE[p.status])}>{t(`projList.status.${p.status}`)}</span>,

  };
  return (
    <li className="relative">
      <DayEdge kind="pproject" id={p.id} number={p.number} title={p.name} violet onOpen={onOpen} className="absolute left-0 top-0 z-10 h-full" />
      <button type="button" onClick={onOpen} aria-label={`${p.number} ${p.name}`} style={gridStyle} className={cn("relative grid w-full items-center gap-x-3 border-l-4 border-violet-500 bg-[color:var(--gold)]/[0.035] py-1 pl-3 pr-4 text-left text-sm transition-colors hover:bg-[linear-gradient(90deg,rgba(255,206,26,0.07),transparent_60%)]", band && DUE_BAND, noTask(p) && STALE_ROW)}>
        {order.map((c) => (
          <div key={c} className="min-w-0">
            {cells[c] ?? null}
          </div>
        ))}
      </button>
    </li>
  );
}

/** Toggle: keep the projects grouped apart from the tickets (off = mixed, sorted by due date). */
export function GroupToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={value}
      title={t("projList.kind.groupHint")}
      onClick={() => onChange(!value)}
      className={cn("h-7 rounded-lg border px-2.5 text-xs font-medium transition-colors", value ? "border-violet-400/50 bg-violet-500/20 text-violet-200" : "text-muted-foreground hover:text-foreground")}
    >
      {t("projList.kind.group")}
    </button>
  );
}

/**
 * Where each project goes among tickets sorted by due date: `before` maps a ticket id to the projects that come right before it,
 * `tail` is what goes after the last ticket. `lo` / `hi` (YYYY-MM-DD) keep only the projects due in [lo, hi) — for a page of a list.
 */
export function slotProjects(items: { id: number; dueAt: string }[], projects: ProjectRow[], lo?: string | null, hi?: string | null) {
  // a delivered project (to check and bill) goes before everything else
  const key = (p: ProjectRow) => (p.status === "delivered" ? "" : (projDue(p) ?? "9999"));
  const sorted = [...projects]
    .filter((p) => (lo == null || key(p) >= lo) && (hi == null || key(p) < hi))
    .sort((a, b) => key(a).localeCompare(key(b)));
  const before = new Map<number, ProjectRow[]>();
  const tail: ProjectRow[] = [];
  for (const p of sorted) {
    const day = key(p);
    const at = items.find((tk) => tk.dueAt.slice(0, 10) > day);
    if (!at) tail.push(p);
    else before.set(at.id, [...(before.get(at.id) ?? []), p]);
  }
  return { before, tail };
}

const ymdToronto = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
/**
 * The alternating shade of the list, tickets and projects in the order they are shown: it flips each time the due day changes.
 * Returns the odd rows (a ticket id, a project id) so each row only asks "am I shaded?".
 */
export function dueBandsMixed(items: { id: number; dueAt: string }[], projects: ProjectRow[] | undefined, grouped: boolean | undefined, lo?: string | null, hi?: string | null) {
  const tickets = new Set<number>();
  const projs = new Set<string>();
  const ps = projects ?? [];
  const slot = !grouped && ps.length ? slotProjects(items, ps, lo, hi) : null;
  let last = "";
  let n = -1;
  const step = (day: string) => {
    if (day !== last) {
      n++;
      last = day;
    }
    return n % 2 === 1;
  };
  const doProject = (p: ProjectRow) => {
    if (step(projDue(p) ?? "none")) projs.add(p.id);
  };
  if (grouped) ps.forEach(doProject);
  for (const tk of items) {
    slot?.before.get(tk.id)?.forEach(doProject);
    if (step(ymdToronto(tk.dueAt))) tickets.add(tk.id);
  }
  slot?.tail.forEach(doProject);
  return { tickets, projs };
}

/** The query of the "Tous les projets" button: only projects, every open one, whoever leads them (`pv` = which ones) */
export const ALL_PROJECTS_QUERY = "kind=projects&pv=open";
export type ProjectsView = "open" | "delivered" | "finished";

/** Counts shown on the "Tous les projets" button and its chips (open, and delivered to bill) */
export function useProjectCounts(enabled: boolean) {
  const open = useProjectRows(enabled, "open");
  const delivered = useProjectRows(enabled, "delivered");
  return { open: open.data?.length, delivered: delivered.data?.length };
}

/** "Tous les projets": a violet button among the quick buttons of the Tickets page */
export function AllProjectsButton({ active, count, delivered, onClick, onDelivered }: { active: boolean; count?: number; delivered?: number; onClick: () => void; onDelivered?: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        "glass group flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-violet-400/40 pl-2.5 pr-1.5 transition-all hover:border-violet-400/70",
        active && "border-violet-400/80 bg-violet-500/15",
      )}
    >
      <button type="button" onClick={onClick} title={t("projDeliver.allProjectsHint")} aria-pressed={active} className="flex h-full items-center gap-1.5 text-left">
        <FolderOpen className="size-4 shrink-0 text-violet-300" />
        <span className="whitespace-nowrap text-xs font-medium text-violet-100">{t("projDeliver.allProjects")}</span>
        <span className="font-mono text-base font-semibold tabular-nums text-violet-200">{count ?? "–"}</span>
      </button>
      {Boolean(delivered) && onDelivered && (
        <button type="button" onClick={onDelivered} title={t("projDeliver.deliveredChipHint")} className="whitespace-nowrap rounded-full border border-teal-400/60 bg-teal-500/15 px-2 py-0.5 text-[11px] font-semibold text-teal-200 hover:bg-teal-500/25">
          {t("projDeliver.deliveredPill", { count: delivered })}
        </button>
      )}
    </div>
  );
}

/** In the "all projects" view: Ouverts / Livrés (to check and bill) / Terminés */
export function ProjectsViewChips({ value, counts, onChange }: { value: ProjectsView; counts: { open?: number; delivered?: number }; onChange: (v: ProjectsView) => void }) {
  const { t } = useTranslation();
  const items: { key: ProjectsView; label: string; hint?: string }[] = [
    { key: "open", label: t("projDeliver.openChip", { count: counts.open ?? 0 }) },
    { key: "delivered", label: t("projDeliver.deliveredChip", { count: counts.delivered ?? 0 }), hint: t("projDeliver.deliveredChipHint") },
    { key: "finished", label: t("projDeliver.finishedChip") },
  ];
  return (
    <div className="flex items-center rounded-xl border bg-background/40 p-0.5" role="group">
      {items.map((x) => (
        <button
          key={x.key}
          type="button"
          title={x.hint}
          aria-pressed={value === x.key}
          onClick={() => onChange(x.key)}
          className={cn("h-7 rounded-lg px-2.5 text-xs font-medium transition-colors", value === x.key ? (x.key === "delivered" ? "bg-teal-500/20 text-teal-200" : "bg-violet-500/20 text-violet-200") : "text-muted-foreground hover:text-foreground")}
        >
          {x.label}
        </button>
      ))}
    </div>
  );
}
