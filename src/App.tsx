import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ApprovePage } from "@/pages/ApprovePage";
import { ClientGridPage } from "@/pages/client/ClientGridPage";
import { AlertActionPage } from "@/pages/AlertActionPage";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoginPage } from "@/pages/LoginPage";
import { PaymentReceivedPage } from "@/pages/PaymentReceivedPage";
import { CardAutopayPage } from "@/pages/CardAutopayPage";
import { OAuthConsentPage } from "@/pages/OAuthConsentPage";
import { UnsubscribePage } from "@/pages/UnsubscribePage";
import { LegalPage } from "@/pages/LegalPage";
import { LogoMark } from "@/components/brand/Logo";
import { SessionProvider, useAuthState, useCan, useUnauthorizedListener } from "@/lib/session";
import type { Me } from "@/lib/types";
import type { PermissionKey } from "@shared/permissions";
import { pageLoaders } from "@/lib/preload";

// Code-split: the sign-in page loads first; the rest loads after sign-in.
const StaffLayout = lazy(() => import("@/layouts/StaffLayout").then((m) => ({ default: m.StaffLayout })));
const DashboardPage = lazy(() => pageLoaders.dashboard().then((m) => ({ default: m.DashboardPage })));
const MessagesPage = lazy(() => pageLoaders.messages().then((m) => ({ default: m.MessagesPage })));
const TicketsPage = lazy(() => pageLoaders.tickets().then((m) => ({ default: m.TicketsPage })));
const PipelinePage = lazy(() => pageLoaders.pipeline().then((m) => ({ default: m.PipelinePage })));
const ProjectsPage = lazy(() => pageLoaders.projects().then((m) => ({ default: m.ProjectsPage })));
const NewsletterPage = lazy(() => pageLoaders.newsletter().then((m) => ({ default: m.NewsletterPage })));
const ReportsPage = lazy(() => pageLoaders.reports().then((m) => ({ default: m.ReportsPage })));
const DevicesPage = lazy(() => pageLoaders.devices().then((m) => ({ default: m.DevicesPage })));
const ServicesPage = lazy(() => pageLoaders.services().then((m) => ({ default: m.ServicesPage })));
const HrPage = lazy(() => pageLoaders.hr().then((m) => ({ default: m.HrPage })));
const SopsPage = lazy(() => pageLoaders.sops().then((m) => ({ default: m.SopsPage })));
const DocumentationPage = lazy(() => pageLoaders.documentation().then((m) => ({ default: m.DocumentationPage })));
const ChatPage = lazy(() => pageLoaders.chat().then((m) => ({ default: m.ChatPage })));
const StorePage = lazy(() => pageLoaders.store().then((m) => ({ default: m.StorePage })));
const OutlookPage = lazy(() => pageLoaders.outlook().then((m) => ({ default: m.OutlookPage })));
const VaultPage = lazy(() => pageLoaders.vault().then((m) => ({ default: m.VaultPage })));
const ItdrPage = lazy(() => pageLoaders.itdr().then((m) => ({ default: m.ItdrPage })));
const HexaPulsePage = lazy(() => pageLoaders.hexapulse().then((m) => ({ default: m.HexaPulsePage })));
const UnifiPage = lazy(() => pageLoaders.unifi().then((m) => ({ default: m.UnifiPage })));
const GraphifyPage = lazy(() => pageLoaders.graphify().then((m) => ({ default: m.GraphifyPage })));
const FleetPage = lazy(() => pageLoaders.fleet().then((m) => ({ default: m.FleetPage })));
const InkyPage = lazy(() => pageLoaders.inky().then((m) => ({ default: m.InkyPage })));
const UniviewPage = lazy(() => pageLoaders.uniview().then((m) => ({ default: m.UniviewPage })));
const PhonePage = lazy(() => pageLoaders.voip().then((m) => ({ default: m.PhonePage })));
const TvPage = lazy(() => pageLoaders.tv().then((m) => ({ default: m.TvPage })));
const MeetingsPage = lazy(() => pageLoaders.meetings().then((m) => ({ default: m.MeetingsPage })));
const BreakroomPage = lazy(() => pageLoaders.breakroom().then((m) => ({ default: m.BreakroomPage })));
const ClientsPage = lazy(() => pageLoaders.crm().then((m) => ({ default: m.ClientsPage })));
const ClientPage = lazy(() => pageLoaders.client().then((m) => ({ default: m.ClientPage })));
const TimesheetPage = lazy(() => pageLoaders.timesheet().then((m) => ({ default: m.TimesheetPage })));
const ExpensesPage = lazy(() => pageLoaders.expenses().then((m) => ({ default: m.ExpensesPage })));
const ApprovalsPage = lazy(() => pageLoaders.approvals().then((m) => ({ default: m.ApprovalsPage })));
const ContractsPage = lazy(() => pageLoaders.contracts().then((m) => ({ default: m.ContractsPage })));
const CashFlowPage = lazy(() => pageLoaders.cashFlow().then((m) => ({ default: m.CashFlowPage })));
const PaymentsPage = lazy(() => pageLoaders.payments().then((m) => ({ default: m.PaymentsPage })));
const SalesPage = lazy(() => pageLoaders.sales().then((m) => ({ default: m.SalesPage })));
const ProcessMapPage = lazy(() => pageLoaders.processMap().then((m) => ({ default: m.ProcessMapPage })));
const OrdersPage = lazy(() => pageLoaders.orders().then((m) => ({ default: m.OrdersPage })));
const OppsPage = lazy(() => pageLoaders.opps().then((m) => ({ default: m.OppsPage })));
const ProjectManagementPage = lazy(() => pageLoaders.projManagement().then((m) => ({ default: m.ProjectManagementPage })));
const QuotesPage = lazy(() => pageLoaders.quotes().then((m) => ({ default: m.QuotesPage })));
const QuoteEditor = lazy(() => pageLoaders.quote().then((m) => ({ default: m.QuoteEditor })));
const AccountingPage = lazy(() => pageLoaders.accounting().then((m) => ({ default: m.AccountingPage })));
const ClientHome = lazy(() => import("@/pages/client/ClientHome").then((m) => ({ default: m.ClientHome })));
const ClientLayout = lazy(() => import("@/layouts/ClientLayout").then((m) => ({ default: m.ClientLayout })));
const ClientTicketsPage = lazy(() => import("@/pages/client/ClientTicketsPage").then((m) => ({ default: m.ClientTicketsPage })));
const ClientGooglePage = lazy(() => import("@/pages/client/ClientGooglePage").then((m) => ({ default: m.ClientGooglePage })));
const ClientQuarantinePage = lazy(() => import("@/pages/client/ClientQuarantinePage").then((m) => ({ default: m.ClientQuarantinePage })));
const ClientO365Page = lazy(() => import("@/pages/client/ClientO365Page").then((m) => ({ default: m.ClientO365Page })));
const ClientSettingsPage = lazy(() => import("@/pages/client/ClientSettingsPage").then((m) => ({ default: m.ClientSettingsPage })));
const DelegatePage = lazy(() => import("@/pages/client/DelegatePage").then((m) => ({ default: m.DelegatePage })));
const ClientInvoicesPage = lazy(() => import("@/pages/client/ClientBillingPages").then((m) => ({ default: m.ClientInvoicesPage })));
const ClientContractsPage = lazy(() => import("@/pages/client/ClientBillingPages").then((m) => ({ default: m.ClientContractsPage })));

function Splash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4">
      <LogoMark className="h-12 animate-pulse" />
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
}

/** Shown instead of an endless spinner when the API cannot be reached. */
function ServerDown({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 px-6 text-center">
      <LogoMark className="h-12" />
      <div>
        <h1 className="text-2xl font-bold">{t("errors.serverDown")}</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">{t("errors.serverDownText")}</p>
      </div>
      <Button onClick={onRetry} disabled={retrying} variant="outline">
        {retrying ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t("errors.retry")}
      </Button>
    </div>
  );
}

/** Tickets live inside Opérations: an old address (/tickets?…) lands on its tab, with the same filters and links. */
function InOperations({ section, children }: { section: "tickets" | "projects"; children: React.ReactNode }) {
  const can = useCan();
  const { search } = useLocation();
  if (!can("pipeline.view")) return <>{children}</>;
  const q = new URLSearchParams(search);
  q.set("section", section);
  return <Navigate to={`/pipeline?${q.toString()}`} replace />;
}

/** The old address of the page (Paiements fournisseurs) goes to the cash flow page, its query and tab kept. */
function OldVendorPayments() {
  const { search } = useLocation();
  const q = new URLSearchParams(search);
  const tab = q.get("tab");
  const map: Record<string, string> = { calendar: "bills", forecast: "overview" };
  if (tab) q.set("tab", map[tab] ?? tab);
  const qs = q.toString();
  return <Navigate to={`/accounting/cash-flow${qs ? `?${qs}` : ""}`} replace />;
}

/** A delegated technician of a self-managed company gets the full ticket view in Billets; everyone else the usual one. */
function TicketsEntry() {
  const can = useCan();
  // a company with the custom ticket interface (Icodev and its children) gets the editable grid
  const grid = useQuery({ queryKey: ["grid", "status"], queryFn: () => api.get<{ on: boolean }>("/portal/grid/status"), staleTime: 5 * 60_000 });
  if (grid.isLoading) return null;
  if (grid.data?.on) return <ClientGridPage />;
  return can("clientTickets.delegate") ? <DelegatePage fallback={<ClientTicketsPage />} /> : <ClientTicketsPage />;
}
/** The old /manage address (notifications) lands on Billets with the same ticket. */
function ManageRedirect() {
  const loc = useLocation();
  return <Navigate to={`/tickets${loc.search}`} replace />;
}

function Guard({ permission, orRight, children }: { permission: PermissionKey; orRight?: PermissionKey; children: React.ReactNode }) {
  const { t } = useTranslation();
  const can = useCan();
  if (!can(permission) && !(orRight && can(orRight))) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-16 text-center text-muted-foreground">
        <ShieldAlert className="size-8 text-primary" />
        {t("errors.forbidden")}
      </div>
    );
  }
  return <>{children}</>;
}

function StaffApp() {
  const can = useCan();
  return (
    <Routes>
      <Route element={<StaffLayout />}>
        <Route
          index
          element={
            can("dashboard.view") ? (
              <DashboardPage />
            ) : can("messages.view") ? (
              <Navigate to="/messages" replace />
            ) : (
              <Guard permission="dashboard.view">{null}</Guard>
            )
          }
        />
        <Route path="messages" element={<Guard permission="messages.view"><MessagesPage /></Guard>} />
        <Route path="tickets" element={<Guard permission="tickets.view"><InOperations section="tickets"><TicketsPage /></InOperations></Guard>} />
        <Route path="store" element={<Guard permission="store.view"><StorePage /></Guard>} />
        <Route path="pipeline" element={<Guard permission="pipeline.view"><PipelinePage /></Guard>} />
        <Route path="projects" element={<Guard permission="projects.view"><ProjectsPage /></Guard>} />
        <Route path="newsletter" element={<Guard permission="newsletter.view"><NewsletterPage /></Guard>} />
        <Route path="reports" element={<Guard permission="reports.view"><ReportsPage /></Guard>} />
        <Route path="devices" element={<Guard permission="crm.view"><DevicesPage /></Guard>} />
        <Route path="services" element={<Guard permission="services.view"><ServicesPage /></Guard>} />
        <Route path="sops" element={<Guard permission="sops.view"><SopsPage /></Guard>} />
        <Route path="documentation" element={<Guard permission="sops.view" orRight="kb.view"><DocumentationPage /></Guard>} />
        <Route path="chat" element={<Guard permission="chat.use"><ChatPage /></Guard>} />
        <Route path="hr" element={<Guard permission="hr.manage"><HrPage /></Guard>} />
        <Route path="outlook" element={<Guard permission="outlook.view"><OutlookPage /></Guard>} />
        <Route path="meetings" element={<Guard permission="meetings.view"><MeetingsPage /></Guard>} />
        <Route path="alert-action" element={<Guard permission="itdr.view"><AlertActionPage /></Guard>} />
        <Route path="it/itdr" element={<Guard permission="itdr.view"><ItdrPage /></Guard>} />
        <Route path="it/hexapulse" element={<Guard permission="hexapulse.view"><HexaPulsePage /></Guard>} />
        <Route path="it/unifi" element={<Guard permission="unifi.view"><UnifiPage /></Guard>} />
        <Route path="ai/graphify" element={<Guard permission="graphify.view"><GraphifyPage /></Guard>} />
        <Route path="fleet" element={<Guard permission="fleet.view"><FleetPage /></Guard>} />
        <Route path="it/inky" element={<Guard permission="inky.view"><InkyPage /></Guard>} />
        <Route path="it/uniview"element={<Guard permission="uniview.view"><UniviewPage /></Guard>} />
        <Route path="voip" element={<Guard permission="phone.use"><PhonePage /></Guard>} />
        <Route path="it/vault" element={<Guard permission="vault.use"><VaultPage /></Guard>} />
        <Route path="tv" element={<Guard permission="tv.view"><TvPage /></Guard>} />
        <Route path="breakroom" element={<Guard permission="breakroom.use"><BreakroomPage /></Guard>} />
        <Route path="crm" element={<Guard permission="crm.view"><ClientsPage /></Guard>} />
        <Route path="crm/:id" element={<Guard permission="crm.view"><ClientPage /></Guard>} />
        <Route path="accounting/invoices" element={<Guard permission="accounting.view"><AccountingPage kind="invoices" /></Guard>} />
        <Route path="timesheets" element={<Guard permission="timesheets.use" orRight="timesheets.manage"><TimesheetPage /></Guard>} />
        <Route path="expenses" element={<Guard permission="timesheets.use"><ExpensesPage /></Guard>} />
        <Route path="accounting/approvals" element={<Guard permission="accounting.view"><ApprovalsPage /></Guard>} />
        <Route path="accounting/contracts" element={<Guard permission="accounting.view"><ContractsPage /></Guard>} />
        <Route path="accounting/cash-flow" element={<Guard permission="accounting.view"><CashFlowPage /></Guard>} />
        <Route path="accounting/vendor-payments" element={<OldVendorPayments />} />
        <Route path="accounting/payments" element={<Guard permission="accounting.view"><PaymentsPage /></Guard>} />
        <Route path="sales" element={<Guard permission="opportunities.view"><SalesPage /></Guard>} />
        <Route path="project-management" element={<Guard permission="proj.view"><InOperations section="projects"><ProjectManagementPage /></InOperations></Guard>} />
        <Route path="process-map" element={<Guard permission="processMap.view"><ProcessMapPage /></Guard>} />
        <Route path="orders" element={<Guard permission="orders.view"><OrdersPage /></Guard>} />
        <Route path="opps" element={<Guard permission="opps.view"><OppsPage /></Guard>} />
        <Route path="accounting/quotes" element={<Guard permission="quotes.view"><QuotesPage /></Guard>} />
        <Route path="accounting/quotes/:id" element={<Guard permission="quotes.view"><QuoteEditor /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function Root() {
  useUnauthorizedListener();
  const { data, isLoading, isError, refetch, isFetching } = useAuthState();
  // where Stripe sends a customer after a payment link: public, no sign-in
  if (window.location.pathname === "/paiement-recu") return <PaymentReceivedPage />;
  // the page where a client accepts a contract's automatic card payment (signed link): no sign-in
  if (window.location.pathname.startsWith("/carte/")) return <CardAutopayPage />;
  if (window.location.pathname === "/desinscription" || window.location.pathname.startsWith("/desinscription/")) return <UnsubscribePage />;
  // the public privacy policy and terms of use (linked from QuickBooks and emails): no sign-in
  if (window.location.pathname === "/privacy") return <LegalPage kind="privacy" />;
  if (window.location.pathname === "/terms") return <LegalPage kind="terms" />;
  // the phone's page for a sign-in request (opened from the notification): no session, the phone proves itself
  if (window.location.pathname === "/approve") return <ApprovePage />;
  if (isError && !data) return <ServerDown onRetry={() => void refetch()} retrying={isFetching} />;
  if (isLoading || !data) return <Splash />;
  if (data.stage !== "ready") return <LoginPage stage={data.stage} email={data.me?.email} push={data.push} />;
  const me = data.me as Me;
  // an app (claude.ai…) sent this person here to allow access: after the normal sign-in, staff only
  if (window.location.pathname === "/oauth/consent") return <SessionProvider me={me}><OAuthConsentPage staff={me.kind === "staff"} /></SessionProvider>;
  return (
    <SessionProvider me={me}>
      <Suspense fallback={<Splash />}>
        {me.kind === "staff" ? (
          <StaffApp />
        ) : (
          <Routes>
            <Route element={<ClientLayout />}>
              <Route index element={<ClientHome />} />
              <Route path="settings" element={<ClientSettingsPage />} />
              <Route path="google" element={<Guard permission="clientGoogle.view"><ClientGooglePage /></Guard>} />
              <Route path="quarantine" element={<Guard permission="clientQuarantine.view"><ClientQuarantinePage /></Guard>} />
              <Route path="o365" element={<Guard permission="clientO365.view"><ClientO365Page /></Guard>} />
              <Route path="tickets" element={<Guard permission="clientTickets.view"><TicketsEntry /></Guard>} />
              <Route path="manage" element={<ManageRedirect />} />
              <Route path="invoices" element={<Guard permission="clientInvoices.view"><ClientInvoicesPage /></Guard>} />
              <Route path="vault" element={<Guard permission="clientVault.use"><VaultPage client /></Guard>} />
              <Route path="contracts" element={<Guard permission="clientContracts.view"><ClientContractsPage /></Guard>} />
              <Route path="integrations" element={<Navigate to="/settings?tab=integrations" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        )}
      </Suspense>
    </SessionProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Root />
    </BrowserRouter>
  );
}
