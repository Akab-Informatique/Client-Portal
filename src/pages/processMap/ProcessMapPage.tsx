import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Network, ListTree, Search, ChevronsDown, ChevronsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { childKindOf, pm, STATE_TONE, useMapMutation, useProcessMap, type MapNode } from "./api";
import { MapCanvas } from "./MapCanvas";
import { MapTree } from "./MapTree";
import { NodePanel } from "./NodePanel";
import { useMapPrefs } from "./prefs";

const STATES = ["all", "manual", "partial", "auto", "none", "ideas"] as const;

/** Gestion › Carte des processus: the company's processes as a map or a tree, with a side panel for the details. */
export function ProcessMapPage() {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("processMap.edit");
  const [sp, setSp] = useSearchParams();
  const view = sp.get("view") === "tree" ? "tree" : "map";
  const state = STATES.includes(sp.get("state") as (typeof STATES)[number]) ? sp.get("state")! : "all";
  const q = sp.get("q") ?? "";
  const nodeId = sp.get("node");
  const { data, isLoading } = useProcessMap();
  const [toDelete, setToDelete] = useState<MapNode | null>(null);
  const prefs = useMapPrefs();
  const withSteps = useMemo(() => [...new Set((data?.nodes ?? []).filter((n) => n.kind === "step" && n.parentId).map((n) => n.parentId!))], [data]);

  const setParam = useCallback(
    (k: string, v: string | null) =>
      setSp(
        // built from the live address: the router's own copy can be a render behind
        (() => {
          const n = new URLSearchParams(window.location.search);
          if (v) n.set(k, v);
          else n.delete(k);
          return n;
        })(),
        { replace: true },
      ),
    [setSp],
  );
  const select = useCallback((id: string | null) => setParam("node", id), [setParam]);

  const create = useMapMutation(pm.createNode, t, { onSuccess: (n) => select((n as MapNode).id) });
  const del = useMapMutation(pm.deleteNode, t, { onSuccess: () => { setToDelete(null); select(null); } });
  const onAdd = useCallback(
    (n: MapNode) => {
      const kind = childKindOf(n.kind);
      if (kind) create.mutate({ parentId: n.id, kind, title: t(`processMap.newChild.${kind}`) });
    },
    [create, t],
  );
  const seg = <T extends string>(label: string, value: T, set: (v: T) => void, options: T[], text: (v: T) => string) => (
    <div className="flex items-center gap-2">
      <span className="text-xs text-white/45">{label}</span>
      <div className="inline-flex rounded-lg border border-white/12 p-0.5" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o} type="button" aria-pressed={value === o} onClick={() => set(o)} className={cn("rounded-md px-2.5 py-1 text-xs transition-colors", value === o ? "bg-white/15 font-medium text-white" : "text-white/55 hover:text-white")}>
            {text(o)}
          </button>
        ))}
      </div>
    </div>
  );
  const filters = useMemo(() => ({ state, q }), [state, q]);
  const selected = data?.nodes.find((n) => n.id === nodeId) ?? null;
  const below = (n: MapNode) => {
    if (!data) return 0;
    let c = 0;
    const walk = (id: string) => data.nodes.filter((x) => x.parentId === id).forEach((x) => { c++; walk(x.id); });
    walk(n.id);
    return c;
  };

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[520px] flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-2xl">
          <h1 className="font-[Bricolage_Grotesque,sans-serif] text-3xl font-semibold tracking-tight">{t("processMap.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("processMap.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setParam("q", e.target.value || null)} placeholder={t("processMap.search")} aria-label={t("processMap.search")} className="h-9 w-56 pl-9" />
          </div>
          <div className="inline-flex rounded-lg border border-white/12 p-0.5" role="group">
            {(["map", "tree"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setParam("view", v === "map" ? null : v)} className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors", view === v ? "bg-[#ffce1a] font-medium text-[#0a0a0b]" : "text-white/60 hover:text-white")}>
                {v === "map" ? <Network className="size-4" /> : <ListTree className="size-4" />}
                {t(`processMap.views.${v}`)}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="flex flex-wrap gap-2">
        {STATES.map((s) => (
          <button key={s} type="button" aria-pressed={state === s} onClick={() => setParam("state", s === "all" ? null : s)} className={cn("flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors", state === s ? "border-[#ffce1a]/60 bg-[#ffce1a]/15 text-[#ffe24a]" : "border-white/12 text-white/60 hover:text-white")}>
            {STATE_TONE[s] && <span className="size-2 rounded-full" style={{ background: STATE_TONE[s] }} />}
            {t(`processMap.filters.${s}`)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {view === "map" && seg(t("processMap.layout.label"), prefs.layout, prefs.setLayout, ["auto", "manual"], (v) => t(`processMap.layout.${v}`))}
        {view === "map" && seg(t("processMap.flows.label"), prefs.flows, prefs.setFlows, ["none", "selection", "all"], (v) => t(`processMap.flows.${v}`))}
        <div className="inline-flex gap-1">
          <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => prefs.setOpenAll(withSteps)}><ChevronsDown className="size-3.5" />{t("processMap.steps.expandAll")}</Button>
          <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => prefs.setOpenAll([])}><ChevronsUp className="size-3.5" />{t("processMap.steps.collapseAll")}</Button>
        </div>
        {view === "map" && prefs.layout === "auto" && <p className="text-xs text-white/40">{t("processMap.layout.legend")}</p>}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-white/10 bg-[#0a0a0b]">
        <div className={cn("relative min-w-0 flex-1", view === "tree" && "min-w-[320px]")}>
          {isLoading || !data ? (
            <p className="p-6 text-sm text-muted-foreground">{t("processMap.loading")}</p>
          ) : view === "map" ? (
            <>
              <MapCanvas data={data} filters={filters} selectedId={nodeId} canEdit={canEdit} onSelect={select} onAdd={onAdd} onDelete={setToDelete} prefs={prefs} />
              {canEdit && <p className="pointer-events-none absolute left-4 top-3 max-w-xs text-xs text-white/35">{t(prefs.layout === "auto" ? "processMap.canvas.hintAuto" : "processMap.canvas.hint")}</p>}
            </>
          ) : (
            <MapTree data={data} filters={filters} selectedId={nodeId} canEdit={canEdit} onSelect={select} onAdd={onAdd} prefs={prefs} />
          )}
        </div>
        {data && selected && (
          <div className="absolute inset-0 z-20 md:static md:inset-auto md:z-auto md:shrink md:basis-[360px] lg:basis-[420px]">
            <NodePanel key={selected.id} node={selected} data={data} canEdit={canEdit} onClose={() => select(null)} onDelete={setToDelete} />
          </div>
        )}
      </div>

      <Dialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("processMap.confirm.title")}</DialogTitle>
            <DialogDescription>
              {toDelete && (below(toDelete) ? t("processMap.confirm.textTree", { title: toDelete.title, count: below(toDelete) }) : t("processMap.confirm.textLeaf", { title: toDelete.title }))}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>{t("processMap.confirm.cancel")}</Button>
            <Button variant="destructive" disabled={del.isPending} onClick={() => toDelete && del.mutate({ id: toDelete.id, cascade: below(toDelete) > 0 })}>{t("processMap.confirm.go")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
