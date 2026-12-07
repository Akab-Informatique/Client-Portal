# AKAB ITDR — Phase 2 plan: alerting, alert tickets, pop-ups, playbooks, sent-mail forensics

Read `docs/itdr-plan.md` (phase 1 contract, already built and working) and `shared/itdr.ts` first.

Foundation already done by the planner: types at the end of `shared/itdr.ts` (AlertingSettings, PlaybookSettings, TenantSettings, PopupAlert/PopupData, SentMessage, PurgeResult, ActionLogRow, MAIL_PERMISSIONS, two new capabilities `mail_forensics` + `mail_purge`), tables/columns in `server/db/schema.ts` (migration 0225: `itdr_alerts.ticket_id/ticket_number/assigned_to/assigned_by/assigned_at/taken_by/taken_at`, `itdr_alert_acks`, `itdr_tenant_settings`, `itdr_action_log`, `hr_profiles.alert_popup`).

Reuse the proven pattern of **Uniview backup alerts**: `server/lib/univiewAuto.ts` (`pendingAlerts`, `ackAlert`, `assignAlert`, ticket creation with `ticketSource({ all: true }).createSystem`, the alerts queue), `server/routes/uniview.ts` (`/alerts`), `src/components/BackupAlertPopup.tsx` (mounted in `src/layouts/StaffLayout.tsx`), notifications in `server/lib/notify.ts` + `server/lib/techNotify.ts` (`notifyTechs`: bell + email + text + Teams).

## Product behaviour (the user's requirements)

1. A critical/high ITDR alert **makes a ticket in the queue "Alertes"** (the queue flagged `alerts` in `ticket_queues`; see how univiewAuto picks it), source `monitoring`, visible on the normal Tickets page like any ticket. Company = the linked tenant's CRM client company, else AKAB itself (`ownCompany` in `server/lib/mailIntake.ts`). Title "[ITDR] <alert title>", description with the evidence, the tenant, the user, the recommended actions and a link to `/it/itdr?tenant=...&tab=alerts&alert=<id>`. One ticket per alert (never two); a recurrence adds a note; resolving the alert in ITDR adds a note (it does not close the ticket silently).
2. **Pop-up for every technician**: when an alert reaches `popupMinSeverity` a red modal appears on every technician screen (checked every 30-60 s and at sign-in), with a single **Pris connaissance / Acknowledge** button. Acknowledging removes it from THAT person's screen and **marks the ticket** (a visible note "Pris connaissance par <name>"; the list of people who know is kept in the alert). It is not the same as taking charge. The pop-up also shows who already knows.
3. **Administrators only** (`itdr.respond`) see an **Assigner à... / Assign to...** picker (technicians) in the pop-up. Assigning gives the alert to that technician (`assigned_to`, ticket note) and **a different, urgent pop-up appears on that technician's screen** ("Urgence : on vous a assigné cette alerte", who assigned it) with the button **Je prends en charge / I take it**: it acknowledges the alert AND makes them the ticket's technician (assignee + an "in charge" status like `assignAlert` of univiewAuto does), records `taken_by/taken_at`, and closes the pop-up for everybody. The assigned technician cannot dismiss it with a plain "seen": only take charge. Everybody else's pop-up for that alert becomes informational ("Pris en charge par X") and can be acknowledged.
4. **Per-technician switch in the RH tab**: `hr_profiles.alert_popup` (default true). Only `hr.manage` (administrators) sets it (HR file screen `src/components/HrFile.tsx` / `src/pages/hr/HrPage.tsx`, API `server/routes/hr.ts`, `server/lib/hr.ts`). A technician with it off gets **no pop-up** (the bell and the ticket still happen; an assignment still reaches them by bell). The technician never sees HR data: the pop-up endpoint just returns an empty list for them.
5. **Alert channels**: the bell always (`notify()`), plus email / text / Teams as set in the tenant settings (`AlertingSettings`), recipients = settings.recipients or every active staff member holding `itdr.view`.
6. **Automatic containment playbooks** (`PlaybookSettings`): OFF by default; `watch` mode first (only logs `itdr_action_log` mode `watch` what it WOULD do, and notes it on the ticket); `act` mode runs the configured actions for the alert kind through the SAME checks as the manual buttons (never break-glass-looking accounts, never privileged accounts unless `includePrivileged`, at most `maxPerHour` automatic account actions per tenant per hour, `minSeverity`, one run per alert). Every step logged in `itdr_action_log`, noted on the ticket, audited `itdr.playbook`. A failure never blocks the alert.
7. **What did they send / retrieve it** (read-only first): per user, list the messages sent in the last N hours (metadata only: sent time, subject, recipients split internal / external, attachments yes/no; never the body) - needs `Mail.Read` (capability `mail_forensics`). **Purge**: for chosen sent messages, find the same message (`internetMessageId`) in each INTERNAL recipient mailbox of the tenant and delete it (move to Deleted Items, or permanent when asked) - needs `Mail.ReadWrite` (capability `mail_purge`), only when the tenant setting `purgeEnabled` is true, right `itdr.respond`, `confirm: true`, capped (50 messages x 200 recipients per call), per-item result, audited `itdr.purge`; external recipients can NOT be recalled and are listed so people can warn them.
8. Everything FR + EN, staff only, secrets never exposed, no new dependency, tests for every new route/permission.

## Server contracts

```ts
// server/lib/itdr/alerting.ts (agent G)
export async function getSettings(tenant: string): Promise<TenantSettings>;      // defaults filled (DEFAULT_ALERTING, DEFAULT_PLAYBOOKS)
export async function saveSettings(actorId: string, tenant: string, p: Partial<TenantSettings>): Promise<TenantSettings>; // validates, audits itdr.settings_updated
export async function handleNewAlert(alertId: string): Promise<void>;            // ticket + notifications; idempotent; never throws
export async function popupFor(userId: string): Promise<PopupData>;               // respects hr_profiles.alert_popup
export async function ackAlert(userId: string, alertId: string): Promise<void>;
export async function assignAlert(actor: AuthContext, alertId: string, personId: string): Promise<void>; // route checks itdr.respond
export async function takeAlert(actor: AuthContext, alertId: string): Promise<{ ticketId: number | null }>;
export async function ticketNote(alertId: string, text: string): Promise<void>;   // adds a note on the alert ticket (also used by H's playbooks)
// server/lib/itdr/mail.ts (agent H)
export async function sentMail(tenant: string, userId: string, hours: number): Promise<SentMessage[]>;
export async function purgeSent(a: { actorId: string; tenant: string; userId: string; internetMessageIds: string[]; hard?: boolean }): Promise<PurgeResult>;
// server/lib/itdr/playbooks.ts (agent H)
export async function runPlaybooks(alertId: string): Promise<void>;               // never throws; reads getSettings(), writes itdr_action_log
```

## Routes (the planner mounts both routers at `/api/itdr`; each route has its own `requirePermission`)

- **G** -> `server/routes/itdrAlerts.ts` exporting `itdrAlertRoutes`:
  - `GET /popup` -> `PopupData` (itdr.view); `POST /popup/:id/ack` (itdr.view); `POST /popup/:id/assign` `{ personId }` (itdr.respond); `POST /popup/:id/take` (itdr.view; any technician may take an unassigned alert; the assigned one takes theirs).
  - `GET|PUT /tenants/:t/settings` -> `TenantSettings` (itdr.respond; tenant `own` or uuid, resolved with `tenantView` from `server/lib/itdr/tenants.ts`).
  - G also does these small edits: add `ticketId, ticketNumber, assignedTo, takenBy, acknowledgedBy` to `AlertView` in `shared/itdr.ts` and to `alertView()` in `server/routes/itdr.ts`; add `alertPopup` to the HR profile read/write in `server/lib/hr.ts` + `server/routes/hr.ts` (`hr.manage` only).
- **H** -> `server/routes/itdrResponse.ts` exporting `itdrResponseRoutes`:
  - `GET /tenants/:t/users/:id/sent?hours=1..168` -> `{ items: SentMessage[], capable: boolean }` (itdr.respond); `POST /tenants/:t/users/:id/purge` `{ confirm: true, internetMessageIds: string[], hard?: boolean }` -> `PurgeResult` (itdr.respond; 409 `purge_disabled` unless the tenant setting is on); `GET /tenants/:t/actions?limit=` -> `{ items: ActionLogRow[] }` (itdr.view).
  - H also edits `server/lib/itdr/actions.ts` (manual actions write `itdr_action_log` mode `manual`) and adds the two capability probes to `gProbe` in `server/lib/itdr/graph.ts` (mail_forensics: a `$top=1` read of a sent-items folder of any one user; mail_purge: from the token `roles` claim containing `Mail.ReadWrite`, like `actions`); Graph calls for mail go in a new `server/lib/itdr/mailGraph.ts`.
- The planner wires `collect.ts`: after a NEW (or reopened) alert is written it calls `handleNewAlert(id)` then `runPlaybooks(id)`, and mounts the routers.

## UI contracts

- **I1** owns: `src/components/ItdrAlertPopup.tsx` (mounted in `src/layouts/StaffLayout.tsx` for `itdr.view`, like BackupAlertPopup), `src/pages/itdr/Alerts.tsx`, `ItdrPage.tsx`, `shared.ts`, `src/i18n/itdr.ts`, the HR switch in `src/components/HrFile.tsx` (and the HR page if needed), and a new `src/i18n/itdrAlerts.ts` (export `fr`/`en`, keys under `itdrAlert`; register it in `src/i18n/index.ts`: only the import line + array entry). The alert panel shows the ticket link/number, who acknowledged, who was assigned / took charge, the action log of that alert, and embeds I2's `SentMailSection`; ItdrPage gets a 7th tab **Réglages** (`?tab=settings`, shown with `itdr.respond`) rendering I2's `SettingsTab`.
- **I2** owns: `src/pages/itdr/Settings.tsx` (`SettingsTab({ tenant })`: alerting card (thresholds, channels, recipients picker), playbooks card (enable, watch/act toggle with a clear warning, minimum severity, max per hour, include privileged, per-kind action chips), purge card (enable, with a warning about the extra permission), the tenant's **action log** table, a note listing the extra Microsoft permissions), `src/pages/itdr/SentMail.tsx` (`SentMailSection({ tenant, userId })`: hours selector 1/6/24/72, table of sent messages with internal/external chips and attachment icon, tick rows, **Supprimer chez les destinataires** button with a confirm dialog explaining external recipients cannot be recalled and an optional "suppression définitive", result summary; disabled with an explanation when the capability or the tenant setting is missing), the embed in `src/pages/itdr/UserDrawer.tsx`, a "Courriel" group for `MAIL_PERMISSIONS` in the setup guide of `src/pages/itdr/Tenants.tsx`, and `src/i18n/itdrSettings.ts` (export `fr`/`en`, keys under `itdrSet`; register in `src/i18n/index.ts`: only the import line + array entry).

Other agents work at the same time: do not touch files you do not own (except the named small edits); expect type errors from files not written yet; type-check only your own files; report files written, deviations, and anything you could not do.
