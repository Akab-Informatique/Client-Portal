/**
 * AKAB ITDR (Identity Threat Detection and Response) — the contract shared by the collector, the detections, the API and the screens.
 * Everything here is plain data: no secret, no token. A "tenant" is a Microsoft 365 / Entra tenant being watched: AKAB's own (`own`),
 * then the clients' (`linked`, each with ITS OWN app registration, sealed on the server and never sent back).
 */

export const OWN_TENANT = "own";

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];
export type AlertStatus = "open" | "ack" | "resolved" | "false_positive";

/** What a detection looks for (the key is stable: it is stored and has its own FR/EN text under `itdr.kinds.<key>`) */
export const DETECTION_KINDS = [
  "impossible_travel", // two sign-ins too far apart for the time between them
  "new_country", // a first sign-in from a country the user never used in the window
  "password_spray", // many failed sign-ins on many accounts from one address
  "brute_force", // many failed sign-ins on one account
  "legacy_auth", // a successful sign-in through a protocol that cannot do MFA
  "mfa_method_added", // an authentication method was added / changed
  "mfa_disabled_admin", // a privileged account with no strong MFA
  "admin_role_assigned", // someone entered a privileged directory role
  "inbox_rule_forward", // an inbox rule forwards / redirects / deletes (classic business-email-compromise)
  "oauth_risky_consent", // an app got broad delegated permissions
  "conditional_access_changed", // a CA policy was created / disabled / deleted
  "risky_user", // Microsoft's own risk flag on a user (Entra ID Protection)
  "risky_signin", // Microsoft's own risk detection on a sign-in
  "user_created_admin", // a new account that took a privileged role within days
  "token_anomaly", // sign-in from an anonymizer / anomalous token, reported by Microsoft
] as const;
export type DetectionKind = (typeof DETECTION_KINDS)[number];

/** What a response action does (all go through POST /api/itdr/tenants/:t/users/:id/actions/:action and are audited) */
export const RESPONSE_ACTIONS = [
  "revoke_sessions", // sign the user out everywhere (revokeSignInSessions)
  "disable_account", // accountEnabled = false
  "enable_account", // accountEnabled = true
  "force_password_change", // reset to a temporary password, change at next sign-in (shown once, never stored)
  "confirm_compromised", // tell Entra ID Protection the user is compromised
  "dismiss_risk", // tell Entra ID Protection the risk is dismissed
  "delete_inbox_rule", // remove one inbox rule (body: ruleId)
] as const;
export type ResponseAction = (typeof RESPONSE_ACTIONS)[number];

/** A sign-in, trimmed to what the screens and the detections need (kept 30 days) */
export type SignIn = {
  id: string; // the Graph sign-in id
  at: string; // ISO
  userId: string;
  upn: string;
  app: string;
  ip: string;
  country: string; // ISO 2 letters, "" when unknown
  city: string;
  lat: number | null;
  lon: number | null;
  ok: boolean;
  errorCode: number;
  failure: string; // short reason, "" on success
  client: string; // clientAppUsed ("Browser", "IMAP4", "Exchange ActiveSync"…)
  mfa: boolean | null; // did the sign-in satisfy MFA (null = unknown)
  riskLevel: string; // none | low | medium | high
  device: string; // "Windows 11 · Chrome"
  compliant: boolean | null;
};

export type DirUser = {
  id: string;
  upn: string;
  name: string;
  enabled: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  isGuest: boolean;
  /** directory roles held (names), privileged ones only matter */
  roles: string[];
  /** MFA strong method registered (authenticator, FIDO2, Windows Hello, phone…) */
  mfaRegistered: boolean | null;
  methods: string[];
  riskLevel: "none" | "low" | "medium" | "high" | "unknown";
  riskState: string;
};

export type AuditEvent = { id: string; at: string; activity: string; category: string; actor: string; target: string; targetType: string; result: string; detail: Record<string, unknown> };

export type InboxRule = { id: string; userId: string; upn: string; name: string; enabled: boolean; forwardTo: string[]; redirectTo: string[]; deletes: boolean; markRead: boolean; moveTo: string };

export type OAuthGrant = { id: string; app: string; appId: string; user: string; scopes: string[]; consentType: "AllPrincipals" | "Principal"; publisherVerified: boolean | null };

export type CaPolicy = { id: string; name: string; state: "enabled" | "disabled" | "enabledForReportingButNotEnforced"; blocksLegacy: boolean; requiresMfa: boolean; appliesToAll: boolean };

/** What a probe found about Graph permissions: which data this tenant lets us read (so the screen can say what is missing) */
export type Capability = "users" | "signins" | "audit" | "risk" | "methods" | "mail_rules" | "policies" | "apps" | "roles" | "actions" | "mail_forensics" | "mail_purge";
export const CAPABILITIES: Capability[] = ["users", "signins", "audit", "risk", "methods", "mail_rules", "policies", "apps", "roles", "actions", "mail_forensics", "mail_purge"];
export type CapabilityState = { ok: boolean; error?: string };

export type AlertView = {
  id: string;
  tenantId: string;
  kind: DetectionKind;
  severity: Severity;
  status: AlertStatus;
  title: string; // already worded by the server in French (the screen also has `itdr.kinds.<kind>` for the label)
  userId: string | null;
  upn: string | null;
  detail: Record<string, unknown>; // evidence: ips, countries, rule, app, times…
  firstSeenAt: string;
  lastSeenAt: string;
  count: number;
  note: string | null;
  handledBy: string | null;
  handledAt: string | null;
  /** the alert ticket (queue Alertes) */
  ticketId: number | null;
  ticketNumber: string | null;
  /** an administrator gave it to this technician (user id) */
  assignedTo: string | null;
  /** the technician who took charge (user id) */
  takenBy: string | null;
  /** technicians who pressed "Pris connaissance" (user ids) */
  acknowledgedBy: string[];
};

export type PostureCheck = {
  key: string; // stable, text under `itdr.posture.<key>`
  status: "pass" | "warn" | "fail" | "unknown";
  /** 0..100 weight of this check in the score */
  weight: number;
  /** numbers shown beside the check, e.g. { admins: 4, withoutMfa: 1 } */
  facts: Record<string, number | string>;
};

export type TenantView = {
  id: string; // OWN_TENANT or a uuid
  name: string;
  kind: "own" | "linked";
  clientId: string | null;
  clientName: string | null;
  tenantId: string | null; // Entra directory id (not secret)
  domain: string | null;
  enabled: boolean;
  ready: boolean;
  capabilities: Partial<Record<Capability, CapabilityState>>;
  lastCollectAt: string | null;
  lastError: string | null;
  openAlerts: number;
  criticalAlerts: number;
  score: number | null;
};

export type Overview = {
  tenant: TenantView;
  score: number | null;
  checks: PostureCheck[];
  counts: { users: number; enabled: number; guests: number; admins: number; mfaRegistered: number; riskyUsers: number; signIns24h: number; failed24h: number; legacy24h: number };
  alertsBySeverity: Record<Severity, number>;
  /** per day, last 14 days (oldest first) */
  trend: { day: string; signIns: number; failed: number; alerts: number }[];
  countries: { country: string; signIns: number; failed: number }[];
  latestAlerts: AlertView[];
};

/** A Microsoft permission an ITDR app registration needs (shown on the "link a tenant" screen, never hard-coded in the UI) */
export const REQUIRED_APP_PERMISSIONS: { capability: Capability; permission: string; needs?: string }[] = [
  { capability: "users", permission: "User.Read.All" },
  { capability: "users", permission: "Directory.Read.All" },
  { capability: "roles", permission: "RoleManagement.Read.Directory" },
  { capability: "signins", permission: "AuditLog.Read.All", needs: "Entra ID P1" },
  { capability: "audit", permission: "AuditLog.Read.All" },
  { capability: "risk", permission: "IdentityRiskyUser.Read.All", needs: "Entra ID P2" },
  { capability: "risk", permission: "IdentityRiskEvent.Read.All", needs: "Entra ID P2" },
  { capability: "methods", permission: "UserAuthenticationMethod.Read.All" },
  { capability: "methods", permission: "Reports.Read.All" },
  { capability: "mail_rules", permission: "MailboxSettings.Read" },
  { capability: "policies", permission: "Policy.Read.All" },
  { capability: "apps", permission: "Application.Read.All" },
  { capability: "actions", permission: "User.ReadWrite.All" },
  { capability: "actions", permission: "User.RevokeSessions.All" },
  { capability: "actions", permission: "IdentityRiskyUser.ReadWrite.All", needs: "Entra ID P2" },
  { capability: "actions", permission: "MailboxSettings.ReadWrite" },
];

/** Privileged directory roles: an account holding one is watched more closely */
export const PRIVILEGED_ROLES = [
  "Global Administrator",
  "Privileged Role Administrator",
  "Privileged Authentication Administrator",
  "Security Administrator",
  "Exchange Administrator",
  "SharePoint Administrator",
  "User Administrator",
  "Application Administrator",
  "Cloud Application Administrator",
  "Conditional Access Administrator",
  "Authentication Administrator",
  "Helpdesk Administrator",
  "Billing Administrator",
];

/** Legacy protocols (no MFA possible) as Graph names them in clientAppUsed */
export const LEGACY_CLIENTS = ["IMAP4", "POP3", "SMTP", "Authenticated SMTP", "Exchange ActiveSync", "Exchange Web Services", "Offline Address Book", "Other clients", "MAPI Over HTTP", "Outlook Anywhere (RPC over HTTP)", "AutoDiscover", "Exchange Online PowerShell", "Reporting Web Services"];

// ── Phase 2: alerting, alert tickets, pop-ups, playbooks, sent-mail forensics ─────────────────────────────────────

/** How alerts are announced for a tenant */
export type AlertingSettings = {
  /** make an alert ticket (queue Alertes) and warn people */
  enabled: boolean;
  /** an alert at least this severe makes the ticket (default high) */
  ticketMinSeverity: Severity;
  /** an alert at least this severe makes the pop-up on every technician screen (default critical) */
  popupMinSeverity: Severity;
  /** extra channels beside the portal bell (always) */
  channels: { email: boolean; sms: boolean; teams: boolean };
  /** an alert at least this severe is posted to the Teams channel, ONE card with action buttons (default critical: Teams must not become noise) */
  teamsMinSeverity: Severity;
  /** preview mode: alerts are only recorded in the ITDR page. No ticket, no pop-up, no bell, no email / text / Teams, no playbook (default ON: nothing leaves the portal until it is switched off) */
  previewMode: boolean;
  /** who is told; empty = every active staff member holding itdr.view */
  recipients: string[];
};
export const DEFAULT_ALERTING: AlertingSettings = { enabled: true, ticketMinSeverity: "high", popupMinSeverity: "critical", channels: { email: true, sms: false, teams: true }, teamsMinSeverity: "critical", previewMode: true, recipients: [] };

/** Automatic containment */
export type PlaybookSettings = {
  enabled: boolean;
  /** watch = only write what it WOULD do; act = do it */
  mode: "watch" | "act";
  /** only alerts at least this severe trigger a playbook (default critical) */
  minSeverity: Severity;
  /** at most this many automatic account actions per hour for the tenant (default 5) */
  maxPerHour: number;
  /** never touch accounts holding a privileged role unless true */
  includePrivileged: boolean;
  /** actions to run, in order, per detection kind */
  rules: Partial<Record<DetectionKind, ResponseAction[]>>;
};
export const DEFAULT_PLAYBOOK_RULES: Partial<Record<DetectionKind, ResponseAction[]>> = {
  inbox_rule_forward: ["delete_inbox_rule", "revoke_sessions"],
  impossible_travel: ["revoke_sessions"],
  risky_signin: ["revoke_sessions"],
  risky_user: ["revoke_sessions"],
  mfa_method_added: ["revoke_sessions"],
};
export const DEFAULT_PLAYBOOKS: PlaybookSettings = { enabled: false, mode: "watch", minSeverity: "critical", maxPerHour: 5, includePrivileged: false, rules: DEFAULT_PLAYBOOK_RULES };

export type TenantSettings = { alerting: AlertingSettings; playbooks: PlaybookSettings; /** let a person delete the copies of a sent message in the tenant mailboxes (needs Mail.ReadWrite) */ purgeEnabled: boolean };

/** What the pop-up shows */
export type PopupAlert = {
  id: string;
  tenantId: string;
  tenantName: string;
  kind: DetectionKind;
  severity: Severity;
  title: string;
  upn: string | null;
  firstSeenAt: string;
  ticketId: number | null;
  ticketNumber: string | null;
  /** an administrator gave it to ME: show the emergency pop-up with the take-charge button */
  assignedToMe: boolean;
  assignedByName: string | null;
  /** who already knows */
  acknowledgedBy: { id: string; name: string; at: string }[];
  /** somebody took charge */
  takenByName: string | null;
};
export type PopupData = { alerts: PopupAlert[]; technicians: { id: string; name: string }[]; me: string | null; canAssign: boolean };

/** A message the account sent (metadata only, never the body) */
export type SentMessage = {
  id: string;
  internetMessageId: string;
  sentAt: string;
  subject: string;
  to: string[];
  cc: string[];
  bcc: string[];
  /** recipients outside the tenant verified domains */
  external: string[];
  internal: string[];
  hasAttachments: boolean;
};
export type PurgeResult = { requested: number; recipientsChecked: number; deleted: number; notFound: number; failed: number; external: string[]; items: { recipient: string; subject: string; result: "deleted" | "not_found" | "failed" | "skipped"; error?: string }[] };

export type ActionLogRow = { id: string; at: string; action: string; mode: "watch" | "act" | "manual"; ok: boolean; error: string | null; upn: string | null; alertId: string | null; actor: string | null; detail: Record<string, unknown> };

/** Extra Microsoft permissions for the mail features (capabilities mail_forensics and mail_purge) */
export const MAIL_PERMISSIONS: { capability: "mail_forensics" | "mail_purge"; permission: string }[] = [
  { capability: "mail_forensics", permission: "Mail.Read" },
  { capability: "mail_purge", permission: "Mail.ReadWrite" },
];

// ── Retro scan and current-suspects analysis ──────────────────────────────────────────────────────────────────────

/** A finding of a retro scan: what a detection says about the past, and whether the live collector had already raised it */
export type RetroFinding = {
  kind: DetectionKind;
  severity: Severity;
  title: string;
  userId: string | null;
  upn: string | null;
  detail: Record<string, unknown>;
  fingerprint: string;
  /** the day (YYYY-MM-DD) the evidence is from (first sign-in / audit event of the finding) */
  day: string;
  /** an alert with this fingerprint already exists: the live collector did not miss it */
  alreadyAlerted: boolean;
  /** id of the existing alert (when alreadyAlerted) */
  alertId: string | null;
  /** promoted into a real alert from the retro scan */
  promoted: boolean;
};
export type RetroResult = {
  /** what was read: counts and the real period covered (Graph keeps 30 days; the first / last event actually found) */
  read: { signIns: number; auditEvents: number; users: number; rules: number; grants: number; firstEventAt: string | null; lastEventAt: string | null };
  /** capabilities that could not be read (so the scan is partial) */
  unavailable: Capability[];
  /** findings, most severe first */
  findings: RetroFinding[];
  /** how many are NEW (missed) per severity */
  missed: Record<Severity, number>;
  /** per day, oldest first: sign-ins, failures, findings */
  perDay: { day: string; signIns: number; failed: number; findings: number }[];
  /** users ranked by what the scan found about them (max 15) */
  topUsers: { userId: string; upn: string; findings: number; worst: Severity }[];
};
export type RetroScanView = { id: string; tenant: string; fromDay: string; toDay: string; days: number; status: "running" | "done" | "failed"; progress: number; step: string | null; error: string | null; startedAt: string; finishedAt: string | null; startedBy: string | null; result: RetroResult | null };

/** One signal that makes an account look suspicious right now */
export type SuspectSignal = { key: string; weight: number; text: string };
export type Suspect = {
  userId: string;
  upn: string;
  name: string;
  /** 0..100 */
  score: number;
  level: "critical" | "high" | "medium" | "low";
  signals: SuspectSignal[];
  openAlerts: number;
  roles: string[];
  lastSignInAt: string | null;
  /** the first action worth doing */
  recommended: ResponseAction[];
};
export type SuspectsView = { generatedAt: string; tenant: string; total: number; analysed: number; items: Suspect[]; /** users with nothing suspicious */ clean: number; unavailable: Capability[] };
