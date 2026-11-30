import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { FolderKanban, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { NewProjDialog } from "./NewProjDialog";
import { ProjView } from "./ProjView";
import { STATUS_TONE } from "./ProjRows";
import { useProjectRows, type ProjectRow } from "./shared";

type View = "open" | "delivered" | "done";
const VIEWS: View[] = ["open", "delivered", "done"];
const money = (n: number) => n.toLocaleString("fr-CA", { maximumFractionDigits: 2 });

/** Project management: every new-format project, with open / delivered / complete views. A project opens in its usual window (?pj=). */
export function ProjectManagementPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const view: View = VIEWS.includes(params.get("pv") as View) ? (params.get("pv") as View) : "open";
  const pj = params.get("pj");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const rows = useProjectRows(true, view);

  const set = (patch: Record<string, string | null>) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      for (const [k, v] of Object.entries(patch)) v == null ? n.delete(k) : n.set(k, v);
      return n;
    });

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.data ?? [];
    if (!needle) return list;
    return list.filter((r) => [r.number, r.name, r.client?.name, r.lead?.name].some((v) => v?.toLowerCase().includes(needle)));
  }, [rows.data, q]);

  const open = (r: ProjectRow) => set({ pj: r.id });

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
          <FolderKanban className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold">{t("projMgmt.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("projMgmt.subtitle")}</p>
        </div>
        {can("proj.edit") && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> {t("projMgmt.newProject")}
          </Button>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border p-0.5" role="tablist">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => set({ pv: v === "open" ? null : v })}
              className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", view === v ? "bg-violet-500/20 text-violet-100" : "text-muted-foreground hover:text-foreground")}
            >
              {t(`projMgmt.view.${v}`)}
              {view === v && rows.data ? <span className="ml-1.5 text-xs opacity-70">{rows.data.length}</span> : null}
            </button>
          ))}
        </div>
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("projMgmt.search")} aria-label={t("projMgmt.search")} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-2 font-medium">{t("projMgmt.cols.project")}</th>
              <th className="px-3 py-2 font-medium">{t("projMgmt.cols.client")}</th>
              <th className="px-3 py-2 font-medium">{t("projMgmt.cols.status")}</th>
              <th className="px-3 py-2 font-medium">{t("projMgmt.cols.lead")}</th>
              <th className="px-3 py-2 font-medium">{t("projMgmt.cols.due")}</th>
              <th className="px-3 py-2 text-right font-medium">{t("projMgmt.cols.hours")}</th>
              <th className="px-3 py-2 font-medium">{t("projMgmt.cols.progress")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.isError && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-red-300">
                  {t("projMgmt.error")}
                </td>
              </tr>
            )}
            {!rows.isError && !rows.isLoading && shown.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                  {t(`projMgmt.empty.${view}`)}
                </td>
              </tr>
            )}
            {shown.map((r) => {
              const pct = r.taskTotal > 0 ? Math.round((r.taskDone / r.taskTotal) * 100) : 0;
              return (
                <tr key={r.id} tabIndex={0} onClick={() => open(r)} onKeyDown={(e) => e.key === "Enter" && open(r)} className="cursor-pointer border-b last:border-0 hover:bg-violet-500/5 focus-visible:bg-violet-500/10 focus-visible:outline-none">
                  <td className="px-3 py-2">
                    <span className="mr-2 rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-xs text-violet-300">{r.number}</span>
                    <span className="font-medium">{r.name}</span>
                  </td>
                  <td className="px-3 py-2">{r.client?.name ?? t("projMgmt.none")}</td>
                  <td className="px-3 py-2">
                    <span className={cn("rounded-full border px-2 py-0.5 text-xs", STATUS_TONE[r.status])}>{t(`projList.status.${r.status}`)}</span>
                  </td>
                  <td className="px-3 py-2">{r.lead?.name ?? t("projMgmt.none")}</td>
                  <td className="px-3 py-2 tabular-nums">{r.dueDate ?? t("projMgmt.none")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {money(r.workedHours)} / {r.soldHours ? money(r.soldHours) : t("projMgmt.none")}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
                        <div className="h-full bg-violet-400" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {r.taskDone}/{r.taskTotal}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pj && <ProjView id={pj} onClose={() => set({ pj: null })} />}
      {creating && (
        <NewProjDialog
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            set({ pj: id });
          }}
        />
      )}
    </div>
  );
}
