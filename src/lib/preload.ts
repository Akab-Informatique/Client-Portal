import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * Page code and data loaded ahead of time, so moving between pages feels
 * instant: every page's code after the portal opens (when the browser is
 * idle), and a page's data when the pointer rests on its link.
 */
export const pageLoaders = {
  dashboard: () => import("@/pages/dashboard/DashboardPage"),
  messages: () => import("@/pages/messages/MessagesPage"),
  tickets: () => import("@/pages/tickets/TicketsPage"),
  store: () => import("@/pages/store/StorePage"),
  services: () => import("@/pages/services/ServicesPage"),
  devices: () => import("@/pages/devices/DevicesPage"),
  newsletter: () => import("@/pages/newsletter/NewsletterPage"),
  reports: () => import("@/pages/reports/ReportsPage"),
  hr: () => import("@/pages/hr/HrPage"),
  chat: () => import("@/pages/chat/ChatPage"),
  sops: () => import("@/pages/sops/SopsPage"),
  documentation: () => import("@/pages/documentation/DocumentationPage"),
  pipeline: () => import("@/pages/pipeline/PipelinePage"),
  projects: () => import("@/pages/projects/ProjectsPage"),
  outlook: () => import("@/pages/outlook/OutlookPage"),
  vault: () => import("@/pages/vault/VaultPage"),
  itdr: () => import("@/pages/itdr2/ItdrSwitch"),
  unifi: () => import("@/pages/unifi/UnifiPage"),
  hexapulse: () => import("@/pages/hexapulse/HexaPulsePage"),
  graphify: () => import("@/pages/graphify/GraphifyPage"),
  fleet: () => import("@/pages/fleet/FleetPage"),
  inky: () => import("@/pages/inky/InkyPage"),
  uniview: () => import("@/pages/uniview/UniviewPage"),
  voip: () => import("@/pages/phone/PhonePage"),
  tv: () => import("@/pages/tv/TvPage"),
  meetings: () => import("@/pages/meetings/MeetingsPage"),
  breakroom: () => import("@/pages/breakroom/BreakroomPage"),
  crm: () => import("@/pages/crm/ClientsPage"),
  client: () => import("@/pages/crm/ClientPage"),
  accounting: () => import("@/pages/accounting/AccountingPage"),
  approvals: () => import("@/pages/accounting/ApprovalsPage"),
  payments: () => import("@/pages/accounting/PaymentsPage"),
  cashFlow: () => import("@/pages/accounting/CashFlowPage"),
  contracts: () => import("@/pages/accounting/ContractsPage"),
  sales: () => import("@/pages/sales/SalesPage"),
  opps: () => import("@/pages/opps/OppsPage"),
  orders: () => import("@/pages/orders/OrdersPage"),
  processMap: () => import("@/pages/processMap/ProcessMapPage"),
  projManagement: () => import("@/pages/proj/ProjectManagementPage"),
  quotes: () => import("@/pages/quotes/QuotesPage"),
  quote: () => import("@/pages/quotes/QuoteEditor"),
  timesheet: () => import("@/pages/time/TimesheetPage"),
  expenses: () => import("@/pages/time/ExpensesPage"),
};

const byPath: Record<string, () => Promise<unknown>> = {
  "/": pageLoaders.dashboard,
  "/messages": pageLoaders.messages,
  "/tickets": pageLoaders.tickets,
  "/store": pageLoaders.store,
  "/services": pageLoaders.services,
  "/devices": pageLoaders.devices,
  "/fleet": pageLoaders.fleet,
  "/newsletter": pageLoaders.newsletter,
  "/hr": pageLoaders.hr,
  "/chat": pageLoaders.chat,
  "/sops": pageLoaders.sops,
  "/documentation": pageLoaders.documentation,
  "/pipeline": pageLoaders.pipeline,
  "/projects": pageLoaders.projects,
  "/outlook": pageLoaders.outlook,
  "/meetings": pageLoaders.meetings,
  "/tv": pageLoaders.tv,
  "/crm": pageLoaders.crm,
  "/accounting/invoices": pageLoaders.accounting,
  "/sales": pageLoaders.sales,
  "/opps": pageLoaders.opps,
  "/orders": pageLoaders.orders,
  "/process-map": pageLoaders.processMap,
  "/project-management": pageLoaders.projManagement,
  "/accounting/quotes": pageLoaders.quotes,
  "/accounting/approvals": pageLoaders.approvals,
  "/accounting/payments": pageLoaders.payments,
  "/accounting/cash-flow": pageLoaders.cashFlow,
  "/accounting/contracts": pageLoaders.contracts,
  "/timesheets": pageLoaders.timesheet,
  "/expenses": pageLoaders.expenses,
};

/** Load every page's code in the background once the portal is shown. */
export function preloadPagesWhenIdle() {
  const run = () => Object.values(pageLoaders).forEach((load) => void load().catch(() => undefined));
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1500);
}

/** On hover / focus of a menu link: the page's code and its first data. */
export function preloadRoute(path: string, qc: QueryClient) {
  void byPath[path]?.().catch(() => undefined);
  if (path === "/crm") void qc.prefetchQuery({ queryKey: ["crm", "clients"], queryFn: () => api.get("/crm/clients"), staleTime: 30_000 });
  if (path === "/tickets") {
    // same key as useTickets("mine", no filters)
    void qc.prefetchQuery({ queryKey: ["tickets", "view=mine"], queryFn: () => api.get("/tickets?view=mine"), staleTime: 15_000 });
  }
}
