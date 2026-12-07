import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const LINKED = "11111111-1111-4111-8111-111111111111";
const SENDER = "aaaaaaaa-0000-4000-8000-000000000001"; // plain user
const PRIV = "aaaaaaaa-0000-4000-8000-000000000002"; // Global Administrator
const BG = "aaaaaaaa-0000-4000-8000-000000000003"; // break-glass looking
const RECIP = "bbbbbbbb-0000-4000-8000-000000000001";

const caps = { mail_forensics: { ok: true }, mail_purge: { ok: true } };
const state = { demo: false, caps: caps as Record<string, { ok: boolean }> };
const view = (id: string) => ({ id, name: id === "own" ? "AKAB" : "Client X", kind: id === "own" ? "own" : "linked", clientId: null, clientName: null, tenantId: "t", domain: null, enabled: true, ready: true, capabilities: state.caps, lastCollectAt: null, lastError: null, openAlerts: 0, criticalAlerts: 0, score: null });

const settings = {
  alerting: { enabled: true, ticketMinSeverity: "high", popupMinSeverity: "critical", channels: { email: true, sms: false, teams: false }, recipients: [] },
  playbooks: { enabled: true, mode: "watch" as "watch" | "act", minSeverity: "critical", maxPerHour: 5, includePrivileged: false, rules: { risky_user: ["revoke_sessions", "force_password_change"], inbox_rule_forward: ["delete_inbox_rule", "revoke_sessions"] } as Record<string, string[]> },
  purgeEnabled: false,
};
const ticketNote = vi.fn(async () => undefined);
const gAction = vi.fn(async () => ({}));

const mgSentItems = vi.fn(async (): Promise<any[]> => []);
const mgFind = vi.fn(async (): Promise<any[]> => []);
const mgDelete = vi.fn(async () => undefined);
const mgDomains = vi.fn(async () => ["corp.test"]);
const mgResolveUser = vi.fn(async (): Promise<string | null> => RECIP);

vi.mock("../server/lib/itdr/tenants.ts", () => ({
  tenantView: async (id: string) => (id === "own" || id === LINKED ? view(id) : null),
  credsOf: async (id: string) => (id === "own" || id === LINKED ? { tenantId: "t", clientId: "c", clientSecret: "S" } : null),
  isDemoOwn: async () => state.demo,
}));
vi.mock("../server/lib/itdr/graph.ts", () => ({ gAction, isPrivileged: (r: string[]) => r.includes("Global Administrator") }));
vi.mock("../server/lib/itdr/mailGraph.ts", () => ({
  mgSentItems,
  mgFind,
  mgDelete,
  mgDomains,
  mgResolveUser,
  validInternetId: (k: string) => /^<[^<>\s]+>$/.test(k),
}));
vi.mock("../server/lib/itdr/alerting.ts", () => ({ getSettings: async () => settings, ticketNote }));

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { loadAuth } = await import("../server/lib/auth.ts");
const { sameOriginJson, resetRateLimit } = await import("../server/lib/http.ts");
const { itdrResponseRoutes } = await import("../server/routes/itdrResponse.ts");
const { createApp } = await import("../server/app.ts");
const { runPlaybooks } = await import("../server/lib/itdr/playbooks.ts");
const { Hono } = await import("hono");
const { HTTPException } = await import("hono/http-exception");
const { eq, and } = await import("drizzle-orm");

const PASSWORD = "akab-dev-password";
let login: ReturnType<typeof createApp>;
let app: InstanceType<typeof Hono>;
let admin = "";
let tech = "";
let n = 0;

async function signIn(email: string): Promise<string> {
  resetRateLimit("login:ip:unknown");
  const res = await login.request("/api/auth/login", { method: "POST", headers: { host: "localhost", origin: "http://localhost", "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  expect(res.status).toBe(200);
  return `akab_session=${res.headers.getSetCookie().join(";").match(/akab_session=([^;]+)/)![1]}`;
}
async function call(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const res = await app.request(`/api/itdr${path}`, {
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

async function newAlert(p: { kind?: string; severity?: string; userId?: string | null; upn?: string | null; detail?: Record<string, unknown> }) {
  const [a] = await db()
    .insert(schema.itdrAlerts)
    .values({ tenant: "own", kind: p.kind ?? "risky_user", severity: p.severity ?? "critical", title: "t", userId: p.userId === undefined ? SENDER : p.userId, upn: p.upn ?? "bob@corp.test", detail: p.detail ?? {}, fingerprint: `fp-${++n}` })
    .returning();
  return a.id;
}
const logOf = async (alertId: string) => db().select().from(schema.itdrActionLog).where(eq(schema.itdrActionLog.alertId, alertId));

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  login = createApp();
  app = new Hono();
  app.onError((err, c) => (err instanceof HTTPException ? c.json({ error: err.message }, err.status) : c.json({ error: "server_error" }, 500)));
  app.use("*", sameOriginJson);
  app.use("*", loadAuth);
  app.route("/api/itdr", itdrResponseRoutes);
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  const mk = (id: string, upn: string, roles: string[] = []) => ({ id, upn, name: upn, enabled: true, createdAt: new Date().toISOString(), lastSignInAt: null, isGuest: false, roles, mfaRegistered: true, methods: [], riskLevel: "none", riskState: "none" });
  await db().insert(schema.itdrSnapshots).values({ tenant: "own", users: [mk(SENDER, "bob@corp.test"), mk(PRIV, "root@corp.test", ["Global Administrator"]), mk(BG, "breakglass1@corp.test")], rules: [], grants: [], policies: [], checks: [], score: 70 });
});

beforeEach(() => {
  state.demo = false;
  state.caps = caps;
  settings.purgeEnabled = false;
  settings.playbooks.enabled = true;
  settings.playbooks.mode = "watch";
  settings.playbooks.minSeverity = "critical";
  settings.playbooks.maxPerHour = 5;
  settings.playbooks.includePrivileged = false;
  for (const f of [ticketNote, gAction, mgSentItems, mgFind, mgDelete, mgDomains, mgResolveUser]) f.mockClear();
  mgDomains.mockImplementation(async () => ["corp.test"]);
  mgResolveUser.mockImplementation(async () => RECIP);
  mgSentItems.mockImplementation(async () => []);
  mgFind.mockImplementation(async () => []);
});

describe("ITDR response routes: permissions", () => {
  it("nobody anonymous; technicians only read the action log", async () => {
    expect((await call("GET", `/tenants/own/users/${SENDER}/sent`)).status).toBe(401);
    expect((await call("GET", `/tenants/own/users/${SENDER}/sent`, { cookie: tech })).status).toBe(403);
    expect((await call("POST", `/tenants/own/users/${SENDER}/purge`, { cookie: tech, body: { confirm: true, internetMessageIds: ["<a@b>"] } })).status).toBe(403);
    expect((await call("GET", "/tenants/own/actions", { cookie: tech })).status).toBe(200);
    expect((await call("GET", "/tenants/nope/actions", { cookie: tech })).status).toBe(404);
  });
});

describe("sent mail", () => {
  it("says it is not capable when the permission is missing, without calling Graph", async () => {
    state.caps = {};
    const r = await call("GET", `/tenants/${LINKED}/users/${SENDER}/sent?hours=24`, { cookie: admin });
    expect(r.json).toEqual({ items: [], capable: false });
    expect(mgSentItems).not.toHaveBeenCalled();
  });

  it("lists metadata split internal / external and clamps the hours", async () => {
    mgSentItems.mockImplementation(async () => [{ id: "m1", internetMessageId: "<1@x>", sentAt: "2026-12-07T10:00:00Z", subject: "Hello", to: ["a@corp.test", "z@gmail.com"], cc: [], bcc: ["b@corp.test"], hasAttachments: true }]);
    const r = await call("GET", `/tenants/${LINKED}/users/${SENDER}/sent?hours=9999`, { cookie: admin });
    expect(r.status).toBe(200);
    expect(r.json.capable).toBe(true);
    expect(r.json.items[0]).toMatchObject({ internal: ["a@corp.test", "b@corp.test"], external: ["z@gmail.com"], hasAttachments: true });
    expect(r.json.items[0]).not.toHaveProperty("body");
    const since = new Date((mgSentItems.mock.calls[0] as unknown[])[2] as string).getTime();
    expect(Date.now() - since).toBeLessThanOrEqual(168 * 3_600_000 + 5000);
  });

  it("the demo own tenant returns sample messages, one to an external address, without Graph", async () => {
    state.demo = true;
    state.caps = {};
    const r = await call("GET", `/tenants/own/users/${SENDER}/sent?hours=24`, { cookie: admin });
    expect(r.json.capable).toBe(true);
    expect(r.json.items).toHaveLength(6);
    expect(r.json.items.some((m: any) => m.external.includes("contact.externe@gmail.com"))).toBe(true);
    expect(mgSentItems).not.toHaveBeenCalled();
  });
});

describe("purge", () => {
  const ok = { confirm: true, internetMessageIds: ["<m1@corp.test>"] };

  it("needs confirm, the tenant setting, and at most 50 messages", async () => {
    const noConfirm = await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: { internetMessageIds: ["<m1@corp.test>"] } });
    expect(noConfirm.status).toBe(400);
    const off = await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: ok });
    expect(off.status).toBe(409);
    expect(JSON.stringify(off.json)).toContain("purge_disabled");
    settings.purgeEnabled = true;
    const many = Array.from({ length: 51 }, (_, i) => `<m${i}@corp.test>`);
    expect((await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: { confirm: true, internetMessageIds: many } })).status).toBe(400);
    expect(mgDelete).not.toHaveBeenCalled();
  });

  it("refuses without the mail_purge permission", async () => {
    settings.purgeEnabled = true;
    state.caps = { mail_forensics: { ok: true } };
    expect((await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: ok })).status).toBe(409);
    expect(mgDelete).not.toHaveBeenCalled();
  });

  it("deletes the copies in internal mailboxes, lists the external recipients, logs and audits", async () => {
    settings.purgeEnabled = true;
    mgFind.mockImplementation(async (...a: any[]) => {
      if (a[3] === "sentitems") return [{ id: "s1", internetMessageId: "<m1@corp.test>", sentAt: "", subject: "Secret", to: ["bob2@corp.test", "x@gmail.com"], cc: [], bcc: [], hasAttachments: false }];
      return [{ id: "copy1", internetMessageId: "<m1@corp.test>", sentAt: "", subject: "Secret", to: [], cc: [], bcc: [], hasAttachments: false }];
    });
    const r = await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: { ...ok, hard: true } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ requested: 1, recipientsChecked: 1, deleted: 1, notFound: 0, failed: 0, external: ["x@gmail.com"] });
    expect(mgDelete).toHaveBeenCalledWith(expect.anything(), RECIP, "copy1", true);
    const aud = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "itdr.purge"));
    expect(aud.length).toBeGreaterThan(0);
    expect(JSON.stringify(aud[0].details)).not.toContain("Secret");
    const log = await db().select().from(schema.itdrActionLog).where(and(eq(schema.itdrActionLog.tenant, LINKED), eq(schema.itdrActionLog.action, "purge_sent")));
    expect(log[0]).toMatchObject({ mode: "manual", ok: true });
    const list = await call("GET", `/tenants/${LINKED}/actions`, { cookie: tech });
    expect(list.json.items[0]).toMatchObject({ action: "purge_sent", mode: "manual" });
  });

  it("caps the recipients at 200 and reports per-item results", async () => {
    settings.purgeEnabled = true;
    const to = Array.from({ length: 201 }, (_, i) => `u${i}@corp.test`);
    mgFind.mockImplementation(async (...a: any[]) => (a[3] === "sentitems" ? [{ id: "s", internetMessageId: "<m1@corp.test>", sentAt: "", subject: "Big", to, cc: [], bcc: [], hasAttachments: false }] : []));
    const r = await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: ok });
    expect(r.status).toBe(200);
    expect(r.json.recipientsChecked).toBe(200);
    expect(r.json.notFound).toBe(200);
    expect(r.json.items.filter((i: any) => i.error === "recipient_cap")).toHaveLength(1);
    expect(mgDelete).not.toHaveBeenCalled();
  });

  it("a recipient that is not a user is skipped; a Graph failure is a per-item failure", async () => {
    settings.purgeEnabled = true;
    mgResolveUser.mockImplementation(async (...a: any[]) => (a[1] === "list@corp.test" ? null : RECIP));
    mgFind.mockImplementation(async (...a: any[]) => (a[3] === "sentitems" ? [{ id: "s", internetMessageId: "<m1@corp.test>", sentAt: "", subject: "S", to: ["list@corp.test", "bob2@corp.test"], cc: [], bcc: [], hasAttachments: false }] : [{ id: "c", internetMessageId: "<m1@corp.test>", sentAt: "", subject: "S", to: [], cc: [], bcc: [], hasAttachments: false }]));
    mgDelete.mockImplementationOnce(async () => {
      throw Object.assign(new Error("not_permitted"), { code: "not_permitted" });
    });
    const r = await call("POST", `/tenants/${LINKED}/users/${SENDER}/purge`, { cookie: admin, body: ok });
    expect(r.json.failed).toBe(1);
    expect(r.json.items.find((i: any) => i.recipient === "list@corp.test")).toMatchObject({ result: "skipped" });
  });

  it("the demo tenant answers a plausible result without Graph", async () => {
    state.demo = true;
    settings.purgeEnabled = true;
    const sent = await call("GET", `/tenants/own/users/${SENDER}/sent`, { cookie: admin });
    const ext = sent.json.items.find((m: any) => m.external.length);
    const r = await call("POST", `/tenants/own/users/${SENDER}/purge`, { cookie: admin, body: { confirm: true, internetMessageIds: [ext.internetMessageId] } });
    expect(r.status).toBe(200);
    expect(r.json.deleted).toBeGreaterThan(0);
    expect(r.json.external).toContain("contact.externe@gmail.com");
    expect(mgDelete).not.toHaveBeenCalled();
  });
});

describe("playbooks", () => {
  it("does nothing when disabled, below the minimum severity, or with no rule for the kind", async () => {
    settings.playbooks.enabled = false;
    const a = await newAlert({});
    await runPlaybooks(a);
    expect(await logOf(a)).toHaveLength(0);
    settings.playbooks.enabled = true;
    const low = await newAlert({ severity: "high" });
    await runPlaybooks(low);
    expect(await logOf(low)).toHaveLength(0);
    const none = await newAlert({ kind: "new_country" });
    await runPlaybooks(none);
    expect(await logOf(none)).toHaveLength(0);
    expect(gAction).not.toHaveBeenCalled();
  });

  it("watch mode only logs what it would do, notes the ticket, never calls Graph, and runs once per alert", async () => {
    const a = await newAlert({});
    await runPlaybooks(a);
    const rows = await logOf(a);
    expect(rows.filter((r) => r.mode === "watch")).toHaveLength(2);
    expect(rows.find((r) => r.action === "revoke_sessions")).toMatchObject({ ok: true, mode: "watch" });
    expect(rows.find((r) => r.action === "force_password_change")).toMatchObject({ ok: false, error: "not_automatic" });
    expect(gAction).not.toHaveBeenCalled();
    expect(ticketNote).toHaveBeenCalledTimes(1);
    await runPlaybooks(a);
    expect(await logOf(a)).toHaveLength(2);
    expect(ticketNote).toHaveBeenCalledTimes(1);
    const aud = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "itdr.playbook"));
    expect(aud.length).toBeGreaterThan(0);
  });

  it("act mode runs the actions through Graph and logs each step", async () => {
    settings.playbooks.mode = "act";
    const a = await newAlert({});
    await runPlaybooks(a);
    expect(gAction).toHaveBeenCalledTimes(1);
    expect(gAction).toHaveBeenCalledWith(expect.anything(), "revoke_sessions", SENDER, expect.anything());
    expect((await logOf(a)).find((r) => r.action === "revoke_sessions")).toMatchObject({ mode: "act", ok: true });
  });

  it("a Graph failure is logged and never thrown", async () => {
    settings.playbooks.mode = "act";
    gAction.mockImplementationOnce(async () => {
      throw Object.assign(new Error("x"), { code: "not_permitted" });
    });
    const a = await newAlert({});
    await expect(runPlaybooks(a)).resolves.toBeUndefined();
    expect((await logOf(a)).find((r) => r.action === "revoke_sessions")).toMatchObject({ ok: false, error: "not_permitted" });
  });

  it("never touches privileged or break-glass accounts, nor a user missing from the snapshot", async () => {
    settings.playbooks.mode = "act";
    const priv = await newAlert({ userId: PRIV, upn: "root@corp.test" });
    const bg = await newAlert({ userId: BG, upn: "breakglass1@corp.test" });
    const ghost = await newAlert({ userId: "cccccccc-0000-4000-8000-000000000009" });
    for (const id of [priv, bg, ghost]) await runPlaybooks(id);
    expect((await logOf(priv))[0]).toMatchObject({ action: "skip", error: "privileged_account" });
    expect((await logOf(bg))[0]).toMatchObject({ action: "skip", error: "protected_account" });
    expect((await logOf(ghost))[0]).toMatchObject({ action: "skip", error: "user_not_in_snapshot" });
    expect(gAction).not.toHaveBeenCalled();
    settings.playbooks.includePrivileged = true;
    const priv2 = await newAlert({ userId: PRIV, upn: "root@corp.test" });
    await runPlaybooks(priv2);
    expect(gAction).toHaveBeenCalledTimes(1);
  });

  it("stops at maxPerHour automatic actions per tenant", async () => {
    settings.playbooks.mode = "act";
    settings.playbooks.maxPerHour = 1;
    // earlier tests already used the hour: the cap is reached with one act row at least
    const a = await newAlert({});
    await runPlaybooks(a);
    expect(gAction).not.toHaveBeenCalled();
    expect((await logOf(a)).find((r) => r.action === "revoke_sessions")).toMatchObject({ ok: false, error: "rate_limited" });
  });

  it("delete_inbox_rule needs the ruleId of the alert", async () => {
    settings.playbooks.mode = "act";
    settings.playbooks.maxPerHour = 100;
    const no = await newAlert({ kind: "inbox_rule_forward" });
    await runPlaybooks(no);
    expect((await logOf(no)).find((r) => r.action === "delete_inbox_rule")).toMatchObject({ ok: false, error: "no_rule_id" });
    gAction.mockClear();
    const yes = await newAlert({ kind: "inbox_rule_forward", detail: { ruleId: "rule1" } });
    await runPlaybooks(yes);
    expect(gAction).toHaveBeenCalledWith(expect.anything(), "delete_inbox_rule", SENDER, expect.objectContaining({ ruleId: "rule1" }));
  });
});
