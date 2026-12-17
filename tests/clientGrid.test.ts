import { beforeAll, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq } = await import("drizzle-orm");
const { resetRateLimit } = await import("../server/lib/http.ts");
const { ticketSource } = await import("../server/lib/ticketSource.ts");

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
let parent = "";
let child = "";
let parentUser = "";
let childUser = "";
let parentCompany = 0;
let childCompany = 0;

beforeAll(async () => {
  await initDb({ memory: true });
  await seed();
  app = createApp();
  admin = await signIn("admin@akab.local");
  tech = await signIn("tech@akab.local");
  const one = (await db().select().from(schema.users).where(eq(schema.users.email, "responsable1@client.example")))[0];
  const two = (await db().select().from(schema.users).where(eq(schema.users.email, "responsable2@client.example")))[0];
  child = one.clientId!;
  parent = two.clientId!;
  // the portal's own tickets (the flags and links live in its tables)
  await db().insert(schema.integrations).values({ provider: "tickets", enabled: true, config: { mode: "local" } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { mode: "local" } } });
  parentCompany = 1_000_000_501;
  childCompany = 1_000_000_502;
  await db().update(schema.clients).set({ autotaskId: parentCompany, active: true }).where(eq(schema.clients.id, parent));
  await db().update(schema.clients).set({ autotaskId: childCompany, active: true, parentId: parent }).where(eq(schema.clients.id, child));
  void ticketSource;
  childUser = await signIn("responsable1@client.example");
  parentUser = await signIn("responsable2@client.example");
});

describe("custom ticket interface (client grid)", () => {
  it("is a flag on the parent company, inherited by its children, which may opt out; only admin.clients sets it", async () => {
    expect((await call("GET", "/api/portal/grid/status", { cookie: parentUser })).json).toEqual({ on: false });
    expect((await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).json.error ?? (await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).status).toBeTruthy();
    expect((await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).status).toBe(403);
    expect((await call("PUT", `/api/crm/clients/${parent}/custom-ticket-ui`, { cookie: tech, body: { value: "on" } })).status).toBe(403);
    const set = await call("PUT", `/api/crm/clients/${parent}/custom-ticket-ui`, { cookie: admin, body: { value: "on" } });
    expect(set.json).toMatchObject({ own: "on", effective: true });
    expect(set.json.children).toEqual([expect.objectContaining({ id: child, own: null, effective: true })]);
    expect((await call("GET", "/api/portal/grid/status", { cookie: parentUser })).json).toEqual({ on: true });
    expect((await call("GET", "/api/portal/grid/status", { cookie: childUser })).json).toEqual({ on: true });
    // a child cannot opt out; a company nothing was set up for is told so, Icodev and its children are not
    expect(set.json.needsSetup).toBe(true);
    expect(set.json.canOptOut).toBe(true);
    expect((await call("PUT", `/api/crm/clients/${child}/custom-ticket-ui`, { cookie: admin, body: { value: "off" } })).status).toBe(409);
    expect((await call("GET", `/api/crm/clients/${child}/custom-ticket-ui`, { cookie: admin })).json).toMatchObject({ canOptOut: false, needsSetup: true });
    expect((await call("GET", "/api/portal/grid/status", { cookie: childUser })).json).toEqual({ on: true });
    await db().update(schema.clients).set({ name: "Corporation Icodev Inc" }).where(eq(schema.clients.id, parent));
    expect((await call("GET", `/api/crm/clients/${child}/custom-ticket-ui`, { cookie: admin })).json.needsSetup).toBe(false);
    expect((await call("GET", `/api/crm/clients/${parent}/custom-ticket-ui`, { cookie: admin })).json.needsSetup).toBe(false);
    // staff never reach the client grid
    expect((await call("GET", "/api/portal/grid/tickets", { cookie: tech })).status).toBe(403);
  });

  it("lists open tickets, edits name / priority / status in place, creates a simple ticket, escalates to AKAB, and keeps people to their own tickets", async () => {
    const opts = await call("GET", "/api/portal/grid/options", { cookie: parentUser });
    expect(opts.status).toBe(200);
    expect(opts.json.canEdit).toBe(true);
    const created = await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Imprimante en panne", description: "Salle 2", companyId: parentCompany } });
    expect(created.status).toBe(201);
    const id = created.json.id as number;
    const list = await call("GET", "/api/portal/grid/tickets", { cookie: parentUser });
    const row = list.json.items.find((r: any) => r.id === id);
    expect(row).toMatchObject({ title: "Imprimante en panne", source: "portal", synced: false, escalated: false });
    // no one else's tickets and never a child company without the children right: companyId from the browser is checked
    expect((await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "x", companyId: 999999 } })).status).toBe(404);
    // in place
    const prio = opts.json.priorities.find((p: any) => p.kind === "high")!;
    const stat = opts.json.statuses.find((s: any) => s.kind === "inProgress")!;
    expect((await call("PATCH", `/api/portal/grid/tickets/${id}`, { cookie: parentUser, body: { title: "Imprimante HS", priority: prio.key, status: stat.key } })).status).toBe(200);
    const after = (await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).json.items.find((r: any) => r.id === id);
    expect(after).toMatchObject({ title: "Imprimante HS", priority: { key: prio.key }, status: { key: stat.key } });
    expect((await call("PATCH", `/api/portal/grid/tickets/${id}`, { cookie: parentUser, body: { status: "nope" } })).status).toBe(400);
    expect((await call("PATCH", `/api/portal/grid/tickets/${id}`, { cookie: parentUser, body: { assigneeId: "x" } })).status).toBe(400);
    // a closed ticket leaves the default (open) view
    const done = opts.json.statuses.find((s: any) => s.kind === "complete")!;
    await call("PATCH", `/api/portal/grid/tickets/${id}`, { cookie: parentUser, body: { status: done.key } });
    expect((await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).json.items.some((r: any) => r.id === id)).toBe(false);
    expect((await call("GET", "/api/portal/grid/tickets?status=closed", { cookie: parentUser })).json.items.some((r: any) => r.id === id)).toBe(true);
    // search
    const t2 = (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Courriel lent", companyId: parentCompany } })).json.id;
    expect((await call("GET", "/api/portal/grid/tickets?q=courriel", { cookie: parentUser })).json.items.map((r: any) => r.id)).toContain(t2);
    // escalate to AKAB: marked, kept marked
    expect((await call("POST", `/api/portal/grid/tickets/${t2}/escalate`, { cookie: parentUser, body: {} })).status).toBe(400);
    const prios = opts.json.priorities as { key: string; kind: string }[];
    const crit = prios.find((p) => p.kind === "critical") ?? prios[0]!;
    expect((await call("POST", `/api/portal/grid/tickets/${t2}/escalate`, { cookie: parentUser, body: { description: "Le service est en panne", priority: crit.key, email: "lea@icodev.example", phone: "450-555-0100" } })).status).toBe(200);
    // the client sees only « escalated » where our status would be, and cannot change what we see
    const masked = (await call("GET", `/api/portal/grid/tickets/${t2}`, { cookie: parentUser })).json;
    expect(masked.status).toMatchObject({ key: "escalated", kind: "escalated" });
    expect(masked.priority.key).toBe(crit.key);
    expect((await call("PATCH", `/api/portal/grid/tickets/${t2}`, { cookie: parentUser, body: { priority: prios[0]!.key } })).json.error).toBe("escalated_locked");
    // our side: the client's description and contact in a public note, a recap in an internal one, and the ticket needs attention
    const ours = (await call("GET", `/api/tickets/${t2}`, { cookie: tech })).json;
    expect(ours.notes.find((n: any) => !n.internal && n.text.includes("Le service est en panne") && n.text.includes("lea@icodev.example") && n.text.includes("450-555-0100"))).toBeTruthy();
    expect(ours.notes.find((n: any) => n.internal && n.text.startsWith("Récapitulatif avant l'escalade"))).toBeTruthy();
    expect(JSON.stringify(masked.activity)).not.toContain("Récapitulatif");
    expect(ours.status.kind ?? ours.statusKind).toMatch(/needsAttention|needs/i);
    const esc = (await call("GET", "/api/portal/grid/tickets?escalated=1", { cookie: parentUser })).json.items;
    // tickets one of AKAB's people already has count as escalated too (the sample data has some)
    expect(esc.map((r: any) => r.id)).toContain(t2);
    expect(esc.every((r: any) => r.escalated)).toBe(true);
    expect(esc.find((r: any) => r.id === t2)).toMatchObject({ escalated: true, escalatedByClient: true });
    expect((await call("GET", "/api/portal/grid/tickets?escalated=0", { cookie: parentUser })).json.items.some((r: any) => r.id === t2)).toBe(false);
    // another person of a child company never reaches the parent's tickets
    expect((await call("PATCH", `/api/portal/grid/tickets/${t2}`, { cookie: childUser, body: { title: "piraté" } })).status).toBe(404);
    expect((await call("GET", "/api/portal/grid/tickets", { cookie: childUser })).json.items.some((r: any) => r.id === t2)).toBe(false);

    // opened over the list: only what was said to the client; another company's person gets 404
    const src = await ticketSource({ all: true });
    await src.addNote(t2, { text: "Note interne secrète", internal: true }, { user: { id: "x", name: "Tech" }, realUser: { id: "x", name: "Tech" } } as never);
    await db().insert(schema.mondayLinks).values({ clientId: parent, boardId: "b", itemId: "evil", ticketId: t2, itemUpdatedAt: "", ticketHash: "", url: "javascript:alert(1)" });
    const open = await call("GET", `/api/portal/grid/tickets/${t2}`, { cookie: parentUser });
    expect(open.status).toBe(200);
    expect(open.json).toMatchObject({ id: t2, title: "Courriel lent", companyName: "Corporation Icodev Inc", source: "portal", escalated: true, synced: true, mondayUrl: null });
    expect(JSON.stringify(open.json)).not.toContain("Note interne secrète");
    expect(open.json.activity.some((n: any) => /Escaladé à AKAB/.test(n.text))).toBe(true);
    expect((await call("GET", `/api/portal/grid/tickets/${t2}`, { cookie: childUser })).status).toBe(404);
    expect((await call("GET", "/api/portal/grid/tickets/abc", { cookie: parentUser })).status).toBe(404);
    // an answer from the overlay: a public note in the person's name
    expect((await call("POST", `/api/portal/grid/tickets/${t2}/comments`, { cookie: parentUser, body: { text: "Toujours lent ce matin" } })).status).toBe(201);
    expect((await call("GET", `/api/portal/grid/tickets/${t2}`, { cookie: parentUser })).json.activity.some((n: any) => n.text === "Toujours lent ce matin")).toBe(true);
    expect((await call("POST", `/api/portal/grid/tickets/${t2}/comments`, { cookie: childUser, body: { text: "x" } })).status).toBe(404);
    // escalating twice is refused
    expect((await call("POST", `/api/portal/grid/tickets/${t2}/escalate`, { cookie: parentUser, body: { description: "Le service est en panne" } })).json.error).toBe("already_with_akab");
  });

  it("a self-managed company's ticket reaches AKAB only once escalated; the reply carries the time and may go by email; files come and go, never an internal one", async () => {
    const { clearSelfManagedCache } = await import("../server/lib/selfManaged.ts");
    await db().update(schema.clients).set({ selfManaged: "on" }).where(eq(schema.clients.id, parent));
    clearSelfManagedCache();
    try {
      const id = (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Accès VPN", companyId: parentCompany } })).json.id as number;
      // AKAB does not see it in its lists (only on purpose, through the self-managed clients filter)
      const inList = async () => JSON.stringify((await call("GET", "/api/tickets?view=all&size=500", { cookie: tech })).json).includes(`"id":${id},`);
      expect(await inList()).toBe(false);
      expect(JSON.stringify((await call("GET", `/api/tickets?view=all&size=500&selfManaged=${parentCompany}`, { cookie: tech })).json)).toContain(`"id":${id},`);
      // the reply: time worked kept, email asked for addresses typed (mail is not set up in tests: they come back as failed)
      const r = await call("POST", `/api/portal/grid/tickets/${id}/comments`, { cookie: parentUser, body: { text: "J'ai redémarré le routeur", workedMinutes: 25, others: ["marc@exemple.com"] } });
      expect(r.status).toBe(201);
      expect([...r.json.to, ...r.json.failed]).toEqual(["marc@exemple.com"]);
      expect((await call("POST", `/api/portal/grid/tickets/${id}/comments`, { cookie: parentUser, body: { text: "x", others: ["pas-un-courriel"] } })).status).toBe(400);
      const open = (await call("GET", `/api/portal/grid/tickets/${id}`, { cookie: parentUser })).json;
      expect(open.activity.find((n: any) => n.text === "J'ai redémarré le routeur")).toMatchObject({ workedMinutes: 25 });
      // the company's own people's time is a note only: no time entry, no timesheet row, nothing to bill
      expect(await db().select().from(schema.ticketTimeEntries).where(eq(schema.ticketTimeEntries.ticketId, id))).toEqual([]);
      expect(await db().select().from(schema.timesheetEntries).where(eq(schema.timesheetEntries.ticketId, id))).toEqual([]);
      expect((await db().select().from(schema.billingItems)).some((b) => String(b.sourceId).includes(String(id)))).toBe(false);
      // files: added, listed, downloaded; an internal file is never listed nor served
      const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
      const up = await call("POST", `/api/portal/grid/tickets/${id}/attachments`, { cookie: parentUser, body: { name: "capture.png", contentType: "image/png", data: png } });
      expect(up.status).toBe(201);
      const src = await ticketSource({ all: true });
      await src.addAttachment(id, { name: "interne.txt", contentType: "text/plain", data: Buffer.from("secret").toString("base64"), internal: true }, { user: { id: "x", name: "Tech", kind: "staff" }, realUser: { id: "x", name: "Tech", kind: "staff" } } as never);
      const files = (await call("GET", `/api/portal/grid/tickets/${id}`, { cookie: parentUser })).json.attachments;
      expect(files.map((f: any) => f.name)).toEqual(["capture.png"]);
      expect(files[0]).toMatchObject({ picture: true });
      const dl = await call("GET", `/api/portal/grid/tickets/${id}/files/${up.json.id}`, { cookie: parentUser });
      expect(dl.status).toBe(200);
      const all = await db().select().from(schema.ticketAttachments).where(eq(schema.ticketAttachments.ticketId, id));
      const internal = all.find((f) => f.name === "interne.txt")!;
      expect((await call("GET", `/api/portal/grid/tickets/${id}/files/${internal.id}`, { cookie: parentUser })).status).toBe(404);
      expect((await call("GET", `/api/portal/grid/tickets/${id}/files/${up.json.id}`, { cookie: childUser })).status).toBe(404);
      // escalated: now AKAB sees it, and it counts as escalated in the list
      expect((await call("POST", `/api/portal/grid/tickets/${id}/escalate`, { cookie: parentUser, body: { description: "Le service est en panne" } })).status).toBe(200);
      expect(await inList()).toBe(true);
      expect((await call("GET", `/api/portal/grid/tickets/${id}`, { cookie: parentUser })).json.escalated).toBe(true);
      // we send it back: it leaves our lists, is no longer escalated, and the client may escalate it again
      expect((await call("POST", `/api/tickets/${id}/send-back`, { cookie: tech, body: {} })).status).toBe(200);
      expect(await inList()).toBe(false);
      expect((await call("GET", `/api/portal/grid/tickets/${id}`, { cookie: parentUser })).json.escalated).toBe(false);
      // still all there in the client's own tab, for staff with the self-managed right
      const tab = (await call("GET", `/api/crm/clients/${parent}/tickets`, { cookie: tech })).json;
      expect(tab.items.find((x: any) => x.id === id)).toMatchObject({ managed: "client" });
      expect((await call("POST", `/api/portal/grid/tickets/${id}/escalate`, { cookie: parentUser, body: { description: "Le service est en panne" } })).status).toBe(200);
      expect(await inList()).toBe(true);
    } finally {
      await db().update(schema.clients).set({ selfManaged: null }).where(eq(schema.clients.id, parent));
      clearSelfManagedCache();
    }
  });
});

describe("Monday: sync from a day chosen, portal tickets become Monday items", () => {
  it("brings in only Monday items made on / after the start day, sends portal tickets made on / after it (once each), and the settings are admin.clients only", async () => {
    const { setMondayHandlers, syncClient } = await import("../server/lib/mondaySync/index.ts");
    const { HANDLERS } = await import("../server/lib/mondaySync/handlers/index.ts");
    await db().update(schema.clients).set({ name: "Corporation Icodev Inc" }).where(eq(schema.clients.id, parent));
    const col = (id: string, type: string, title: string, text: string | null) => ({ id, type, text, value: null, column: { title } });
    const mk = (id: string, name: string, created: string) => ({
      id, name, created_at: created, updated_at: created, url: `https://x.monday.com/boards/9/pulses/${id}`,
      column_values: [col("cat", "dropdown", "Catégorie", "Support TI/Monday"), col("status", "status", "Statut", "En cours")],
    });
    const items = [{ ...mk("1", "Vieux fermé", "2026-01-05T10:00:00Z"), column_values: [col("cat", "dropdown", "Catégorie", "Support TI/Monday"), col("status", "status", "Statut", "Terminé")] }, mk("2", "Récent", "2026-12-10T10:00:00Z"), mk("3", "Vieux encore ouvert", "2026-02-01T10:00:00Z")];
    const mondayUpdates: { id: string; text_body: string; created_at: string; creator: { name: string } }[] = [{ id: "u1", text_body: "Un vieux commentaire", created_at: "2026-12-09T10:00:00Z", creator: { name: "Marie" } }];
    const updatesMade: { item: string; body: string }[] = [];
    const made: { board: string; name: string; values: any; group: string | null }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      if (!String(url).startsWith("https://api.monday.com/")) return realFetch(url, init);
      const { query, variables } = JSON.parse(init.body);
      const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
      if (/create_update/.test(query)) {
        updatesMade.push({ item: variables.i, body: variables.b });
        return ok({ create_update: { id: "w" + updatesMade.length } });
      }
      if (/updates\(limit/.test(query)) return ok({ items: [{ updates: mondayUpdates }] });
      if (/create_item/.test(query)) {
        made.push({ board: variables.b, name: variables.n, values: JSON.parse(variables.v), group: variables.g });
        return ok({ create_item: { id: String(700 + made.length) } });
      }
      if (/boards\(limit/.test(query)) return ok({ boards: [{ id: "9", name: "Guichet Interne", state: "active" }] });
      if (/settings_str/.test(query) && /title/.test(query))
        return ok({ boards: [{ columns: [
          { id: "cat", title: "Catégorie", type: "dropdown", settings_str: JSON.stringify({ labels: { "0": "Support TI/Monday", "1": "Ventes" } }) },
          { id: "status", title: "Statut", type: "status", settings_str: JSON.stringify({ labels: { "0": "En cours", "1": "Terminé", "2": "En attente", "3": "Nouveau" } }) },
          { id: "prio", title: "Priorité", type: "status", settings_str: JSON.stringify({ labels: { "0": "Haute", "1": "Moyenne", "2": "Basse" } }) },
        ] }] });
      if (/settings_str/.test(query)) return ok({ boards: [{ columns: [{ id: "status", type: "status", settings_str: JSON.stringify({ labels: { "0": "En cours" } }) }] }] });
      if (/groups/.test(query)) return ok({ boards: [{ groups: [] }] });
      if (/items\(ids/.test(query)) return ok({ items: [{ updated_at: "2026-12-12T11:00:00Z" }] });
      if (/boards\(ids/.test(query)) return ok({ boards: [{ items_page: { cursor: null, items } }] });
      return ok({});
    }) as typeof fetch;
    try {
      setMondayHandlers(HANDLERS);
      await call("PUT", `/api/admin/client-integrations/clients/${parent}/monday`, { cookie: admin, body: { assigned: true } });
      await call("PUT", `/api/admin/client-integrations/clients/${parent}/monday/setup`, { cookie: admin, body: { values: { apiToken: "TOK" }, enabled: true } });
      // only admin.clients decides; sending needs a start day
      const url = `/api/admin/client-integrations/clients/${parent}/monday/sync-settings`;
      expect((await call("PUT", url, { cookie: tech, body: { syncFrom: "2026-12-01", pushPortal: true } })).status).toBe(403);
      expect((await call("PUT", url, { cookie: admin, body: { syncFrom: null, pushPortal: true } })).status).toBe(400);
      // a portal ticket from before the start day is never sent; one made today is
      const { ticketSource } = await import("../server/lib/ticketSource.ts");
      const src = await ticketSource({ all: true });
      const newId = (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Nouveau du portail", description: "Détails", companyId: parentCompany } })).json.id as number;
      await db().update(schema.tickets).set({ createdAt: new Date("2026-06-01T12:00:00Z") }).where(eq(schema.tickets.id, newId));
      const todayId = (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Aujourd'hui", description: "Texte", companyId: parentCompany } })).json.id as number;
      await db().update(schema.tickets).set({ createdAt: new Date("2026-12-10T12:00:00Z") }).where(eq(schema.tickets.id, todayId));
      // sending starts only now (a ticket made while it is on is sent at once: the grid asks the sync to run)
      const saved = await call("PUT", url, { cookie: admin, body: { syncFrom: "2026-12-01", pushPortal: true } });
      expect(saved.json).toMatchObject({ syncFrom: "2026-12-01", pushPortal: true });
      made.length = 0;
      // the sample data has many tickets: a pass sends 25 at most, so pass until ours went
      let first = await syncClient(parent);
      for (let i = 0; i < 6 && !made.some((m) => m.name === "Aujourd'hui"); i++) first = await syncClient(parent);
      // Monday → portal: the old item stays on Monday, the recent one comes in
      const links = await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, parent));
      expect(links.filter((l) => Number(l.itemId) < 700).map((l) => l.itemId).sort()).toEqual(["2", "3"]);
      // portal → Monday: only the ticket made after the start day, with the category label the board offers
      expect(made.map((m) => m.name)).toContain("Aujourd'hui");
      expect(made.map((m) => m.name)).not.toContain("Nouveau du portail");
      const sent = made.find((m) => m.name === "Aujourd'hui")!;
      expect(sent.values.cat).toEqual({ label: "Support TI/Monday" });
      expect(sent.values.status).toEqual({ label: expect.any(String) });
      expect(first.pushed ?? 0).toBeGreaterThanOrEqual(0);
      const link = links.find((l) => l.ticketId === todayId);
      expect(link).toBeTruthy();
      // sent once only
      made.length = 0;
      await syncClient(parent);
      expect(made.filter((m) => m.name === "Aujourd'hui")).toHaveLength(0);
      // the grid shows it as synced and the tickets that came from Monday as Monday
      const grid = (await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).json.items;
      expect(grid.find((r: any) => r.id === todayId)).toMatchObject({ synced: true, source: "portal" });
      expect(grid.find((r: any) => r.title === "Récent")).toMatchObject({ synced: true, source: "monday" });
      // notes: what was there before the link is not copied; then public notes go to Monday as updates and Monday updates come as public notes
      const link2 = (await db().select().from(schema.mondayLinks).where(eq(schema.mondayLinks.clientId, parent))).find((l) => l.itemId === "2")!;
      const [techRow] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
      const staff = { realUser: { name: "Technicienne AKAB", kind: "staff", id: techRow!.id }, user: { kind: "staff" } } as any;
      await src.addNote(link2.ticketId, { text: "Réponse publique pour le client", internal: false }, staff);
      await src.addNote(link2.ticketId, { text: "NOTE INTERNE secrète", internal: true }, staff);
      mondayUpdates.push({ id: "u2", text_body: "Merci, c'est réglé de notre côté", created_at: "2026-12-14T10:00:00Z", creator: { name: "Paul" } });
      updatesMade.length = 0;
      const withNotes = await syncClient(parent);
      expect(withNotes).toMatchObject({ notesToMonday: 1, notesToPortal: 1 });
      expect(updatesMade).toHaveLength(1);
      expect(updatesMade[0]!.body).toContain("Réponse publique pour le client");
      expect(updatesMade[0]!.body).toContain("(portail AKAB)");
      expect(JSON.stringify(updatesMade)).not.toContain("secrète");
      const after = (await src.get(link2.ticketId))!;
      expect(after.notes.find((n) => n.text === "Merci, c'est réglé de notre côté")).toMatchObject({ author: "Paul (Monday)", internal: false });
      expect(after.notes.some((n) => n.text === "Un vieux commentaire")).toBe(false);
      // nothing travels twice, and what we wrote never comes back
      updatesMade.length = 0;
      await syncClient(parent);
      expect(updatesMade).toHaveLength(0);
      expect((await src.get(link2.ticketId))!.notes.filter((n) => n.text.includes("Réponse publique"))).toHaveLength(1);
      // the page « what is synced where »
      const map = await call("GET", `/api/admin/client-integrations/clients/${parent}/monday/sync-map`, { cookie: admin });
      expect(map.json).toMatchObject({ hasHandler: true, syncNotes: true, pushPortal: true, notes: { toMonday: 1, toPortal: 1 } });
      expect(map.json.rows.find((r: any) => r.key === "internalNotes")).toMatchObject({ direction: "none" });
      expect((await call("GET", `/api/admin/client-integrations/clients/${parent}/monday/sync-map`, { cookie: tech })).status).toBe(403);
    } finally {
      globalThis.fetch = realFetch;
      setMondayHandlers([]);
    }
  });
});

describe("a client company's own email templates (inherited by its children) and the new-ticket acknowledgement", () => {
  it("uses the company's copy, else its parent's, else the general one; a child can opt for the general ones; only staff with crm.edit change it", async () => {
    const { resolveTemplate, renderForClient } = await import("../server/lib/clientEmail.ts");
    const { templateText } = await import("../server/lib/emailTemplates.ts");
    const general = await templateText("ticketReceived", "fr");
    // nothing set: the general templates, the acknowledgement on
    const start = await call("GET", `/api/client-email/${child}/settings`, { cookie: tech });
    expect(start.status).toBe(200);
    expect(start.json).toMatchObject({ templates: "inherit", ticketReply: "inherit", hasParent: true, effective: { templates: "general", ticketReply: true } });
    // clients never reach it
    expect((await call("GET", `/api/client-email/${child}/settings`, { cookie: parentUser })).status).toBe(403);
    expect((await call("GET", `/api/client-email/not-an-id/settings`, { cookie: tech })).status).toBe(404);
    // a copy only once the company's templates are custom
    const text = { subject: "Icodev a reçu votre demande {{number}}", body: "Bonjour {{name}},\n\nNotre équipe TI s'en occupe.", action: "Voir" };
    expect((await call("PUT", `/api/client-email/${parent}/templates/ticketReceived/fr`, { cookie: admin, body: text })).json.error).toBe("custom_off");
    expect((await call("PUT", `/api/client-email/${parent}/settings`, { cookie: admin, body: { templates: "custom" } })).json.effective.templates).toBe("custom");
    expect((await call("PUT", `/api/client-email/${parent}/templates/ticketReceived/fr`, { cookie: admin, body: text })).status).toBe(200);
    // only the client templates (not the invoices, not the password ones)
    expect((await call("GET", `/api/client-email/${parent}/templates/welcome`, { cookie: admin })).status).toBe(404);
    expect((await call("GET", `/api/client-email/${parent}/templates`, { cookie: admin })).json).toEqual([{ key: "ticketReceived", variables: expect.any(Array), edited: { fr: true, en: false } }]);
    // the child follows its parent
    expect((await call("GET", `/api/client-email/${child}/settings`, { cookie: tech })).json.effective).toMatchObject({ templates: "custom", templatesFrom: "Corporation Icodev Inc" });
    expect((await resolveTemplate(child, "ticketReceived", "fr")).source).toMatchObject({ kind: "parent", clientId: parent });
    const r = await renderForClient(child, "ticketReceived", "fr", { name: "Marie", number: "T1", title: "x", company: "c", portalUrl: "", ticketUrl: "" });
    expect(r.subject).toBe("Icodev a reçu votre demande T1");
    // the English one was not copied: the general text
    expect((await resolveTemplate(child, "ticketReceived", "en")).source.kind).toBe("general");
    // the child's own copy wins; « general » on the child ignores the parent
    await call("PUT", `/api/client-email/${child}/settings`, { cookie: admin, body: { templates: "custom" } });
    await call("PUT", `/api/client-email/${child}/templates/ticketReceived/fr`, { cookie: admin, body: { ...text, subject: "Filiale {{number}}" } });
    expect((await resolveTemplate(child, "ticketReceived", "fr")).text.subject).toBe("Filiale {{number}}");
    // its editor's « restore » goes back to the parent's copy
    expect((await call("GET", `/api/client-email/${child}/templates/ticketReceived`, { cookie: admin })).json.locales.fr.default.subject).toBe(text.subject);
    await call("PUT", `/api/client-email/${child}/settings`, { cookie: admin, body: { templates: "general" } });
    expect((await resolveTemplate(child, "ticketReceived", "fr")).text).toEqual(general);
    // a technician without crm.edit only reads
    const role = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    await db().insert(schema.userPermissions).values({ userId: role[0]!.id, permission: "crm.edit", effect: "deny" }).onConflictDoNothing();
    const techNoEdit = await signIn("tech@akab.local");
    expect((await call("PUT", `/api/client-email/${child}/settings`, { cookie: techNoEdit, body: { ticketReply: "off" } })).status).toBe(403);
    await db().delete(schema.userPermissions).where(eq(schema.userPermissions.userId, role[0]!.id));
    // the audit keeps who changed what
    const logs = (await db().select().from(schema.auditLog)).map((l) => l.action);
    expect(logs).toEqual(expect.arrayContaining(["crm.client_email_settings", "crm.client_template.updated"]));
  });

  it("the new-ticket acknowledgement is skipped for a company (or its children) that switched it off", async () => {
    const { workflowTick } = await import("../server/lib/workflows.ts");
    await db().insert(schema.integrations).values({ provider: "workflow:new-ticket-reply", enabled: true, config: { enabledAt: new Date(Date.now() - 60_000).toISOString() } }).onConflictDoUpdate({ target: schema.integrations.provider, set: { enabled: true, config: { enabledAt: new Date(Date.now() - 60_000).toISOString() } } });
    await db().insert(schema.clientContacts).values({ clientId: child, autotaskId: "local-ack-1", firstName: "Lea", lastName: "Ack", email: "lea@filiale.example" });
    // the parent switches it off: its child follows
    expect((await call("PUT", `/api/client-email/${parent}/settings`, { cookie: admin, body: { ticketReply: "off" } })).json.effective.ticketReply).toBe(false);
    expect((await call("GET", `/api/client-email/${child}/settings`, { cookie: tech })).json.effective).toMatchObject({ ticketReply: false, ticketReplyFrom: "Corporation Icodev Inc" });
    const src = await ticketSource({ all: true });
    const made = await src.createSystem({ title: "Ack test", description: "", companyId: childCompany, contactId: "local-ack-1", assigneeId: null, priority: (await src.options()).priorities[0]!.value, dueDate: "2026-12-30", queue: "" });
    await workflowTick();
    const [run] = await db().select().from(schema.workflowRuns).where(eq(schema.workflowRuns.ticketId, made.id));
    expect(run).toMatchObject({ status: "skipped", reason: "client_off" });
    // the child says on again: the next ticket is answered (the send itself fails here: no mail server in tests)
    await call("PUT", `/api/client-email/${child}/settings`, { cookie: admin, body: { ticketReply: "on" } });
    const next = await src.createSystem({ title: "Ack test 2", description: "", companyId: childCompany, contactId: "local-ack-1", assigneeId: null, priority: (await src.options()).priorities[0]!.value, dueDate: "2026-12-30", queue: "" });
    await workflowTick();
    const [run2] = await db().select().from(schema.workflowRuns).where(eq(schema.workflowRuns.ticketId, next.id));
    expect(run2?.reason).not.toBe("client_off");
    expect(run2?.toEmail).toBe("lea@filiale.example");
    await db().update(schema.integrations).set({ enabled: false }).where(eq(schema.integrations.provider, "workflow:new-ticket-reply"));
  });
  it("tickets merge between a parent company and its child, for the client (with the merge right) and for us; never across unrelated clients", async () => {
    const mk = async (title: string, companyId: number) => (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title, companyId } })).json.id as number;
    const a = await mk("Fusion parent A", parentCompany);
    const b = await mk("Fusion enfant B", childCompany);
    const c = await mk("Fusion parent C", parentCompany);
    // the client sees the merge right and the targets of the whole group
    expect((await call("GET", "/api/portal/grid/options", { cookie: parentUser })).json.canMerge).toBe(true);
    const targets = (await call("GET", `/api/portal/grid/tickets/${a}/merge-targets`, { cookie: parentUser })).json.items;
    expect(targets.find((x: any) => x.id === b)).toMatchObject({ otherCompany: true });
    expect(targets.some((x: any) => x.id === a)).toBe(false);
    // a child's ticket goes into the parent's
    expect((await call("POST", `/api/portal/grid/tickets/${b}/merge`, { cookie: parentUser, body: { intoId: a } })).status).toBe(200);
    const gone = (await call("GET", `/api/portal/grid/tickets/${b}`, { cookie: parentUser })).status;
    expect([200, 404]).toContain(gone);
    expect((await call("GET", "/api/portal/grid/tickets", { cookie: parentUser })).json.items.some((r: any) => r.id === b)).toBe(false);
    // already merged cannot be merged again; a stranger's id is refused
    expect((await call("POST", `/api/portal/grid/tickets/${b}/merge`, { cookie: parentUser, body: { intoId: c } })).status).toBeGreaterThanOrEqual(400);
    expect((await call("POST", `/api/portal/grid/tickets/${c}/merge`, { cookie: parentUser, body: { intoId: 999999999 } })).status).toBe(404);
    // a person of the child company never reaches the parent's tickets
    expect((await call("POST", `/api/portal/grid/tickets/${c}/merge`, { cookie: childUser, body: { intoId: a } })).status).toBe(404);
    // our side: the targets of a parent's ticket include the child's, and two unrelated companies refuse
    const d = await mk("Fusion enfant D", childCompany);
    const staff = (await call("GET", `/api/tickets/${c}/merge-targets`, { cookie: tech })).json;
    expect(staff.items.some((x: any) => x.id === d && x.otherCompany === true)).toBe(true);
    const other = (await call("GET", "/api/tickets?view=all&size=500", { cookie: tech })).json.items.find((x: any) => x.company?.id !== parentCompany && x.company?.id !== childCompany && x.status !== "merged");
    if (other) expect((await call("POST", `/api/tickets/${c}/merge`, { cookie: tech, body: { intoId: other.id } })).status).toBe(409);
    expect((await call("POST", `/api/tickets/${d}/merge`, { cookie: tech, body: { intoId: c } })).status).toBe(200);
  });

  it("a note to AKAB: asks to escalate first when AKAB does not have the ticket, goes straight once escalated, and still works after being sent back and escalated again", async () => {
    const id = (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Note à AKAB", companyId: parentCompany } })).json.id as number;
    // not escalated: refused with a code the screen turns into a question
    const refused = await call("POST", `/api/portal/grid/tickets/${id}/note-to-akab`, { cookie: parentUser, body: { text: "Pouvez-vous regarder ?" } });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toBe("not_escalated");
    // yes: escalated with the note as the follow-up
    const yes = await call("POST", `/api/portal/grid/tickets/${id}/note-to-akab`, { cookie: parentUser, body: { text: "Pouvez-vous regarder ?", escalate: true } });
    expect(yes.status).toBe(201);
    expect(yes.json.escalated).toBe(true);
    const open = (await call("GET", `/api/portal/grid/tickets/${id}`, { cookie: parentUser })).json;
    expect(open.escalated).toBe(true);
    expect(JSON.stringify(open.activity)).toContain("Pouvez-vous regarder ?");
    // escalated: the note goes straight to AKAB
    const next = await call("POST", `/api/portal/grid/tickets/${id}/note-to-akab`, { cookie: parentUser, body: { text: "Merci, une précision" } });
    expect(next.status).toBe(201);
    expect(next.json.escalated).toBe(false);
    // sent back (the company is self-managed): the question comes back
    const { clearSelfManagedCache } = await import("../server/lib/selfManaged.ts");
    await db().update(schema.clients).set({ selfManaged: "on" }).where(eq(schema.clients.id, parent));
    clearSelfManagedCache();
    try {
    expect((await call("POST", `/api/tickets/${id}/send-back`, { cookie: tech, body: {} })).status).toBe(200);
    expect((await call("POST", `/api/portal/grid/tickets/${id}/note-to-akab`, { cookie: parentUser, body: { text: "Encore" } })).json.error).toBe("not_escalated");
    } finally {
      await db().update(schema.clients).set({ selfManaged: null }).where(eq(schema.clients.id, parent));
      clearSelfManagedCache();
    }
  });

  it("a technician's note can be formatted: the rich HTML is kept sanitized beside its plain text, and the client's view stays plain", async () => {
    const id = (await call("POST", "/api/portal/grid/tickets", { cookie: parentUser, body: { title: "Note riche", companyId: parentCompany } })).json.id as number;
    const html = '<p><b>Étapes</b> : <font color="#c00000" face="Georgia">rouge</font></p><ul><li>un</li></ul><script>alert(1)</script><img src="javascript:x"><p onclick="x()">fin</p>';
    expect((await call("POST", `/api/tickets/${id}/notes`, { cookie: tech, body: { text: "Étapes : rouge\nun\nfin", html, internal: false, email: false } })).status).toBe(201);
    const note = (await call("GET", `/api/tickets/${id}`, { cookie: tech })).json.notes.find((n: any) => n.text.startsWith("Étapes"));
    expect(note.html).toContain("<b>Étapes</b>");
    expect(note.html).toContain("<li>un</li>");
    expect(note.html).not.toMatch(/script|onclick|javascript:/i);
    // an empty formatted note keeps the plain text only
    await call("POST", `/api/tickets/${id}/notes`, { cookie: tech, body: { text: "simple", html: "<p> </p>", internal: true } });
    const plain = (await call("GET", `/api/tickets/${id}`, { cookie: tech })).json.notes.find((n: any) => n.text === "simple");
    expect(plain.html).toBeUndefined();
    // the client sees the public note as plain text (no html field)
    const seen = (await call("GET", `/api/portal/grid/tickets/${id}`, { cookie: parentUser })).json;
    const shown = seen.activity.find((n: any) => String(n.text).startsWith("Étapes"));
    expect(shown).toBeTruthy();
    expect(JSON.stringify(seen)).not.toContain("<b>");
  });

});
