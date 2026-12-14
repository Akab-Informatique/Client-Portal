import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ChevronRight, GripVertical, Lightbulb, Plus } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { CHILD_KINDS, childKindOf, pm, STATE_TONE, stateOf, useMapMutation, type MapNode, type MapView } from "./api";
import { matches, type Filters } from "./MapCanvas";
import { openIdeas } from "./nodes";
import type { MapPrefs } from "./prefs";

type Props = { data: MapView; filters: Filters; selectedId: string | null; canEdit: boolean; onSelect: (id: string) => void; onAdd: (n: MapNode) => void; prefs: MapPrefs };

function Row({ node, depth, kids, open, toggle, dim, selected, canEdit, pct, onSelect, onAdd }: {
  node: MapNode; depth: number; kids: number; open: boolean; toggle: () => void; dim: boolean; selected: boolean; canEdit: boolean; pct: number | null;
  onSelect: () => void; onAdd: () => void;
}) {
  const { t } = useTranslation();
  const drag = useDraggable({ id: node.id, disabled: !canEdit || node.kind === "root" });
  const drop = useDroppable({ id: node.id });
  const ideas = openIdeas(node);
  const child = childKindOf(node.kind);
  const leaf = node.kind === "process" || node.kind === "step";
  return (
    <div
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      style={{ paddingLeft: depth * 22 + 8, opacity: drag.isDragging ? 0.4 : undefined }}
      className={cn(
        "group flex items-center gap-2 rounded-lg py-1.5 pr-2 transition-colors",
        selected ? "bg-[#ffce1a]/12" : "hover:bg-white/5",
        drop.isOver && !drag.isDragging && "bg-[#ffce1a]/20 ring-1 ring-[#ffce1a]/60",
        dim && "opacity-30",
      )}
    >
      {canEdit && node.kind !== "root" ? (
        <button type="button" {...drag.listeners} {...drag.attributes} aria-label={t("processMap.tree.drag")} className="cursor-grab touch-none text-white/25 hover:text-white/60 active:cursor-grabbing">
          <GripVertical className="size-4" />
        </button>
      ) : (
        <span className="w-4" />
      )}
      <button type="button" onClick={toggle} disabled={!kids} aria-label={open ? t("processMap.tree.collapse") : t("processMap.tree.expand")} className={cn("flex size-5 items-center justify-center text-white/50", !kids && "invisible")}>
        <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
      </button>
      {leaf ? <span className="size-2.5 shrink-0 rounded-full" style={{ background: STATE_TONE[stateOf(node.automation)] }} /> : <span className="w-2.5" />}
      <button type="button" onClick={onSelect} className="min-w-0 flex-1 whitespace-normal break-words text-left text-sm leading-snug text-white">
        <span className={cn(node.kind === "branch" || node.kind === "root" ? "font-semibold" : "font-medium")}>{node.title}</span>
        <span className="ml-2 hidden text-xs text-white/40 xl:inline">{t(`processMap.kind.${node.kind}`)}</span>
      </button>
      {node.kind === "branch" && <span className="text-xs tabular-nums text-white/50">{pct != null ? `${Math.round(pct)} %` : ""}</span>}
      {ideas > 0 && (
        <span className="flex items-center gap-1 rounded-full bg-[#ffce1a] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#0a0a0b]">
          <Lightbulb className="size-3" />
          {ideas}
        </span>
      )}
      {canEdit && child && (
        <button type="button" onClick={onAdd} title={t(`processMap.newChild.${child}`)} aria-label={t("processMap.addChild")} className="flex size-6 items-center justify-center rounded-md text-white/40 opacity-0 transition-opacity hover:bg-white/10 hover:text-[#ffce1a] focus-visible:opacity-100 group-hover:opacity-100">
          <Plus className="size-4" />
        </button>
      )}
    </div>
  );
}

export function MapTree({ data, filters, selectedId, canEdit, onSelect, onAdd, prefs }: Props) {
  const { t } = useTranslation();
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const move = useMapMutation(pm.patchNode, t);
  const hasFilter = filters.state !== "all" || filters.q.trim() !== "";

  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data.nodes]);
  const kids = useMemo(() => {
    const m = new Map<string, MapNode[]>();
    for (const n of data.nodes) if (n.parentId) m.set(n.parentId, [...(m.get(n.parentId) ?? []), n]);
    for (const l of m.values()) l.sort((a, b) => a.position - b.position);
    return m;
  }, [data.nodes]);
  const root = data.nodes.find((n) => n.kind === "root");

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const dragged = byId.get(String(active.id));
    const target = byId.get(String(over.id));
    if (!dragged || !target) return;
    if (dragged.parentId && dragged.parentId === target.parentId) {
      // same parent: take the target's place, the siblings shift
      const sibs = (kids.get(dragged.parentId) ?? []).filter((s) => s.id !== dragged.id);
      sibs.splice(sibs.findIndex((s) => s.id === target.id) + (dragged.position < target.position ? 1 : 0), 0, dragged);
      sibs.forEach((s, i) => s.position !== i && move.mutate({ id: s.id, position: i }));
      return;
    }
    if (CHILD_KINDS[target.kind].includes(dragged.kind)) move.mutate({ id: dragged.id, parentId: target.id });
    else if (target.parentId && byId.get(target.parentId) && CHILD_KINDS[byId.get(target.parentId)!.kind].includes(dragged.kind) && target.parentId !== dragged.parentId) move.mutate({ id: dragged.id, parentId: target.parentId });
    else toast.error(t("processMap.errors.node_kind_invalid"));
  };

  const render = (n: MapNode, depth: number): React.ReactNode => {
    const all = kids.get(n.id) ?? [];
    const hasSteps = all.some((k) => k.kind === "step");
    // steps are folded under their process (same open set as the map's cards); a search hit inside shows them
    const stepHit = hasSteps && filters.q.trim() !== "" && all.some((k) => k.kind === "step" && matches(k, filters));
    const stepsOpen = prefs.open.has(n.id) || stepHit;
    const list = hasSteps && !stepsOpen ? all.filter((k) => k.kind !== "step") : all;
    const open = hasSteps ? stepsOpen : !closed.has(n.id);
    return (
      <div key={n.id}>
        <Row
          node={n}
          depth={depth}
          kids={all.length}
          open={open}
          toggle={() => (hasSteps ? prefs.toggleOpen(n.id) : setClosed((c) => { const x = new Set(c); if (x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; }))}
          dim={hasFilter && !matches(n, filters)}
          selected={n.id === selectedId}
          canEdit={canEdit}
          pct={data.stats[n.id]?.pct ?? null}
          onSelect={() => onSelect(n.id)}
          onAdd={() => onAdd(n)}
        />
        {(hasSteps ? true : open) && list.map((c) => render(c, depth + 1))}
      </div>
    );
  };

  if (!root) return null;
  return (
    <div className="h-full overflow-y-auto px-4 py-4">
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="mx-auto max-w-3xl">{render(root, 0)}</div>
      </DndContext>
    </div>
  );
}
