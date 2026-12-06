/**
 * Graphify graph of the Obsidian vault: validation and cleaning before it is stored. Only a few fields of each node and
 * edge are kept, anything that looks like a secret is dropped or blanked, and nothing dangling survives.
 */
export const MAX_NODES = 20_000;
export const MAX_EDGES = 60_000;

export type CleanNode = { id: string; label: string; community: number | null; community_name: string; file_type: string; source_file: string; tags?: string[] };
export type CleanEdge = { source: string; target: string; relation: string; confidence: string };
export type CleanHyper = { id: string; label: string; nodes: string[]; relation: string };
export type CleanGraph = { nodes: CleanNode[]; links: CleanEdge[]; hyperedges: CleanHyper[]; graphifyVersion: string | null };

const SECRET_WORDS = /(password|mot\s*de\s*passe|passwd|token|api[\s_-]*key|secret|akab_[a-z0-9])/i;
const LONG_BLOB = /[A-Za-z0-9+/=_-]{32,}/g;

/** A label that is really a secret: removed with its node */
export function looksSecret(s: string): boolean {
  return SECRET_WORDS.test(s);
}
/** Long base64 / hex looking runs are blanked in free text (a long file name made of words is kept) */
export function scrub(s: string): string {
  return s.replace(LONG_BLOB, (m) => (/[0-9]/.test(m) || /^[0-9a-fA-F]+$/.test(m) ? "[…]" : m));
}
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** At most 12 short tags, none that looks like a secret; the key is left out when there is none */
function cleanTags(v: unknown): { tags?: string[] } {
  if (!Array.isArray(v)) return {};
  const tags = v.filter((t): t is string => typeof t === "string").map((t) => t.trim().slice(0, 40)).filter((t) => t && !looksSecret(t)).map(scrub).slice(0, 12);
  return tags.length ? { tags } : {};
}

export class GraphTooBig extends Error {}

export function cleanGraph(raw: any): CleanGraph {
  const rawNodes: any[] = Array.isArray(raw?.nodes) ? raw.nodes : [];
  const rawEdges: any[] = Array.isArray(raw?.links) ? raw.links : Array.isArray(raw?.edges) ? raw.edges : [];
  if (rawNodes.length > MAX_NODES || rawEdges.length > MAX_EDGES) throw new GraphTooBig();
  const nodes: CleanNode[] = [];
  const ids = new Set<string>();
  for (const n of rawNodes) {
    if (!n || (typeof n.id !== "string" && typeof n.id !== "number")) continue;
    const id = String(n.id).slice(0, 200);
    const label = str(n.label, 300) || id;
    const file = str(n.source_file, 400);
    if (ids.has(id) || looksSecret(label) || looksSecret(file)) continue;
    ids.add(id);
    nodes.push({
      id,
      label: scrub(label),
      community: typeof n.community === "number" && Number.isFinite(n.community) ? Math.trunc(n.community) : null,
      community_name: scrub(str(n.community_name, 200)),
      file_type: str(n.file_type, 40),
      source_file: scrub(file),
      ...cleanTags(n.tags),
    });
  }
  const links: CleanEdge[] = [];
  for (const e of rawEdges) {
    const s = e && (typeof e.source === "string" || typeof e.source === "number") ? String(e.source) : "";
    const t = e && (typeof e.target === "string" || typeof e.target === "number") ? String(e.target) : "";
    if (!ids.has(s) || !ids.has(t)) continue;
    links.push({ source: s, target: t, relation: scrub(str(e.relation, 100)), confidence: str(e.confidence, 30) });
  }
  const hyperedges: CleanHyper[] = [];
  const rawHyper: any[] = Array.isArray(raw?.graph?.hyperedges) ? raw.graph.hyperedges : Array.isArray(raw?.hyperedges) ? raw.hyperedges : [];
  for (const h of rawHyper.slice(0, 500)) {
    if (!h || typeof h.id !== "string" || !Array.isArray(h.nodes)) continue;
    const label = str(h.label, 300);
    if (looksSecret(label)) continue;
    hyperedges.push({ id: h.id.slice(0, 200), label: scrub(label), nodes: h.nodes.filter((x: unknown): x is string => typeof x === "string" && ids.has(x)).slice(0, 200), relation: str(h.relation, 100) });
  }
  return { nodes, links, hyperedges, graphifyVersion: str(raw?.graph?.graphify_version, 40) || null };
}

export function cleanReport(text: string): string {
  return text
    .split("\n")
    .map((l) => (looksSecret(l) ? "[ligne retirée]" : scrub(l)))
    .join("\n")
    .slice(0, 400_000);
}
