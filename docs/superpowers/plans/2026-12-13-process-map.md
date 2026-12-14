# Carte des processus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A master-admin-only "Carte des processus" page (Visio-like map + tree) of AKAB's processes with automation state, ideas that become Opérations tasks, links to portal items, and MCP tools so Claude reads and writes it.

**Architecture:** Four tables (`process_nodes`, `process_edges`, `process_ideas`, `process_links`) behind `server/routes/processMap.ts` at `/api/process-map`; one `GET /` returns the whole map (also what Claude reads). MCP tools only call those routes. UI uses `@xyflow/react` for the map and `@dnd-kit` for the tree, sharing one side panel.

**Tech Stack:** Hono, Drizzle + PGlite, zod, vitest, React 19 + Vite, `@xyflow/react`, `@dnd-kit`, lucide.

**Spec:** `docs/superpowers/specs/2026-12-13-process-map-design.md` (read it whole, including "Précisions après relecture").

## Global Constraints

- Work in a git worktree on branch `feat/process-map` from `master`. Never push. Commit only files of this work (`package-lock.json` has an unrelated uncommitted change on master: do not commit that part).
- Rights `processMap.view`, `processMap.edit` in module `processMap`, both added to `MASTER_ONLY`; NOT matched by `FORBIDDEN` in `server/lib/apiKeys.ts`.
- Every route: `requireStaff` + `requirePermission(...)`. Writes audited `process_map.<event>` with ids only, never full text.
- Migration number 0236 (`npm run db:generate` after editing `server/db/schema.ts`); its `_journal.json` `when` must be greater than 0235's — check and fix by hand.
- Every UI text in `src/i18n/processMap.ts` FR and EN, merged in `src/i18n/index.ts`. French by default.
- UI: load skill `design-taste-frontend` first; AKAB brand (ink `#0a0a0b`, gold gradient, Bricolage Grotesque / Instrument Sans), dark theme.
- Limits from spec: title ≤ 120, description ≤ 8000, edge label ≤ 80, idea title ≤ 160; kinds `root|branch|process|step`; automation `manual|partial|auto|null`; edge kind `flow|data|trigger`; idea priority `low|medium|high|critical`, status `idea|planned|doing|done|dropped`; link kind `module|sop|kb|task|list|workflow|url`.
- `npm run build` and `npm test` pass before each commit.

## Review Focus

1. Moving a node under its own descendant (via `PATCH parentId`) → 400 `node_cycle`, nothing changed. (Task 2 test)
2. Deleting a node whose descendants are targets of flow edges from elsewhere with `?cascade=1` → all descendants, their edges, ideas, links gone; linked pipeline tasks untouched. (Task 2 test)
3. An idea whose task was deleted from Opérations → `GET /` still works, idea shows stored status, `taskId` null. (Task 3 test)
4. MCP write tool with a read-only key → tool not listed, and `/api/process-map` POST answers 403 `api_key_read_only`. (Task 4 test)
5. `ensureProcessRoot()` called twice / after the user deleted all starter branches → never a second root, branches never recreated. (Task 1 test)

---

### Task 1: Rights, tables, root, and the read route

**Files:**
- Modify: `shared/permissions.ts` (module `processMap`, FR/EN labels, rights in `MASTER_ONLY`, staff layout section `management`)
- Modify: `server/db/schema.ts` (4 tables per spec "Données"; `process_nodes.parent_id` self FK `on delete restrict`; edges/ideas/links FK to nodes `on delete cascade`; `process_ideas.task_id` → `pipeline_tasks.id` `on delete set null`; unique `(source_id, target_id, kind)` on edges; partial unique index so only one row has `kind = 'root'`)
- Create: `drizzle/0236_*.sql` + journal/snapshot via `npm run db:generate`
- Create: `server/lib/processMap.ts`
- Create: `server/routes/processMap.ts`; mount in `server/app.ts` at `/api/process-map`
- Modify: `server/db/seed.ts` (call `ensureProcessRoot()` in `seed()`)
- Test: `tests/processMap.test.ts` (copy the harness of `tests/fleetAccess.test.ts`: `call`, `signIn`, `admin@akab.local` = master admin, `tech@akab.local`, global-admin via role swap as in its line 63)

**Interfaces:**
- Produces: `ensureProcessRoot(): Promise<string>` (root id; creates root "AKAB" + branches Marketing, Vente, Service, Finance, RH, Administration only when `process_nodes` is empty).
- Produces: `loadMap(viewerId: string): Promise<MapView>` where `MapView = { nodes: NodeView[]; edges: EdgeView[]; stats: Record<string /*branch or root id*/, { pct: number | null; evaluated: number; unevaluated: number }> }`, `NodeView` = all node columns camelCased + `ideas: IdeaView[]`, `links: LinkView[]`. `IdeaView` adds `statusShown`, `taskVisible: boolean`. (`ideas`/`links` empty until Task 3 fills them.)
- Produces: pct rule: over `process` nodes in the subtree with non-null automation, manual 0 / partial 0.5 / auto 1, mean ×100 rounded; null when none evaluated.
- Produces: `GET /api/process-map` (`processMap.view`) → `MapView`, calling `ensureProcessRoot()` first.

- [ ] **Step 1: Write failing tests** `describe("process map: access and read")`: tech → 403 on `GET /api/process-map`; global admin → 403; master admin → 200 with exactly one `kind: "root"` titled `"AKAB"` and 6 branches whose `parentId` is the root; calling `ensureProcessRoot()` twice keeps 1 root; deleting all branches directly in the DB then `GET` again → still 0 branches; an API key made by admin with `["processMap.view"]` is accepted (`keyAllowed("processMap.view") === true`) and reads 200; `lockMasterRights` leaves `processMap.*` on no non-master role. Stats: insert two processes under "Service" with `manual` and `auto` → `stats[serviceId].pct === 50`.
- [ ] **Step 2: Run** `npx vitest run tests/processMap.test.ts` → FAIL.
- [ ] **Step 3: Implement** permissions, schema, migration (verify `when`), `ensureProcessRoot`, `loadMap`, route, mount, seed call.
- [ ] **Step 4: Run** test file → PASS; `npm run build` → OK.
- [ ] **Step 5: Commit** `feat(process-map): rights, tables, root and read route`.

### Task 2: Nodes, layout and flow edges

**Files:**
- Modify: `server/lib/processMap.ts`, `server/routes/processMap.ts`
- Test: `tests/processMap.test.ts`

**Interfaces:**
- Consumes: Task 1 tables and `loadMap`.
- Produces routes (`processMap.edit`): `POST /nodes` `{ parentId, kind, title, description?, ownerRole?, ownerUserId?, tools?, trigger?, output?, frequency?, automation?, x?, y?, color? }` → 201 `NodeView`; `PATCH /nodes/:id` (any of those + `parentId`, `position`); `DELETE /nodes/:id[?cascade=1]` → `{ deleted: number }`; `PUT /layout { nodes: [{ id, x, y }] }` (≤ 500) → `{ ok: true }`; `POST /edges { sourceId, targetId, kind?, label? }` → 201; `PATCH /edges/:id { kind?, label? }`; `DELETE /edges/:id`.
- Produces helper `autoPlace(parent, siblings): { x: number; y: number }` — below the parent (y + 160), to the right of the last sibling (x + 240); first child at parent x.
- Error codes: `node_kind_invalid` (parent/child kind rule of spec: branch under root; process under branch or process; step under process; root never created), `node_cycle`, `node_has_children` (409), `node_root` (400, deleting or reparenting root), `edge_self`, `edge_exists` (409), `owner_invalid` (not active staff), `not_found` (404). Root/branch `automation` always stored null.

- [ ] **Step 1: Failing tests** `describe("process map: nodes and edges")`: create process under Service without x/y → x,y set from parent; step under branch → 400 `node_kind_invalid`; move Service under its own child process → 400 `node_cycle`; delete Service → 409 `node_has_children`; delete root → 400 `node_root`; `PUT /layout` updates x/y; edge self → `edge_self`; same edge twice → 409 `edge_exists`; cascade delete of a branch whose step is the target of an edge from another branch → children, that edge, their ideas/links gone, an inserted `pipeline_tasks` row referenced by an idea still exists; tech → 403 on `POST /nodes`; audit row `process_map.node_created` exists.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** in lib (rules, autoPlace, subtree collect for cascade inside one transaction — no `db()` call inside the transaction, see CLAUDE.md PGlite note) and routes.
- [ ] **Step 4: Run** → PASS; build OK.
- [ ] **Step 5: Commit** `feat(process-map): nodes, layout and flow edges`.

### Task 3: Ideas, links, and idea → task

**Files:**
- Create: `server/lib/pipelineCreate.ts` — extract from `POST /tasks` in `server/routes/pipeline.ts` (≈ line 802–866): list resolution, insert, assignees, checklist, `pipeline.assigned` bells, audit `pipeline.task_created`
- Modify: `server/routes/pipeline.ts` (`POST /tasks` calls it; same answers)
- Modify: `server/lib/processMap.ts`, `server/routes/processMap.ts`
- Test: `tests/processMap.test.ts`; existing `tests/api.test.ts` / `tests/pipeline.test.ts` must pass unchanged

**Interfaces:**
- Produces: `createPipelineTask(actor: { id: string; name: string }, input: <the parsed POST /tasks body type, exported as CreateTaskInput>): Promise<typeof schema.pipelineTasks.$inferSelect>` throwing the same `HttpError` codes the route throws today.
- Produces: `automationListId(creatorId: string): Promise<string>` — finds or creates shared list named `"Automatisation"`, `everyone = false`, members = every active user holding master role (`MASTER_ROLE`).
- Routes: `POST /nodes/:id/ideas { title, description?, priority?, ownerUserId?, status?, gain? }`, `PATCH /ideas/:id`, `DELETE /ideas/:id` (`edit`); `POST /ideas/:id/task` (`processMap.edit` + `pipeline.edit`) → `{ idea: IdeaView, taskId }`, 409 `idea_has_task`; `POST /nodes/:id/links { kind, ref }` → 201 `LinkView`, `DELETE /links/:id`; `GET /link-targets?kind=&q=` (`view`) → `[{ ref, label }]` (≤ 20).
- Task built from idea: title = idea title; notes = description + `"\n\nProcessus : " + path joined " › "` + `"\nCarte : /process-map?node=<nodeId>"`; priority map low→low, medium→normal, high→high, critical→urgent (use the pipeline's actual priority enum values; check `zPriority`); assignee = idea owner or actor; list = `automationListId`.
- Derived status: task `todo`→`planned`, `doing`|`blocked`→`doing`, `done`→`done`; task missing or not `seenBy` viewer → stored status, `taskVisible: false`.
- Link checks: `sop` / `kb` = row exists and published or authored by the viewer; `task` = `seenBy`; `list` = in `visibleLists(viewer)`; `module` = key of `STAFF_MODULES` (import list of keys into server via `shared` if not already shared — else keep a server-side key list in `processMap.ts`); `workflow` = key of `WORKFLOWS`; `url` = `https:` only. Failure → 400 `link_target_invalid`. `LinkView.label` re-read at load; missing target → `missing: true`.

- [ ] **Step 1: Failing tests** `describe("process map: ideas, links, tasks")`: idea → task creates list "Automatisation" once (second idea reuses it), list has both master admins as members, task title/priority/assignee as specified, second call → 409 `idea_has_task`; set task status `doing` via `PATCH /api/pipeline/tasks/:id` → `GET` shows `statusShown: "doing"`; reopen from `done` → follows; delete the task → idea `taskId` null, stored status shown, `GET` 200; link `sop` with random uuid → `link_target_invalid`; link `url` `http://x` → `link_target_invalid`; link `module` `"crm"` → ok with label; tech → 403 on ideas routes.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the extraction first; run `npx vitest run tests/pipeline.test.ts tests/api.test.ts -t "task"` → still PASS; then ideas, links, task route, derived status in `loadMap`.
- [ ] **Step 4: Run** full `npm test` → PASS; build OK.
- [ ] **Step 5: Commit** `feat(process-map): ideas, links and idea to task`.

### Task 4: MCP tools

**Files:**
- Create: `server/lib/mcpProcessTools.ts` exporting `PROCESS_TOOLS: Tool[]`; add to `TOOLS` in `server/lib/mcpTools.ts`
- Modify: `server/lib/openapi.ts` (the map routes)
- Test: `tests/mcp.test.ts` (new `describe("Claude through MCP: process map")`)

**Interfaces:**
- Consumes: Task 1–3 routes only (through `call`).
- Tools: read (`right: "processMap.view"`, `write: false`): `process_map` → compact text: one line per node indented by depth `"<id8> [kind] title — state (n idées)"` with branch pct, then edges `"source → target (label)"`; `get_process { id }` → node with path, children, in/out edges, ideas, links. Write (`right: "processMap.edit"`, `write: true`): `upsert_process_node { id?, parentId? | parentPath?, kind?, title?, …fields }` (`parentPath` "Service › Facturation" resolved case/accent-insensitive, ambiguous → tool error `path_ambiguous`), `delete_process_node { id, cascade? }` (`destructive: true`), `link_process_steps { sourceId, targetId, kind?, label?, remove? }`, `add_process_idea`, `update_process_idea`, `process_idea_to_task` (`right: "processMap.edit"`; description says the key also needs `pipeline.edit`), `link_process_item { nodeId, kind, ref, remove? }`.
- Descriptions explain the model (root → branch → process → step; who/tools/trigger/output/frequency; states) in French.

- [ ] **Step 1: Failing tests**: key with `processMap.view` only → `tools/list` has `process_map`, `get_process`, no write tool; `tools/call process_map` text contains `"AKAB"` and `"Service"`; write key with `processMap.view`+`processMap.edit` → `upsert_process_node { parentPath: "Service", kind: "process", title: "Facturation mensuelle" }` creates it; read-only key `POST /api/process-map/nodes` → 403 `api_key_read_only`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, build OK.
- [ ] **Step 5: Commit** `feat(process-map): MCP tools`.

### Task 5: The page (map, tree, panel)

**Files:**
- `npm install @xyflow/react` (package.json + only its lockfile lines)
- Create: `src/pages/processMap/ProcessMapPage.tsx`, `MapCanvas.tsx`, `MapTree.tsx`, `NodePanel.tsx`, `nodes.tsx` (custom node components), `api.ts` (react-query hooks over the routes), `src/i18n/processMap.ts`
- Modify: `src/modules/registry.ts` (entry `processMap`, path `/process-map`, section `management`, icon `Network`, permission `processMap.view`), `src/lib/preload.ts` (`pageLoaders.processMap`), `src/App.tsx` (route), `src/i18n/index.ts`

**Interfaces:**
- Consumes: `GET /api/process-map` (`MapView`) and the write routes of Tasks 2–3.
- URL state: `?view=map|tree`, `?node=<id>` opens the panel, `?state=manual|partial|auto|none|ideas` filter, `?q=` search.
- Import `@xyflow/react/dist/style.css` locally in `MapCanvas.tsx` (no CDN).

- [ ] **Step 1:** Load skill `design-taste-frontend`; build per spec "Écran": custom nodes by kind with state dot (manual red, partial amber, auto green, null grey), idea count, branch pct; parent→child edges derived from `parentId` (not deletable); flow edges gold with label; drag end → `PUT /layout` debounced 400 ms; connect handle → `POST /edges`; "+" on node → `POST /nodes` child; Delete key → confirm → `DELETE`; minimap, zoom, fit view; filters dim non-matching nodes. Tree: collapsible, drag to reparent/reorder (`PATCH parentId/position`). Panel: fields saved on blur, automation 3 buttons, `AiTextarea` description, tabs Idées (with "Créer une tâche" → opens `/pipeline?section=tasks&task=<id>` link after), Liens (picker over `GET /link-targets`), Flux.
- [ ] **Step 2: Run** `npm run build` → OK.
- [ ] **Step 3: Verify in browser**: `preview_start` the dev server, sign in as master admin, open `/process-map`: map shows AKAB + 6 branches; add a process; drag it, reload, position kept; draw a flow edge; switch to tree; open panel; add an idea and make it a task; no console errors; screenshot. Signed in as tech: entry not in sidebar, `/process-map` page refuses.
- [ ] **Step 4: Commit** `feat(process-map): map, tree and panel`.

### Task 6: Documentation

**Files:**
- Modify: `shared/whatsnew.ts` (new first entry `id: "2026-12-13.process-map"`, FR + EN)
- Modify: `CLAUDE.md` (new section "## Carte des processus (Gestion › Carte des processus) (latest)" appended at the end of the file, after the Flotte section: tables, rights, routes, MCP tools, idea→task rule, Automatisation list, tests)
- Modify: `server/knowledge/access.ts` (that section → `["processMap.view"]`), then `npm run knowledge`

- [ ] **Step 1:** Write the three, run `npm run knowledge`, `npm test`, `npm run build` → all pass.
- [ ] **Step 2: Commit** `docs(process-map): what's new, CLAUDE.md, assistant knowledge`.

(The Obsidian vault note is updated by the orchestrating session, not a worker.)
