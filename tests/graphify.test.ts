import { beforeAll, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

async function call(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const res = await app.request(path, {
    method,
    headers: { host: "localhost", origin: "http://localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}

let admin = "";
let tech = "";
let client = "";
beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  client = await signIn("responsable1@client.example");
});

const sample = {
  directed: false,
  graph: { graphify_version: "0.9.1", hyperedges: [{ id: "h1", label: "Groupe", nodes: ["a", "b", "ghost"], relation: "form", extra: "x" }] },
  nodes: [
    { id: "a", label: "Procédure serveur", community: 0, community_name: "Infra", file_type: "document", source_file: "40-Procédures/Serveur.md", norm_label: "x", author: "secret-field" },
    { id: "b", label: "Client README", community: 1, community_name: "Clients", file_type: "document", source_file: "20-Clients/README.md" },
    { id: "s", label: "Mot de passe du serveur: hunter2", community: 0, community_name: "Infra", file_type: "document", source_file: "x.md" },
    { id: "k", label: "Clé akab_1234567890abcdef", community: 1, community_name: "Clients", file_type: "concept", source_file: "y.md" },
  ],
  links: [
    { source: "a", target: "b", relation: "related", confidence: "EXTRACTED", weight: 1, source_location: "L1" },
    { source: "a", target: "s", relation: "x", confidence: "EXTRACTED" },
    { source: "a", target: "nowhere", relation: "x", confidence: "EXTRACTED" },
  ],
};

describe("graphify", () => {
  it("is readable by technicians, uploaded only by managers, and cleaned on arrival", async () => {
    expect((await call("GET", "/api/graphify", { cookie: tech })).json.graph).toBeNull();
    expect((await call("PUT", "/api/graphify", { cookie: tech, body: { graph: sample } })).status).toBe(403);
    expect((await call("GET", "/api/graphify", { cookie: client })).status).toBe(403);
    expect((await call("PUT", "/api/graphify", { cookie: client, body: { graph: sample } })).status).toBe(403);

    const put = await call("PUT", "/api/graphify", { cookie: admin, body: { graph: sample, report: "# Rapport\nle token: abc\nOK" } });
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({ nodes: 2, edges: 1, communities: 2 });

    const got = (await call("GET", "/api/graphify", { cookie: tech })).json;
    expect(got.meta).toMatchObject({ nodes: 2, edges: 1, version: "0.9.1" });
    expect(got.graph.nodes.map((n: any) => n.id)).toEqual(["a", "b"]);
    expect(Object.keys(got.graph.nodes[0]).sort()).toEqual(["community", "community_name", "file_type", "id", "label", "source_file"]);
    expect(got.graph.links).toEqual([{ source: "a", target: "b", relation: "related", confidence: "EXTRACTED" }]);
    expect(got.graph.hyperedges[0]).toEqual({ id: "h1", label: "Groupe", nodes: ["a", "b"], relation: "form" });
    const report = (await call("GET", "/api/graphify/report", { cookie: tech })).json.report as string;
    expect(report).toContain("# Rapport");
    expect(report).not.toContain("abc");
  });

  it("accepts edges under `edges`, refuses a graph that is too big, and can be deleted", async () => {
    const alt = (await call("PUT", "/api/graphify", { cookie: admin, body: { graph: { nodes: [{ id: "x", label: "X" }, { id: "y", label: "Y" }], edges: [{ source: "x", target: "y" }] } } })).json;
    expect(alt).toMatchObject({ nodes: 2, edges: 1 });
    const big = { nodes: Array.from({ length: 20_001 }, (_, i) => ({ id: `n${i}`, label: "n" })) };
    const r = await call("PUT", "/api/graphify", { cookie: admin, body: { graph: big } });
    expect(r.status).toBe(413);
    expect(r.json.error).toBe("graph_too_big");
    expect((await call("DELETE", "/api/graphify", { cookie: tech })).status).toBe(403);
    expect((await call("DELETE", "/api/graphify", { cookie: admin })).status).toBe(200);
    expect((await call("GET", "/api/graphify", { cookie: tech })).json.graph).toBeNull();
  });
});
