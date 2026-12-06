import { eq, desc } from "drizzle-orm";
import { decrypt as hkdfDecrypt, decryptWithEphemeralSalt } from "octagonal-wheels/encryption/hkdf";
import { decrypt as v1Decrypt } from "octagonal-wheels/encryption/encryption";
import { db, schema } from "../db/index.ts";
import { seal, unseal } from "./crypto.ts";
import { audit } from "./audit.ts";
import { cleanGraph, cleanReport } from "./graphify.ts";
import { buildVaultGraph, buildVaultReport, type VaultNote } from "./vaultGraph.ts";

/**
 * The Obsidian vault read from its Self-hosted LiveSync CouchDB (vrtmrz/obsidian-livesync), decrypted here with the
 * end-to-end passphrase, and turned into the HexaLink graph. Read only: nothing is ever written to CouchDB.
 *
 * Storage format (obsidian-livesync + livesync-commonlib + octagonal-wheels, all MIT):
 * - a note is a doc `type: "plain"` (text) / `"newnote"` (binary, base64 chunks) with `path` and `children` (chunk ids);
 *   a chunk is a doc `type: "leaf"`, id `h:…` (`h:+…` when encrypted), `data`, `e_: true` when encrypted;
 * - encryption "V2" (HKDF): `%=` + base64(iv 12 | hkdf salt 32 | AES-GCM). Master key = PBKDF2-SHA256 (310 000 turns) of the
 *   passphrase with the vault's `pbkdf2salt` (base64, in the doc `_local/obsidian_livesync_sync_parameters`), then HKDF per chunk;
 * - with path obfuscation the note id is `f:<hash>` and `path` is `/\:` + an encrypted JSON `{path, mtime, ctime, size, children}`;
 * - older vaults: `%` + iv(32 hex) + salt(32 hex) + base64 (PBKDF2, 100 000 turns or the "dynamic" count) for data and path.
 * Anything else (or a `%$` ephemeral-salt value we cannot open) answers `obsidian_unknown_format`.
 * Note text is only held in memory while the graph is built, never stored or logged.
 */
export const OBSIDIAN_PROVIDER = "obsidian.livesync";
const SYNC_PARAMS_ID = "_local/obsidian_livesync_sync_parameters";
const META_PREFIX = "/\\:";
const SKIP_DIRS = [".obsidian/", "graphify-out/", ".trash/"];
const PAGE = 500;
export const DEFAULT_URL = "https://aios.akab.ca";
export const DEFAULT_DB = "obsidian";

export class ObsidianError extends Error {
  constructor(
    public code: string,
    public status = 502,
  ) {
    super(code);
  }
}

export type BuildStatus = { at: string; ok: boolean; error?: string; notes?: number; links?: number };
export type ObsidianSettings = {
  enabled: boolean;
  url: string;
  database: string;
  username: string;
  password: string | null;
  passphrase: string | null;
  intervalMin: number;
  lastTest?: { ok: boolean; at: string; error?: string; notes?: number };
  lastBuild?: BuildStatus;
};

export async function obsidianSettings(): Promise<ObsidianSettings> {
  const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, OBSIDIAN_PROVIDER));
  const c = (row?.config ?? {}) as Partial<ObsidianSettings> & { sealed?: { password?: string; passphrase?: string } };
  const open = (s?: string) => {
    try {
      return s ? unseal(s) : null;
    } catch {
      return null;
    }
  };
  return {
    enabled: row?.enabled ?? false,
    url: c.url ?? DEFAULT_URL,
    database: c.database ?? DEFAULT_DB,
    username: c.username ?? "",
    password: open(c.sealed?.password),
    passphrase: open(c.sealed?.passphrase),
    intervalMin: c.intervalMin ?? 60,
    lastTest: c.lastTest,
    lastBuild: c.lastBuild,
  };
}

export async function saveObsidianSettings(actorId: string | null, p: Partial<ObsidianSettings>) {
  const n = { ...(await obsidianSettings()), ...p };
  const values = {
    enabled: n.enabled,
    config: {
      url: n.url,
      database: n.database,
      username: n.username,
      intervalMin: n.intervalMin,
      lastTest: n.lastTest,
      lastBuild: n.lastBuild,
      sealed: { password: n.password ? seal(n.password) : undefined, passphrase: n.passphrase ? seal(n.passphrase) : undefined },
    },
    secret: null,
    updatedBy: actorId,
    updatedAt: new Date(),
  };
  await db()
    .insert(schema.integrations)
    .values({ provider: OBSIDIAN_PROVIDER, ...values })
    .onConflictDoUpdate({ target: schema.integrations.provider, set: values });
}

export const obsidianReady = (s: ObsidianSettings) => s.enabled && Boolean(s.username && s.password && s.passphrase);

/** https only, no credentials / query / fragment in the address; returns it without a trailing slash */
export function cleanCouchUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash || !u.hostname.includes(".")) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}
export const validDatabase = (d: string) => /^[a-z][a-z0-9_$()+-]{0,99}$/.test(d);

async function couch(s: ObsidianSettings, path: string): Promise<any> {
  const url = cleanCouchUrl(s.url);
  if (!url || !validDatabase(s.database) || !s.username || !s.password) throw new ObsidianError("obsidian_not_configured", 409);
  let res: Response;
  try {
    res = await fetch(`${url}/${path}`, {
      method: "GET",
      headers: { authorization: `Basic ${Buffer.from(`${s.username}:${s.password}`).toString("base64")}`, accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ObsidianError("obsidian_unreachable");
  }
  if (res.status === 401 || res.status === 403) throw new ObsidianError("obsidian_unauthorized", 401);
  if (res.status === 404) throw new ObsidianError(path.includes("_local/") ? "obsidian_no_salt" : "obsidian_unreachable");
  if (!res.ok) throw new ObsidianError("obsidian_unreachable");
  return res.json().catch(() => {
    throw new ObsidianError("obsidian_unreachable");
  });
}

type Doc = {
  _id: string;
  type?: string;
  path?: string;
  children?: string[];
  data?: string;
  e_?: boolean;
  deleted?: boolean;
  _deleted?: boolean;
  eden?: Record<string, { data: string }>;
};

/** Every doc of the database, page by page (startkey + skip=1 after the first page) */
async function* allDocs(s: ObsidianSettings): AsyncGenerator<Doc> {
  let last: string | null = null;
  for (;;) {
    const paging: string = last === null ? "" : `&startkey=${encodeURIComponent(JSON.stringify(last))}&skip=1`;
    const j = await couch(s, `${s.database}/_all_docs?include_docs=true&limit=${PAGE}${paging}`);
    const rows: { id: string; doc?: Doc }[] = Array.isArray(j?.rows) ? j.rows : [];
    for (const r of rows) if (r.doc && !r.id.startsWith("_design/")) yield r.doc;
    if (rows.length < PAGE) return;
    last = rows[rows.length - 1].id;
  }
}

export type Vault = {
  notes: { path: string; type: string; children: string[]; eden: Doc["eden"] }[];
  text: (n: Vault["notes"][number]) => Promise<string | null>;
  skipped: number;
};

/** Reads the whole database and returns the live .md notes, whose text is rebuilt on demand */
export async function scanVault(s: ObsidianSettings): Promise<Vault> {
  const pass = s.passphrase ?? "";
  let salt: Uint8Array<ArrayBuffer> | null = null;
  const saltOf = async () => {
    if (salt) return salt;
    let j: { pbkdf2salt?: string };
    try {
      j = await couch(s, `${s.database}/${SYNC_PARAMS_ID}`);
    } catch (e) {
      if (e instanceof ObsidianError && e.code === "obsidian_no_salt") throw new ObsidianError("obsidian_unknown_format");
      throw e;
    }
    if (!j.pbkdf2salt) throw new ObsidianError("obsidian_unknown_format");
    salt = new Uint8Array(Buffer.from(j.pbkdf2salt, "base64"));
    return salt;
  };
  const dec = async (v: string): Promise<string> => {
    try {
      if (v.startsWith("%=")) return await hkdfDecrypt(v, pass, await saltOf());
      if (v.startsWith("%$")) return await decryptWithEphemeralSalt(v, pass);
      if (v.startsWith("%")) {
        try {
          return await v1Decrypt(v, pass, true);
        } catch {
          return await v1Decrypt(v, pass, false);
        }
      }
    } catch (e) {
      if (e instanceof ObsidianError) throw e;
      throw new ObsidianError("obsidian_bad_passphrase", 400);
    }
    throw new ObsidianError("obsidian_unknown_format");
  };

  const chunks = new Map<string, Doc>();
  const noteDocs: Doc[] = [];
  for await (const d of allDocs(s)) {
    if (d.type === "leaf") chunks.set(d._id, d);
    else if ((d.type === "plain" || d.type === "newnote") && !/^(i:|ix:|ps:)/.test(d._id)) noteDocs.push(d);
  }
  const notes: Vault["notes"] = [];
  let skipped = 0;
  for (const d of noteDocs) {
    if (d.deleted || d._deleted) continue;
    let path = d.path ?? d._id;
    let children = d.children ?? [];
    if (path.startsWith(META_PREFIX)) {
      let meta: { path?: string; children?: string[] };
      const plain = await dec(path.slice(META_PREFIX.length));
      try {
        meta = JSON.parse(plain);
      } catch {
        throw new ObsidianError("obsidian_unknown_format");
      }
      path = meta.path ?? "";
      children = meta.children ?? children;
    } else if (path.startsWith("%") && path.length > 64) {
      path = await dec(path);
    }
    if (!/\.md$/i.test(path) || SKIP_DIRS.some((p) => path.startsWith(p) || path.includes(`/${p}`))) {
      skipped++;
      continue;
    }
    let eden = d.eden;
    const enc = eden && (eden["h:++encrypted-hkdf"] ?? eden["h:++encrypted"]);
    if (enc) {
      try {
        eden = JSON.parse(await dec(enc.data));
      } catch (e) {
        if (e instanceof ObsidianError) throw e;
        throw new ObsidianError("obsidian_unknown_format");
      }
    }
    notes.push({ path, type: d.type!, children, eden });
  }
  const text = async (n: Vault["notes"][number]): Promise<string | null> => {
    const parts: string[] = [];
    for (const id of n.children) {
      const c = chunks.get(id);
      let data: string | undefined = c?.data ?? n.eden?.[id]?.data;
      if (data === undefined) return null; // a chunk is missing: the note is not complete yet
      if (c?.e_ === true || (c === undefined && /^%/.test(data))) data = await dec(data);
      parts.push(n.type === "newnote" ? Buffer.from(data, "base64").toString("utf8") : data);
    }
    return parts.join("");
  };
  return { notes, text, skipped };
}

/** Tests the connection: lists the notes and opens a few, answers the number of notes only */
export async function testVault(s: ObsidianSettings): Promise<{ ok: boolean; notes?: number; error?: string }> {
  try {
    const v = await scanVault(s);
    for (const n of v.notes.slice(0, 3)) await v.text(n);
    return { ok: true, notes: v.notes.length };
  } catch (e) {
    return { ok: false, error: e instanceof ObsidianError ? e.code : "obsidian_unreachable" };
  }
}

let running = false;
export const rebuildRunning = () => running;

/** Rebuilds the graph from the vault and stores it; one run at a time; a failure keeps the last graph */
export async function rebuildFromVault(actorId: string | null): Promise<{ ok: boolean; notes?: number; links?: number; error?: string }> {
  if (running) return { ok: false, error: "obsidian_busy" };
  running = true;
  const s = await obsidianSettings();
  try {
    if (!s.username || !s.password || !s.passphrase) throw new ObsidianError("obsidian_not_configured", 409);
    const v = await scanVault(s);
    const notes: VaultNote[] = [];
    for (const n of v.notes) {
      const t = await v.text(n);
      if (t !== null) notes.push({ path: n.path, text: t });
    }
    if (!notes.length) throw new ObsidianError("obsidian_empty", 409);
    const clean = cleanGraph(buildVaultGraph(notes));
    const report = cleanReport(buildVaultReport(clean));
    const communities = new Set(clean.nodes.map((n) => n.community).filter((x) => x !== null)).size;
    const row = {
      graph: { nodes: clean.nodes, links: clean.links, hyperedges: [] } as Record<string, unknown>,
      report,
      nodeCount: clean.nodes.length,
      edgeCount: clean.links.length,
      communityCount: communities,
      graphifyVersion: "livesync",
      uploadedBy: null,
      uploadedAt: new Date(),
    };
    await db().transaction(async (tx) => {
      await tx.delete(schema.graphifyGraphs);
      await tx.insert(schema.graphifyGraphs).values(row);
    });
    const status: BuildStatus = { at: new Date().toISOString(), ok: true, notes: notes.length, links: clean.links.length };
    await saveObsidianSettings(actorId, { lastBuild: status });
    await audit(actorId, "graphify.rebuilt", null, { notes: notes.length, nodes: row.nodeCount, edges: row.edgeCount, communities });
    return { ok: true, notes: notes.length, links: clean.links.length };
  } catch (e) {
    const error = e instanceof ObsidianError ? e.code : e instanceof Error && e.name === "GraphTooBig" ? "graph_too_big" : "obsidian_failed";
    if (!(e instanceof ObsidianError) && !(e instanceof Error && e.name === "GraphTooBig")) console.warn("[obsidian] rebuild failed:", e instanceof Error ? e.message : "?");
    await saveObsidianSettings(actorId, { lastBuild: { at: new Date().toISOString(), ok: false, error } }).catch(() => {});
    return { ok: false, error };
  } finally {
    running = false;
  }
}

/** Every 5 minutes: rebuild when the integration is on and the interval has passed */
export async function obsidianTick() {
  const s = await obsidianSettings();
  if (!obsidianReady(s) || running) return;
  const last = s.lastBuild ? Date.parse(s.lastBuild.at) : 0;
  if (Date.now() - last < Math.max(5, s.intervalMin) * 60_000) return;
  await rebuildFromVault(null);
}

export async function graphMeta() {
  const [r] = await db().select({ v: schema.graphifyGraphs.graphifyVersion }).from(schema.graphifyGraphs).orderBy(desc(schema.graphifyGraphs.uploadedAt)).limit(1);
  return r?.v === "livesync" ? "livesync" : "upload";
}
