import { z } from "zod";
import { McpToolError, type Call, type Tool } from "./mcpTools.ts";

/**
 * MCP tools of Gestion › Carte des processus. They only call the /api/process-map routes (rights, validation and audit stay the routes').
 * Réservé aux administrateurs principaux (processMap.view / processMap.edit).
 */
const PRE = "The user speaks French; answer them in French. ";
const MODEL =
  "Modèle : la carte a une racine (l'entreprise), des branches (services : Marketing, Vente, Service, Finance, RH, Administration), des processus (sous une branche ou un autre processus) et des étapes (sous un processus). " +
  "Chaque processus peut dire qui le fait (ownerRole), avec quels outils (tools), son déclencheur (trigger), son résultat (output), sa fréquence (frequency) et son état d'automatisation (automation : manual = à la main, partial = en partie, auto = automatique ; vide = pas encore évalué). " +
  "Les flèches (flow, data, trigger) relient deux éléments. Chaque élément porte des idées d'amélioration et des liens vers le portail (module, sop, kb, task, list, workflow, url). ";
const uuid = z.string().min(8).max(60);

const fold = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

type N = { id: string; kind: string; parentId: string | null; title: string; automation: string | null; [k: string]: any };
type Map_ = { nodes: N[]; edges: any[]; stats: Record<string, { pct: number | null; evaluated: number; unevaluated: number }> };

const loadMap = (call: Call): Promise<Map_> => call("GET", "/api/process-map");
const pathOf = (nodes: N[], n: N): string[] => {
  const by = new Map(nodes.map((x) => [x.id, x]));
  const out: string[] = [];
  for (let cur: N | undefined = n, i = 0; cur && i < 20; cur = cur.parentId ? by.get(cur.parentId) : undefined, i++) out.unshift(cur.title);
  return out;
};
const stateOf = (n: N) => (n.automation === "auto" ? "automatique" : n.automation === "partial" ? "partiel" : n.automation === "manual" ? "manuel" : "à évaluer");

/** A node by full id or by the first 8+ characters */
function findNode(m: Map_, id: string): N {
  const hits = m.nodes.filter((n) => n.id === id || (id.length >= 8 && n.id.startsWith(id)));
  if (hits.length !== 1) throw new McpToolError(hits.length ? "id_ambiguous" : "not_found", hits.length ? "Plusieurs éléments commencent par cet id." : "Élément introuvable.", hits.length ? 400 : 404);
  return hits[0]!;
}

/** "Service › Facturation" (with or without the root), case and accents ignored */
function resolvePath(m: Map_, p: string): N {
  const want = p.split(/[›>/]/).map(fold).filter(Boolean).join("|");
  const hits = m.nodes.filter((n) => {
    const full = pathOf(m.nodes, n).map(fold);
    return full.join("|") === want || (n.kind !== "root" && full.slice(1).join("|") === want);
  });
  if (hits.length > 1) throw new McpToolError("path_ambiguous", `Plusieurs éléments correspondent à « ${p} » : préciser le chemin ou passer parentId.`, 409);
  if (!hits.length) throw new McpToolError("not_found", `Aucun élément au chemin « ${p} ».`, 404);
  return hits[0]!;
}

const FIELDS = {
  description: z.string().max(8000).optional(),
  ownerRole: z.string().max(500).optional().describe("Qui fait ce processus (rôle ou personne)"),
  ownerUserId: uuid.nullable().optional(),
  tools: z.string().max(500).optional(),
  trigger: z.string().max(500).optional().describe("Ce qui le déclenche"),
  output: z.string().max(500).optional().describe("Ce qu'il produit"),
  frequency: z.string().max(500).optional(),
  automation: z.enum(["manual", "partial", "auto"]).nullable().optional().describe("manual / partial / auto, null = pas évalué"),
  x: z.number().optional(),
  y: z.number().optional(),
  color: z.string().max(30).nullable().optional(),
};

export const PROCESS_TOOLS: Tool[] = [
  {
    name: "process_map",
    title: "Process map",
    description: PRE + MODEL + "Retourne la carte complète en texte compact : une ligne par élément indentée selon sa profondeur « id8 [type] titre — état (n idées) » (avec le % d'automatisation des branches), puis les flèches « source → cible (libellé) ».",
    right: "processMap.view",
    write: false,
    schema: z.object({}),
    async run(_a, call) {
      const m = await loadMap(call);
      const kids = new Map<string | null, N[]>();
      for (const n of m.nodes) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
      const lines: string[] = [];
      const walk = (n: N, depth: number) => {
        const st = m.stats?.[n.id];
        const state = n.kind === "root" || n.kind === "branch" ? (st?.pct == null ? "non évalué" : `${st.pct} % automatisé`) : stateOf(n);
        const ideas = (n.ideas ?? []).length;
        lines.push(`${"  ".repeat(depth)}${n.id.slice(0, 8)} [${n.kind}] ${n.title} — ${state}${ideas ? ` (${ideas} idée${ideas > 1 ? "s" : ""})` : ""}`);
        for (const c of kids.get(n.id) ?? []) walk(c, depth + 1);
      };
      for (const r of kids.get(null) ?? []) walk(r, 0);
      const t = new Map(m.nodes.map((n) => [n.id, n.title]));
      const edges = m.edges.map((e: any) => `${t.get(e.sourceId) ?? e.sourceId} → ${t.get(e.targetId) ?? e.targetId}${e.label ? ` (${e.label})` : ""}`);
      return lines.join("\n") + (edges.length ? `\n\nFlèches :\n${edges.join("\n")}` : "");
    },
  },
  {
    name: "get_process",
    title: "Get a process-map element",
    description: PRE + MODEL + "Un élément de la carte (id complet ou 8 premiers caractères) avec son chemin, ses enfants, ses flèches entrantes et sortantes, ses idées et ses liens.",
    right: "processMap.view",
    write: false,
    schema: z.object({ id: uuid }),
    async run(a, call) {
      const m = await loadMap(call);
      const n = findNode(m, a.id);
      const title = (id: string) => m.nodes.find((x) => x.id === id)?.title ?? id;
      return {
        ...n,
        path: pathOf(m.nodes, n).join(" › "),
        children: m.nodes.filter((c) => c.parentId === n.id).map((c) => ({ id: c.id, kind: c.kind, title: c.title, state: stateOf(c) })),
        edgesOut: m.edges.filter((e: any) => e.sourceId === n.id).map((e: any) => ({ id: e.id, to: title(e.targetId), targetId: e.targetId, kind: e.kind, label: e.label })),
        edgesIn: m.edges.filter((e: any) => e.targetId === n.id).map((e: any) => ({ id: e.id, from: title(e.sourceId), sourceId: e.sourceId, kind: e.kind, label: e.label })),
        stats: m.stats?.[n.id],
      };
    },
  },
  {
    name: "upsert_process_node",
    title: "Create or change a process-map element",
    description:
      PRE + MODEL +
      "Crée (sans id : parentId ou parentPath requis, ex. « Service › Facturation » sans tenir compte des accents ni de la casse ; un chemin ambigu = erreur path_ambiguous) ou modifie (avec id) une branche, un processus ou une étape. kind par défaut : processus sous une branche, étape sous un processus. Ne supprime rien.",
    right: "processMap.edit",
    write: true,
    schema: z.object({
      id: uuid.optional(),
      parentId: uuid.optional(),
      parentPath: z.string().max(300).optional(),
      kind: z.enum(["branch", "process", "step"]).optional(),
      title: z.string().max(120).optional(),
      position: z.number().int().min(0).max(100000).optional().describe("Ordre parmi les frères ; ignoré à la création, seulement pour une modification (avec id)"),
      ...FIELDS,
    }),
    async run(a, call) {
      const { id, parentId, parentPath, kind, title, ...rest } = a;
      const fields = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
      if (id) {
        const m = await loadMap(call);
        const n = findNode(m, id);
        const body: any = { ...fields };
        if (title !== undefined) body.title = title;
        if (parentId || parentPath) body.parentId = parentId ?? resolvePath(m, parentPath!).id;
        return call("PATCH", `/api/process-map/nodes/${n.id}`, { body });
      }
      if (!title) throw new McpToolError("title_required", "title est requis pour créer un élément.", 400);
      if (!parentId && !parentPath) throw new McpToolError("parent_required", "parentId ou parentPath est requis pour créer un élément.", 400);
      const m = await loadMap(call);
      const parent = parentId ? findNode(m, parentId) : resolvePath(m, parentPath!);
      const k = kind ?? (parent.kind === "root" ? "branch" : parent.kind === "branch" ? "process" : "step");
      return call("POST", "/api/process-map/nodes", { body: { parentId: parent.id, kind: k, title, ...fields } });
    },
  },
  {
    name: "delete_process_node",
    title: "Delete a process-map element",
    description: PRE + "Supprime un élément de la carte. Un élément qui a des enfants n'est supprimé qu'avec cascade: true (tout le sous-arbre, ses idées, liens et flèches). Définitif.",
    right: "processMap.edit",
    write: true,
    destructive: true,
    schema: z.object({ id: uuid, cascade: z.boolean().default(false) }),
    async run(a, call) {
      const m = await loadMap(call);
      const n = findNode(m, a.id);
      return call("DELETE", `/api/process-map/nodes/${n.id}`, { query: a.cascade ? { cascade: 1 } : {} });
    },
  },
  {
    name: "link_process_steps",
    title: "Draw or remove an arrow between two elements",
    description: PRE + "Crée une flèche entre deux éléments (kind : flow = enchaînement, data = données, trigger = déclenche ; label optionnel). Une flèche est identifiée par source + cible + type (flow par défaut) : un autre type crée une seconde flèche ; la même combinaison ne change que son libellé. remove: true supprime la flèche de ce type.",
    right: "processMap.edit",
    write: true,
    schema: z.object({ sourceId: uuid, targetId: uuid, kind: z.enum(["flow", "data", "trigger"]).optional(), label: z.string().max(80).nullable().optional(), remove: z.boolean().default(false) }),
    async run(a, call) {
      const m = await loadMap(call);
      const s = findNode(m, a.sourceId);
      const t = findNode(m, a.targetId);
      const kind = a.kind ?? "flow";
      const ex = m.edges.find((e: any) => e.sourceId === s.id && e.targetId === t.id && (e.kind ?? "flow") === kind);
      if (a.remove) {
        if (!ex) throw new McpToolError("not_found", `Aucune flèche de type ${kind} entre ces deux éléments.`, 404);
        return call("DELETE", `/api/process-map/edges/${ex.id}`);
      }
      const body: any = { kind };
      if (a.label !== undefined) body.label = a.label;
      if (ex) return call("PATCH", `/api/process-map/edges/${ex.id}`, { body });
      return call("POST", "/api/process-map/edges", { body: { sourceId: s.id, targetId: t.id, ...body } });
    },
  },
  {
    name: "add_process_idea",
    title: "Add an improvement idea to an element",
    description: PRE + "Ajoute une idée d'amélioration (ex. automatiser une étape) sur un élément de la carte. priority : low / medium / high / critical ; status : idea / planned / doing / done / dropped ; gain = le bénéfice attendu.",
    right: "processMap.edit",
    write: true,
    schema: z.object({
      nodeId: uuid,
      title: z.string().min(1).max(160),
      description: z.string().max(8000).optional(),
      priority: z.enum(["low", "medium", "high", "critical"]).optional(),
      status: z.enum(["idea", "planned", "doing", "done", "dropped"]).optional(),
      gain: z.string().max(500).nullable().optional(),
      ownerUserId: uuid.nullable().optional(),
    }),
    async run(a, call) {
      const { nodeId, ...body } = a;
      const n = findNode(await loadMap(call), nodeId);
      return call("POST", `/api/process-map/nodes/${n.id}/ideas`, { body });
    },
  },
  {
    name: "update_process_idea",
    title: "Change an improvement idea",
    description: PRE + "Modifie une idée (id de l'idée, visible dans get_process) : titre, description, priorité, statut, gain, responsable.",
    right: "processMap.edit",
    write: true,
    schema: z.object({
      id: uuid,
      title: z.string().min(1).max(160).optional(),
      description: z.string().max(8000).optional(),
      priority: z.enum(["low", "medium", "high", "critical"]).optional(),
      status: z.enum(["idea", "planned", "doing", "done", "dropped"]).optional(),
      gain: z.string().max(500).nullable().optional(),
      ownerUserId: uuid.nullable().optional(),
    }),
    async run(a, call) {
      const { id, ...body } = a;
      const m = await loadMap(call);
      const full = m.nodes.flatMap((n) => n.ideas ?? []).find((i: any) => i.id === id || (id.length >= 8 && i.id.startsWith(id)));
      if (!full) throw new McpToolError("not_found", "Idée introuvable.", 404);
      return call("PATCH", `/api/process-map/ideas/${full.id}`, { body });
    },
  },
  {
    name: "process_idea_to_task",
    title: "Turn an idea into a to-do task",
    description: PRE + "Transforme une idée en tâche (liste « Automatisations » de Tâches). La clé doit porter processMap.edit ET pipeline.edit, sinon le portail refuse.",
    right: "processMap.edit",
    alsoRights: ["pipeline.edit"],
    write: true,
    schema: z.object({ id: uuid }),
    async run(a, call) {
      const m = await loadMap(call);
      const full = m.nodes.flatMap((n) => n.ideas ?? []).find((i: any) => i.id === a.id || (a.id.length >= 8 && i.id.startsWith(a.id)));
      if (!full) throw new McpToolError("not_found", "Idée introuvable.", 404);
      return call("POST", `/api/process-map/ideas/${full.id}/task`);
    },
  },
  {
    name: "link_process_item",
    title: "Link a portal item to an element",
    description: PRE + "Lie un élément du portail à un élément de la carte (kind : module, sop, kb, task, list, workflow, url ; ref = clé du module, id, ou adresse https). La cible doit exister et être visible. remove: true retire ce lien.",
    right: "processMap.edit",
    write: true,
    schema: z.object({ nodeId: uuid, kind: z.enum(["module", "sop", "kb", "task", "list", "workflow", "url"]), ref: z.string().min(1).max(500), remove: z.boolean().default(false) }),
    async run(a, call) {
      const m = await loadMap(call);
      const n = findNode(m, a.nodeId);
      if (a.remove) {
        const l = (n.links ?? []).find((x: any) => x.kind === a.kind && x.ref === a.ref);
        if (!l) throw new McpToolError("not_found", "Ce lien n'existe pas.", 404);
        return call("DELETE", `/api/process-map/links/${l.id}`);
      }
      return call("POST", `/api/process-map/nodes/${n.id}/links`, { body: { kind: a.kind, ref: a.ref } });
    },
  },
];
