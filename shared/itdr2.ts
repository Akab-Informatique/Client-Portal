/**
 * AKAB ITDR V2 ("Petra look"): the contract between server/routes/itdr2.ts and src/pages/itdr2/.
 * V2 lives beside Jonathan's V1 (shared/itdr.ts, src/pages/itdr/, server/lib/itdr/) and never changes it:
 * it reads the same tables and calls the same response routes, so the two can be merged later.
 * Spec: docs/itdr-petra-benchmark.md. Routes are mounted at /api/itdr/v2 (rights itdr.view / itdr.respond / itdr.manage, like V1).
 */
import type { AlertView, DetectionKind, Severity, SignIn, TenantView } from "./itdr";

/** Tags shown as coloured pills in the incidents list and the incident summary (Petra's "Analyst Summary") */
export const INCIDENT_TAGS = [
  "phishing", // an alert says the account was phished (risky sign-in + mail, device code…)
  "sent_emails", // the account sent mail during the incident
  "inbox_rule", // an inbox rule was made / used to hide activity
  "external_forward", // mail forwarded outside
  "malicious_app", // risky OAuth consent / app
  "mfa_added", // an MFA method was registered during the incident
  "privilege", // admin role given / new admin
  "legacy_auth", // legacy protocol used
  "foreign_login", // successful sign-in from a new country / impossible travel
  "datacenter_ip", // successful sign-in from a hosting / proxy / VPN address
  "ms_risk", // Microsoft Entra ID Protection flagged it
  "token_theft", // token anomaly
] as const;
export type IncidentTag = (typeof INCIDENT_TAGS)[number];

/** open = still to handle; remediated / benign = classified (all its alerts resolved / false_positive) */
export type IncidentStatus = "open" | "remediated" | "benign";
/** live = activity in the last 24 h; autopsy = found after the fact (older than that) */
export type IncidentType = "live" | "autopsy";

/** An incident = every alert of one account grouped together (no table: derived from itdr_alerts) */
export type IncidentSummary = {
  key: string; // stable: the user id, else the upn, else the alert id
  tenant: string;
  tenantName: string;
  userId: string | null;
  upn: string | null;
  name: string | null;
  status: IncidentStatus;
  type: IncidentType;
  severity: Severity; // worst of its alerts
  raisedAt: string; // first alert
  lastSeenAt: string;
  alertCount: number;
  kinds: DetectionKind[];
  tags: IncidentTag[];
  /** true when it is only signals (no successful attacker action yet): shown in "À surveiller", never as a confirmed compromise */
  confirmed: boolean;
};

/** One line of the unified attack timeline */
export type TimelineSource = "login" | "exchange" | "rule" | "app" | "auth" | "role" | "directory" | "petra";
export type TimelineRow = {
  id: string;
  at: string;
  source: TimelineSource;
  /** short label of the action, e.g. "Connexion réussie", "Défi MFA en attente", "Règle de boîte créée" — the pill text */
  action: string;
  /** pill colour */
  tone: "red" | "orange" | "yellow" | "blue" | "violet" | "green" | "grey";
  target: string; // app, rule name, subject, role…
  ip: string;
  ipTag: IpTag | null;
  isp: string;
  city: string;
  region: string;
  country: string;
  /** the server thinks this row is the attacker (row shown tinted red) */
  attacker: boolean;
};

/** Tag of an IP address */
export type IpTag = "datacenter" | "proxy" | "microsoft" | "company" | "mobile";

export type ImpactCounts = { emails: number | null; documents: number | null }; // null = not measurable with this tenant's data
export type AttackImpact = {
  accessed: ImpactCounts;
  sent: ImpactCounts;
  modified: ImpactCounts;
  deleted: ImpactCounts;
  /** minutes between the first attacker action and the last one / the containment */
  accessMinutes: number | null;
  /** when an account action (revoke, disable) contained it, from itdr_action_log */
  containedAt: string | null;
  /** what is missing to measure the rest (e.g. "mail_forensics") */
  unavailable: string[];
};

/** The six Petra steps; done is read from itdr_action_log / alert states, never stored apart */
export type RemediationStep = {
  key: "lockout" | "phish" | "persistence" | "password" | "reenable" | "classify";
  done: boolean;
  doneAt: string | null;
  doneBy: string | null;
};

/** Persistence found on the account during the incident (step 3) */
export type PersistenceItem =
  | { kind: "inbox_rule"; id: string; name: string; enabled: boolean; forwardTo: string[]; moveTo: string; deletes: boolean }
  | { kind: "oauth_grant"; id: string; app: string; appId: string; scopes: string[] }
  | { kind: "mfa_method"; id: string; method: string; at: string | null }
  | { kind: "role"; id: string; role: string };

export type IncidentDetail = IncidentSummary & {
  /** 2-5 plain-language bullets (French), already worded by the server */
  bullets: string[];
  impact: AttackImpact;
  steps: RemediationStep[];
  persistence: PersistenceItem[];
  user: { id: string | null; upn: string | null; name: string | null; createdAt: string | null; enabled: boolean | null; roles: string[]; methods: string[]; mfaRegistered: boolean | null; riskLevel: string | null } | null;
  alerts: AlertView[];
  timeline: TimelineRow[];
  /** sign-ins of the account in the incident window (Logins tab) */
  signIns: (SignIn & { ipTag: IpTag | null; isp: string })[];
};

/** Home: every tenant the person can see */
export type HomeView = {
  stats: { signIns30d: number; failedAttacks30d: number; uncommon30d: number; openIncidents: number };
  /** per source: events kept and whether this source is coming in (capability ok) */
  sources: { key: "entra" | "exchange" | "directory" | "apps" | "risk"; count: number; live: boolean }[];
  response: { tenantsWithPlaybooks: number; tenants: number; channels: { email: boolean; sms: boolean; teams: boolean; ticket: boolean } };
  tenants: (TenantView & { users: number; status: "monitoring" | "partial" | "error" | "off"; openIncidents: number; playbooksOn: boolean })[];
};

/** Reporting tabs */
export type FailedAttacksView = {
  total: number;
  byCountry: { country: string; count: number }[];
  tactics: { key: "password_spray" | "brute_force" | "legacy_auth" | "mfa_blocked" | "suspicious_ip"; count: number }[];
  /** per day, oldest first (campaign timeline) */
  daily: { day: string; count: number }[];
  topTargets: { upn: string; count: number; countries: string[]; from: string; to: string }[];
};
export type UncommonRow = { at: string; upn: string; kind: "new_country" | "impossible_travel" | "datacenter_ip" | "rare_app" | "legacy_auth"; ip: string; ipTag: IpTag | null; country: string; city: string; app: string };
export type RiskRow = { at: string; upn: string; level: string; state: string; source: "user" | "signin"; detail: string };
export type ReportingView = { failed: FailedAttacksView; uncommon: UncommonRow[]; risks: RiskRow[] };

/** Posture "fix" page (from V1's checks) */
export type FixRow = { key: string; group: "accounts" | "admins" | "access" | "apps" | "mail"; severity: "critical" | "high" | "medium" | "low"; status: "pass" | "warn" | "fail" | "unknown"; facts: Record<string, number | string>; quickWin: boolean };
export type FixView = { score: number | null; grade: "A" | "B" | "C" | "D" | "F" | null; secure: number; open: number; rows: FixRow[] };

/** Grade from a 0..100 score: A >= 93, B >= 80, C >= 65, D >= 40, else F */
export function gradeOf(score: number | null): FixView["grade"] {
  if (score == null) return null;
  return score >= 93 ? "A" : score >= 80 ? "B" : score >= 65 ? "C" : score >= 40 ? "D" : "F";
}
