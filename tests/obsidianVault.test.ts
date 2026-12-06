import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encrypt } from "octagonal-wheels/encryption/hkdf";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { buildVaultGraph } = await import("../server/lib/vaultGraph.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";
const PASS = "une phrase secrète de test";
const PB = "couch-pass-123";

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
  return { status: res.status, json, text };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}

// --- a tiny CouchDB holding LiveSync documents, encrypted with the very library the portal decrypts with ---
const salt = crypto.getRandomValues(new Uint8Array(32)) as Uint8Array<ArrayBuffer>;
let docs: any[] = [];
const realFetch = globalThis.fetch;
const enc = (s: string) => encrypt(s, PASS, salt);
const meta = async (o: object) => `/\\:${await enc(JSON.stringify(o))}`;

async function fixture() {
  const chunk = async (id: string, text: string) => ({ _id: id, type: "leaf", data: await enc(text), e_: true });
  docs = [
    // obfuscated path, two chunks
    { _id: "f:aaa111", type: "plain", path: await meta({ path: "Infra/Serveur.md", mtime: 1, ctime: 1, size: 9, children: ["h:+1", "h:+2"] }), children: [], mtime: 0, ctime: 0, size: 0, eden: {} },
    await chunk("h:+1", "Voir [[Clients/Acme|Acme]] et [[Wiki#Section]] #infra\n"),
    await chunk("h:+2", "```\n[[Ignoree]]\n```\nFin [md](../Clients/Acme.md) [[Inconnue]]"),
    // plain path
    { _id: "Clients/Acme.md", type: "plain", path: "Clients/Acme.md", children: ["h:+3"], eden: {} },
    await chunk("h:+3", "Client #infra #2024 note secrete-du-client-unique"),
    { _id: "Wiki.md", type: "plain", path: "Wiki.md", children: ["h:+4"], eden: {} },
    await chunk("h:+4", "Page wiki [[serveur]]"),
    // deleted, not markdown, hidden folder, and a secret-looking title
    { _id: "Vieux.md", type: "plain", path: "Vieux.md", children: [], deleted: true, eden: {} },
    { _id: "Image.png", type: "newnote", path: "Image.png", children: [], eden: {} },
    { _id: ".obsidian/notes.md", type: "plain", path: ".obsidian/notes.md", children: ["h:+3"], eden: {} },
    { _id: "Mot de passe.md", type: "plain", path: "Mot de passe.md", children: ["h:+3"], eden: {} },
    { _id: "_design/x", language: "javascript" },
    { _id: "syncinfo", type: "syncinfo", data: "x" },
    // enough filler to need a second page
    ...Array.from({ length: 520 }, (_, i) => ({ _id: `h:zz${String(i).padStart(4, "0")}`, type: "leaf", data: "x" })),
  ];
}

let goodAuth = true;
const rows = () => [...docs].sort((a, b) => (a._id < b._id ? -1 : 1));
globalThis.fetch = (async (input: any, init?: any) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (url.hostname !== "couch.example") return realFetch(input, init);
  const auth = init?.headers?.authorization as string | undefined;
  if (!goodAuth || auth !== `Basic ${Buffer.from(`obsidian:${PB}`).toString("base64")}`) return new Response("{}", { status: 401 });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (url.pathname === "/obsidian/_local/obsidian_livesync_sync_parameters") return json({ _id: "_local/obsidian_livesync_sync_parameters", pbkdf2salt: Buffer.from(salt).toString("base64") });
  if (url.pathname === "/obsidian/_all_docs") {
    const limit = Number(url.searchParams.get("limit") ?? 25);
    const sk = url.searchParams.get("startkey");
    let list = rows();
    if (sk) {
      const key = JSON.parse(sk) as string;
      list = list.filter((d) => d._id >= key);
      if (url.searchParams.get("skip") === "1") list = list.slice(1);
    }
    return json({ rows: list.slice(0, limit).map((d) => ({ id: d._id, key: d._id, doc: d })) });
  }
  return json({ error: "not_found" }, 404);
}) as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});

let admin = "";
let tech = "";
beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  await fixture();
});

const settings = (over: object = {}) => ({ enabled: true, url: "https://couch.example", database: "obsidian", username: "obsidian", password: PB, passphrase: PASS, intervalMin: 60, ...over });

describe("Obsidian (LiveSync) vault -> graph", () => {
  it("never sends the secrets back, and only master administrators set it up", async () => {
    expect((await call("GET", "/api/admin/obsidian", { cookie: tech })).status).toBe(403);
    expect((await call("PUT", "/api/admin/obsidian", { cookie: tech, body: settings() })).status).toBe(403);
    const bad = await call("PUT", "/api/admin/obsidian", { cookie: admin, body: settings({ url: "http://couch.example" }) });
    expect(bad.status).toBe(400);
    const put = await call("PUT", "/api/admin/obsidian", { cookie: admin, body: settings() });
    expect(put.status).toBe(200);
    expect(put.json).toMatchObject({ enabled: true, hasPassword: true, hasPassphrase: true, ready: true });
    const get = await call("GET", "/api/admin/obsidian", { cookie: admin });
    expect(get.text).not.toContain(PB);
    expect(get.text).not.toContain(PASS);
    const t = await call("POST", "/api/admin/obsidian/test", { cookie: admin, body: {} });
    expect(t.json).toMatchObject({ ok: true, notes: 4 });
  });

  it("rebuilds the graph from decrypted chunks, with links, tags and communities, and never stores the note text", async () => {
    expect((await call("POST", "/api/graphify/rebuild", { cookie: tech, body: {} })).status).toBe(403);
    const r = await call("POST", "/api/graphify/rebuild", { cookie: admin, body: {} });
    expect(r.status).toBe(200);
    const g = await call("GET", "/api/graphify", { cookie: tech });
    expect(g.json.meta.source).toBe("livesync");
    const ids = g.json.graph.nodes.map((n: any) => n.id).sort();
    // "Mot de passe" dropped by the sanitizer, deleted / hidden / non-markdown skipped
    expect(ids).toEqual(["Clients/Acme.md", "Infra/Serveur.md", "Wiki.md", "tag:2024", "tag:infra"].filter((x) => x !== "tag:2024"));
    const rel = (s: string, t: string) => g.json.graph.links.some((l: any) => l.source === s && l.target === t);
    expect(rel("Infra/Serveur.md", "Clients/Acme.md")).toBe(true); // alias
    expect(rel("Infra/Serveur.md", "Wiki.md")).toBe(true); // heading
    expect(rel("Wiki.md", "Infra/Serveur.md")).toBe(true); // case-insensitive basename
    expect(rel("Clients/Acme.md", "tag:infra")).toBe(true);
    const comm = new Set(g.json.graph.nodes.filter((n: any) => n.file_type === "document").map((n: any) => n.community_name));
    expect(comm.size).toBeGreaterThan(0);
    const all = JSON.stringify(g.json) + (await call("GET", "/api/graphify/report", { cookie: tech })).text;
    expect(all).not.toContain("secrete-du-client-unique");
    expect(all).not.toContain("Page wiki");
    expect(all).not.toContain("Ignoree");
    expect(g.json.vault.lastBuild.ok).toBe(true);
  });

  it("answers a clear code for a wrong passphrase, a refused login and an unreachable server", async () => {
    await call("PUT", "/api/admin/obsidian", { cookie: admin, body: { enabled: true, passphrase: "mauvaise phrase" } });
    const bad = await call("POST", "/api/graphify/rebuild", { cookie: admin, body: {} });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toBe("obsidian_bad_passphrase");
    expect((await call("POST", "/api/admin/obsidian/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: false, error: "obsidian_bad_passphrase" });
    // the last graph is kept
    expect((await call("GET", "/api/graphify", { cookie: tech })).json.meta.nodes).toBeGreaterThan(0);
    await call("PUT", "/api/admin/obsidian", { cookie: admin, body: { enabled: true, passphrase: PASS } });
    goodAuth = false;
    expect((await call("POST", "/api/admin/obsidian/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: false, error: "obsidian_unauthorized" });
    goodAuth = true;
  });
});

describe("vault graph builder", () => {
  it("resolves links like Obsidian and names communities by folder", () => {
    const g = buildVaultGraph([
      { path: "A/x.md", text: "[[y]] [[B/z#h]] [t](../B/z.md) `[[code]]` #Tag" },
      { path: "A/y.md", text: "" },
      { path: "B/z.md", text: "[[x|alias]] #tag" },
      { path: "lonely.md", text: "" },
    ]);
    const has = (s: string, t: string) => g.links.some((l) => l.source === s && l.target === t);
    expect(has("A/x.md", "A/y.md")).toBe(true);
    expect(has("A/x.md", "B/z.md")).toBe(true);
    expect(has("B/z.md", "A/x.md")).toBe(true);
    expect(has("A/x.md", "tag:tag")).toBe(true);
    expect(g.links.filter((l) => l.relation === "references" && l.source === "A/x.md" && l.target === "B/z.md").length).toBe(1);
    const x = g.nodes.find((n) => n.id === "A/x.md")!;
    expect(["A", "B"]).toContain(x.community_name);
    expect(g.nodes.find((n) => n.id === "lonely.md")!.community_name).toBe("Notes isolées");
  });
});
