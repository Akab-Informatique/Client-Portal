import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { ChevronRight, Lightbulb, Plus } from "lucide-react";
import { Wordmark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";
import { childKindOf, STATE_TONE, stateOf, type MapNode, type Stat } from "./api";

export type PmNodeData = {
  node: MapNode;
  stat?: Stat;
  dim: boolean;
  canEdit: boolean;
  onAdd: (n: MapNode) => void;
  /** steps folded in a process card */
  steps?: MapNode[];
  open?: boolean;
  onToggle?: (id: string) => void;
  onSelectStep?: (id: string) => void;
  selectedId?: string | null;
  stepDim?: (s: MapNode) => boolean;
  /** automatic layout: exact size of the card, and its depth as a sub-process */
  size?: { w: number; h: number };
  auto?: boolean;
  depth?: number;
  processCount?: number;
  [k: string]: unknown;
};
export type PmFlowNode = Node<PmNodeData, "pm" | "frame">;

export const openIdeas = (n: MapNode) => n.ideas.filter((i) => i.statusShown !== "done" && i.statusShown !== "dropped").length;

function StateDot({ state, className }: { state: string; className?: string }) {
  return <span className={cn("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: STATE_TONE[state] }} />;
}

/** Percentage ring around a department's automation share (grey track, gold arc). */
function PctRing({ pct }: { pct: number | null }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 38 38" className="size-10 shrink-0 -rotate-90" aria-hidden>
      <circle cx="19" cy="19" r={r} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="4" />
      {pct != null && <circle cx="19" cy="19" r={r} fill="none" stroke="#ffce1a" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(c * pct) / 100} ${c}`} />}
    </svg>
  );
}

/** Branch drawn as a background frame (automatic layout): only its header takes clicks, the cards sit on top. */
function FrameNodeView({ data, selected }: NodeProps<PmFlowNode>) {
  const { t } = useTranslation();
  const { node, stat, size, processCount = 0, canEdit, onAdd } = data;
  const pct = stat?.pct ?? null;
  return (
    <div style={{ width: size?.w, height: size?.h, pointerEvents: "none" }} className={cn("group relative rounded-3xl border bg-white/[0.025]", selected ? "border-[#ffce1a]" : "border-white/12")}>
      <Handle id="t-in" type="target" position={Position.Top} className="!size-1 !border-0 !bg-transparent" isConnectable={false} />
      <Handle id="t-out" type="source" position={Position.Bottom} className="!size-1 !border-0 !bg-transparent" isConnectable={false} />
      <Handle id="flow-in" type="target" position={Position.Left} className="!size-1 !border-0 !bg-transparent" isConnectable={false} />
      <Handle id="flow-out" type="source" position={Position.Right} className="!size-1 !border-0 !bg-transparent" isConnectable={false} />
      <div style={{ pointerEvents: "auto" }} className="flex cursor-pointer items-center gap-3 px-4 pt-3">
        <PctRing pct={pct} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-[Bricolage_Grotesque,sans-serif] text-base font-semibold leading-tight text-white">{node.title}</p>
          <p className="mt-0.5 text-xs text-white/55">
            {pct != null ? t("processMap.stats.pct", { pct: Math.round(pct) }) : t("processMap.stats.unknown")} · {t("processMap.stats.processes", { count: processCount })}
          </p>
        </div>
        {canEdit && (
          <button type="button" title={t("processMap.newChild.process")} aria-label={t("processMap.addChild")} onClick={(e) => { e.stopPropagation(); onAdd(node); }} className="nodrag flex size-6 items-center justify-center rounded-full border border-white/20 text-white/60 hover:border-[#ffce1a] hover:text-[#ffce1a]">
            <Plus className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

function PmNodeView({ data, selected }: NodeProps<PmFlowNode>) {
  const { t } = useTranslation();
  const { node, stat, dim, canEdit, onAdd, steps = [], open = false, onToggle, onSelectStep, selectedId, stepDim, size, depth = 0, auto = false } = data;
  const ideas = openIdeas(node);
  const child = childKindOf(node.kind);
  const leaf = node.kind === "process" || node.kind === "step";
  const state = stateOf(node.automation);

  return (
    <div
      style={size ? { width: size.w, height: size.h } : undefined}
      className={cn(
        size && "overflow-visible",
        "group relative rounded-2xl border bg-[#101012] text-left shadow-[0_8px_30px_-12px_rgba(0,0,0,0.8)] transition-[opacity,box-shadow,border-color] duration-200",
        node.kind === "root" && "w-64 border-[#ffce1a]/50 px-5 py-4",
        node.kind === "branch" && "w-60 border-white/15 px-4 py-3.5",
        node.kind === "process" && cn("border-white/12 px-3.5 py-3", !size && "w-52", depth > 0 && "border-l-2 border-l-[#ffce1a]/30"),
        node.kind === "step" && "w-44 rounded-xl border-dashed border-white/12 px-3 py-2.5",
        selected && "border-[#ffce1a] shadow-[0_0_0_1px_#ffce1a,0_12px_40px_-12px_rgba(255,206,26,0.35)]",
        dim && "opacity-25",
      )}
    >
      <Handle id="t-in" type="target" position={Position.Top} className={cn("!size-2 !border-0 !bg-white/25", auto ? "!pointer-events-none !opacity-0" : "!opacity-0 transition-opacity group-hover:!opacity-100")} />
      <Handle id="t-out" type="source" position={Position.Bottom} className={cn("!size-2 !border-0 !bg-white/25", auto ? "!pointer-events-none !opacity-0" : "!opacity-0 transition-opacity group-hover:!opacity-100")} isConnectable={false} />
      <Handle id="flow-in" type="target" position={Position.Left} className={cn("!size-3 !border-2 !border-[#101012] !bg-[#ffce1a]/70", auto ? "!pointer-events-none !opacity-0" : "!opacity-0 transition-opacity group-hover:!opacity-100")} />
      <Handle id="flow-out" type="source" position={Position.Right} className={cn("!size-3 !border-2 !border-[#101012] !bg-[#ffce1a]", auto ? "!pointer-events-none !opacity-0" : "!opacity-0 transition-opacity group-hover:!opacity-100")} />

      {node.kind === "root" ? (
        <div className="flex items-center gap-3">
          <Wordmark className={size ? "h-9 w-auto" : "h-6 w-auto"} />
          <span className="text-xs text-white/55">{t("processMap.kind.root")}</span>
        </div>
      ) : node.kind === "branch" ? (
        <div className="flex items-center gap-3">
          <PctRing pct={stat?.pct ?? null} />
          <div className="min-w-0">
            <p className="truncate font-[Bricolage_Grotesque,sans-serif] text-base font-semibold leading-tight text-white">{node.title}</p>
            <p className="mt-0.5 text-xs text-white/55">{stat?.pct != null ? t("processMap.stats.pct", { pct: Math.round(stat.pct) }) : t("processMap.stats.unknown")}</p>
          </div>
        </div>
      ) : (
        <div>
          <div className="flex items-start gap-2">
            {leaf && <StateDot state={state} className="mt-[5px]" />}
            <p className={cn("min-w-0 break-words font-medium text-white", size ? "line-clamp-2 leading-[18px]" : "leading-snug", node.kind === "step" ? "text-[13px]" : "text-sm")}>
              {depth > 0 && <span className="mr-1 text-[#ffce1a]/70">↳</span>}
              {node.title}
            </p>
          </div>
          {node.kind === "process" && node.ownerRole && <p className="mt-1 h-4 truncate pl-[18px] text-[11px] leading-4 text-white/45">{node.ownerRole}</p>}
          {node.kind === "process" && steps.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={open}
                onClick={(e) => { e.stopPropagation(); onToggle?.(node.id); }}
                className="nodrag mt-1.5 flex h-6 w-full items-center gap-1 rounded-md px-1 text-left text-[11px] text-white/55 hover:bg-white/5 hover:text-white"
              >
                <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
                {t("processMap.steps.count", { count: steps.length })}
              </button>
              {open && (
                <ol className="mt-1 space-y-0">
                  {steps.map((s, i) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onSelectStep?.(s.id); }}
                        className={cn("nodrag flex h-6 w-full items-center gap-1.5 rounded-md px-1 text-left text-[12px] text-white/80 hover:bg-white/8", selectedId === s.id && "bg-[#ffce1a]/15 text-[#ffe24a]", stepDim?.(s) && "opacity-30")}
                      >
                        <span className="w-4 shrink-0 text-right tabular-nums text-white/35">{i + 1}.</span>
                        <StateDot state={stateOf(s.automation)} className="!size-2" />
                        <span className="min-w-0 truncate">{s.title}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}

      {ideas > 0 && (
        <span className="absolute -right-2 -top-2 flex items-center gap-1 rounded-full bg-[#ffce1a] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#0a0a0b]" title={t("processMap.stats.ideas", { count: ideas })}>
          <Lightbulb className="size-3" />
          {ideas}
        </span>
      )}

      {canEdit && child && (
        <button
          type="button"
          title={t(`processMap.newChild.${child}`)}
          aria-label={t("processMap.addChild")}
          onClick={(e) => {
            e.stopPropagation();
            onAdd(node);
          }}
          className="nodrag absolute -bottom-3 left-1/2 flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-white/20 bg-[#1a1a1d] text-white/70 opacity-0 transition-all hover:border-[#ffce1a] hover:text-[#ffce1a] focus-visible:opacity-100 group-hover:opacity-100"
        >
          <Plus className="size-3.5" />
        </button>
      )}
    </div>
  );
}
export const PmNodeMemo = memo(PmNodeView);
export const FrameNodeMemo = memo(FrameNodeView);
export const NODE_TYPES = { pm: PmNodeMemo, frame: FrameNodeMemo };
