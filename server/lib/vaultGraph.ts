/**
 * The knowledge graph of an Obsidian vault, built without any AI from the notes' own links: one node per note,
 * an edge per [[wikilink]] or markdown link to another note, one node per #tag. Communities are found by label
 * propagation (deterministic) and named after the folder most of their notes live in.
 * Pure functions: the note text is read, never kept.
 */
import type { CleanGraph } from "./graphify.ts";

export type VaultNote = { path: string; text: string };
export type RawNode = { id: string; label: string; community: number | null; community_name: string; file_type: string; source_file: string };
export type RawEdge = { source: string; target: string; relation: string; confidence: string };
export type RawGraph = { nodes: RawNode[]; links: RawEdge[] };

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const stem = (p: string) => base(p).replace(/\.md$/i, "");
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const low = (s: string) => s.toLowerCase();

/** Code blocks and inline code never hold links or tags */
function stripCode(t: string): string {
  return t.replace(/```[\s\S]*?```/g, " ").replace(/~~~[\s\S]*?~~~/g, " ").replace(/`[^`\n]*`/g, " ");
}

function normalise(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

export function buildVaultGraph(notes: VaultNote[]): RawGraph {
  const sorted = [...notes].sort((a, b) => (a.path < b.path ? -1 : 1));
  const byPath = new Map<string, string>(); // lower-cased path (with .md) -> path
  const byStem = new Map<string, string[]>(); // lower-cased file name -> paths
  for (const n of sorted) {
    byPath.set(low(n.path), n.path);
    const k = low(stem(n.path));
    byStem.set(k, [...(byStem.get(k) ?? []), n.path]);
  }
  const resolve = (target: string, from: string): string | null => {
    let t = target.trim();
    if (!t) return null;
    t = t.replace(/\.md$/i, "");
    if (t.includes("/")) {
      const hit = byPath.get(low(`${normalise(t)}.md`)) ?? byPath.get(low(`${normalise(`${dirOf(from)}/${t}`)}.md`));
      if (hit) return hit;
      t = t.slice(t.lastIndexOf("/") + 1);
    }
    const cands = byStem.get(low(t));
    if (!cands?.length) return null;
    if (cands.length === 1) return cands[0];
    const dir = dirOf(from);
    return [...cands].sort((a, b) => Number(dirOf(b) === dir) - Number(dirOf(a) === dir) || a.length - b.length || (a < b ? -1 : 1))[0];
  };

  const nodes = new Map<string, RawNode>();
  for (const n of sorted) nodes.set(n.path, { id: n.path, label: stem(n.path), community: null, community_name: "", file_type: "document", source_file: n.path });
  const seen = new Set<string>();
  const links: RawEdge[] = [];
  const add = (s: string, t: string, relation: string) => {
    if (s === t) return;
    const k = `${s}|${t}|${relation}`;
    if (seen.has(k)) return;
    seen.add(k);
    links.push({ source: s, target: t, relation, confidence: "EXTRACTED" });
  };

  for (const n of sorted) {
    const body = stripCode(n.text.replace(/^---\r?\n[\s\S]*?\r?\n---/, " "));
    for (const m of body.matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
      let target = m[1].split("|")[0];
      target = target.split("#")[0].split("^")[0];
      const to = resolve(target, n.path);
      if (to) add(n.path, to, "references");
    }
    for (const m of body.matchAll(/\[[^\]\n]*\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g)) {
      let href = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) continue;
      href = href.split("#")[0];
      try {
        href = decodeURIComponent(href);
      } catch {
        /* keep as is */
      }
      if (!/\.md$/i.test(href)) continue;
      const to = resolve(href, n.path);
      if (to) add(n.path, to, "references");
    }
    for (const m of body.matchAll(/(?:^|[\s(])#([\p{L}\p{N}_/-]+)/gu)) {
      const tag = low(m[1]).replace(/\/+$/, "");
      if (!tag || !/\D/.test(tag)) continue;
      const id = `tag:${tag}`;
      if (!nodes.has(id)) nodes.set(id, { id, label: `#${tag}`, community: null, community_name: "", file_type: "tag", source_file: "" });
      add(n.path, id, "tagged");
    }
  }

  // label propagation, deterministic: nodes in id order, ties go to the smallest label
  const ids = [...nodes.keys()].sort();
  const index = new Map(ids.map((id, i) => [id, i]));
  const adj: number[][] = ids.map(() => []);
  for (const l of links) {
    const a = index.get(l.source)!;
    const b = index.get(l.target)!;
    adj[a].push(b);
    adj[b].push(a);
  }
  const label = ids.map((_, i) => i);
  for (let round = 0; round < 30; round++) {
    let changed = false;
    for (let i = 0; i < ids.length; i++) {
      if (!adj[i].length) continue;
      const count = new Map<number, number>();
      for (const j of adj[i]) count.set(label[j], (count.get(label[j]) ?? 0) + 1);
      let best = label[i];
      let bestN = -1;
      for (const [lb, c] of [...count.entries()].sort((a, b) => a[0] - b[0])) {
        if (c > bestN) {
          best = lb;
          bestN = c;
        }
      }
      if (best !== label[i]) {
        label[i] = best;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const groups = new Map<number, number[]>();
  const orphans: number[] = [];
  ids.forEach((_, i) => {
    if (adj[i].length) groups.set(label[i], [...(groups.get(label[i]) ?? []), i]);
    else orphans.push(i);
  });
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length || a[0] - b[0]);
  if (orphans.length) ordered.push(orphans);
  ordered.forEach((members, c) => {
    const isOrphans = members === orphans;
    const folders = new Map<string, number>();
    let top = members[0];
    for (const i of members) {
      const nd = nodes.get(ids[i])!;
      if (adj[i].length > adj[top].length) top = i;
      if (nd.file_type === "document") {
        const f = dirOf(nd.source_file).split("/")[0];
        if (f) folders.set(f, (folders.get(f) ?? 0) + 1);
      }
    }
    const folder = [...folders.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];
    const name = isOrphans && !folder ? "Notes isolées" : (folder ?? nodes.get(ids[top])!.label);
    for (const i of members) {
      const nd = nodes.get(ids[i])!;
      nd.community = c;
      nd.community_name = name;
    }
  });
  return { nodes: [...nodes.values()], links };
}

/** A short French report from the cleaned graph (so a node dropped as a secret is not named here) */
export function buildVaultReport(g: CleanGraph, when = new Date()): string {
  const deg = new Map<string, number>();
  for (const l of g.links) {
    deg.set(l.source, (deg.get(l.source) ?? 0) + 1);
    deg.set(l.target, (deg.get(l.target) ?? 0) + 1);
  }
  const notes = g.nodes.filter((n) => n.file_type === "document");
  const tags = g.nodes.filter((n) => n.file_type === "tag");
  const top = [...notes].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || (a.label < b.label ? -1 : 1)).slice(0, 15);
  const comm = new Map<number, { name: string; n: number }>();
  for (const n of g.nodes) if (n.community !== null) comm.set(n.community, { name: n.community_name, n: (comm.get(n.community)?.n ?? 0) + 1 });
  const orphans = notes.filter((n) => !deg.get(n.id)).length;
  return [
    "# Rapport du graphe du coffre",
    "",
    `Reconstruit depuis le coffre (LiveSync) le ${when.toISOString().slice(0, 10)}.`,
    "",
    `- Notes : ${notes.length}`,
    `- Étiquettes : ${tags.length}`,
    `- Liens : ${g.links.length}`,
    `- Communautés : ${comm.size}`,
    `- Notes isolées (sans aucun lien) : ${orphans}`,
    "",
    "## Notes les plus liées",
    ...top.map((n) => `- ${n.label} (${deg.get(n.id) ?? 0} liens)`),
    "",
    "## Communautés",
    ...[...comm.values()].sort((a, b) => b.n - a.n).slice(0, 25).map((c) => `- ${c.name} : ${c.n} nœuds`),
    "",
  ].join("\n");
}
