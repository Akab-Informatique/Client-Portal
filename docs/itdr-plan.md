# AKAB ITDR — project plan and contracts

Page: My IT tools › **AKAB ITDR** (`/it/itdr`, rights `itdr.view` technicians, `itdr.respond` + `itdr.manage` administrators). Our own ITDR console in the spirit of Petra Security / Huntress ITDR / Defender for Identity: **see** (identities, sign-ins, posture), **detect** (identity attacks), **respond** (contain an account in one click). It watches **AKAB's own Microsoft 365 tenant first**; then any client tenant can be **linked** (each with ITS OWN app registration, secret sealed) and **picked** from a tenant switcher to see its dashboard and manage its accounts. Staff only, no client-portal exposure. Never a secret or token to the browser.

Types live in `shared/itdr.ts` (read it first: it is the contract). Foundation already done by the planner: `shared/itdr.ts`, tables in `server/db/schema.ts` (`itdr_tenants`, `itdr_signins`, `itdr_alerts`, `itdr_snapshots`, migration 0224), rights in `shared/permissions.ts`, sidebar entry, route `/it/itdr`, stubs: `server/routes/itdr.ts` (mounted at `/api/itdr`), `src/pages/itdr/ItdrPage.tsx`, `src/i18n/itdr.ts` + `itdrIdentity.ts` (registered; each exports `fr` and `en` objects, keys under `itdr` / `itdrId`).

## What a good ITDR must do (validation checklist)
1. **Visibility**: every identity (users, guests, admins, service-ish accounts) with MFA state, risk, roles, last sign-in; every sign-in (30 days) with location, app, client protocol, MFA, risk.
2. **Detections** (own rules over our stored data + Microsoft's own risk signals): impossible travel, new country, password spray, brute force, legacy-protocol sign-in, MFA method added, admin without strong MFA, privileged role assigned, **malicious inbox rule** (forward / redirect / delete — the classic business-email-compromise persistence), risky OAuth consent, Conditional Access policy changed or disabled, Entra risky user / risky sign-in, new account that took an admin role, token anomaly. Alerts carry severity, evidence and a recommended action; the same finding is **one alert** (fingerprint) that counts and moves "last seen", never a flood.
3. **Posture (ISPM)**: a score 0–100 and checks (MFA for admins and for everyone, legacy auth blocked by CA, CA baseline present, number of Global Admins 2–4, stale/disabled-but-licensed accounts, guests, risky app consents, security defaults). Each check = pass / warn / fail / unknown (unknown = permission or licence missing, never a fake pass).
4. **Response**: revoke sessions, disable / enable account, force password change (temp password shown once, never stored or audited), confirm compromised / dismiss risk, delete an inbox rule. Every action: right `itdr.respond`, `confirm: true`, rate limited, audited (`itdr.action`), refuses the signed-in person's own account and break-glass-looking accounts only with an extra `force: true`. Containment is reversible where possible.
5. **Honesty about licences/permissions**: sign-in logs need Entra ID P1, risk data needs P2. A tenant that cannot give a data source says so (`capabilities`), the screen shows "Non disponible — permission ou licence manquante", the rest keeps working.
6. **Multi-tenant**: own tenant uses the organisation access (`o365Settings()` in `server/lib/o365.ts`: tenantId, clientId, secret) — id `"own"`; linked tenants use `itdr_tenants` (secret via `seal`/`unseal` of `server/lib/crypto.ts`). Everything is scoped by `tenant` (`"own"` or the uuid). A tenant id from the browser is always resolved server-side.
7. **Safety**: Graph host fixed (`https://graph.microsoft.com`), tenant id validated with the regex of `server/lib/m365Tenant.ts`, no URL from the browser (paging by `@odata.nextLink` stays server side and must start with the Graph host), 20 s timeouts, 429 `Retry-After` honoured, user ids validated (`isGuid`). Retention: sign-ins 30 days, resolved alerts kept.
8. **Dev/test without a tenant**: sample data (`server/lib/itdr/demo.ts`) when no real tenant is configured outside production, so the page is never empty locally.

## Files and owners (do not edit a file you do not own)
| Owner | Files |
|---|---|
| A collector | `server/lib/itdr/graph.ts`, `tenants.ts`, `collect.ts`; `itdrTick` call in `server/index.ts` |
| B detections | `server/lib/itdr/detect.ts`, `posture.ts`, `tests/itdrDetect.test.ts` |
| C API | `server/routes/itdr.ts`, `server/lib/itdr/actions.ts`, `tests/itdr.test.ts` |
| D UI shell | `src/pages/itdr/ItdrPage.tsx`, `TenantSwitcher.tsx`, `Overview.tsx`, `Alerts.tsx`, `shared.ts`, `src/i18n/itdr.ts` |
| E UI identities | `src/pages/itdr/Identities.tsx`, `UserDrawer.tsx`, `SignIns.tsx`, `Posture.tsx`, `Tenants.tsx`, `src/i18n/itdrIdentity.ts` |
| F demo | `server/lib/itdr/demo.ts` |
Other agents are writing their files **at the same time** in the same folder: type errors in files you do not own (not written yet) are expected, ignore them; never "fix" another file. Run `npx tsc -p tsconfig.server.json --noEmit` / `npx tsc -p tsconfig.json --noEmit` and only care about your own files.

## Server module contracts (A, B, C, F code against these exact signatures)
```ts
// tenants.ts (A)
export type TenantCreds = { tenantId: string; clientId: string; clientSecret: string };
export async function listTenants(): Promise<TenantView[]>;           // own first, then linked by name
export async function tenantView(id: string): Promise<TenantView | null>;
export async function credsOf(id: string): Promise<TenantCreds | null>; // null when not ready
export async function addTenant(actorId: string, p: { name: string; clientId?: string | null; tenantId: string; appId: string; secret: string }): Promise<TenantView>; // validates, tests, stores capabilities
export async function updateTenant(actorId: string, id: string, p: { name?: string; enabled?: boolean; secret?: string }): Promise<TenantView>;
export async function removeTenant(actorId: string, id: string): Promise<void>; // also deletes its signins/alerts/snapshot
export async function probeTenant(id: string): Promise<Partial<Record<Capability, CapabilityState>>>; // saves + returns
// graph.ts (A) — thin typed reads, all take TenantCreds, all throw M365Error-like errors with a stable code
export async function gUsers(c): Promise<DirUser[]>;            // incl. roles (directoryRoles members), methods registration, risk
export async function gSignIns(c, sinceIso: string, max?: number): Promise<SignIn[]>;
export async function gAudit(c, sinceIso: string): Promise<AuditEvent[]>;
export async function gInboxRules(c, userIds: { id: string; upn: string }[]): Promise<InboxRule[]>; // capped, polite
export async function gGrants(c): Promise<OAuthGrant[]>;
export async function gPolicies(c): Promise<CaPolicy[]>;
export async function gUserMethods(c, userId: string): Promise<{ id: string; type: string; detail: string }[]>;
export async function gAction(c, action: ResponseAction, userId: string, extra?: { ruleId?: string; upn?: string }): Promise<{ tempPassword?: string }>;
// collect.ts (A)
export async function collectTenant(id: string): Promise<void>;  // reads, stores signins + snapshot, runs detectAll + computePosture, upserts alerts, trims retention; never throws (writes lastError)
export async function itdrTick(): Promise<void>;                  // every 15 min: each enabled tenant; one at a time; demo tenant in dev
// detect.ts (B) — PURE, no I/O
export type Finding = { kind: DetectionKind; severity: Severity; title: string; userId: string | null; upn: string | null; detail: Record<string, unknown>; fingerprint: string };
export type DetectInput = { now: Date; users: DirUser[]; signIns: SignIn[]; audit: AuditEvent[]; rules: InboxRule[]; grants: OAuthGrant[]; policies: CaPolicy[]; known?: { seen: Set<string> } };
export function detectAll(i: DetectInput): Finding[];
// posture.ts (B) — PURE
export function computePosture(i: { users: DirUser[]; signIns: SignIn[]; rules: InboxRule[]; grants: OAuthGrant[]; policies: CaPolicy[]; capabilities: Partial<Record<Capability, CapabilityState>> }): { score: number | null; checks: PostureCheck[] };
// actions.ts (C)
export async function runAction(a: { actorId: string; actorEmail: string; tenant: string; userId: string; action: ResponseAction; ruleId?: string; force?: boolean }): Promise<{ ok: true; tempPassword?: string }>;
// demo.ts (F)
export function demoData(now?: Date): { users: DirUser[]; signIns: SignIn[]; audit: AuditEvent[]; rules: InboxRule[]; grants: OAuthGrant[]; policies: CaPolicy[]; capabilities: Partial<Record<Capability, CapabilityState>> };
```
Title wording: findings are worded in French by the server (`title`), the screen also has `itdr.kinds.<kind>` labels.

## HTTP API (`/api/itdr`, staff, `itdr.view` unless noted; tenant `:t` = `own` or a uuid, always resolved server-side → 404 when unknown)
- `GET /tenants` → `{ tenants: TenantView[] }` · `POST /tenants` (`itdr.manage`) `{ name, clientId?, tenantId, appId, secret }` → `TenantView` · `PATCH /tenants/:t` (`itdr.manage`) `{ name?, enabled?, secret? }` · `DELETE /tenants/:t` (`itdr.manage`, not `own`) · `POST /tenants/:t/test` (`itdr.manage`) → `{ capabilities }` · `POST /tenants/:t/collect` (`itdr.respond`, 6/hour) → `TenantView`
- `GET /tenants/:t/overview` → `Overview` · `GET /tenants/:t/posture` → `{ score, checks }`
- `GET /tenants/:t/alerts?status=open|ack|resolved|false_positive|all&severity=&kind=&q=&limit=&offset=` → `{ items: AlertView[], total }` · `GET /tenants/:t/alerts/:id` → `{ alert, signIns: SignIn[], events: AuditEvent[], recommended: ResponseAction[] }` · `PATCH /tenants/:t/alerts/:id` (`itdr.respond`) `{ status?, note? }`
- `GET /tenants/:t/users?q=&risk=&mfa=yes|no&role=privileged|guest|all&offset=&limit=` → `{ items: DirUser[], total }` · `GET /tenants/:t/users/:id` → `{ user, signIns, rules: InboxRule[], grants: OAuthGrant[], alerts: AlertView[], methods }`
- `GET /tenants/:t/signins?q=&ok=1|0&country=&risk=&legacy=1&hours=&limit=&offset=` → `{ items: SignIn[], total }`
- `GET /tenants/:t/rules` · `/grants` · `/policies` → arrays
- `POST /tenants/:t/users/:id/actions/:action` (`itdr.respond`) `{ confirm: true, ruleId?, force? }` → `{ ok: true, tempPassword? }`; refusals as 400/403 with a code (`confirm_required`, `self_action`, `protected_account`, `not_permitted`, `rate_limited`, `tenant_not_ready`, `m365_*`).
- Rate limits: reads 600/h per person, writes 60/h. Audit `itdr.tenant_added|updated|removed`, `itdr.alert_updated`, `itdr.action` (never a password).

## Screen layout (D and E)
Header: title "AKAB ITDR", **tenant switcher** (AKAB first, then linked clients, status dot green/amber/red, open-alert badge, "＋ Lier un locataire" for `itdr.manage`), "Actualiser" (collect now, `itdr.respond`), last collected time. Tabs (kept in `?tab=`, tenant in `?tenant=`): **Aperçu · Alertes · Identités · Connexions · Posture · Locataires** (Locataires only with `itdr.manage`).
- **Aperçu**: big score ring + verdict; KPI tiles (open alerts by severity, risky users, MFA coverage %, admins, failed sign-ins 24 h, legacy 24 h); 14-day trend (sign-ins/failed/alerts — SVG, no chart lib needed unless one is already used); countries table; latest alerts list; capability banner when something is unavailable.
- **Alertes**: filter chips (status, severity, kind) + search; table (severity pill, title, user, tenant-kind label, count, last seen, status); a row opens a **side panel**: evidence (formatted from `detail`), related sign-ins timeline, **recommended actions as buttons** (only with `itdr.respond`; each opens a confirm dialog naming the account and what happens), status buttons Acknowledge / Resolve / False positive, note box.
- **Identités**: table (name/UPN, roles, MFA, risk, last sign-in, enabled), filters (risk, no MFA, privileged, guests, disabled), a row opens the **user drawer**: summary, MFA methods, recent sign-ins, inbox rules (delete button on risky ones), app consents, alerts, and the **action buttons** (revoke sessions, disable/enable, force password change, confirm compromised, dismiss risk).
- **Connexions**: sign-in log table with filters (failed only, legacy, country, risk, hours 24/72/168/720) and search.
- **Posture**: score + list of checks with status icon, what it means, the numbers, and the remediation text (FR/EN under `itdr.posture.<key>.*`).
- **Locataires** (`itdr.manage`): linked tenants table (name, client, tenant id, capabilities as ✓/✗ chips with the missing permission named, last collect/error, enable switch, Test, Remove) and **Lier un locataire** dialog: name, optional CRM client, Directory (tenant) ID, Application (client) ID, secret, plus a collapsible step-by-step (create an app registration in the client's Entra, add the **application permissions** listed from `REQUIRED_APP_PERMISSIONS` grouped by capability, grant admin consent, create a secret) and the note on P1/P2 licences. The own tenant row says to add the missing permissions to the existing AKAB app registration.
Look: follow `src/pages/unifi/UnifiPage.tsx` and the project's design (ink/gold, dark default, existing `components/ui` kit, lucide icons). Severity colours: critical red, high orange, medium amber, low sky, info slate. French by default; every text in `src/i18n/itdr.ts` / `itdrIdentity.ts` for **both** `fr` and `en`. Respect the project's design-taste skill when doing UI.

## Rules for everyone
- Follow `CLAUDE.md` conventions (hono + zod + `body()` from `server/lib/validate.ts`, `auth(c)`, `audit()`, `rateLimit`). No new dependency. No secret in logs. `npm run build` must type-check at the end (the planner runs it).
- Tests: vitest, in-memory PGlite; mock `fetch` for Graph. Add a test for every route/permission.
- Report back: files written, anything you could not do, any deviation from the contract.
