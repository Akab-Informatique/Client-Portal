import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, Check, ChevronDown, ChevronRight, Maximize2, Pencil, Plus, Star, Trash2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { inSpace, listError, useTaskLists, type TaskList } from "./lists";
import { todayYmd, type TaskCard } from "./shared";
import { taskError } from "./TaskDialog";

const OPEN_KEY = ["pipeline", "tasks", "todo"];
const DONE_KEY = ["pipeline", "tasks", "todo", "done"];
const LIST_KEY = "akab.todo.list";

/** YYYY-MM-DD n days after a YYYY-MM-DD (noon UTC, so no day is skipped by a time change) */
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
/** The coming Friday (today when it is Friday), the coming Monday (never today) */
const nextFriday = (today: string) => addDays(today, (5 - weekday(today) + 7) % 7);
const nextMonday = (today: string) => addDays(today, ((1 - weekday(today) + 7) % 7) || 7);
const important = (x: TaskCard) => x.priority === "high" || x.priority === "urgent";

/**
 * The private To do panel: one input (type, Enter), a round box to tick, sections by due day, lists as pills at the top.
 * Everything here is the person's own (`space=todo`): nobody else sees it, it has no timer. The task window still opens for details.
 */
export function TodoPanel({ onOpenTask }: { onOpenTask: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const editable = can("pipeline.edit");
  const lists = useTaskLists();
  const mine = inSpace(lists.data, "todo");
  const [list, setListState] = useState<string>(() => {
    try {
      return localStorage.getItem(LIST_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const setList = (id: string) => {
    setListState(id);
    try {
      localStorage.setItem(LIST_KEY, id);
    } catch {
      /* not kept */
    }
  };
  const current = mine.find((l) => l.id === list);
  const open = useQuery({ queryKey: OPEN_KEY, queryFn: () => api.get<TaskCard[]>("/pipeline/tasks?status=open&space=todo"), refetchInterval: 30_000 });
  const [showDone, setShowDone] = useState(false);
  const done = useQuery({ queryKey: DONE_KEY, queryFn: () => api.get<TaskCard[]>("/pipeline/tasks?status=done&space=todo"), staleTime: 15_000 });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["pipeline"] });

  const patch = useMutation({
    mutationFn: (v: { id: string; patch: Record<string, unknown> }) => api.patch(`/pipeline/tasks/${v.id}`, v.patch),
    onMutate: async (v) => {
      // instant: the row changes before the server answers
      await qc.cancelQueries({ queryKey: OPEN_KEY });
      const before = qc.getQueryData<TaskCard[]>(OPEN_KEY);
      if (before) {
        if (v.patch.status === "done") qc.setQueryData<TaskCard[]>(OPEN_KEY, before.filter((x) => x.id !== v.id));
        else qc.setQueryData<TaskCard[]>(OPEN_KEY, before.map((x) => (x.id === v.id ? ({ ...x, ...v.patch } as TaskCard) : x)));
      }
      return { before };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(OPEN_KEY, ctx.before);
      toast.error(taskError(t, e));
    },
    onSettled: refresh,
  });
  const complete = (task: TaskCard) => {
    patch.mutate({ id: task.id, patch: { status: "done" } });
    toast.success(t("todo.doneOne"), { description: task.title, action: { label: t("todo.undo"), onClick: () => patch.mutate({ id: task.id, patch: { status: "todo" } }) } });
  };

  const today = todayYmd();
  const all = open.data ?? [];
  const shown = current ? all.filter((x) => x.listId === current.id) : all;
  const order = (a: TaskCard, b: TaskCard) => Number(important(b)) - Number(important(a)) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.title.localeCompare(b.title);
  const sections = { late: [] as TaskCard[], today: [] as TaskCard[], upcoming: [] as TaskCard[], none: [] as TaskCard[] };
  for (const x of shown) {
    if (!x.dueDate) sections.none.push(x);
    else if (x.dueDate < today) sections.late.push(x);
    else if (x.dueDate === today) sections.today.push(x);
    else sections.upcoming.push(x);
  }
  for (const k of Object.keys(sections) as (keyof typeof sections)[]) sections[k].sort(order);
  const doneShown = (done.data ?? []).filter((x) => !current || x.listId === current.id);
  const dayLabel = (ymd: string) => {
    if (ymd === today) return t("todo.today");
    if (ymd === addDays(today, 1)) return t("todo.tomorrow");
    return new Date(`${ymd}T12:00:00Z`).toLocaleDateString(i18n.language, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  };
  const row = (task: TaskCard) => (
    <TodoRow key={task.id} task={task} today={today} editable={editable} dayLabel={dayLabel} showList={!current} onDone={() => complete(task)} onPatch={(p) => patch.mutate({ id: task.id, patch: p })} onOpen={() => onOpenTask(task.id)} />
  );
  const section = (key: string, label: string, items: TaskCard[], tone?: string) =>
    items.length > 0 && (
      <section key={key}>
        <h3 className={cn("mb-1 flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide", tone ?? "text-muted-foreground")}>
          {label} <span className="font-mono font-normal opacity-70">{items.length}</span>
        </h3>
        <ul className="space-y-1">{items.map(row)}</ul>
      </section>
    );

  return (
    <div className="flex flex-col gap-4">
      <ListPills lists={mine} counts={all} current={list} onPick={setList} editable={editable} />
      {editable && <AddBox key={current?.id ?? "all"} listId={current?.id ?? null} listName={current?.name ?? null} today={today} dayLabel={dayLabel} />}

      {open.isLoading ? (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-11 rounded-xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-6 text-center">
          <p className="text-sm font-medium">{doneShown.length ? t("todo.allDone") : t("todo.empty")}</p>
          {editable && <p className="mt-0.5 text-xs text-muted-foreground">{t("todo.emptyHint")}</p>}
        </div>
      ) : (
        <div className="space-y-4">
          {section("late", t("todo.late"), sections.late, "text-red-300")}
          {section("today", t("todo.today"), sections.today, "text-primary")}
          {section("upcoming", t("todo.upcoming"), sections.upcoming)}
          {section("none", t("todo.noDate"), sections.none)}
        </div>
      )}

      {doneShown.length > 0 && (
        <section>
          <button type="button" onClick={() => setShowDone((v) => !v)} className="flex items-center gap-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground">
            {showDone ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {t("todo.done", { count: doneShown.length })}
          </button>
          {showDone && (
            <ul className="mt-1 space-y-1">
              {doneShown.map((task) => (
                <li key={task.id} className="group flex items-center gap-3 rounded-xl px-2 py-1.5">
                  <button type="button" disabled={!editable} onClick={() => patch.mutate({ id: task.id, patch: { status: "todo" } })} title={t("todo.reopen")} aria-label={t("todo.reopen")} className="flex size-5 shrink-0 items-center justify-center rounded-full border border-emerald-400/60 bg-emerald-500/20 text-emerald-300">
                    <Check className="size-3" />
                  </button>
                  <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground line-through">{task.title}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/** One to-do: tick, title (click to change it), due day and star, details on hover */
function TodoRow({ task, today, editable, dayLabel, showList, onDone, onPatch, onOpen }: { task: TaskCard; today: string; editable: boolean; dayLabel: (ymd: string) => string; showList: boolean; onDone: () => void; onPatch: (p: Record<string, unknown>) => void; onOpen: () => void }) {
  const { t } = useTranslation();
  const [edit, setEdit] = useState<string | null>(null);
  const [ticking, setTicking] = useState(false);
  const late = task.dueDate && task.dueDate < today;
  const star = important(task);
  const save = () => {
    const v = edit?.trim();
    if (v && v !== task.title) onPatch({ title: v });
    setEdit(null);
  };
  return (
    <li className={cn("group flex items-center gap-3 rounded-xl border border-transparent bg-foreground/[0.03] px-2.5 py-2 transition-colors hover:border-[color:var(--glass-border)] hover:bg-foreground/[0.06]", ticking && "opacity-50")}>
      <button
        type="button"
        disabled={!editable}
        onClick={() => {
          setTicking(true);
          window.setTimeout(onDone, 180);
        }}
        aria-label={t("todo.doneOne")}
        title={t("todo.doneOne")}
        className={cn("group/check flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors", ticking ? "border-emerald-400 bg-emerald-500/30 text-emerald-200" : "border-muted-foreground/50 text-transparent hover:border-emerald-400 hover:text-emerald-300")}
      >
        <Check className="size-3" />
      </button>
      <div className="min-w-0 flex-1">
        {edit !== null ? (
          <input
            autoFocus
            value={edit}
            maxLength={200}
            onChange={(e) => setEdit(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setEdit(null);
            }}
            className="w-full rounded-md bg-transparent px-1 py-0.5 text-sm outline-none ring-1 ring-[color:var(--gold)]/50"
          />
        ) : (
          <button type="button" disabled={!editable} onClick={() => setEdit(task.title)} title={editable ? t("todo.rename") : undefined} className={cn("block w-full truncate text-left text-sm", ticking && "line-through")}>
            {task.title}
          </button>
        )}
        {(showList && task.listName) || task.dueDate ? (
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
            {task.dueDate && <span className={cn("flex items-center gap-1", late ? "text-red-300" : task.dueDate === today && "text-primary")}>{<CalendarDays className="size-3" />}{dayLabel(task.dueDate)}</span>}
            {showList && task.listName && <span className="truncate">{task.dueDate ? "· " : ""}{task.listName}</span>}
          </div>
        ) : null}
      </div>
      {editable && (
        <DuePicker value={task.dueDate} today={today} dayLabel={dayLabel} onPick={(d) => onPatch({ dueDate: d })}>
          <button type="button" aria-label={t("todo.pickDate")} title={t("todo.pickDate")} className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100">
            <CalendarDays className="size-4" />
          </button>
        </DuePicker>
      )}
      <button type="button" disabled={!editable} onClick={() => onPatch({ priority: star ? "normal" : "high" })} aria-label={t(star ? "todo.unmarkImportant" : "todo.markImportant")} title={t(star ? "todo.unmarkImportant" : "todo.markImportant")} className={cn("rounded-md p-1 transition-opacity", star ? "text-[color:var(--gold)]" : "text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100")}>
        <Star className={cn("size-4", star && "fill-current")} />
      </button>
      <button type="button" onClick={onOpen} aria-label={t("todo.details")} title={t("todo.details")} className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover:opacity-100">
        <Maximize2 className="size-3.5" />
      </button>
    </li>
  );
}

/** Today, tomorrow, Friday, next Monday, a day from the calendar, or none */
function DuePicker({ value, today, onPick, children }: { value: string | null; today: string; dayLabel?: (ymd: string) => string; onPick: (d: string | null) => void; children: React.ReactNode }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const pick = (d: string | null) => {
    onPick(d);
    setOpen(false);
  };
  const quick: [string, string][] = [
    [t("todo.today"), today],
    [t("todo.tomorrow"), addDays(today, 1)],
    [t("todo.friday"), nextFriday(today)],
    [t("todo.nextWeek"), nextMonday(today)],
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" className="w-56 space-y-1 p-1.5">
        {quick.map(([label, d]) => (
          <button key={label} type="button" onClick={() => pick(d)} className={cn("flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent", value === d && "text-primary")}>
            {label} <span className="text-xs text-muted-foreground">{new Date(`${d}T12:00:00Z`).toLocaleDateString(i18n.language, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</span>
          </button>
        ))}
        <label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent">
          <CalendarDays className="size-3.5 text-muted-foreground" />
          <input type="date" value={value ?? ""} onChange={(e) => e.target.value && pick(e.target.value)} aria-label={t("todo.pickDate")} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label>
        {value && (
          <button type="button" onClick={() => pick(null)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent">
            <X className="size-3.5" /> {t("todo.noDate")}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The one input: type, Enter. A due day and the star are optional, under it. The panel's selected list gets the task. */
function AddBox({ listId, listName, today, dayLabel }: { listId: string | null; listName: string | null; today: string; dayLabel: (ymd: string) => string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<string | null>(null);
  const [star, setStar] = useState(false);
  const add = useMutation({
    mutationFn: (v: { title: string; due: string | null; star: boolean }) => api.post("/pipeline/tasks", { title: v.title, space: "todo", listId: listId ?? undefined, dueDate: v.due, priority: v.star ? "high" : "normal" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["pipeline"] }),
    onError: (e, v) => {
      setTitle(v.title);
      toast.error(taskError(t, e));
    },
  });
  const submit = () => {
    const v = title.trim();
    if (!v) return;
    add.mutate({ title: v, due, star });
    // ready for the next one at once
    setTitle("");
    setStar(false);
    setDue(null);
    input.current?.focus();
  };
  const active = title.length > 0 || due !== null || star;
  return (
    <div className={cn("rounded-2xl border bg-foreground/[0.03] transition-colors focus-within:border-[color:var(--gold)]/50", active && "border-[color:var(--gold)]/30")}>
      <div className="flex items-center gap-2 px-3">
        <Plus className="size-4 shrink-0 text-primary" />
        <input
          ref={input}
          autoFocus
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.preventDefault(), submit());
            if (e.key === "Escape" && title) (e.stopPropagation(), setTitle(""));
          }}
          placeholder={listName ? t("todo.addIn", { list: listName }) : t("todo.add")}
          aria-label={t("todo.add")}
          className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {active && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[color:var(--glass-border)] px-3 py-2">
          <DuePicker value={due} today={today} dayLabel={dayLabel} onPick={setDue}>
            <button type="button" className={cn("flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs", due ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10 text-primary" : "text-muted-foreground hover:text-foreground")}>
              <CalendarDays className="size-3.5" /> {due ? dayLabel(due) : t("todo.pickDate")}
            </button>
          </DuePicker>
          {due && (
            <button type="button" onClick={() => setDue(null)} aria-label={t("todo.noDate")} className="rounded-full p-1 text-muted-foreground hover:text-foreground">
              <X className="size-3" />
            </button>
          )}
          <button type="button" onClick={() => setStar((v) => !v)} className={cn("flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs", star ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10 text-primary" : "text-muted-foreground hover:text-foreground")}>
            <Star className={cn("size-3.5", star && "fill-current")} /> {t("todo.important")}
          </button>
          <span className="ml-auto hidden text-[10px] text-muted-foreground sm:inline">{t("todo.shortcuts")}</span>
        </div>
      )}
    </div>
  );
}

/** "All" and each personal list as a pill; the selected list can be renamed or deleted; + makes a list in place */
function ListPills({ lists, counts, current, onPick, editable }: { lists: TaskList[]; counts: TaskCard[]; current: string; onPick: (id: string) => void; editable: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [making, setMaking] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ["pipeline"] });
  const make = useMutation({
    mutationFn: (name: string) => api.post<TaskList>("/pipeline/lists", { name, shared: false }),
    onSuccess: (l) => {
      setMaking(null);
      onPick(l.id);
      refresh();
    },
    onError: (e) => toast.error(listError(t, e)),
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) => api.patch(`/pipeline/lists/${v.id}`, { name: v.name }),
    onSuccess: () => (setRenaming(null), refresh()),
    onError: (e) => toast.error(listError(t, e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/pipeline/lists/${id}`),
    onSuccess: () => {
      onPick("");
      toast.success(t("todo.listDeleted"));
      refresh();
    },
    onError: (e) => toast.error(listError(t, e)),
  });
  const selected = lists.find((l) => l.id === current);
  const pill = (active: boolean) => cn("flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors", active ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/15 text-foreground" : "border-[color:var(--glass-border)] text-muted-foreground hover:text-foreground");
  const nameInput = (value: string, onDone: (v: string | null) => void) => (
    <input
      autoFocus
      defaultValue={value}
      maxLength={80}
      placeholder={t("todo.newListName")}
      onBlur={(e) => onDone(e.target.value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone((e.target as HTMLInputElement).value.trim() || null);
        if (e.key === "Escape") (e.stopPropagation(), onDone(null));
      }}
      className="h-8 w-40 shrink-0 rounded-full border border-[color:var(--gold)]/60 bg-transparent px-3 text-xs outline-none"
    />
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={() => onPick("")} className={pill(!selected)}>
        {t("todo.all")} <span className="font-mono opacity-70">{counts.length}</span>
      </button>
      {lists.map((l) =>
        renaming === l.id ? (
          <span key={l.id}>
            {nameInput(l.name, (v) => (v && v !== l.name ? rename.mutate({ id: l.id, name: v }) : setRenaming(null)))}
          </span>
        ) : (
          <button key={l.id} type="button" onClick={() => onPick(l.id)} onDoubleClick={() => editable && setRenaming(l.id)} className={pill(l.id === current)}>
            <span className="max-w-32 truncate">{l.name}</span> <span className="font-mono opacity-70">{counts.filter((x) => x.listId === l.id).length}</span>
          </button>
        ),
      )}
      {editable &&
        (making !== null ? (
          nameInput("", (v) => (v ? make.mutate(v) : setMaking(null)))
        ) : (
          <button type="button" onClick={() => setMaking("")} title={t("todo.newList")} className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-dashed px-3 text-xs text-muted-foreground hover:text-foreground">
            <Plus className="size-3.5" /> {t("todo.newList")}
          </button>
        ))}
      {editable && selected && renaming !== selected.id && (
        <span className="ml-auto flex items-center">
          <button type="button" onClick={() => setRenaming(selected.id)} aria-label={t("todo.rename")} title={t("todo.rename")} className="rounded-md p-1.5 text-muted-foreground hover:text-foreground">
            <Pencil className="size-3.5" />
          </button>
          <button type="button" onClick={() => window.confirm(t("todo.deleteListConfirm", { name: selected.name })) && remove.mutate(selected.id)} aria-label={t("todo.deleteList")} title={t("todo.deleteList")} className="rounded-md p-1.5 text-muted-foreground hover:text-destructive">
            <Trash2 className="size-3.5" />
          </button>
        </span>
      )}
    </div>
  );
}
