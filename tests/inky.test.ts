import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq } = await import("drizzle-orm");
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
  return { status: res.status, text, json };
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

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

describe("INKY (email security)", () => {
  it("is sealed, reads every client team with the key, checks the team of the address, and only changes the lists", async () => {
    const calls: { url: string; method: string; key: string | null; body: any }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init: RequestInit = {}) => {
        const u = String(url);
        calls.push({ url: u, method: init.method ?? "GET", key: (init.headers as Record<string, string> | undefined)?.["x-api-key"] ?? null, body: init.body ? JSON.parse(String(init.body)) : null });
        if (u.includes("/v1/me")) return json({ team_id: "$akab-msp", scope_type: "org", key_type: "custom", permissions: {}, status: "active" });
        if (u.includes("/v1/teams"))
          return json({
            teams: [
              { team_id: "$akab-msp", kind: "org", parent_team_id: null, team_label: "AKAB MSP", disabled: false, domains: [] },
              { team_id: "client-a", kind: "team", parent_team_id: "$akab-msp", team_label: "Client A", disabled: false, domains: ["a.example"] },
              { team_id: "akab", kind: "team", parent_team_id: "$akab-msp", team_label: "akab", disabled: false, domains: ["akab.ca"] },
            ],
            pagination: { next_cursor: null, limit: 100 },
          });
        if (u.includes("/statistics/result_categories")) return json({ result_categories: [{ date: "2026-12-01", result_category: "danger", count: 2 }, { date: "2026-12-01", result_category: "neutral", count: 5 }] });
        if (u.includes("/statistics")) return json({ days: [{ date: "2026-12-01", neutral: 5, caution: 3, danger: 2 }, { date: "2026-12-02", neutral: 4, caution: 1, danger: 0 }] });
        if (u.includes("/v1/usage")) return json({ summary: { total_billable_mailboxes: 9 }, is_trial: false, teams: [{ team_id: "akab", team_name: "akab", billable_mailbox_count: 4, product_skus: [] }], pagination: { next_cursor: null, limit: 100 } });
        if (u.includes("/reported_mail")) return json({ records: [{ id: "r1", status: "open", severity: "high", item_count: 1, items: [{ sender: "x@bad.example", reports: [{ label: "phish", contact_email: "u@akab.ca", comment: "weird" }] }] }], pagination: { next_cursor: null, limit: 100 } });
        if (u.includes("/messages")) return json({ messages: [{ rfc822_message_id: "<m1>", received_at: "2026-12-02T10:00:00Z", subject: "Facture", sender: { email: "x@bad.example", display_name: "X" }, recipients: ["u@akab.ca"], threat_level: "danger", reasons: [{ code: "phish", label: "Phishing" }], delivery_target: "admin_quarantine", has_attachments: true, link_count: 2, reports: { open: 1, confirmed: 0, rejected: 0 } }], pagination: { next_cursor: "abc", limit: 50 } });
        if (u.includes("/allow_list") && (init.method ?? "GET") === "GET") return json({ allow_list: [{ shape: "sender", id: "al1", result_type: "*", result_type_label: "Allow all", enabled: true, inherited: false, sender: "ok@partner.example", include_subdomains: false }], pagination: { next_cursor: null, limit: 100 } });
        if (u.includes("/block_list") && (init.method ?? "GET") === "GET") return json({ block_list: [{ id: "bl1", result_type: "blocked_sender", result_type_label: "Blocked sender", from_domain: "spam.example", enabled: true, inherited: true }], pagination: { next_cursor: null, limit: 100 } });
        if (u.includes("/vips") && (init.method ?? "GET") === "GET") return json({ vips: [{ id: "v1", first_name: "Jo", last_name: "Boss", email: "jo@akab.ca" }], pagination: { next_cursor: null, limit: 100 } });
        if (init.method === "DELETE") return new Response(null, { status: 204 });
        if (init.method === "POST") return json({ id: "new" }, 201);
        return json({}, 404);
      }),
    );
    try {
      // the right to look and the right to set it up
      expect((await call("GET", "/api/inky/status", { cookie: client })).status).toBe(403);
      expect((await call("GET", "/api/admin/inky", { cookie: tech })).status).toBe(403);
      expect((await call("PUT", "/api/admin/inky", { cookie: tech, body: { enabled: true, apiKey: "inky_ext_SECRET1" } })).status).toBe(403);
      expect((await call("GET", "/api/inky/status", { cookie: tech })).json).toMatchObject({ ready: false });
      expect((await call("GET", "/api/inky/teams", { cookie: tech })).status).toBe(409);

      const saved = await call("PUT", "/api/admin/inky", { cookie: admin, body: { enabled: true, region: "us", apiKey: "inky_ext_SECRET1" } });
      expect(saved.json).toMatchObject({ enabled: true, hasKey: true, ready: true, region: "us" });
      expect(saved.text).not.toContain("inky_ext_SECRET1");
      const [row] = await db().select().from(schema.integrations).where(eq(schema.integrations.provider, "inky"));
      expect(row.secret).toBeTruthy();
      expect(row.secret).not.toContain("inky_ext_SECRET1");
      expect(JSON.stringify(row.config)).not.toContain("inky_ext_SECRET1");
      expect((await call("POST", "/api/admin/inky/test", { cookie: admin, body: {} })).json).toMatchObject({ ok: true, teams: 2, scope: "org" });

      // AKAB's own team comes first (found by its name), the organization node is listed but is not a client
      const teams = await call("GET", "/api/inky/teams", { cookie: tech });
      expect(teams.json.own).toBe("akab");
      expect(teams.json.teams.map((t: any) => t.id)).toEqual(["$akab-msp", "client-a", "akab"]);
      expect(teams.text).not.toContain("inky_ext_SECRET1");

      // the team of the address must be one of the key's teams
      expect((await call("GET", "/api/inky/teams/not-a-team/overview", { cookie: tech })).status).toBe(404);
      expect((await call("GET", "/api/inky/teams/..%2Fadmin/overview", { cookie: tech })).status).toBe(400);

      const ov = await call("GET", "/api/inky/teams/client-a/overview?days=30", { cookie: tech });
      expect(ov.status).toBe(200);
      expect(ov.json.totals).toEqual({ neutral: 9, caution: 4, danger: 2, total: 15 });
      expect(ov.json.categories[0]).toEqual({ category: "neutral", count: 5 });
      expect(ov.json.reportedOpen).toBe(1);

      const msgs = await call("GET", "/api/inky/teams/client-a/messages?threat=danger&sender=x@bad.example", { cookie: tech });
      expect(msgs.json.messages[0]).toMatchObject({ subject: "Facture", threat: "danger", delivery: "admin_quarantine", attachments: true, links: 2, senderEmail: "x@bad.example" });
      expect(msgs.json.next).toBe("abc");
      expect(calls.some((c) => c.url.includes("/messages") && c.url.includes("threat_level=danger") && c.url.includes("sender=x%40bad.example"))).toBe(true);
      expect((await call("GET", "/api/inky/teams/client-a/messages?sender=not-an-email", { cookie: tech })).status).toBe(400);

      const qr = await call("GET", "/api/inky/teams/client-a/quarantine?days=7", { cookie: tech });
      expect(qr.status).toBe(200);
      expect(qr.json).toMatchObject({ user: 1, admin: 1, days: 7, more: true });
      expect(calls.some((c) => c.url.includes("delivery_target=user_quarantine")) && calls.some((c) => c.url.includes("delivery_target=admin_quarantine"))).toBe(true);
      expect((await call("GET", "/api/inky/teams/nope/quarantine", { cookie: tech })).status).toBe(404);
      const rep = await call("GET", "/api/inky/teams/client-a/reported", { cookie: tech });
      expect(rep.json.records[0]).toMatchObject({ id: "r1", severity: "high", sender: "x@bad.example", reporters: ["u@akab.ca"], labels: ["phish"] });

      const lists = await call("GET", "/api/inky/teams/client-a/lists", { cookie: tech });
      expect(lists.json.allow[0]).toMatchObject({ id: "al1", value: "ok@partner.example" });
      expect(lists.json.block[0]).toMatchObject({ id: "bl1", value: "spam.example", inherited: true });
      expect(lists.json.vips[0]).toMatchObject({ id: "v1", name: "Jo Boss", email: "jo@akab.ca" });
      expect((await call("GET", "/api/inky/usage", { cookie: tech })).json).toMatchObject({ total: 9 });

      // a technician looks; changing the lists needs inky.manage (administrators)
      expect((await call("POST", "/api/inky/teams/client-a/vips", { cookie: tech, body: { firstName: "A", lastName: "B", email: "a@b.example" } })).status).toBe(403);
      expect((await call("DELETE", "/api/inky/teams/client-a/block/bl1", { cookie: tech })).status).toBe(403);
      expect((await call("POST", "/api/inky/teams/client-a/vips", { cookie: admin, body: { firstName: "A", lastName: "B", email: "a@b.example" } })).status).toBe(201);
      expect((await call("POST", "/api/inky/teams/client-a/block", { cookie: admin, body: { kind: "domain", value: "bad.example" } })).status).toBe(201);
      expect((await call("POST", "/api/inky/teams/client-a/allow", { cookie: admin, body: { kind: "sender", value: "ok@partner.example" } })).status).toBe(201);
      expect((await call("DELETE", "/api/inky/teams/client-a/vips/v1", { cookie: admin })).status).toBe(200);
      expect((await call("POST", "/api/inky/teams/client-a/block", { cookie: admin, body: { kind: "domain", value: "not a domain" } })).status).toBe(400);
      const posted = calls.filter((c) => c.method === "POST");
      expect(posted.find((c) => c.url.endsWith("/block_list"))?.body).toMatchObject({ result_type: "blocked_sender", from_domain: "bad.example", from_email: null, enabled: true });
      expect(posted.find((c) => c.url.endsWith("/allow_list"))?.body).toMatchObject({ result_type: "*", sender: "ok@partner.example", domain: null });
      const audit = await db().select().from(schema.auditLog);
      expect(audit.some((a) => a.action === "inky.vip_added")).toBe(true);

      // always the key, only INKY's host, and never anything but the lists is written
      expect(calls.every((c) => c.key === "inky_ext_SECRET1" && c.url.startsWith("https://api.inkyphishfence.com/"))).toBe(true);
      expect(calls.filter((c) => c.method !== "GET").every((c) => /\/(vips|block_list|allow_list)(\/|$)/.test(new URL(c.url).pathname))).toBe(true);

      // the EU region uses its own host
      await call("PUT", "/api/admin/inky", { cookie: admin, body: { enabled: true, region: "eu" } });
      calls.length = 0;
      expect((await call("GET", "/api/inky/teams", { cookie: tech })).status).toBe(200);
      expect(calls[0].url.startsWith("https://api.eu.inkyphishfence.com/")).toBe(true);

      // an own team picked by hand wins
      await call("PUT", "/api/admin/inky", { cookie: admin, body: { enabled: true, region: "eu", ownTeamId: "client-a" } });
      expect((await call("GET", "/api/inky/teams", { cookie: tech })).json.own).toBe("client-a");

      // INKY refusing the key is a clear error, not a crash
      (await import("../server/lib/inky.ts")).forgetInkyCache();
      vi.stubGlobal("fetch", vi.fn(async () => json({}, 401)));
      const bad = await call("GET", "/api/inky/teams", { cookie: tech });
      expect(bad.status).toBe(401);
      expect(bad.json.error).toBe("inky_unauthorized");
    } finally {
      vi.unstubAllGlobals();
      (await import("../server/lib/inky.ts")).forgetInkyCache();
      await db().delete(schema.integrations).where(eq(schema.integrations.provider, "inky"));
    }
  });
});
