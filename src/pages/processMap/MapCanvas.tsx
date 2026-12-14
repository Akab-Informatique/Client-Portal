import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Background, useNodesInitialized, useReactFlow, BackgroundVariant, Controls, MarkerType, MiniMap, ReactFlow, ReactFlowProvider, type Edge, type OnNodesChange, type OnConnect } from "@xyflow/react";
import { pm, STATE_TONE, stateOf, useMapMutation, type MapNode, type MapView } from "./api";
import { NODE_TYPES, openIdeas, type PmFlowNode } from "./nodes";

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
};

function Canvas({ data, filters, selectedId, canEdit, onSelect, onAdd, onDelete }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [nodes, setNodes] = useState<PmFlowNode[]>([]);
  const pending = useRef(new Map<string, { id: string; x: number; y: number }>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const layout = useMapMutation(pm.layout, t, { refresh: false });
  const connect = useMapMutation(pm.createEdge, t);
  const deleteEdge = useMapMutation(pm.deleteEdge, t);
  const { fitView, setCenter, getViewport } = useReactFlow();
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
  // first load: fit everything, but never smaller than 0.8 (then centre on the root so titles stay readable)
  useEffect(() => {
    if (!initialized || fitted.current) return;
    fitted.current = true;
    void fitView({ padding: 0.15, maxZoom: 1, duration: 0 }).then(() => {
      if (getViewport().zoom >= 0.8) return;
      const root = data.nodes.find((n) => n.kind === "root");
      if (root) void setCenter(root.x + 128, root.y + 200, { zoom: 0.8, duration: 0 });
    });
  }, [initialized, fitView, setCenter, getViewport, data.nodes]);
  const hasFilter = filters.state !== "all" || filters.q.trim() !== "";

  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((p) => [p.id, p]));
      return data.nodes.map((n) => ({
        id: n.id,
        type: "pm" as const,
        position: old.get(n.id)?.dragging ? old.get(n.id)!.position : { x: n.x, y: n.y },
        selected: n.id === selectedId,
        deletable: n.kind !== "root",
        draggable: canEdit,
        connectable: canEdit,
        data: { node: n, stat: data.stats[n.id], dim: hasFilter && !matches(n, filters), canEdit, onAdd },
      }));
    });
  }, [data, filters, hasFilter, selectedId, canEdit, onAdd]);

  const edges = useMemo<Edge[]>(() => {
    const tree: Edge[] = data.nodes
      .filter((n) => n.parentId)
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
    const flows: Edge[] = data.edges.map((e) => ({
      id: e.id,
      source: e.sourceId,
      target: e.targetId,
      sourceHandle: "flow-out",
      targetHandle: "flow-in",
      type: "default",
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
  }, [data.nodes, data.edges, canEdit]);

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
          return node && (node.kind === "process" || node.kind === "step") ? STATE_TONE[stateOf(node.automation)] : "#52525b";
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
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
