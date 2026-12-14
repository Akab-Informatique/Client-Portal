import { Hono, type Context } from "hono";
import { audit } from "../lib/audit.ts";
import type { AppEnv } from "../lib/auth.ts";
import { clientIp } from "../lib/http.ts";
import { baseUrl, resourceMetadataUrl } from "../lib/oauth.ts";
import { inputSchema, McpToolError, TOOLS, type Call, type Tool } from "../lib/mcpTools.ts";
import { ORDER_TOOLS } from "../lib/mcpOrderTools.ts";
import { STORE_TOOLS } from "../lib/mcpStoreTools.ts";
import { PROCESS_TOOLS } from "../lib/mcpProcessTools.ts";

/**
 * The portal as an MCP server (Streamable HTTP, stateless, JSON answers) at /api/mcp. Only an API key (Bearer akab_...) opens it:
 * a staff cookie is refused. Each tool calls the portal's own routes with the same key, so rights, validation, rate limits,
 * audit and side effects are the routes' own; tools/list only offers what this key can use.
 */
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const ERR = { parse: -32700, request: -32600, method: -32601, params: -32602 };

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** What a French-speaking user reads for the usual route errors */
const FR: Record<string, string> = {
  not_found: "Introuvable.",
  forbidden: "Droit insuffisant pour cette action.",
  api_key_read_only: "La clé est en lecture seule (activer l'écriture dans Admin > Clés d'API).",
  api_key_forbidden_path: "Cette partie du portail n'est pas accessible avec une clé.",
  rate_limited: "Trop d'appels, réessayer dans une minute.",
  invalid_api_key: "Clé invalide ou expirée.",
  amount_required: "Un montant doit d'abord être saisi sur une ligne.",
  server_error: "Erreur du portail.",
};

function available(a: { permissions: string[]; apiKey?: { write: boolean } }): Tool[] {
  return [...TOOLS, ...ORDER_TOOLS, ...STORE_TOOLS, ...PROCESS_TOOLS].filter((t) => (!t.right || a.permissions.includes(t.right)) && (t.alsoRights ?? []).every((r) => a.permissions.includes(r)) && (!t.write || a.apiKey?.write));
}

export function mcpRoutes(getApp: () => Hono<AppEnv>) {
  const routes = new Hono<AppEnv>();
  // stateless: no server-initiated stream, no session to delete
  routes.get("/", (c) => c.json({ error: "method_not_allowed" }, 405, { Allow: "POST" }));
  routes.delete("/", (c) => c.json({ error: "method_not_allowed" }, 405, { Allow: "POST" }));

  routes.post("/", async (c) => {
    const a = c.var.auth;
    // a staff cookie is never enough here (no CSRF surface): the Bearer key is the only way in
    if (!a?.apiKey) {
      const b = baseUrl(c);
      return c.json({ error: "api_key_required", message: "Authorization: Bearer akab_... requis" }, 401, { "WWW-Authenticate": b ? `Bearer resource_metadata="${resourceMetadataUrl(b)}"` : 'Bearer realm="akab-portail"' });
    }
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json(rpcError(null, ERR.parse, "Parse error"), 400);
    }
    const batch = Array.isArray(raw);
    const msgs = (batch ? raw : [raw]) as unknown[];
    if (!msgs.length) return c.json(rpcError(null, ERR.request, "Empty batch"), 400);
    const out: unknown[] = [];
    for (const m of msgs) {
      const r = await handle(c, m);
      if (r) out.push(r);
    }
    if (!out.length) return c.body(null, 202);
    return c.json(batch ? out : out[0]);
  });

  async function handle(c: Context<AppEnv>, m: any): Promise<unknown> {
    if (!m || typeof m !== "object" || m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(m?.id, ERR.request, "Invalid Request");
    const isNote = m.id === undefined || m.id === null;
    const ok = (result: unknown) => (isNote ? null : { jsonrpc: "2.0", id: m.id, result });
    const a = c.var.auth!;
    switch (m.method) {
      case "initialize": {
        const asked = m.params?.protocolVersion;
        return ok({
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "akab-portail", title: "Portail AKAB", version: "1.0.0" },
          instructions: "Portail AKAB (MSP). L'utilisateur parle français. Les ids viennent des outils de recherche (search_clients, search_tickets...). Les écritures ne sont possibles que si la clé les autorise.",
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({
          tools: available(a).map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: inputSchema(t),
            annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: Boolean(t.destructive), idempotentHint: !t.write, openWorldHint: Boolean(t.openWorld) },
          })),
        });
      case "tools/call":
        return isNote ? null : { jsonrpc: "2.0", id: m.id, ...(await callTool(c, m.params)) };
      default:
        return isNote ? null : rpcError(m.id, ERR.method, `Method not found: ${m.method}`);
    }
  }

  async function callTool(c: Context<AppEnv>, params: any): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
    const a = c.var.auth!;
    const tool = available(a).find((t) => t.name === params?.name);
    if (!tool) return { error: { code: ERR.params, message: `Unknown tool: ${String(params?.name).slice(0, 60)}` } };
    const text = (s: string, isError = false) => ({ result: { content: [{ type: "text", text: s }], isError } });
    const parsed = tool.schema.safeParse(params?.arguments ?? {});
    if (!parsed.success) {
      return text(`Arguments invalides : ${parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} ${i.message}`).join("; ")}`, true);
    }
    const authz = c.req.header("authorization")!;
    const ip = c.req.header("x-forwarded-for") || clientIp(c);
    const call: Call = async (method, path, opts = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      const headers: Record<string, string> = { authorization: authz, accept: "application/json", "x-forwarded-for": ip };
      let body: string | undefined;
      if (opts.body !== undefined && method !== "GET") body = JSON.stringify(opts.body);
      if (method !== "GET" && method !== "DELETE") headers["content-type"] = "application/json";
      const res = await getApp().request(`http://portail.internal${path}${qs.size ? `?${qs}` : ""}`, { method, headers, body });
      const raw = await res.text();
      let json: any = null;
      try {
        json = raw ? JSON.parse(raw) : null;
      } catch {
        /* not JSON */
      }
      if (!res.ok) {
        const code = String(json?.error ?? `http_${res.status}`);
        const fields = Array.isArray(json?.fields) ? ` (${json.fields.map((f: any) => `${f.path ?? ""} ${f.message ?? ""}`.trim()).join("; ")})` : "";
        throw new McpToolError(code, `${FR[code] ?? json?.message ?? "Le portail a refusé la demande."}${fields}`, res.status);
      }
      return json;
    };
    let okFlag = true;
    try {
      const data = await tool.run(parsed.data, call, { routes: () => (getApp().routes as { method: string; path: string }[]) });
      let s = JSON.stringify(data ?? { ok: true });
      const cap = tool.name.startsWith("portal_api") ? 120_000 : 40_000;
      if (s.length > cap) s = s.slice(0, cap) + "...[tronqué : affiner la recherche]";
      return text(s);
    } catch (e) {
      okFlag = false;
      if (e instanceof McpToolError) return text(`Erreur ${e.code} (HTTP ${e.status}) : ${e.message}`, true);
      console.error("[mcp]", tool.name, e);
      return text("Erreur interne du portail.", true);
    } finally {
      // the tool and the key only, never the arguments (they may hold secrets); writes are also audited by the key layer
      await audit(a.user.id, "mcp.tool", tool.name, { key: a.apiKey!.name, ok: okFlag }).catch(() => undefined);
    }
  }
  return routes;
}
