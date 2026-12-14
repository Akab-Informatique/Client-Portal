import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";

export type Kind = "root" | "branch" | "process" | "step";
export type Automation = "manual" | "partial" | "auto" | null;
export type Priority = "low" | "medium" | "high" | "critical";
export type IdeaStatus = "idea" | "planned" | "doing" | "done" | "dropped";
export type LinkKind = "module" | "sop" | "kb" | "task" | "list" | "workflow" | "url";

export type Idea = {
  id: string;
  nodeId: string;
  title: string;
  description: string;
  priority: Priority;
  status: IdeaStatus;
  statusShown: IdeaStatus;
  gain: string | null;
  ownerUserId: string | null;
  taskId: string | null;
  taskVisible: boolean;
  position: number;
};
export type NodeLink = { id: string; nodeId: string; kind: LinkKind; ref: string; label: string; missing: boolean };
export type MapNode = {
  id: string;
  parentId: string | null;
  kind: Kind;
  title: string;
  description: string;
  ownerRole: string;
  ownerUserId: string | null;
  tools: string;
  trigger: string;
  output: string;
  frequency: string;
  automation: Automation;
  x: number;
  y: number;
  color: string | null;
  position: number;
  ideas: Idea[];
  links: NodeLink[];
};
export type MapEdge = { id: string; sourceId: string; targetId: string; kind: "flow" | "data" | "trigger"; label: string | null };
export type Stat = { pct: number | null; evaluated: number; unevaluated: number };
export type MapView = { nodes: MapNode[]; edges: MapEdge[]; stats: Record<string, Stat> };

export const CHILD_KINDS: Record<Kind, Kind[]> = { root: ["branch"], branch: ["process"], process: ["process", "step"], step: [] };
export const childKindOf = (k: Kind): Kind | null => CHILD_KINDS[k][0] ?? null;

const KEY = ["process-map"];
export const useProcessMap = () => useQuery({ queryKey: KEY, queryFn: () => api.get<MapView>("/process-map"), refetchOnWindowFocus: false });

export function mapError(e: unknown, t: (k: string) => string): string {
  if (e instanceof ApiError) {
    const key = `processMap.errors.${e.code}`;
    const text = t(key);
    if (text !== key) return text;
  }
  return t("processMap.errors.generic");
}

/** A write that refreshes the map and shows a translated toast when the server refuses. */
export function useMapMutation<V, R = unknown>(fn: (v: V) => Promise<R>, t: (k: string) => string, opts?: { refresh?: boolean; onSuccess?: (r: R, v: V) => void }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      if (opts?.refresh !== false) void qc.invalidateQueries({ queryKey: KEY });
      opts?.onSuccess?.(r, v);
    },
    onError: (e) => {
      toast.error(mapError(e, t));
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
}

export type NodePatch = Partial<Pick<MapNode, "title" | "description" | "ownerRole" | "tools" | "trigger" | "output" | "frequency" | "automation" | "parentId" | "position" | "x" | "y">>;
export const pm = {
  createNode: (b: { parentId: string; kind: Kind; title: string }) => api.post<MapNode>("/process-map/nodes", b),
  patchNode: ({ id, ...b }: NodePatch & { id: string }) => api.patch<MapNode>(`/process-map/nodes/${id}`, b),
  deleteNode: ({ id, cascade }: { id: string; cascade: boolean }) => api.del<{ deleted: number }>(`/process-map/nodes/${id}${cascade ? "?cascade=1" : ""}`),
  layout: (nodes: { id: string; x: number; y: number }[], o?: { keepalive?: boolean }) => api.put("/process-map/layout", { nodes }, o),
  createEdge: (b: { sourceId: string; targetId: string; label?: string | null }) => api.post<MapEdge>("/process-map/edges", b),
  patchEdge: ({ id, ...b }: { id: string; label?: string | null; kind?: MapEdge["kind"] }) => api.patch<MapEdge>(`/process-map/edges/${id}`, b),
  deleteEdge: (id: string) => api.del(`/process-map/edges/${id}`),
  createIdea: ({ nodeId, ...b }: { nodeId: string; title: string; priority?: Priority }) => api.post<Idea>(`/process-map/nodes/${nodeId}/ideas`, b),
  patchIdea: ({ id, ...b }: { id: string; title?: string; priority?: Priority; status?: IdeaStatus; gain?: string | null; description?: string }) => api.patch<Idea>(`/process-map/ideas/${id}`, b),
  deleteIdea: (id: string) => api.del(`/process-map/ideas/${id}`),
  ideaTask: (id: string) => api.post<{ idea: Idea; taskId: string }>(`/process-map/ideas/${id}/task`),
  createLink: ({ nodeId, ...b }: { nodeId: string; kind: LinkKind; ref: string }) => api.post<NodeLink>(`/process-map/nodes/${nodeId}/links`, b),
  deleteLink: (id: string) => api.del(`/process-map/links/${id}`),
  targets: (kind: LinkKind, q: string) => api.get<{ ref: string; label: string }[]>(`/process-map/link-targets?kind=${kind}&q=${encodeURIComponent(q)}`),
};

export const STATE_TONE: Record<string, string> = { manual: "#ef4444", partial: "#f59e0b", auto: "#22c55e", none: "#71717a" };
export const stateOf = (a: Automation) => a ?? "none";
export const taskLink = (taskId: string) => `/pipeline?section=tasks&task=${taskId}`;
