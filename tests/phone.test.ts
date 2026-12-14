import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { hashPassword } = await import("../server/lib/crypto.ts");
const { ticketSource } = await import("../server/lib/ticketSource.ts");
const { dialable, lastTen, validWss, validIce } = await import("../server/lib/phone.ts");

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
  return { status: res.status, text, json, headers: res.headers };
}
async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await app.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}

let admin = "";
let tech = "";
let viewer = "";
let techId = "";

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  const [role] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "viewer"));
  await db().insert(schema.users).values({ email: "viewer@phone.example", name: "Lecteur", kind: "staff", roleId: role.id, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  viewer = await signIn("viewer@phone.example");
  const [u] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
  techId = u.id;
});

describe("VoIP: helpers", () => {
  it("only accepts a plain secure WebSocket address and real STUN / TURN servers", () => {
    expect(validWss("wss://pbx.example.com:8089/ws")).toBe(true);
    for (const bad of ["ws://pbx.example.com/ws", "https://pbx.example.com", "wss://u:p@pbx.example.com/ws", "wss://pbx.example.com/ws?x=1", "wss://", "javascript:alert(1)"]) expect(validWss(bad)).toBe(false);
    expect(validIce("stun:stun.l.google.com:19302")).toBe(true);
    expect(validIce("turn:turn.example.com:3478?transport=tcp")).toBe(true);
    expect(validIce("http://evil.example.com")).toBe(false);
    expect(validIce("turn:host;rm -rf")).toBe(false);
  });
  it("dials 10-digit numbers with the outside prefix, and extensions as they are", () => {
    expect(dialable("(450) 834-3344", "9")).toBe("94508343344");
    expect(dialable("+1 450 834 3344", "")).toBe("4508343344");
    expect(dialable("1042", "9")).toBe("1042");
    expect(dialable("*97", "9")).toBe("*97");
    expect(lastTen("+1 (450) 834-3344")).toBe("4508343344");
  });
});

describe("VoIP: settings and extensions", () => {
  it("only phone.manage sets the PBX up; the secret and the TURN password are sealed and never listed", async () => {
    expect((await call("GET", "/api/admin/phone", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/admin/phone", { cookie: viewer })).status).toBe(403);
    const base = { enabled: true, wssUrl: "wss://pbx.example.com:8089/ws", domain: "pbx.example.com", stun: ["stun:stun.l.google.com:19302"], turnUrl: "turn:turn.example.com:3478", turnUser: "u", turnCredential: "TURN-SECRET-123", dialPrefix: "9" };
    expect((await call("PUT", "/api/admin/phone", { cookie: tech, body: base })).status).toBe(403);
    expect((await call("PUT", "/api/admin/phone", { cookie: admin, body: { ...base, wssUrl: "ws://pbx.example.com/ws" } })).json.error).toBe("phone_bad_wss");
    expect((await call("PUT", "/api/admin/phone", { cookie: admin, body: { ...base, stun: ["http://x.example.com"] } })).json.error).toBe("phone_bad_ice");
    expect((await call("PUT", "/api/admin/phone", { cookie: admin, body: { ...base, domain: "" } })).json.error).toBe("phone_incomplete");
    const saved = await call("PUT", "/api/admin/phone", { cookie: admin, body: base });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ enabled: true, ready: true, hasTurnCredential: true, dialPrefix: "9" });
    expect(saved.text).not.toContain("TURN-SECRET-123");
    const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "freepbx"));
    expect(row.secret).toBeTruthy();
    expect(row.secret).not.toContain("TURN-SECRET-123");
    expect(JSON.stringify(row.config)).not.toContain("TURN-SECRET-123");
    // saving again without a password keeps the saved one
    const again = await call("PUT", "/api/admin/phone", { cookie: admin, body: { ...base, turnCredential: undefined } });
    expect(again.json.hasTurnCredential).toBe(true);
  });

  it("opens the page to the PBX's WebSocket address, and to no other", async () => {
    const r = await call("GET", "/api/me", { cookie: tech });
    const csp = r.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src 'self' https://pbx.example.com:8089".replace("https:", "wss:"));
  });

  it("gives an extension to one technician, each extension to one person only, and lists no secret", async () => {
    expect((await call("PUT", `/api/admin/phone/extensions/${techId}`, { cookie: tech, body: { extension: "1042", secret: "s3cret-SIP-pass" } })).status).toBe(403);
    expect((await call("PUT", `/api/admin/phone/extensions/${techId}`, { cookie: admin, body: { extension: "1042" } })).json.error).toBe("phone_secret_required");
    expect((await call("PUT", `/api/admin/phone/extensions/${techId}`, { cookie: admin, body: { extension: "10 42", secret: "x" } })).json.error).toBe("phone_bad_extension");
    expect((await call("PUT", `/api/admin/phone/extensions/${techId}`, { cookie: admin, body: { extension: "1042-W", secret: "s3cret-SIP-pass" } })).status).toBe(200);
    const [adm] = await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local"));
    expect((await call("PUT", `/api/admin/phone/extensions/${adm.id}`, { cookie: admin, body: { extension: "1042-W", secret: "other" } })).json.error).toBe("phone_extension_taken");
    const list = await call("GET", "/api/admin/phone/extensions", { cookie: admin });
    expect(list.json.find((p: any) => p.id === techId).extension).toBe("1042-W");
    expect(list.text).not.toContain("s3cret-SIP-pass");
    // one person's extension (the user sheet's Téléphone tab)
    expect((await call("GET", `/api/admin/phone/extensions/${techId}`, { cookie: admin })).json).toEqual({ extension: "1042-W" });
    expect((await call("GET", `/api/admin/phone/extensions/${techId}`, { cookie: tech })).status).toBe(403);
    expect((await call("GET", `/api/admin/phone/extensions/${adm.id}`, { cookie: admin })).json).toEqual({ extension: null });
    const [row] = await db().select().from(schema.phoneExtensions).where(eq(schema.phoneExtensions.userId, techId));
    expect(row.secret).not.toContain("s3cret-SIP-pass");
    // changing the number alone keeps the secret
    expect((await call("PUT", `/api/admin/phone/extensions/${techId}`, { cookie: admin, body: { extension: "1043-W" } })).status).toBe(200);
    expect((await call("GET", "/api/phone/config", { cookie: tech })).json.secret).toBe("s3cret-SIP-pass");
  });
});

describe("VoIP: the softphone's own credentials and the caller's card", () => {
  it("hands each technician only their own extension, refuses roles without phone.use, and says what is missing", async () => {
    expect((await call("GET", "/api/phone/config", { cookie: viewer })).status).toBe(403);
    expect((await call("GET", "/api/phone/lookup?number=4508343344", { cookie: viewer })).status).toBe(403);
    // the administrator has no extension: nothing of the technician's leaks
    const mine = await call("GET", "/api/phone/config", { cookie: admin });
    expect(mine.json).toEqual({ ready: false, reason: "phone_no_extension" });
    const theirs = await call("GET", "/api/phone/config", { cookie: tech });
    expect(theirs.headers.get("cache-control")).toContain("no-store");
    expect(theirs.json).toMatchObject({ ready: true, wssUrl: "wss://pbx.example.com:8089/ws", domain: "pbx.example.com", extension: "1043-W", dialPrefix: "9" });
    expect(theirs.json.iceServers).toEqual(expect.arrayContaining([{ urls: ["turn:turn.example.com:3478"], username: "u", credential: "TURN-SECRET-123" }]));
    // switched off: not ready for anyone
    await call("PUT", "/api/admin/phone", { cookie: admin, body: { enabled: false, wssUrl: "wss://pbx.example.com:8089/ws", domain: "pbx.example.com", stun: [], turnUrl: "", turnUser: "", dialPrefix: "" } });
    expect((await call("GET", "/api/phone/config", { cookie: tech })).json.reason).toBe("phone_not_configured");
  });

  it("finds the contact, the client and the latest tickets of a number, and says nothing about an unknown one", async () => {
    const src = await ticketSource({ all: true });
    const companies = await src.companies();
    let hit: { phone: string; companyId: number; name: string } | null = null;
    for (const c of companies) {
      const p = (await src.contacts(c.id)).find((x) => x.phone && x.phone.replace(/\D/g, "").length >= 10);
      if (p) {
        hit = { phone: p.phone!, companyId: c.id, name: p.name };
        break;
      }
    }
    expect(hit).not.toBeNull();
    const known = await call("GET", `/api/phone/lookup?number=${encodeURIComponent(hit!.phone)}`, { cookie: tech });
    expect(known.status).toBe(200);
    expect(known.json.known).toBe(true);
    expect(known.json.client.companyId).toBe(hit!.companyId);
    expect(known.json.contact.name).toBe(hit!.name);
    expect(known.json.tickets.length).toBeLessThanOrEqual(5);
    expect(typeof known.json.openCount).toBe("number");
    for (const t of known.json.tickets) expect(Object.keys(t).sort()).toEqual(["contact", "createdAt", "id", "number", "status", "statusKind", "statusLabel", "theirs", "title"]);
    const unknown = await call("GET", "/api/phone/lookup?number=5559998888", { cookie: tech });
    expect(unknown.json).toEqual({ known: false, tickets: [], openCount: 0 });
    expect((await call("GET", "/api/phone/lookup?number=12", { cookie: tech })).json.known).toBe(false);
  });
});

describe("VoIP.ms (voice) integration card", () => {
  it("is separate from the texts, sealed, master-administrator only, read only, and tells what VoIP.ms refused", async () => {
    const urls: string[] = [];
    let mode: "ok" | "ip" = "ok";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const u = String(url);
        urls.push(u);
        if (mode === "ip") return new Response(JSON.stringify({ status: "ip_not_enabled" }), { status: 200 });
        if (u.includes("method=getBalance")) return new Response(JSON.stringify({ status: "success", balance: { current_balance: "42.50" } }), { status: 200 });
        if (u.includes("method=getDIDsInfo")) return new Response(JSON.stringify({ status: "success", dids: [{ did: "4508343344" }, { did: "5145550000" }] }), { status: 200 });
        return new Response("{}", { status: 404 });
      }),
    );
    try {
      expect((await call("GET", "/api/admin/phone/voipms", { cookie: tech })).status).toBe(403);
      expect((await call("PUT", "/api/admin/phone/voipms", { cookie: tech, body: { enabled: true, username: "a@b.ca", password: "x" } })).status).toBe(403);
      expect((await call("PUT", "/api/admin/phone/voipms", { cookie: admin, body: { enabled: true, username: "", password: "x" } })).json.error).toBe("voipms_incomplete");
      const saved = await call("PUT", "/api/admin/phone/voipms", { cookie: admin, body: { enabled: true, username: "compte@akab.ca", password: "API-SECRET-PASS" } });
      expect(saved.json).toMatchObject({ enabled: true, ready: true, hasPassword: true, username: "compte@akab.ca" });
      expect(saved.text).not.toContain("API-SECRET-PASS");
      const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "voipms.voice"));
      expect(row.secret).toBeTruthy();
      expect(row.secret).not.toContain("API-SECRET-PASS");
      expect(JSON.stringify(row.config)).not.toContain("API-SECRET-PASS");
      // the text-message card is untouched
      const [sms] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "voipms"));
      expect(sms?.secret ?? null).not.toBe(row.secret);
      const ok = await call("POST", "/api/admin/phone/voipms/test", { cookie: admin, body: {} });
      expect(ok.json).toMatchObject({ ok: true, balance: "42.50", dids: 2 });
      // only reads: balance and numbers
      expect(urls.every((u) => /method=(getBalance|getDIDsInfo)\b/.test(u))).toBe(true);
      mode = "ip";
      expect((await call("POST", "/api/admin/phone/voipms/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: false, error: "api", detail: "ip_not_enabled" });
      expect((await call("GET", "/api/admin/phone/voipms", { cookie: admin })).json.lastTest).toMatchObject({ ok: false, detail: "ip_not_enabled" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("VoIP: the call log", () => {
  it("keeps each call for its person only, finds who it was, ties a ticket, and refuses others", async () => {
    await call("PUT", "/api/admin/phone", { cookie: admin, body: { enabled: true, wssUrl: "wss://pbx.example.com:8089/ws", domain: "pbx.example.com", stun: [], turnUrl: "", turnUser: "", dialPrefix: "9" } });
    const src = await ticketSource({ all: true });
    let phone = "";
    let companyId = 0;
    for (const c of await src.companies()) {
      const p = (await src.contacts(c.id)).find((x) => x.phone && x.phone.replace(/\D/g, "").length >= 10);
      if (p) {
        phone = p.phone!;
        companyId = c.id;
        break;
      }
    }
    const now = new Date();
    const row = { direction: "in", number: phone, name: "", outcome: "answered", startedAt: now.toISOString(), answeredAt: new Date(now.getTime() + 2000).toISOString(), endedAt: new Date(now.getTime() + 62000).toISOString() };
    expect((await call("POST", "/api/phone/calls", { cookie: viewer, body: row })).status).toBe(403);
    const made = await call("POST", "/api/phone/calls", { cookie: tech, body: row });
    expect(made.status).toBe(201);
    // the same call twice is one row
    expect((await call("POST", "/api/phone/calls", { cookie: tech, body: row })).json.duplicate).toBe(true);
    expect((await call("POST", "/api/phone/calls", { cookie: tech, body: { ...row, startedAt: "yesterday" } })).status).toBe(400);
    const list = await call("GET", "/api/phone/calls", { cookie: tech });
    expect(list.json).toHaveLength(1);
    expect(list.json[0]).toMatchObject({ number: phone, outcome: "answered", durationSec: 60, companyId });
    expect(list.json[0].clientName).toBeTruthy();
    // someone else sees none of it; only a phone manager asks for another person's log
    expect((await call("GET", "/api/phone/calls", { cookie: admin })).json).toHaveLength(0);
    const techId = (await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local")))[0]?.id;
    if (techId) {
      expect((await call("GET", `/api/phone/calls?userId=${techId}`, { cookie: admin })).json).toHaveLength(1);
      expect((await call("GET", `/api/phone/calls?userId=${techId}`, { cookie: viewer })).status).toBe(403);
    }
    // a ticket the person can see is tied to the call; only the owner may do it
    const t = (await src.list())[0];
    expect((await call("PATCH", `/api/phone/calls/${made.json.id}`, { cookie: admin, body: { ticketId: t.id } })).status).toBe(404);
    expect((await call("PATCH", `/api/phone/calls/${made.json.id}`, { cookie: tech, body: { ticketId: t.id } })).status).toBe(200);
    expect((await call("GET", "/api/phone/calls", { cookie: tech })).json[0].ticketNumber).toBe(t.number);
  });
});
