import type { Audience, PermissionKey } from "@shared/permissions";

export type Stage = "anonymous" | "mfa" | "mfa-setup" | "password" | "ready";

export type DashboardWidget = { id: string; type: string; size: "sm" | "md" | "lg" };

export type Me = {
  id: string;
  email: string;
  name: string;
  kind: Audience;
  title: string | null;
  phone: string | null;
  mobile: string | null;
  /** Outlook calendar sync (allowed by an admin): the mailbox, and whether the integration is on */
  o365: { mailbox: string; active: boolean } | null;
  locale: "fr" | "en";
  notifyEmail: boolean;
  mfaEnabled: boolean;
  role: { id: string; slug: string | null; name: string; nameEn: string } | null;
  client: { id: string; name: string } | null;
  permissions: PermissionKey[];
  isAdmin: boolean;
  /** Set while a technician views the portal as a client (read only). */
  viewAs: { clientId: string; clientName: string } | null;
  realUser: { name: string; email: string } | null;
  /** Fills in a weekly timesheet (set by an admin) */
  timesheetRequired: boolean;
  /** The company the session works as now (a client user who entered another company) */
  activeClientId?: string | null;
  /** A client user's companies (home first), when they may enter more than one */
  clientCompanies?: { id: string; name: string; parentName: string | null; home: boolean; roleName: string }[] | null;
  preferences: { sortDefaults: Record<string, string>; dashboard: DashboardWidget[] | null; theme: "dark" | "light" | "system"; outlook: boolean; bankHours: boolean; ticketLayout: "standard" | "kanban" | "compact" | null; notify: { email: boolean; sms: boolean; teams: boolean }; pushDetails: boolean; navFavorites: string[]; launcherPins: string[]; look: "classic" | "launcher" | null };
};

export type AuthState = { stage: Stage; /** Phones that can approve this sign-in (while the second step is asked) */ push?: number; me?: Me | { name: string; email: string; locale: "fr" | "en" } };

export type AdminUser = {
  /** Every group the person was given (a client user also always has their company's default group) */
  groupIds?: string[];
  id: string;
  email: string;
  name: string;
  kind: Audience;
  clientId: string | null;
  roleId: string | null;
  active: boolean;
  title: string | null;
  phone: string | null;
  mobile: string | null;
  o365Email: string | null;
  locale: "fr" | "en";
  notifyEmail: boolean;
  timesheetRequired: boolean;
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  overrides: { permission: string; effect: "allow" | "deny" }[];
};

export type Client = {
  id: string;
  name: string;
  code: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  active: boolean;
  /** The client portal is open for the whole company */
  portalEnabled: boolean;
  /** The parent company, when this one is a child */
  parentId?: string | null;
  userCount: number;
  createdAt: string;
};

export type Role = {
  id: string;
  slug: string | null;
  audience: Audience;
  /** A client role belongs to one client (null: a technician role) */
  clientId: string | null;
  name: string;
  description: string | null;
  permissions: string[];
  isSystem: boolean;
  locked: boolean;
  userCount: number;
  /** A parent company's role, shared down to this client (edited at the parent) */
  inherited?: boolean;
  ownerName?: string;
};

export type Message = {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  audience: "all" | "selected";
  authorId: string | null;
  author: string | null;
  emailCopy: boolean;
  emailSent: number;
  clients: { id: string; name: string }[];
  readCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ClientOption = { id: string; name: string; code: string | null; notifyCount: number; /** Main contact and billing addresses (the second email option) */ contactCount?: number };

export type AuditEntry = {
  id: number;
  actorId: string | null;
  actorName: string | null;
  action: string;
  target: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};
