import { beforeAll, describe, expect, it } from "vitest";

process.env.NODE_ENV = "test";
process.env.SEED_DEMO = "true";
delete process.env.REQUIRE_MFA;

const { initDb, db, schema } = await import("../server/db/index.ts");
const { seed } = await import("../server/db/seed.ts");
const { createApp } = await import("../server/app.ts");
const { eq } = await import("drizzle-orm");
const { keyAllowed } = await import("../server/lib/apiKeys.ts");
const { resetRateLimit } = await import("../server/lib/http.ts");

let app: ReturnType<typeof createApp>;
const PASSWORD = "akab-dev-password";

async function call(method: string, path: string, opts: { cookie?: string; body?: unknown; bearer?: string } = {}) {
  const res = await app.request(path, {
    method,
    headers: { host: "localhost", origin: "http://localhost", ...(opts.body !== undefined ? { "content-type": "application/json" } : {}), ...(opts.cookie ? { cookie: opts.cookie } : {}), ...(opts.bearer ? { authorization: `Bearer ${opts.bearer}` } : {}) },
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



describe("process map: access and read", () => {
  it("technician and global admin are refused, master admin reads", async () => {
    const { ensureProcessRoot } = await import("../server/lib/processMap.ts");
    expect((await call("GET", "/api/process-map", { cookie: tech })).status).toBe(403);
    expect((await call("GET", "/api/process-map", { cookie: client })).status).toBe(403);
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "global-admin"));
    const [row] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    const [techRole] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "technician"));
    await db().update(schema.users).set({ roleId: role!.id }).where(eq(schema.users.id, row!.id));
    try {
      const global = await signIn("tech@akab.local");
      expect((await call("GET", "/api/process-map", { cookie: global })).status).toBe(403);
    } finally {
      await db().update(schema.users).set({ roleId: techRole!.id }).where(eq(schema.users.id, row!.id));
    }
    const res = await call("GET", "/api/process-map", { cookie: admin });
    expect(res.status).toBe(200);
    const roots = res.json.nodes.filter((n: any) => n.kind === "root");
    expect(roots.length).toBe(1);
    expect(roots[0].title).toBe("AKAB");
    const branches = res.json.nodes.filter((n: any) => n.kind === "branch");
    expect(branches.map((b: any) => b.title).sort()).toEqual(["Administration", "Finance", "Marketing", "RH", "Service", "Vente"]);
    expect(branches.every((b: any) => b.parentId === roots[0].id)).toBe(true);
    await ensureProcessRoot();
    await ensureProcessRoot();
    expect((await db().select().from(schema.processNodes).where(eq(schema.processNodes.kind, "root"))).length).toBe(1);
  });

  it("stats: manual and auto processes under Service give 50 %", async () => {
    const res = await call("GET", "/api/process-map", { cookie: admin });
    const service = res.json.nodes.find((n: any) => n.title === "Service");
    await db().insert(schema.processNodes).values([
      { kind: "process", title: "P1", parentId: service.id, automation: "manual" },
      { kind: "process", title: "P2", parentId: service.id, automation: "auto" },
      { kind: "process", title: "P3", parentId: service.id },
    ]);
    const again = await call("GET", "/api/process-map", { cookie: admin });
    expect(again.json.stats[service.id]).toEqual({ pct: 50, evaluated: 2, unevaluated: 1 });
  });

  it("an API key with processMap.view reads; lockMasterRights strips the rights from other roles", async () => {
    expect(keyAllowed("processMap.view")).toBe(true);
    const made = await call("POST", "/api/admin/api-keys", { cookie: admin, body: { name: "map-probe", permissions: ["processMap.view"] } });
    expect(made.status).toBe(201);
    expect((await call("GET", "/api/process-map", { bearer: made.json.key })).status).toBe(200);
    const { lockMasterRights } = await import("../server/db/seed.ts");
    const [r] = await db().insert(schema.roles).values({ slug: "map-lock-test", audience: "staff", name: "Map lock", permissions: ["tickets.view", "processMap.view", "processMap.edit"] }).returning();
    await lockMasterRights();
    expect((await db().select().from(schema.roles).where(eq(schema.roles.id, r!.id)))[0]!.permissions).toEqual(["tickets.view"]);
    await db().delete(schema.roles).where(eq(schema.roles.id, r!.id));
  });

  it("branches deleted by hand are not made again", async () => {
    await db().delete(schema.processNodes).where(eq(schema.processNodes.kind, "process"));
    await db().delete(schema.processNodes).where(eq(schema.processNodes.kind, "branch"));
    const res = await call("GET", "/api/process-map", { cookie: admin });
    expect(res.json.nodes.filter((n: any) => n.kind === "branch").length).toBe(0);
  });
});

describe("process map: nodes and edges", () => {
  const post = (path: string, body: unknown, cookie = admin) => call("POST", `/api/process-map${path}`, { cookie, body });
  let rootId = "";
  let svc = "";
  let other = "";

  beforeAll(async () => {
    const { ensureProcessRoot } = await import("../server/lib/processMap.ts");
    rootId = await ensureProcessRoot();
    const [a, b] = await db().insert(schema.processNodes).values([
      { kind: "branch", title: "Service", parentId: rootId, x: 100, y: 220 },
      { kind: "branch", title: "Vente", parentId: rootId, x: 400, y: 220 },
    ]).returning();
    svc = a!.id;
    other = b!.id;
  });

  it("creates with auto placement, enforces kinds, cycles and root rules", async () => {
    const p1 = await post("/nodes", { parentId: svc, kind: "process", title: "Billets", automation: "partial" });
    expect(p1.status).toBe(201);
    expect(p1.json.x).toBe(100);
    expect(p1.json.y).toBe(380);
    const p2 = await post("/nodes", { parentId: svc, kind: "process", title: "Appels" });
    expect(p2.json.x).toBe(340);
    const badStep = await post("/nodes", { parentId: svc, kind: "step", title: "x" });
    expect(badStep.status).toBe(400);
    expect(badStep.text).toContain("node_kind_invalid");
    expect((await post("/nodes", { parentId: rootId, kind: "root", title: "x" })).status).toBe(400);
    const br = await post("/nodes", { parentId: rootId, kind: "branch", title: "Zeta", automation: "auto" });
    expect(br.json.automation).toBeNull();
    const child = await post("/nodes", { parentId: p1.json.id, kind: "process", title: "Sous" });
    const cyc = await call("PATCH", `/api/process-map/nodes/${svc}`, { cookie: admin, body: { parentId: child.json.id } });
    expect(cyc.status).toBe(400);
    expect(cyc.text).toContain("node_cycle");
    const badOwner = await post("/nodes", { parentId: svc, kind: "process", title: "o", ownerUserId: "00000000-0000-4000-8000-000000000000" });
    expect(badOwner.text).toContain("owner_invalid");
    expect((await call("PATCH", `/api/process-map/nodes/${rootId}`, { cookie: admin, body: { parentId: svc } })).text).toContain("node_root");
    const del = await call("DELETE", `/api/process-map/nodes/${svc}`, { cookie: admin });
    expect(del.status).toBe(409);
    expect(del.text).toContain("node_has_children");
    const delRoot = await call("DELETE", `/api/process-map/nodes/${rootId}`, { cookie: admin });
    expect(delRoot.status).toBe(400);
    expect(delRoot.text).toContain("node_root");
  });

  it("saves the layout", async () => {
    const res = await call("PUT", "/api/process-map/layout", { cookie: admin, body: { nodes: [{ id: other, x: 12, y: 34 }] } });
    expect(res.json).toEqual({ ok: true });
    const [n] = await db().select().from(schema.processNodes).where(eq(schema.processNodes.id, other));
    expect([n!.x, n!.y]).toEqual([12, 34]);
  });

  it("edges: self, duplicates, update, delete", async () => {
    const a = (await post("/nodes", { parentId: other, kind: "process", title: "A" })).json.id;
    const b = (await post("/nodes", { parentId: other, kind: "process", title: "B" })).json.id;
    expect((await post("/edges", { sourceId: a, targetId: a })).text).toContain("edge_self");
    const e = await post("/edges", { sourceId: a, targetId: b, label: "ensuite" });
    expect(e.status).toBe(201);
    const dup = await post("/edges", { sourceId: a, targetId: b });
    expect(dup.status).toBe(409);
    expect(dup.text).toContain("edge_exists");
    const up = await call("PATCH", `/api/process-map/edges/${e.json.id}`, { cookie: admin, body: { kind: "data", label: "" } });
    expect(up.json.kind).toBe("data");
    expect(up.json.label).toBeNull();
    expect((await call("DELETE", `/api/process-map/edges/${e.json.id}`, { cookie: admin })).json).toEqual({ ok: true });
    expect((await call("DELETE", `/api/process-map/edges/${e.json.id}`, { cookie: admin })).status).toBe(404);
  });

  it("cascade delete removes children, edges, ideas and links but keeps the linked task", async () => {
    const br = (await post("/nodes", { parentId: rootId, kind: "branch", title: "Cascade" })).json.id;
    const pr = (await post("/nodes", { parentId: br, kind: "process", title: "Pr" })).json.id;
    const st = (await post("/nodes", { parentId: pr, kind: "step", title: "St" })).json.id;
    const outside = (await post("/nodes", { parentId: other, kind: "process", title: "Out" })).json.id;
    await post("/edges", { sourceId: outside, targetId: st });
    const [task] = await db().insert(schema.pipelineTasks).values({ title: "keep me" }).returning();
    await db().insert(schema.processIdeas).values({ nodeId: st, title: "idée", taskId: task!.id });
    await db().insert(schema.processLinks).values({ nodeId: pr, kind: "url", ref: "https://akab.ca" });
    const res = await call("DELETE", `/api/process-map/nodes/${br}?cascade=1`, { cookie: admin });
    expect(res.json).toEqual({ deleted: 3 });
    for (const id of [br, pr, st]) expect((await db().select().from(schema.processNodes).where(eq(schema.processNodes.id, id))).length).toBe(0);
    expect((await db().select().from(schema.processEdges).where(eq(schema.processEdges.targetId, st))).length).toBe(0);
    expect((await db().select().from(schema.processIdeas).where(eq(schema.processIdeas.nodeId, st))).length).toBe(0);
    expect((await db().select().from(schema.processLinks).where(eq(schema.processLinks.nodeId, pr))).length).toBe(0);
    expect((await db().select().from(schema.pipelineTasks).where(eq(schema.pipelineTasks.id, task!.id))).length).toBe(1);
  });

  it("technician is refused and writes are audited", async () => {
    expect((await post("/nodes", { parentId: svc, kind: "process", title: "no" }, tech)).status).toBe(403);
    const rows = await db().select().from(schema.auditLog).where(eq(schema.auditLog.action, "process_map.node_created"));
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe("process map: ideas, links, tasks", () => {
  const post = (path: string, body: unknown, cookie = admin) => call("POST", `/api/process-map${path}`, { cookie, body });
  let procId = "";
  let adminId = "";

  beforeAll(async () => {
    const { ensureProcessRoot } = await import("../server/lib/processMap.ts");
    const rootId = await ensureProcessRoot();
    const [b] = await db().insert(schema.processNodes).values({ kind: "branch", title: "Service", parentId: rootId }).returning();
    const [p] = await db().insert(schema.processNodes).values({ kind: "process", title: "Billets", parentId: b!.id }).returning();
    procId = p!.id;
    adminId = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0]!.id;
  });

  it("idea → task: list made once for the master admins, task fields, 409 the second time", async () => {
    const i1 = await post(`/nodes/${procId}/ideas`, { title: "Automatiser les rappels", description: "Gain de temps", priority: "critical" });
    expect(i1.status).toBe(201);
    const i2 = await post(`/nodes/${procId}/ideas`, { title: "Deuxième idée" });
    const made = await post(`/ideas/${i1.json.id}/task`, {});
    expect(made.status).toBe(201);
    expect(made.json.idea.status).toBe("planned");
    const [task] = await db().select().from(schema.pipelineTasks).where(eq(schema.pipelineTasks.id, made.json.taskId));
    expect(task!.title).toBe("Automatiser les rappels");
    expect(task!.priority).toBe("urgent");
    expect(task!.assigneeId).toBe(adminId);
    expect(task!.notes).toContain("Processus : Service › Billets");
    expect(task!.notes).toContain(`Carte : /process-map?node=${procId}`);
    expect((await post(`/ideas/${i1.json.id}/task`, {})).status).toBe(409);
    expect((await post(`/ideas/${i1.json.id}/task`, {})).text).toContain("idea_has_task");
    const made2 = await post(`/ideas/${i2.json.id}/task`, {});
    expect(made2.status).toBe(201);
    const lists = await db().select().from(schema.pipelineLists).where(eq(schema.pipelineLists.name, "Automatisation"));
    expect(lists.length).toBe(1);
    expect(lists[0]!.everyone).toBe(false);
    expect(lists[0]!.shared).toBe(true);
    const members = await db().select().from(schema.pipelineListMembers).where(eq(schema.pipelineListMembers.listId, lists[0]!.id));
    const [role] = await db().select().from(schema.roles).where(eq(schema.roles.slug, "administrator"));
    const masters = await db().select().from(schema.users).where(eq(schema.users.roleId, role!.id));
    expect(masters.length).toBeGreaterThan(0);
    expect(members.map((m) => m.userId).sort()).toEqual(masters.filter((m) => m.active && m.kind === "staff").map((m) => m.id).sort());
    expect(task!.listId).toBe(lists[0]!.id);
  });

  it("the shown status follows the task; a deleted task falls back to the stored one", async () => {
    const idea = await post(`/nodes/${procId}/ideas`, { title: "Suivre le statut" });
    const made = await post(`/ideas/${idea.json.id}/task`, {});
    const find = async () => (await call("GET", "/api/process-map", { cookie: admin })).json.nodes.find((n: any) => n.id === procId).ideas.find((i: any) => i.id === idea.json.id);
    expect((await find()).statusShown).toBe("planned");
    expect((await call("PATCH", `/api/pipeline/tasks/${made.json.taskId}`, { cookie: admin, body: { status: "doing" } })).status).toBe(200);
    expect((await find()).statusShown).toBe("doing");
    expect((await call("PATCH", `/api/pipeline/tasks/${made.json.taskId}`, { cookie: admin, body: { status: "done" } })).status).toBe(200);
    expect((await find()).statusShown).toBe("done");
    expect((await call("PATCH", `/api/pipeline/tasks/${made.json.taskId}`, { cookie: admin, body: { status: "todo" } })).status).toBe(200);
    expect((await find()).statusShown).toBe("planned");
    await db().delete(schema.pipelineTasks).where(eq(schema.pipelineTasks.id, made.json.taskId));
    const gone = await find();
    expect(gone.taskId).toBeNull();
    expect(gone.taskVisible).toBe(false);
    expect(gone.statusShown).toBe("planned");
    expect((await call("GET", "/api/process-map", { cookie: admin })).status).toBe(200);
  });

  it("links are checked: bad sop / non-https url refused, module ok with its label, targets listed", async () => {
    const bad = await post(`/nodes/${procId}/links`, { kind: "sop", ref: crypto.randomUUID() });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain("link_target_invalid");
    expect((await post(`/nodes/${procId}/links`, { kind: "url", ref: "http://x.example" })).text).toContain("link_target_invalid");
    expect((await post(`/nodes/${procId}/links`, { kind: "module", ref: "nope" })).status).toBe(400);
    const ok = await post(`/nodes/${procId}/links`, { kind: "module", ref: "crm" });
    expect(ok.status).toBe(201);
    expect(ok.json.label).toBe("crm");
    const url = await post(`/nodes/${procId}/links`, { kind: "url", ref: "https://akab.ca" });
    expect(url.status).toBe(201);
    const wf = await post(`/nodes/${procId}/links`, { kind: "workflow", ref: "new-ticket-reply" });
    expect(wf.status).toBe(201);
    const map = (await call("GET", "/api/process-map", { cookie: admin })).json.nodes.find((n: any) => n.id === procId);
    expect(map.links.map((l: any) => l.kind).sort()).toEqual(["module", "url", "workflow"]);
    expect(map.links.every((l: any) => l.missing === false)).toBe(true);
    const targets = await call("GET", "/api/process-map/link-targets?kind=module&q=cr", { cookie: admin });
    expect(targets.json.some((t: any) => t.ref === "crm")).toBe(true);
    expect((await call("DELETE", `/api/process-map/links/${ok.json.id}`, { cookie: admin })).status).toBe(200);
  });

  it("a technician is refused on every idea and link route", async () => {
    const idea = await post(`/nodes/${procId}/ideas`, { title: "Pour le refus" });
    for (const [m, path, body] of [
      ["POST", `/nodes/${procId}/ideas`, { title: "x" }],
      ["PATCH", `/ideas/${idea.json.id}`, { title: "y" }],
      ["DELETE", `/ideas/${idea.json.id}`, undefined],
      ["POST", `/ideas/${idea.json.id}/task`, {}],
      ["POST", `/nodes/${procId}/links`, { kind: "module", ref: "crm" }],
      ["GET", "/link-targets?kind=module", undefined],
    ] as const) {
      expect((await call(m, `/api/process-map${path}`, { cookie: tech, body })).status).toBe(403);
    }
  });

  it("a pre-existing team list named Automatisation is never used", async () => {
    const [techUser] = await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local"));
    const [foreign] = await db().insert(schema.pipelineLists).values({ name: "Automatisation", shared: true, everyone: true, ownerId: techUser!.id }).returning();
    await db().delete(schema.integrations).where(eq(schema.integrations.provider, "processMap"));
    const idea = await post(`/nodes/${procId}/ideas`, { title: "Pas sur la liste de tech" });
    const made = await post(`/ideas/${idea.json.id}/task`, {});
    expect(made.status).toBe(201);
    const [task] = await db().select().from(schema.pipelineTasks).where(eq(schema.pipelineTasks.id, made.json.taskId));
    expect(task!.listId).not.toBe(foreign!.id);
    const [mine] = await db().select().from(schema.pipelineLists).where(eq(schema.pipelineLists.id, task!.listId!));
    expect(mine!.everyone).toBe(false);
    // the saved id is reused the next time
    const idea2 = await post(`/nodes/${procId}/ideas`, { title: "Encore" });
    const made2 = await post(`/ideas/${idea2.json.id}/task`, {});
    const [task2] = await db().select().from(schema.pipelineTasks).where(eq(schema.pipelineTasks.id, made2.json.taskId));
    expect(task2!.listId).toBe(task!.listId);
  });

  it("an inactive owner falls back to the actor; PATCH answers the same shape as POST; long notes stay valid", async () => {
    const [ghost] = await db().insert(schema.users).values({ email: "ghost@akab.local", name: "Ghost", kind: "staff", active: false, passwordHash: "x" } as any).returning();
    const idea = await post(`/nodes/${procId}/ideas`, { title: "Orphelin", description: "x".repeat(8000) });
    await db().update(schema.processIdeas).set({ ownerUserId: ghost!.id }).where(eq(schema.processIdeas.id, idea.json.id));
    const made = await post(`/ideas/${idea.json.id}/task`, {});
    expect(made.status).toBe(201);
    const [task] = await db().select().from(schema.pipelineTasks).where(eq(schema.pipelineTasks.id, made.json.taskId));
    expect(task!.assigneeId).toBe(adminId);
    expect(task!.notes.length).toBeLessThanOrEqual(8000);
    expect(task!.notes).toContain("Processus :");
    const patched = await call("PATCH", `/api/process-map/ideas/${idea.json.id}`, { cookie: admin, body: { title: "Orphelin 2" } });
    expect(patched.json.statusShown).toBe("planned");
    expect(patched.json.taskVisible).toBe(true);
  });

  it("edges: a duplicate answers 409 edge_exists, also when PATCH makes two edges collide (pre-check; the 23505 catch only fires on a race)", async () => {
    const [a, b] = await db().insert(schema.processNodes).values([
      { kind: "process", title: "A", parentId: procId },
      { kind: "process", title: "B", parentId: procId },
    ]).returning();
    const e1 = await post("/edges", { sourceId: a!.id, targetId: b!.id });
    expect(e1.status).toBe(201);
    expect((await post("/edges", { sourceId: a!.id, targetId: b!.id })).text).toContain("edge_exists");
    const e2 = await post("/edges", { sourceId: a!.id, targetId: b!.id, kind: "data" });
    expect(e2.status).toBe(201);
    const clash = await call("PATCH", `/api/process-map/edges/${e2.json.id}`, { cookie: admin, body: { kind: "flow" } });
    expect(clash.status).toBe(409);
    expect(clash.text).toContain("edge_exists");
  });

  it("reparenting a process puts it last among its new siblings", async () => {
    const [p1, p2] = await db().insert(schema.processNodes).values([
      { kind: "process", title: "Cible", parentId: procId },
      { kind: "process", title: "Déplacé", parentId: procId },
    ]).returning();
    await db().insert(schema.processNodes).values([{ kind: "step", title: "s1", parentId: p1!.id, position: 0 }, { kind: "step", title: "s2", parentId: p1!.id, position: 1 }]);
    const [mover] = await db().insert(schema.processNodes).values({ kind: "step", title: "mobile", parentId: p2!.id }).returning();
    const res = await call("PATCH", `/api/process-map/nodes/${mover!.id}`, { cookie: admin, body: { parentId: p1!.id } });
    expect(res.status).toBe(200);
    expect(res.json.parentId).toBe(p1!.id);
    expect(res.json.position).toBe(2);
  });
});

describe("process map: the request's rights, not only the owner's", () => {
  it("a key with processMap.view alone never sees task titles; with pipeline.view it does", async () => {
    const adminId = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0]!.id;
    const { ensureProcessRoot } = await import("../server/lib/processMap.ts");
    const rootId = await ensureProcessRoot();
    const [n] = await db().insert(schema.processNodes).values({ kind: "branch", title: "Droits", parentId: rootId }).returning();
    const [t] = await db().insert(schema.pipelineTasks).values({ title: "Titre secret de tâche", createdBy: adminId, assigneeId: adminId }).returning();
    const mk = async (permissions: string[]) => (await call("POST", "/api/admin/api-keys", { cookie: admin, body: { name: `rights-${permissions.join("+")}`, permissions } })).json.key as string;
    const added = await call("POST", `/api/process-map/nodes/${n!.id}/links`, { cookie: admin, body: { kind: "task", ref: t!.id } });
    expect(added.status).toBe(201);
    const narrow = await mk(["processMap.view"]);
    const wide = await mk(["processMap.view", "pipeline.view"]);
    expect((await call("GET", "/api/process-map/link-targets?kind=task", { bearer: narrow })).json).toEqual([]);
    const linkOf = async (key: string) => (await call("GET", "/api/process-map", { bearer: key })).json.nodes.find((x: any) => x.id === n!.id).links[0];
    const l1 = await linkOf(narrow);
    expect(l1.label).toBe("");
    expect(l1.missing).toBe(true);
    const l2 = await linkOf(wide);
    expect(l2.label).toBe("Titre secret de tâche");
    expect(l2.missing).toBe(false);
    expect((await call("GET", "/api/process-map/link-targets?kind=task", { bearer: wide })).json.some((x: any) => x.ref === t!.id)).toBe(true);
    // the session of the master admin (every right) still sees it
    expect((await call("GET", "/api/process-map", { cookie: admin })).json.nodes.find((x: any) => x.id === n!.id).links[0].label).toBe("Titre secret de tâche");
  });

  it("a link whose target the viewer cannot see has no label (even though one was saved)", async () => {
    const adminId = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0]!.id;
    const [n] = await db().select().from(schema.processNodes).where(eq(schema.processNodes.title, "Droits"));
    const [kb] = await db().insert(schema.kbArticles).values({ title: "Brouillon privé", body: "x", category: "c", published: false, createdBy: adminId } as any).returning();
    await db().insert(schema.processLinks).values({ nodeId: n!.id, kind: "kb", ref: kb!.id, label: "Brouillon privé" });
    const techKeyOwnerView = (await call("GET", "/api/process-map", { cookie: admin })).json.nodes.find((x: any) => x.id === n!.id).links.find((l: any) => l.kind === "kb");
    expect(techKeyOwnerView.label).toBe("Brouillon privé");
    const { loadMap } = await import("../server/lib/processMap.ts");
    const other = await loadMap({ id: crypto.randomUUID(), permissions: ["kb.view"] });
    expect(other.nodes.find((x) => x.id === n!.id)!.links.find((l) => l.kind === "kb")).toMatchObject({ label: "", missing: true });
  });

  it("the Automatisation list drops members who are no longer master administrators", async () => {
    const { automationListId } = await import("../server/lib/processMap.ts");
    const adminId = (await db().select().from(schema.users).where(eq(schema.users.email, "admin@akab.local")))[0]!.id;
    const techId = (await db().select().from(schema.users).where(eq(schema.users.email, "tech@akab.local")))[0]!.id;
    const listId = await automationListId(adminId);
    await db().insert(schema.pipelineListMembers).values({ listId, userId: techId }).onConflictDoNothing();
    await automationListId(adminId);
    const members = (await db().select().from(schema.pipelineListMembers).where(eq(schema.pipelineListMembers.listId, listId))).map((m) => m.userId);
    expect(members).toContain(adminId);
    expect(members).not.toContain(techId);
  });
});
