/**
 * The knowledge graph of an Obsidian vault, built without any AI from the notes' own content: one node per note,
 * a named edge per [[wikilink]] or markdown link (relation = the heading it sits under, or the frontmatter field).
 * Communities are the note types (frontmatter `type`, else the top folder). Tags stay on the node, no tag nodes.
 * Pure functions: the note text is read, never kept.
 */
import type { CleanGraph } from "./graphify.ts";

export type VaultNote = { path: string; text: string };
export type RawNode = { id: string; label: string; community: number | null; community_name: string; file_type: string; source_file: string; tags: string[] };
export type RawEdge = { source: string; target: string; relation: string; confidence: string };
export type RawGraph = { nodes: RawNode[]; links: RawEdge[] };

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const stem = (p: string) => base(p).replace(/\.md$/i, "");
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const low = (s: string) => s.toLowerCase();
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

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

/** canonical singular type key -> French plural name (one name per key, so two groups never share a name) */
const NAMES: Record<string, string> = {
  client: "Clients", projet: "Projets", "procédure": "Procédures", ressource: "Ressources", outil: "Outils", "réunion": "Réunions",
  journal: "Journal", "décision": "Décisions", contact: "Contacts", index: "Index", finance: "Finance", "légal": "Légal",
  marketing: "Marketing", supervision: "Supervision", inbox: "Inbox", archive: "Archives", note: "Notes",
};
/** folded word (frontmatter type or folder name, singular or plural) -> canonical key */
const ALIASES: Record<string, string> = {
  client: "client", clients: "client", projet: "projet", projets: "projet", project: "projet", projects: "projet",
  procedure: "procédure", procedures: "procédure", sop: "procédure", ressource: "ressource", ressources: "ressource",
  outil: "outil", outils: "outil", tool: "outil", tools: "outil", reunion: "réunion", reunions: "réunion", meeting: "réunion", meetings: "réunion",
  journal: "journal", journaux: "journal", daily: "journal", decision: "décision", decisions: "décision",
  contact: "contact", contacts: "contact", index: "index", finance: "finance", finances: "finance",
  legal: "légal", legale: "légal", marketing: "marketing", supervision: "supervision",
  inbox: "inbox", archive: "archive", archives: "archive", note: "note", notes: "note",
};
const keyOf = (word: string): string => {
  const f = fold(word).replace(/^[\d\s._-]+/, "").trim();
  return ALIASES[f] ?? f;
};
const typeEntry = (key: string): [string, string] => [key, NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1)];

function typeOf(raw: string, path: string): [string, string] {
  if (["readme", "index", "_index"].includes(fold(stem(path)))) return typeEntry("index");
  if (fold(raw)) return typeEntry(keyOf(raw));
  const folder = dirOf(path).split("/")[0].trim();
  if (!folder) return typeEntry("note");
  return typeEntry(keyOf(folder.replace(/^_/, "")) || "note");
}

/** Heading (or frontmatter field) text -> French relation */
function relationOf(h: string): string {
  const f = fold(h);
  if (/^(parent|entreprise mere|societe mere|maison mere)/.test(f)) return "filiale de";
  if (/^projets?/.test(f)) return "projet";
  if (/^contacts?/.test(f)) return "contact";
  if (/^clients?/.test(f)) return "client";
  if (/^(outils?|voir aussi|ressources?)/.test(f)) return "voir aussi";
  if (/^procedures?/.test(f)) return "procédure";
  if (/^(historique|journal)/.test(f)) return "historique";
  return "référence";
}

type Front = { fields: Map<string, string[]>; body: string };
/** A small YAML subset: `k: v`, `k: [a, b]`, and `k:` followed by `- item` lines */
function parseFront(text: string): Front {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  const fields = new Map<string, string[]>();
  if (!m) return { fields, body: text };
  const clean = (v: string) => v.trim().replace(/^["']|["']$/g, "");
  let key = "";
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-zÀ-ÿ_][\wÀ-ÿ -]*):\s*(.*)$/);
    const item = line.match(/^\s*-\s+(.*)$/);
    if (kv) {
      key = fold(kv[1]);
      const v = kv[2].trim();
      const list = fields.get(key) ?? [];
      if (v.startsWith("[") && v.endsWith("]") && !v.startsWith("[[")) list.push(...v.slice(1, -1).split(",").map(clean).filter(Boolean));
      else if (v) list.push(clean(v));
      fields.set(key, list);
    } else if (item && key) fields.get(key)!.push(clean(item[1]));
  }
  return { fields, body: text.slice(m[0].length) };
}

const SKIPPED_FOLDERS = ["_templates", "90-archives"];
export function buildVaultGraph(allNotes: VaultNote[]): RawGraph {
  // template notes and the archive are never nodes
  const notes = allNotes.filter((n) => !SKIPPED_FOLDERS.includes(low(n.path.split("/")[0])));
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
  const fronts = new Map<string, Front>();
  for (const n of sorted) {
    const fm = parseFront(n.text);
    fronts.set(n.path, fm);
    const body = stripCode(fm.body);
    const h1 = body.match(/^#[ \t]+(.+?)[ \t#]*$/m)?.[1]?.trim();
    const title = fm.fields.get("title")?.[0]?.trim() || h1 || stem(n.path);
    const kind = typeOf(fm.fields.get("type")?.[0] ?? "", n.path);
    const tags = new Set<string>();
    const addTag = (t: string) => {
      const v = low(t.replace(/^#/, "").trim()).replace(/\/+$/, "");
      if (v && /\D/.test(v) && !/\s/.test(v)) tags.add(v);
    };
    for (const t of [...(fm.fields.get("tags") ?? []), ...(fm.fields.get("tag") ?? [])]) for (const p of t.split(/[,\s]+/)) addTag(p);
    for (const m of body.matchAll(/(?:^|[\s(])#([\p{L}\p{N}_/-]+)/gu)) addTag(m[1]);
    nodes.set(n.path, { id: n.path, label: title, community: null, community_name: kind[1], file_type: kind[0], source_file: n.path, tags: [...tags].slice(0, 12) });
  }
  const seen = new Set<string>();
  const links: RawEdge[] = [];
  const add = (s: string, t: string, relation: string) => {
    if (s === t) return;
    const k = `${s}|${t}|${relation}`;
    if (seen.has(k)) return;
    seen.add(k);
    links.push({ source: s, target: t, relation, confidence: "EXTRACTED" });
  };
  const wiki = (raw: string) => raw.split("|")[0].split("#")[0].split("^")[0];

  for (const n of sorted) {
    const fm = fronts.get(n.path)!;
    for (const [field, values] of fm.fields) {
      if (field === "title" || field === "tags" || field === "tag" || field === "type") continue;
      for (const v of values)
        for (const m of v.matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
          const to = resolve(wiki(m[1]), n.path);
          if (to) add(n.path, to, relationOf(field));
        }
    }
    let heading = "";
    for (const line of stripCode(fm.body).split("\n")) {
      const h = line.match(/^#{1,6}[ \t]+(.+?)[ \t#]*$/);
      if (h) heading = h[1];
      const relation = relationOf(heading);
      for (const m of line.matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
        const to = resolve(wiki(m[1]), n.path);
        if (to) add(n.path, to, relation);
      }
      for (const m of line.matchAll(/\[[^\]\n]*\]\(([^)\s]+?)(?:\s+"[^"]*")?\)/g)) {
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
        if (to) add(n.path, to, relation);
      }
    }
  }

  // communities = note types, biggest first
  const counts = new Map<string, number>();
  for (const nd of nodes.values()) counts.set(nd.community_name, (counts.get(nd.community_name) ?? 0) + 1);
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map((e) => e[0]);
  for (const nd of nodes.values()) nd.community = order.indexOf(nd.community_name);
  return { nodes: [...nodes.values()], links };
}

/** A short French report from the cleaned graph (so a node dropped as a secret is not named here) */
export function buildVaultReport(g: CleanGraph, when = new Date()): string {
  const deg = new Map<string, number>();
  const rels = new Map<string, number>();
  for (const l of g.links) {
    deg.set(l.source, (deg.get(l.source) ?? 0) + 1);
    deg.set(l.target, (deg.get(l.target) ?? 0) + 1);
    const r = l.relation || "référence";
    rels.set(r, (rels.get(r) ?? 0) + 1);
  }
  const top = [...g.nodes].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || (a.label < b.label ? -1 : 1)).slice(0, 15);
  const types = new Map<string, number>();
  for (const n of g.nodes) {
    const k = n.community_name || "Sans type";
    types.set(k, (types.get(k) ?? 0) + 1);
  }
  const orphans = g.nodes.filter((n) => !deg.get(n.id)).length;
  return [
    "# Rapport du graphe du coffre",
    "",
    `Reconstruit depuis le coffre (LiveSync) le ${when.toISOString().slice(0, 10)}.`,
    "",
    `- Notes : ${g.nodes.length}`,
    `- Liens : ${g.links.length}`,
    `- Types de notes : ${types.size}`,
    `- Notes isolées (sans aucun lien) : ${orphans}`,
    "",
    "## Notes par type",
    ...[...types.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => `- ${name} : ${n}`),
    "",
    "## Relations les plus fréquentes",
    ...[...rels.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([r, n]) => `- ${r} : ${n}`),
    "",
    "## Notes les plus liées",
    ...top.map((n) => `- ${n.label} (${deg.get(n.id) ?? 0} liens)`),
    "",
  ].join("\n");
}
