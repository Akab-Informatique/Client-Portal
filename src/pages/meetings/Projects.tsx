import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ExternalLink, FolderKanban, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { longDateTime, shortDate } from "@/pages/tickets/shared";

type Note = { id: string; text: string; internal: boolean; authorName: string; createdAt: string };
type Project = {
  id: string;
  number: string;
  name: string;
  status: string;
  client: string | null;
  dueDate: string | null;
  lead: string | null;
  members: { id: string; name: string }[];
  taskTotal: number;
  taskDone: number;
  workedHours: number;
  soldHours: number | null;
  notes: Note[];
};
type Projects = { doneCount: number; restricted: boolean; items: Project[] };

const today = () => new Date().toLocaleDateString("en-CA");
const daysUntil = (date: string) => Math.round((new Date(`${date}T12:00:00`).getTime() - new Date(`${today()}T12:00:00`).getTime()) / 86_400_000);
const open = (id: string) => `/pipeline?section=tickets&pj=${id}`;

/** Weekly meeting: the projects in progress are the ones of the Projects module (read only here: a project is changed in the project itself). */
export function ProjectsSection() {
  const { t } = useTranslation();
  const [showDone, setShowDone] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: ["meetings", "projects", showDone ? "done" : "open"],
    queryFn: () => api.get<Projects>(`/meetings/projects${showDone ? "?done=1" : ""}`),
    // Several people follow the meeting at once: changes show up within seconds
    refetchInterval: 10_000,
  });
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <FolderKanban className="size-5 text-primary" /> {t(showDone ? "meetings.projects.doneTitle" : "meetings.projects.title")}
          {data && !showDone && !data.restricted && <span className="text-sm font-normal text-muted-foreground">({data.items.length})</span>}
        </h2>
        <div className="flex gap-2">
          {data && !data.restricted && (data.doneCount > 0 || showDone) && (
            <Button variant="ghost" size="sm" onClick={() => setShowDone((v) => !v)}>
              {showDone ? t("meetings.projects.showOpen") : t("meetings.projects.showDone", { count: data.doneCount })}
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link to="/pipeline?section=projects">
              <ExternalLink className="mr-1 size-4" /> {t("meetings.projects.allProjects")}
            </Link>
          </Button>
        </div>
      </div>
      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-40 rounded-2xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <p className="py-10 text-center text-muted-foreground">{t("common.error")}</p>
      ) : data.restricted ? (
        <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">{t("meetings.projects.restricted")}</div>
      ) : data.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed p-10 text-center text-muted-foreground">{t(showDone ? "meetings.projects.noneDone" : "meetings.projects.emptyReadOnly")}</div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {data.items.map((p) => (
            <ProjectCard key={p.id} project={p} done={showDone} />
          ))}
        </div>
      )}
    </section>
  );
}

function ProjectCard({ project: p, done }: { project: Project; done: boolean }) {
  const { t } = useTranslation();
  const days = p.dueDate && !done ? daysUntil(p.dueDate) : null;
  const late = days !== null && days < 0;
  const pct = p.taskTotal ? Math.round((p.taskDone / p.taskTotal) * 100) : 0;
  const over = p.soldHours != null && p.workedHours > p.soldHours;
  return (
    <article className={cn("overflow-hidden rounded-2xl border bg-card/80", late && "border-red-500/40")}>
      <div className="flex items-start gap-3 border-b px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-violet-500/15 px-2 py-0.5 font-mono text-xs text-violet-300">{p.number}</span>
            <Badge variant="outline">{t(`proj.statusValue.${p.status}`, { defaultValue: p.status })}</Badge>
          </div>
          <h3 className="mt-1.5 font-display text-base font-semibold leading-snug">{p.name}</h3>
          {p.client && <p className="text-sm text-muted-foreground">{p.client}</p>}
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link to={open(p.id)}>{t("meetings.projects.open")}</Link>
        </Button>
      </div>
      <div className="space-y-3 px-5 py-4 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {p.dueDate ? (
            <span className={cn(late ? "font-medium text-red-300" : days !== null && days <= 3 ? "text-amber-300" : "text-muted-foreground")}>
              {shortDate(p.dueDate)}
              {days !== null && ` · ${days === 0 ? t("meetings.projects.dueToday") : days > 0 ? t("meetings.projects.dueIn", { count: days }) : t("meetings.projects.late", { count: -days })}`}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("meetings.projects.noDueDate")}</span>
          )}
          {(p.lead || p.members.length > 0) && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Users className="size-3.5" />
              {[p.lead, ...p.members.map((m) => m.name)].filter((x, i, a): x is string => Boolean(x) && a.indexOf(x) === i).join(", ")}
            </span>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("meetings.projects.tasks", { done: p.taskDone, total: p.taskTotal })}</span>
            <span className={cn(over && "font-medium text-red-300")}>
              {p.workedHours} h{p.soldHours != null ? ` / ${p.soldHours} h` : ""}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-grad-gold" style={{ width: `${pct}%` }} />
          </div>
        </div>
        {p.notes.length > 0 ? (
          <ul className="space-y-2 border-t pt-3">
            {p.notes.map((n) => (
              <li key={n.id} className="text-xs">
                <p className="line-clamp-3 whitespace-pre-wrap">{n.text}</p>
                <p className="mt-0.5 text-muted-foreground">
                  {n.authorName} · {longDateTime(n.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="border-t pt-3 text-xs text-muted-foreground">{t("meetings.projects.noNotes")}</p>
        )}
      </div>
    </article>
  );
}
