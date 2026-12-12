import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as OTPAuth from "otpauth";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
process.env.REQUIRE_MFA = "true";

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { and, eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

/** Minimal browser: keeps the session cookie, sends JSON + same-origin headers (as in api.test.ts). */
class Agent {
  cookie = "";
  async req(method: string, path: string, body?: unknown) {
    const res = await app.request(path, {
      method,
      headers: {
        host: "localhost",
        origin: "http://localhost",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const set of res.headers.getSetCookie()) {
      const m = set.match(/^akab_session=([^;]*)/);
      if (m) this.cookie = m[1] ? `akab_session=${m[1]}` : "";
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }
  get = (p: string) => this.req("GET", p);
  post = (p: string, b: unknown = {}) => this.req("POST", p, b);
  patch = (p: string, b: unknown) => this.req("PATCH", p, b);
  del = (p: string) => this.req("DELETE", p);
}

const secrets = new Map<string, string>();
let stepOffset = 0;
function code(secret: string, offsetSteps = 0) {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) });
  return totp.generate({ timestamp: Date.now() + offsetSteps * 30_000 });
}

async function signIn(email: string): Promise<Agent> {
  const a = new Agent();
  resetRateLimit("login:ip:unknown");
  const r = await a.post("/api/auth/login", { email, password: PASSWORD });
  expect(r.status).toBe(200);
  if (r.json.stage === "mfa-setup") {
    const s = await a.post("/api/auth/mfa/setup");
    expect(s.status).toBe(200);
    secrets.set(email, s.json.secret);
  }
  stepOffset = stepOffset === 0 ? -1 : stepOffset === -1 ? 1 : 0;
  await db().update(schema.users).set({ mfaLastStep: null }).where(eq(schema.users.email, email));
  const v = await a.post("/api/auth/mfa/verify", { code: code(secrets.get(email)!, stepOffset) });
  expect(v.status).toBe(200);
  return a;
}

const sessions = new Map<string, Agent>();
const session = async (email: string) => sessions.get(email) ?? sessions.set(email, await signIn(email)).get(email)!;

const userId = async (email: string) => (await db().select().from(schema.users).where(eq(schema.users.email, email)))[0]!.id;


const jpeg = (n = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]).toString("base64");
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]).toString("base64");

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
});

async function rpc(key: string, msg: unknown) {
  const res = await app.request("/api/mcp", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` },
    body: JSON.stringify(msg),
  });
  return { status: res.status, json: JSON.parse(await res.text()) };
}
const tool = (key: string, name: string, args: unknown = {}) => rpc(key, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const out = (r: { json: any }) => {
  const t = r.json.result.content[0].text as string;
  try {
    return JSON.parse(t);
  } catch {
    throw new Error(t);
  }
};

describe("inventory: product numbers, photos, codes", () => {
  it("every product has a unique number counting up from 1001, found by number, #number, Pnumber or SKU", async () => {
    const admin = await session("admin@akab.local");
    const a = (await admin.post("/api/store/products", { name: "Câble Cat6 3 pi", sku: "CAT6-3", priceCents: 500 })).json;
    const b = (await admin.post("/api/store/products", { name: "Câble Cat6 10 pi", sku: "CAT6-10", priceCents: 900 })).json;
    expect(a.number).toBeGreaterThanOrEqual(1001);
    expect(b.number).toBe(a.number + 1);
    const list = (await admin.get("/api/store")).json.products as any[];
    expect(new Set(list.map((p) => p.number)).size).toBe(list.length);
    expect(list.every((p) => Number.isInteger(p.number) && p.number >= 1001)).toBe(true);
    for (const code of [String(b.number), `#${b.number}`, `P${b.number}`, `p${b.number}`, "cat6-10", "CAT6-10"]) {
      const r = await admin.get(`/api/store/products/by-code/${encodeURIComponent(code)}`);
      expect(r.status, code).toBe(200);
      expect(r.json.id).toBe(b.id);
      expect(r.json.number).toBe(b.number);
      expect(r.json.unitPrice).toBe(9);
    }
    expect((await admin.get("/api/store/products/by-code/P99999")).json.error ?? (await admin.get("/api/store/products/by-code/P99999")).status).toBeTruthy();
    expect((await admin.get("/api/store/products/by-code/P99999")).status).toBe(404);
    // the ticket charge window's search finds it by number too, and the by-code route needs tickets.edit there
    const tech = await session("tech@akab.local");
    const found = (await tech.get(`/api/tickets/store-products?q=${encodeURIComponent("#" + a.number)}`)).json as any[];
    expect(found.map((p) => p.id)).toContain(a.id);
    expect((await tech.get(`/api/tickets/store-products/by-code/P${a.number}`)).json.id).toBe(a.id);
    expect((await tech.get("/api/tickets/store-products/by-code/nope-nope")).status).toBe(404);
    // an archived product is not offered to charge
    await admin.patch(`/api/store/products/${a.id}`, { active: false });
    expect((await tech.get(`/api/tickets/store-products/by-code/P${a.number}`)).status).toBe(404);
    // the number cannot be set by hand
    const keep = (await admin.patch(`/api/store/products/${b.id}`, { number: 5, name: "Câble Cat6 10 pi (renommé)" })).json;
    expect(keep.number).toBe(b.number);
  });

  it("photos: a good picture is kept, wrong bytes refused, a limit, delete, order and rights", async () => {
    const admin = await session("admin@akab.local");
    const p = (await admin.post("/api/store/products", { name: "Écran 24 po", priceCents: 20000 })).json;
    // a PNG labelled as JPEG is refused; so is a non-image type
    expect((await admin.post(`/api/store/products/${p.id}/photos`, { data: png(), mime: "image/jpeg" })).json.error).toBe("bad_image");
    expect((await admin.post(`/api/store/products/${p.id}/photos`, { data: jpeg(), mime: "image/gif" })).status).toBe(400);
    expect((await admin.post(`/api/store/products/${p.id}/photos`, { data: Buffer.alloc(5 * 1024 * 1024, 1).toString("base64"), mime: "image/jpeg" })).status).toBe(400);
    const one = await admin.post(`/api/store/products/${p.id}/photos`, { data: jpeg(), mime: "image/jpeg" });
    expect(one.status).toBe(201);
    const two = await admin.post(`/api/store/products/${p.id}/photos`, { data: png(), mime: "image/png" });
    expect(two.status).toBe(201);
    // the image is served with its own type, nosniff and a private cache
    const raw = await app.request(`/api/store/products/${p.id}/photos/${two.json.id}`, { headers: { host: "localhost", cookie: admin.cookie } });
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toBe("image/png");
    expect(raw.headers.get("x-content-type-options")).toBe("nosniff");
    expect(raw.headers.get("cache-control")).toContain("private");
    expect((await raw.arrayBuffer()).byteLength).toBe(40);
    // the list has no data; the first photo is the product's main picture
    const list = (await admin.get(`/api/store/products/${p.id}/photos`)).json as any[];
    expect(list.map((x) => x.id)).toEqual([one.json.id, two.json.id]);
    expect(list[0].data).toBeUndefined();
    const prod = () => admin.get("/api/store").then((r) => (r.json.products as any[]).find((x) => x.id === p.id));
    expect((await prod()).photoId).toBe(one.json.id);
    expect((await prod()).photoCount).toBe(2);
    // reorder, then the first changes
    expect((await admin.req("PUT", `/api/store/products/${p.id}/photos/order`, { ids: [two.json.id, one.json.id] })).status).toBe(200);
    expect((await prod()).photoId).toBe(two.json.id);
    // a technician has no inventory right by default: no photos, no upload
    const tech = await session("tech@akab.local");
    expect((await tech.get(`/api/store/products/${p.id}/photos`)).status).toBe(403);
    expect((await tech.post(`/api/store/products/${p.id}/photos`, { data: jpeg(), mime: "image/jpeg" })).status).toBe(403);
    expect((await tech.del(`/api/store/products/${p.id}/photos/${one.json.id}`)).status).toBe(403);
    // the limit is 12
    for (let i = 0; i < 10; i++) expect((await admin.post(`/api/store/products/${p.id}/photos`, { data: jpeg(), mime: "image/jpeg" })).status).toBe(201);
    expect((await admin.post(`/api/store/products/${p.id}/photos`, { data: jpeg(), mime: "image/jpeg" })).json.error).toBe("too_many_photos");
    // delete one, audited; another product's photo id answers 404
    expect((await admin.del(`/api/store/products/${p.id}/photos/${one.json.id}`)).status).toBe(200);
    expect((await admin.del(`/api/store/products/${p.id}/photos/${one.json.id}`)).status).toBe(404);
    const other = (await admin.post("/api/store/products", { name: "Autre", priceCents: 1 })).json;
    expect((await admin.get(`/api/store/products/${other.id}/photos/${two.json.id}`)).status).toBe(404);
    const rows = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "store.photo_removed"));
    expect(rows.length).toBeGreaterThan(0);
  });

  it("Claude tools: get_product, update_product, adjust_stock and the photo link", async () => {
    const admin = await session("admin@akab.local");
    const mk = async (name: string, permissions: string[], write: boolean) => (await admin.post("/api/admin/api-keys", { name, permissions, write })).json.key as string;
    const rw = await mk("Claude entrepôt", ["store.view", "store.manage", "tickets.view", "tickets.edit"], true);
    const ro = await mk("Claude lecture entrepôt", ["store.view", "tickets.edit"], false);
    const loc = (await admin.post("/api/store/locations", { name: "Entrepôt test" })).json;
    const p = (await admin.post("/api/store/products", { name: "Souris sans fil", sku: "MOUSE-1", priceCents: 2500, costCents: 1200 })).json;
    await admin.post(`/api/store/products/${p.id}/receive`, { locationId: loc.id, quantity: 5, unitCostCents: 1200 });

    const names = async (k: string) => ((await rpc(k, { jsonrpc: "2.0", id: 4, method: "tools/list" })).json.result.tools as any[]).map((t) => t.name);
    expect(await names(ro)).toContain("get_product");
    expect(await names(ro)).not.toContain("update_product");
    expect(await names(ro)).not.toContain("adjust_stock");
    expect(await names(rw)).toEqual(expect.arrayContaining(["get_product", "update_product", "adjust_stock", "create_product"]));

    for (const ref of [p.id, String(p.number), `P${p.number}`, "mouse-1"]) {
      const g = out(await tool(rw, "get_product", { product: ref }));
      expect(g.id).toBe(p.id);
      expect(g.number).toBe(p.number);
      expect(g.total).toBe(5);
      expect(g.photoUploadUrl).toMatch(new RegExp(`/store\\?product=${p.id}&photo=1$`));
    }
    // update: only the fields given change, prices in dollars
    const u = out(await tool(rw, "update_product", { product: `#${p.number}`, price: 29.99, category: "Périphériques" }));
    expect(u.product.price).toBe(29.99);
    expect(u.product.cost).toBe(12);
    expect(u.product.category).toBe("Périphériques");
    expect((await tool(ro, "update_product", { product: p.id, price: 1 })).json.result?.isError ?? true).toBe(true);
    // stock: delta, then count; refused below zero; one of delta / count only
    const d = out(await tool(rw, "adjust_stock", { product: p.id, location: "entrepôt TEST", delta: -2 }));
    expect([d.before, d.after]).toEqual([5, 3]);
    const c = out(await tool(rw, "adjust_stock", { product: p.id, location: loc.id, count: 10, note: "inventaire" }));
    expect([c.before, c.after]).toEqual([3, 10]);
    expect((await tool(rw, "adjust_stock", { product: p.id, location: loc.id, delta: -50 })).json.result.isError).toBe(true);
    expect((await tool(rw, "adjust_stock", { product: p.id, location: loc.id })).json.result.isError).toBe(true);
    expect((await tool(rw, "adjust_stock", { product: p.id, location: "nulle part", delta: 1 })).json.result.isError).toBe(true);
    expect((await tool(rw, "get_product", { product: "P999999" })).json.result.isError).toBe(true);
    // search and create answer with the number and the photo link
    const s = out(await tool(rw, "search_products", { q: `P${p.number}` }));
    expect(s[0].id).toBe(p.id);
    expect(s[0].number).toBe(p.number);
    expect(s[0].photoUploadUrl).toContain(`product=${p.id}`);
    const cr = out(await tool(rw, "create_product", { name: "Clavier", price: 40 }));
    expect(cr.product.number).toBeGreaterThan(p.number);
    expect(cr.product.photoUploadUrl).toContain(cr.product.id);
  });
});
