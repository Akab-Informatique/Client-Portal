import { Activity, Car, PackageCheck, BrainCircuit, Cloud, DatabaseBackup, MailWarning, ShieldAlert, Globe, Phone, Flag, Tv, FilePlus2, FileText, Kanban, HeartHandshake, MessagesSquare, History, Workflow, Coffee, BarChart3, BookOpen, Archive, ClipboardCheck, Building2, CalendarCheck, Clock, FileSignature, LayoutDashboard, Mail, Megaphone, MonitorSmartphone, Network, Newspaper, CalendarClock, Receipt, Store, Ticket, Wallet, TrendingUp, Wrench, Vault, type LucideIcon } from "lucide-react";
import type { PermissionKey } from "@shared/permissions";

/**
 * Sidebar modules for the AKAB team. Add a module here (plus its rights in
 * shared/permissions.ts and its route in App.tsx) to make it appear.
 * `upcoming` modules are shown greyed out as a roadmap.
 * `section` groups them in the sidebar (in the order of NAV_SECTIONS).
 */
export const NAV_SECTIONS = [
  { key: "team", labelKey: "nav.team" },
  { key: "tools", labelKey: "nav.myTools" },
  { key: "ittools", labelKey: "nav.myItTools" },
  { key: "ai", labelKey: "nav.ai" },
  { key: "command", labelKey: "nav.commandCenter" },
  { key: "management", labelKey: "nav.management" },
  { key: "sales", labelKey: "nav.sales" },
  { key: "marketing", labelKey: "nav.marketing" },
  { key: "accounting", labelKey: "nav.accounting" },
] as const;
export type NavSection = (typeof NAV_SECTIONS)[number]["key"];

export type NavModule = {
  key: string;
  path: string;
  labelKey: string;
  icon: LucideIcon;
  section: NavSection;
  permission?: PermissionKey;
  /** Shown only once the user turned it on (profile › Microsoft 365) */
  optIn?: "outlook";
  /** Also needs this right, or else the rule (e.g. the timesheet only for those who fill one) */
  orRight?: PermissionKey;
  rule?: "timesheetRequired";
  upcoming?: boolean;
  /** Not listed in the sidebar (its page is a tab of another one; still found by search and by its address) */
  hideInNav?: boolean;
  /** Other addresses that light this entry up (the pages shown as its tabs) */
  alsoPaths?: string[];
  /** A collapsible sub-menu inside its section (the entries of one group sit under its header) */
  group?: "security";
  /** A live counter shown on the entry (gold number; a dot when collapsed) */
  badge?: "opps";
};

/** The sub-menus inside a section */
export const NAV_GROUPS = { security: { labelKey: "nav.security" } } as const;

export const STAFF_MODULES: NavModule[] = [
  { key: "dashboard", path: "/", labelKey: "nav.dashboard", icon: LayoutDashboard, section: "team", permission: "dashboard.view" },
  { key: "messages", path: "/messages", labelKey: "nav.messages", icon: Megaphone, section: "command", permission: "messages.view" },
  { key: "pipeline", path: "/pipeline", labelKey: "nav.pipeline", icon: Workflow, section: "command", permission: "pipeline.view", alsoPaths: ["/tickets", "/project-management"] },
  { key: "chat", path: "/chat", labelKey: "nav.chat", icon: MessagesSquare, section: "tools", permission: "chat.use" },
  { key: "outlook", path: "/outlook", labelKey: "nav.outlook", icon: Mail, section: "tools", permission: "outlook.view", optIn: "outlook" },
  { key: "timesheets", path: "/timesheets", labelKey: "nav.timesheets", icon: Clock, section: "tools", permission: "timesheets.use", orRight: "timesheets.manage", rule: "timesheetRequired" },
  { key: "expenses", path: "/expenses", labelKey: "nav.expenses", icon: Wallet, section: "tools", permission: "timesheets.use" },
  { key: "projManagement", path: "/project-management", labelKey: "nav.projManagement", icon: Kanban, section: "command", permission: "proj.view", hideInNav: true },
  { key: "tickets", path: "/tickets", labelKey: "nav.tickets", icon: Ticket, section: "command", permission: "tickets.view", hideInNav: true },
  { key: "voip", path: "/voip", labelKey: "nav.voip", icon: Phone, section: "command", permission: "phone.use" },
  { key: "crm", path: "/crm", labelKey: "nav.crmClients", icon: Building2, section: "management", permission: "crm.view" },
  { key: "invoices", path: "/accounting/invoices", labelKey: "nav.invoices", icon: Receipt, section: "accounting", permission: "accounting.view" },
  { key: "contracts", path: "/accounting/contracts", labelKey: "nav.contracts", icon: FileText, section: "accounting", permission: "accounting.view" },
  { key: "vendorPayments", path: "/accounting/cash-flow", labelKey: "nav.vendorPayments", icon: CalendarClock, section: "accounting", permission: "accounting.view" },
  { key: "approvals", path: "/accounting/approvals", labelKey: "nav.approvals", icon: ClipboardCheck, section: "accounting", permission: "accounting.view" },
  { key: "opps", path: "/opps", labelKey: "nav.opps", icon: Flag, section: "sales", permission: "opps.view", badge: "opps" },
  { key: "sales", path: "/sales", labelKey: "nav.salesDashboard", icon: TrendingUp, section: "sales", permission: "opportunities.view" },
  { key: "quotes", path: "/accounting/quotes", labelKey: "nav.quotesLatest", icon: History, section: "sales", permission: "quotes.view" },
  { key: "quotesNew", path: "/accounting/quotes/new", labelKey: "nav.quotesNew", icon: FilePlus2, section: "sales", permission: "quotes.manage" },
  { key: "orders", path: "/orders", labelKey: "nav.orders", icon: PackageCheck, section: "management", permission: "orders.view" },
  { key: "processMap", path: "/process-map", labelKey: "nav.processMap", icon: Network, section: "management", permission: "processMap.view" },
  { key: "store", path: "/store", labelKey: "nav.store", icon: Store, section: "management", permission: "store.view" },
  { key: "hr", path: "/hr", labelKey: "nav.hr", icon: HeartHandshake, section: "accounting", permission: "hr.manage" },
  { key: "newsletter", path: "/newsletter", labelKey: "nav.newsletter", icon: Newspaper, section: "marketing", permission: "newsletter.view" },
  { key: "services", path: "/services", labelKey: "nav.services", icon: Wrench, section: "management", permission: "services.view" },
  { key: "projects", path: "/projects", labelKey: "nav.projectsArchive", icon: Archive, section: "command", permission: "projects.view", hideInNav: true },
  { key: "reports", path: "/reports", labelKey: "nav.reports", icon: BarChart3, section: "management", permission: "reports.view" },
  { key: "meetings", path: "/meetings", labelKey: "nav.meetings", icon: CalendarCheck, section: "team", permission: "meetings.view" },
  { key: "breakroom", path: "/breakroom", labelKey: "nav.breakroom", icon: Coffee, section: "team", permission: "breakroom.use" },
  { key: "itdr", path: "/it/itdr", labelKey: "nav.itdr", icon: ShieldAlert, section: "ittools", permission: "itdr.view" },
  { key: "hexapulse", path: "/it/hexapulse", labelKey: "nav.hexapulse", icon: Activity, section: "ittools", permission: "hexapulse.view" },
  { key: "unifi", path: "/it/unifi", labelKey: "nav.unifi", icon: Network, section: "ittools", permission: "unifi.view" },
  { key: "uniview", path: "/it/uniview", labelKey: "nav.uniview", icon: DatabaseBackup, section: "ittools", permission: "uniview.view" },
  { key: "inky", path: "/it/inky", labelKey: "nav.inky", icon: MailWarning, section: "ittools", permission: "inky.view" },
  { key: "graphify", path: "/ai/graphify", labelKey: "nav.graphify", icon: BrainCircuit, section: "ai", permission: "graphify.view" },
  { key: "vault", path: "/it/vault", labelKey: "nav.vault", icon: Vault, section: "ittools", permission: "vault.use" },
  { key: "tv", path: "/tv", labelKey: "nav.tv", icon: Tv, section: "team", permission: "tv.view" },
  { key: "devices", path: "/devices", labelKey: "nav.devices", icon: MonitorSmartphone, section: "ittools", permission: "crm.view" },
  { key: "fleet", path: "/fleet", labelKey: "nav.fleet", icon: Car, section: "command", permission: "fleet.view" },
  { key: "documentation", path: "/documentation", labelKey: "nav.documentation", icon: BookOpen, section: "command", permission: "sops.view", orRight: "kb.view" },
];

/**
 * Client portal sidebar (client users, and technicians in client view).
 * Laid out like the client rights (ACCESS_LAYOUT): a page shows only to whom
 * has its right, even while it is `upcoming` (greyed out, not linked yet).
 */
export const CLIENT_NAV_SECTIONS = [
  { key: "board", labelKey: "client.nav.boardSection" },
  { key: "operations", labelKey: "client.nav.operationsSection" },
  { key: "accounting", labelKey: "client.nav.accountingSection" },
] as const;
export type ClientNavSection = (typeof CLIENT_NAV_SECTIONS)[number]["key"];
export type ClientNavModule = Omit<NavModule, "section" | "optIn"> & { section: ClientNavSection };

export const CLIENT_MODULES: ClientNavModule[] = [
  { key: "board", path: "/", labelKey: "client.nav.board", icon: Megaphone, section: "board", permission: "board.view" },
  { key: "tickets", path: "/tickets", labelKey: "client.nav.tickets", icon: Ticket, section: "operations", permission: "clientTickets.view" },
  { key: "devices", path: "/devices", labelKey: "client.nav.devices", icon: MonitorSmartphone, section: "operations", permission: "clientDevices.view", upcoming: true },
  { key: "documentation", path: "/documentation", labelKey: "client.nav.documentation", icon: BookOpen, section: "operations", permission: "clientDocs.view", upcoming: true },
  { key: "vault", path: "/vault", labelKey: "client.nav.vault", icon: Vault, section: "operations", permission: "clientVault.use" },
  { key: "googleWorkspace", path: "/google", labelKey: "clientGoogle.nav", icon: Globe, section: "operations", permission: "clientGoogle.view" },
  { key: "quarantine", path: "/quarantine", labelKey: "clientq.nav", icon: ShieldAlert, section: "operations", permission: "clientQuarantine.view" },
  { key: "o365", path: "/o365", labelKey: "clientO365.nav", icon: Cloud, section: "operations", permission: "clientO365.view" },
  { key: "invoices", path: "/invoices", labelKey: "client.nav.invoices", icon: Receipt, section: "accounting", permission: "clientInvoices.view" },
  { key: "contracts", path: "/contracts", labelKey: "client.nav.contracts", icon: FileText, section: "accounting", permission: "clientContracts.view" },
  { key: "quotes", path: "/quotes", labelKey: "client.nav.quotes", icon: FileSignature, section: "accounting", permission: "clientQuotes.view", upcoming: true },
];
