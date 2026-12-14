import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Background, useNodesInitialized, useReactFlow, BackgroundVariant, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, type Edge, type OnNodesChange, type OnConnect } from "@xyflow/react";
import { pm, STATE_TONE, stateOf, useMapMutation, type MapNode, type MapView } from "./api";
import { autoLayout } from "./autoLayout";
import { NODE_TYPES, openIdeas, type PmFlowNode } from "./nodes";
import type { MapPrefs } from "./prefs";

const DARK = {
  "--xy-controls-button-background-color": "#18181b",
  "--xy-controls-button-background-color-hover": "#27272a",
  "--xy-controls-button-color": "#e4e4e7",
  "--xy-controls-button-border-color": "rgba(255,255,255,0.1)",
  "--xy-edge-label-color": "#f4f4f1",
} as React.CSSProperties;

export type Filters = { state: string; q: string };

/** Does a node pass the filters? (a non-matching one is only dimmed) */
export function matches(n: MapNode, f: Filters): boolean {
  const q = f.q.trim().toLowerCase();
  if (q && !`${n.title} ${n.description} ${n.ownerRole} ${n.tools}`.toLowerCase().includes(q)) return false;
  if (f.state === "all") return true;
  if (f.state === "ideas") return openIdeas(n) > 0;
  if (n.kind !== "process" && n.kind !== "step") return false;
  return stateOf(n.automation) === f.state;
}

type Props = {
  data: MapView;
  filters: Filters;
  selectedId: string | null;
  canEdit: boolean;
  onSelect: (id: string | null) => void;
  onAdd: (n: MapNode) => void;
  onDelete: (n: MapNode) => void;
  prefs: MapPrefs;
};

function Canvas({ data, filters, selectedId, canEdit, onSelect, onAdd, onDelete, prefs }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [nodes, setNodes] = useState<PmFlowNode[]>([]);
  const pending = useRef(new Map<string, { id: string; x: number; y: number }>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const layout = useMapMutation(pm.layout, t, { refresh: false });
  const connect = useMapMutation(pm.createEdge, t);
  const deleteEdge = useMapMutation(pm.deleteEdge, t);
  const { fitView, setCenter, getViewport, setViewport } = useReactFlow();
  const initialized = useNodesInitialized();
  const fitted = useRef(false);
  const wrap = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= 1100));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const hasFilter = filters.state !== "all" || filters.q.trim() !== "";
  const auto = prefs.layout === "auto";

  // steps of each process (folded inside its card), and the processes whose steps must show because a step matches the search
  const stepsOf = useMemo(() => {
    const m = new Map<string, MapNode[]>();
    for (const n of data.nodes) if (n.kind === "step" && n.parentId) m.set(n.parentId, [...(m.get(n.parentId) ?? []), n]);
    for (const l of m.values()) l.sort((a, b) => a.position - b.position);
    return m;
  }, [data.nodes]);
  const effOpen = useMemo(() => {
    const o = new Set(prefs.open);
    if (filters.q.trim()) for (const [pid, l] of stepsOf) if (l.some((s) => matches(s, filters))) o.add(pid);
    return o;
  }, [prefs.open, stepsOf, filters]);
  const placed = useMemo(() => (auto ? autoLayout(data.nodes, effOpen) : null), [auto, data.nodes, effOpen]);
  const processCount = useMemo(() => {
    const m = new Map<string, number>();
    const parent = new Map(data.nodes.map((n) => [n.id, n]));
    for (const n of data.nodes) {
      if (n.kind !== "process") continue;
      let c: MapNode | undefined = n;
      while (c && c.kind !== "branch") c = c.parentId ? parent.get(c.parentId) : undefined;
      if (c) m.set(c.id, (m.get(c.id) ?? 0) + 1);
    }
    return m;
  }, [data.nodes]);
  // an arrow end that is a folded step is attached to its process card
  const shownId = useMemo(() => {
    const m = new Map(data.nodes.map((n) => [n.id, n.kind === "step" && n.parentId ? n.parentId : n.id]));
    return (id: string) => m.get(id) ?? id;
  }, [data.nodes]);

  // first load: manual = everything (never smaller than 0.8, centred on the root); automatic = the first row of frames, centred
  useEffect(() => {
    if (!initialized || fitted.current) return;
    fitted.current = true;
    const root = data.nodes.find((n) => n.kind === "root");
    if (placed) {
      const frames = [...placed.entries()].filter(([id]) => data.nodes.find((n) => n.id === id)?.kind === "branch").map(([, p]) => p);
      const top = Math.min(...frames.map((f) => f.y));
      const first = frames.filter((f) => f.y === top);
      const left = Math.min(...first.map((f) => f.x));
      const right = Math.max(...first.map((f) => f.x + f.w));
      const w = wrap.current?.clientWidth ?? 1200;
      const zoom = Math.min(1, Math.max(0.6, w / (right - left + 80)));
      const span = (right - left) * zoom;
      // wider than the view: start at the first frame (left edge) instead of cutting it
      void setViewport({ x: span + 80 > w ? 40 - left * zoom : w / 2 - ((left + right) / 2) * zoom, y: 20 - (root ? (placed.get(root.id)?.y ?? 0) : top) * zoom, zoom }, { duration: 0 });
      return;
    }
    void fitView({ padding: 0.15, maxZoom: 1, duration: 0 }).then(() => {
      if (getViewport().zoom >= 0.8) return;
      if (root) void setCenter(root.x + 128, root.y + 200, { zoom: 0.8, duration: 0 });
    });
  }, [initialized, fitView, setCenter, setViewport, getViewport, data.nodes, placed]);

  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((p) => [p.id, p]));
      return data.nodes
        .filter((n) => n.kind !== "step")
        .map((n) => {
          const p = placed?.get(n.id);
          const frame = auto && n.kind === "branch";
          const steps = n.kind === "process" ? (stepsOf.get(n.id) ?? []) : undefined;
          const dim = frame ? false : hasFilter && !matches(n, filters) && !(steps ?? []).some((s) => matches(s, filters));
          return {
            id: n.id,
            type: frame ? ("frame" as const) : ("pm" as const),
            className: frame ? "pm-frame-node" : undefined,
            zIndex: frame ? 0 : 2,
            position: p ? { x: p.x, y: p.y } : old.get(n.id)?.dragging ? old.get(n.id)!.position : { x: n.x, y: n.y },
            selected: n.id === selectedId,
            deletable: n.kind !== "root",
            draggable: canEdit && !auto,
            selectable: true,
            connectable: canEdit && !frame,
            data: {
              node: n,
              stat: data.stats[n.id],
              dim,
              canEdit,
              onAdd,
              steps,
              open: effOpen.has(n.id),
              onToggle: prefs.toggleOpen,
              onSelectStep: onSelect,
              selectedId,
              stepDim: hasFilter ? (s: MapNode) => !matches(s, filters) : undefined,
              size: p && (n.kind === "process" || n.kind === "root" || frame) ? { w: p.w, h: p.h } : undefined,
              auto,
              depth: p?.depth,
              processCount: processCount.get(n.id),
            },
          };
        });
    });
  }, [data, filters, hasFilter, selectedId, canEdit, onAdd, auto, placed, stepsOf, effOpen, prefs.toggleOpen, onSelect, processCount]);

  // arrows worth showing: none, those of the selection (the node, its steps, or the process a selected step belongs to), or all
  const related = useMemo(() => {
    const r = new Set<string>();
    if (!selectedId) return r;
    r.add(selectedId);
    const sel = data.nodes.find((n) => n.id === selectedId);
    if (sel?.kind === "step" && sel.parentId) r.add(sel.parentId);
    for (const s of stepsOf.get(selectedId) ?? []) r.add(s.id);
    return r;
  }, [selectedId, data.nodes, stepsOf]);

  const edges = useMemo<Edge[]>(() => {
    // the hierarchy is drawn by the frames in automatic mode; in manual mode by lines (steps are folded in their card)
    const tree: Edge[] = auto
      ? []
      : data.nodes
          .filter((n) => n.parentId && n.kind !== "step")
          .map((n) => ({
            id: `p:${n.id}`,
            source: n.parentId!,
            target: n.id,
            sourceHandle: "t-out",
            targetHandle: "t-in",
            type: "smoothstep",
            selectable: false,
            deletable: false,
            focusable: false,
            style: { stroke: "rgba(255,255,255,0.16)", strokeWidth: 1.5 },
          }));
    const flows: Edge[] = prefs.flows === "none" ? [] : data.edges
      .filter((e) => prefs.flows === "all" || related.has(e.sourceId) || related.has(e.targetId))
      .filter((e) => shownId(e.sourceId) !== shownId(e.targetId))
      .map((e) => ({
        id: e.id,
        source: shownId(e.sourceId),
        target: shownId(e.targetId),
        sourceHandle: "flow-out",
        targetHandle: "flow-in",
        type: "default",
        zIndex: 1,
        label: e.label ?? undefined,
        deletable: canEdit,
        animated: false,
        markerEnd: { type: MarkerType.ArrowClosed, color: "#ffce1a", width: 16, height: 16 },
        style: { stroke: "#ffce1a", strokeWidth: 2 },
        labelStyle: { fill: "#f4f4f1", fontSize: 11, fontWeight: 500 },
        labelBgStyle: { fill: "#0a0a0b", fillOpacity: 0.9 },
        labelBgPadding: [6, 3],
        labelBgBorderRadius: 6,
      }));
    return [...tree, ...flows];
  }, [data.nodes, data.edges, canEdit, auto, prefs.flows, related, shownId]);

  const flush = useCallback(() => {
    const items = [...pending.current.values()];
    pending.current.clear();
    if (items.length) layout.mutate(items);
  }, [layout]);
  // a drag followed by a view switch, navigation or tab close must still be saved
  useEffect(() => {
    const save = () => {
      clearTimeout(timer.current);
      const items = [...pending.current.values()];
      pending.current.clear();
      if (items.length) void pm.layout(items, { keepalive: true }).catch(() => undefined);
    };
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, []);

  const onNodesChange = useCallback<OnNodesChange<PmFlowNode>>((changes) => setNodes((ns) => changes.applyTo(ns)), []);

  const onDragStop = useCallback(
    (_: unknown, __: PmFlowNode, dragged: PmFlowNode[]) => {
      if (!canEdit) return;
      const moved = new Map(dragged.map((d) => [d.id, { x: Math.round(d.position.x), y: Math.round(d.position.y) }]));
      qc.setQueryData<MapView>(["process-map"], (m) => (m ? { ...m, nodes: m.nodes.map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)) } : m));
      for (const [id, p] of moved) pending.current.set(id, { id, ...p });
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 400);
    },
    [canEdit, qc, flush],
  );

  const onConnect: OnConnect = useCallback((c) => c.source && c.target && connect.mutate({ sourceId: c.source, targetId: c.target }), [connect]);

  return (
    <div ref={wrap} className="h-full w-full">
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      style={DARK}
      onNodesChange={onNodesChange}
      onNodeDragStop={onDragStop}
      onConnect={onConnect}
      isValidConnection={(c) => c.source !== c.target}
      onNodeClick={(_, n) => onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
      onBeforeDelete={async ({ nodes: ns, edges: es }) => {
        if (!canEdit) return false;
        const target = ns.find((n) => n.deletable !== false);
        if (target) onDelete((target as PmFlowNode).data.node);
        else for (const e of es) if (!e.id.startsWith("p:")) deleteEdge.mutate(e.id);
        return false;
      }}
      minZoom={0.15}
      maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
      className="!bg-transparent"
    >
      <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} color="rgba(255,255,255,0.07)" />
      <Controls showInteractive={false} position="bottom-left" aria-label={t("processMap.canvas.fit")} />
      {wide && (
      <MiniMap
        style={{ width: 160, height: 110 }}
        pannable
        zoomable
        position="bottom-right"
        maskColor="rgba(10,10,11,0.75)"
        className="!rounded-xl !border !border-white/10 !bg-[#101012]"
        nodeColor={(n) => {
          const node = (n as PmFlowNode).data?.node;
          return node && node.kind === "process" ? STATE_TONE[stateOf(node.automation)] : "#52525b";
        }}
      />
      )}
    </ReactFlow>
    </div>
  );
}

export function MapCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas key={props.prefs.layout} {...props} />
    </ReactFlowProvider>
  );
}
