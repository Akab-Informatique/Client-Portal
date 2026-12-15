import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { serveStatic } from "@hono/node-server/serve-static";
import { config } from "./config.ts";
import { loadAuth, readOnlyViewAs, requireStaff, type AppEnv } from "./lib/auth.ts";
import { audit } from "./lib/audit.ts";
import { logPath, sameOriginJson } from "./lib/http.ts";
import { authRoutes } from "./routes/auth.ts";
import { pushAuthRoutes } from "./routes/pushAuth.ts";
import { meRoutes } from "./routes/me.ts";
import { adminRoutes } from "./routes/admin.ts";
import { integrationRoutes } from "./routes/integrations.ts";
import { workflowRoutes } from "./routes/workflows.ts";
import { queueRoutes } from "./routes/queues.ts";
import { contractTypeRoutes } from "./routes/contractTypes.ts";
import { vendorRoutes } from "./routes/vendors.ts";
import { apiKeyRoutes } from "./routes/apiKeys.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { openApiRoutes } from "./routes/openapi.ts";
import { newsletterRoutes } from "./routes/newsletter.ts";
import { reportRoutes } from "./routes/reports.ts";
import { serviceRoutes } from "./routes/services.ts";
import { itcloudRoutes } from "./routes/itcloud.ts";
import { classRoutes } from "./routes/classes.ts";
import { ticketSetupRoutes } from "./routes/ticketSetup.ts";
import { mailIntakeAdminRoutes, mailIntakeRoutes } from "./routes/mailIntake.ts";
import { emailRoutes } from "./routes/email.ts";
import { billingMailRoutes } from "./routes/billingMail.ts";
import { payRoutes } from "./routes/pay.ts";
import { autopayRoutes } from "./routes/autopay.ts";
import { clientBillingRoutes } from "./routes/clientBilling.ts";
import { adminClientIntegrationRoutes, clientIntegrationRoutes } from "./routes/clientIntegrations.ts";
import { ownIntegrationRoutes } from "./routes/ownIntegrations.ts";
import { clientGoogleRoutes } from "./routes/clientGoogle.ts";
import { clientO365Routes } from "./routes/clientO365.ts";
import { clientQuarantineRoutes } from "./routes/clientQuarantine.ts";
import { boardRoutes, messageRoutes } from "./routes/messages.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { dashboardsRoutes } from "./routes/dashboards.ts";
import { viewAsRoutes } from "./routes/viewAs.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { ticketRoutes } from "./routes/tickets.ts";
import { ticketBoardRoutes } from "./routes/ticketBoards.ts";
import { quoteRoutes } from "./routes/quotes.ts";
import { salesRoutes } from "./routes/sales.ts";
import { oppsRoutes } from "./routes/opps.ts";
import { orderRoutes } from "./routes/orders.ts";
import { projToTicketRoutes } from "./routes/projToTicket.ts";
import { fleetRoutes } from "./routes/fleet.ts";
import { processMapRoutes } from "./routes/processMap.ts";
import { vendorPaymentRoutes } from "./routes/vendorPayments.ts";
import { cashFlowRoutes } from "./routes/cashFlow.ts";
import { costCheckRoutes } from "./routes/costCheck.ts";
import { storeRoutes } from "./routes/store.ts";
import { pipelineRoutes } from "./routes/pipeline.ts";
import { sopRoutes } from "./routes/sops.ts";
import { kbRoutes } from "./routes/kb.ts";
import { searchRoutes } from "./routes/search.ts";
import { dattoAdminRoutes, rmmDeviceRoutes } from "./routes/rmmDatto.ts";
import { unifiAdminRoutes, unifiRoutes } from "./routes/unifi.ts";
import { itdrRoutes } from "./routes/itdr.ts";
import { itdrAlertRoutes } from "./routes/itdrAlerts.ts";
import { itdrResponseRoutes } from "./routes/itdrResponse.ts";
import { itdrRetroRoutes } from "./routes/itdrRetro.ts";
import { itdr2Routes } from "./routes/itdr2.ts";
import { agentApiRoutes, hexapulseRoutes } from "./routes/hexapulse.ts";
import { vendorInvoiceRoutes } from "./routes/vendorInvoices.ts";
import { graphifyRoutes } from "./routes/graphify.ts";
import { inkyAdminRoutes, inkyRoutes } from "./routes/inky.ts";
import { inkyQuarantineAdminRoutes, inkyQuarantineRoutes } from "./routes/inkyQuarantine.ts";
import { obsidianAdminRoutes } from "./routes/obsidian.ts";
import { univiewAdminRoutes, univiewRoutes } from "./routes/uniview.ts";
import { phoneAdminRoutes, phoneRoutes } from "./routes/phone.ts";
import { phoneCspOrigin } from "./lib/phone.ts";
import { projectsRoutes } from "./routes/projects.ts";
import { projRoutes } from "./routes/proj.ts";
import { myNotesRoutes } from "./routes/myNotes.ts";
import { plannedTicketRoutes } from "./routes/plannedTickets.ts";
import { planningRoutes } from "./routes/planning.ts";
import { smsHookRoutes, smsRoutes } from "./routes/sms.ts";
import { outlookRoutes } from "./routes/outlook.ts";
import { portalRoutes } from "./routes/portal.ts";
import { portalCompanyRoutes } from "./routes/portalCompanies.ts";
import { delegateRoutes } from "./routes/delegate.ts";
import { clientGridRoutes } from "./routes/clientGrid.ts";
import { clientEmailRoutes } from "./routes/clientEmail.ts";
import { microsoftRoutes } from "./routes/microsoft.ts";
import { meetingRoutes } from "./routes/meetings.ts";
import { breakroomRoutes } from "./routes/breakroom.ts";
import { crmRoutes } from "./routes/crm.ts";
import { hourBankRoutes } from "./routes/hourBanks.ts";
import { billingRoutes, stripeHookRoutes } from "./routes/billing.ts";
import { billablesRoutes } from "./routes/billables.ts";
import { timeRoutes } from "./routes/time.ts";
import { hrRoutes } from "./routes/hr.ts";
import { chatRoutes } from "./routes/chat.ts";
import { tvRoutes } from "./routes/tv.ts";
import { nocRoutes } from "./routes/noc.ts";
import { assistantRoutes } from "./routes/assistant.ts";
import { oauthApiRoutes, oauthMeRoutes, oauthPublicRoutes } from "./routes/oauth.ts";
import { baseUrl, resourceMetadataUrl } from "./lib/oauth.ts";

export function createApp() {
  const app = new Hono<AppEnv>();
  // gzip/deflate responses (JSON lists, HTML, JS) when the browser accepts it
  app.use("*", compress());
  // Dashboard TV public links carry a secret key in the URL: never sent on as a referrer (set after secureHeaders below has run)
  app.use("/api/tv/*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/api/tv/display/") || c.req.path.startsWith("/api/tv/r/")) c.header("Referrer-Policy", "no-referrer");
  });
  // Technical TV dashboard: its public feed carries its own secret key in the URL
  app.use("/api/noc/*", async (c, next) => {
    await next();
    if (c.req.path.startsWith("/api/noc/display/")) c.header("Referrer-Policy", "no-referrer");
  });

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https://i.ytimg.com", "https://tile.openstreetmap.org"],
        fontSrc: ["'self'", "data:"],
        // the PBX's secure WebSocket (Admin › Intégrations › Téléphonie) once it is set; the browser softphone registers there
        connectSrc: ["'self'", () => phoneCspOrigin() ?? "'self'"],
        // only our own pages frame our pages (the invoice PDF preview window) — and the sites listed in EMBED_ORIGINS, if any
        frameAncestors: ["'self'", ...config.embedOrigins],
        // the coffee break videos (youtube-nocookie: no tracking cookie until played)
        frameSrc: ["'self'", "blob:", "https://www.youtube-nocookie.com", "https://vault.akab.ca"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        // the browser's PDF viewer (invoice preview) shows a PDF of ours inside the window
        objectSrc: ["'self'", "blob:"],
      },
      // X-Frame-Options cannot name a second site: with embedding allowed, frame-ancestors above is the rule
      xFrameOptions: config.embedOrigins.length ? false : "SAMEORIGIN",
      strictTransportSecurity: config.production ? "max-age=31536000; includeSubDomains" : false,
      referrerPolicy: "strict-origin-when-cross-origin",
      crossOriginEmbedderPolicy: false,
    }),
  );

  const api = new Hono<AppEnv>();
  // Small JSON everywhere; Outlook sends and ticket attachments carry files
  const smallBody = bodyLimit({ maxSize: 256 * 1024 });
  const mailBody = bodyLimit({ maxSize: 7 * 1024 * 1024 });
  const invoiceBody = bodyLimit({ maxSize: 15 * 1024 * 1024 });
  const graphBody = bodyLimit({ maxSize: 8 * 1024 * 1024 });
  const linesBody = bodyLimit({ maxSize: 2 * 1024 * 1024 });
  api.use("*", (c, next) => (c.req.path === "/api/cash-flow/lines/import" ? linesBody(c, next) : c.req.path === "/api/graphify" && c.req.method === "PUT" ? graphBody(c, next) : /^\/api\/vendor-invoices\/(read|confirm)$/.test(c.req.path) ? invoiceBody(c, next) : c.req.path.startsWith("/api/outlook/") || c.req.path.startsWith("/api/time/expenses") || /^\/api\/(tickets|portal\/tickets|portal\/delegate\/tickets)\/\d+\/attachments$/.test(c.req.path) || /^\/api\/pipeline\/tasks\/[0-9a-f-]{36}\/files$/.test(c.req.path) || /^\/api\/projects\/[0-9a-f-]{36}\/files$/.test(c.req.path) || /^\/api\/sops\/[0-9a-f-]{36}\/steps/.test(c.req.path) || /^\/api\/store\/products\/[0-9a-f-]{36}\/photos$/.test(c.req.path) ? mailBody(c, next) : smallBody(c, next)));
  api.use("*", sameOriginJson);
  api.use("*", loadAuth);
  api.use("*", readOnlyViewAs);
  // every change made through an API key is written to the audit log with the key's name ("changed by Grok")
  api.use("*", async (c, next) => {
    await next();
    const k = c.var.auth?.apiKey;
    const m = c.req.method;
    if (k && m !== "GET" && m !== "HEAD" && c.res.status < 400) {
      await audit(c.var.auth!.user.id, "api_key.write", logPath(c.req.path), { key: k.name, keyId: k.id, method: m, path: logPath(c.req.path), status: c.res.status });
    }
  });
  api.use("*", async (c, next) => {
    await next();
    // a route that sets its own caching (private product photos) keeps it
    if (!c.res.headers.get("Cache-Control")) c.header("Cache-Control", "no-store");
  });
  api.get("/health", (c) => c.json({ ok: true }));
  api.route("/auth", authRoutes);
  api.route("/auth/push", pushAuthRoutes);
  // OAuth for the MCP connector: the consent page's API, and the person's own connected apps (before /me)
  api.route("/oauth", oauthApiRoutes);
  api.route("/me/oauth-grants", oauthMeRoutes);
  api.route("/me", meRoutes);
  api.route("/view-as", viewAsRoutes);
  api.route("/notifications", notificationRoutes);
  api.use("/admin/*", requireStaff);
  api.route("/admin/integrations", integrationRoutes);
  api.route("/admin/email", emailRoutes);
  api.route("/admin/workflows", workflowRoutes);
  api.route("/admin/queues", queueRoutes);
  api.route("/admin/contract-types", contractTypeRoutes);
  api.route("/admin/vendors", vendorRoutes);
  api.route("/admin/api-keys", apiKeyRoutes);
  api.route("/openapi.json", openApiRoutes);
  // Claude through MCP: Bearer API key only (the route refuses a cookie session)
  api.route("/mcp", mcpRoutes(() => app));
  api.route("/newsletter", newsletterRoutes);
  api.route("/reports", reportRoutes);
  api.route("/admin/itcloud", itcloudRoutes);
  api.route("/admin/rmm-datto", dattoAdminRoutes);
  api.route("/rmm", rmmDeviceRoutes);
  api.route("/admin/unifi", unifiAdminRoutes);
  api.route("/vendor-invoices", vendorInvoiceRoutes);
  api.route("/unifi", unifiRoutes);
  api.route("/itdr", itdrRoutes);
  api.route("/itdr", itdrAlertRoutes);
  api.route("/itdr", itdrResponseRoutes);
  api.route("/itdr", itdrRetroRoutes);
  api.route("/itdr/v2", itdr2Routes);
  api.route("/hexapulse", hexapulseRoutes);
  api.route("/agent", agentApiRoutes);
  api.route("/admin/inky", inkyAdminRoutes);
  api.route("/admin/inky-ms", inkyQuarantineAdminRoutes);
  api.route("/inky/ms", inkyQuarantineRoutes);
  api.route("/inky", inkyRoutes);
  api.route("/graphify", graphifyRoutes);
  api.route("/admin/uniview", univiewAdminRoutes);
  api.route("/admin/obsidian", obsidianAdminRoutes);
  api.route("/uniview", univiewRoutes);
  api.route("/admin/phone", phoneAdminRoutes);
  api.route("/phone", phoneRoutes);
  api.route("/admin/client-classes", classRoutes);
  api.route("/admin/ticket-setup", ticketSetupRoutes);
  api.route("/admin/mail-intake", mailIntakeAdminRoutes);
  api.route("/admin/projects-to-tickets", projToTicketRoutes);
  api.route("/mail-intake", mailIntakeRoutes);
  api.route("/admin", adminRoutes);
  api.use("/messages/*", requireStaff);
  api.route("/store", storeRoutes);
  api.route("/quotes", quoteRoutes);
  api.route("/sales", salesRoutes);
  api.route("/opps", oppsRoutes);
  api.route("/orders", orderRoutes);
  api.route("/fleet", fleetRoutes);
  api.route("/process-map", processMapRoutes);
  api.route("/vendor-payments", vendorPaymentRoutes);
  api.route("/cash-flow", cashFlowRoutes);
  api.route("/cost-check", costCheckRoutes);
  api.route("/pipeline", pipelineRoutes);
  api.route("/sops", sopRoutes);
  api.route("/kb", kbRoutes);
  api.use("/search", requireStaff);
  api.route("/search", searchRoutes);
  api.route("/projects", projectsRoutes);
  api.route("/proj", projRoutes);
  api.route("/my-notes", myNotesRoutes);
  api.route("/planned-tickets", plannedTicketRoutes);
  api.route("/services", serviceRoutes);
  api.route("/planning", planningRoutes);
  // VoIP.ms calls this one (secret token, no session); the rest is for technicians
  api.route("/sms/hook", smsHookRoutes);
  api.route("/sms", smsRoutes);
  api.route("/outlook", outlookRoutes);
  api.route("/microsoft", microsoftRoutes);
  api.route("/meetings", meetingRoutes);
  api.route("/breakroom", breakroomRoutes);
  api.use("/client-email/*", requireStaff);
  api.route("/client-email", clientEmailRoutes);
  api.route("/crm", crmRoutes);
  api.route("/hour-banks", hourBankRoutes);
  // Stripe calls this one (signed, no session)
  api.route("/stripe/hook", stripeHookRoutes);
  // the "Pay online" link of an invoice email (signed, no session)
  api.route("/pay", payRoutes);
  // the automatic card payment of a contract: its public page (signed link) and the staff routes
  api.route("/autopay", autopayRoutes);
  // the client portal: its own company's invoices and contracts
  api.route("/client-billing", clientBillingRoutes);
  api.route("/client-integrations", clientIntegrationRoutes);
  api.route("/admin/client-integrations", adminClientIntegrationRoutes);
  api.route("/admin/own-integrations", ownIntegrationRoutes);
  api.route("/client-google", clientGoogleRoutes);
  api.route("/client-o365", clientO365Routes);
  api.route("/client-quarantine", clientQuarantineRoutes);
  api.route("/billing/email", billingMailRoutes);
  api.route("/billing", billingRoutes);
  api.route("/billables", billablesRoutes);
  api.route("/time", timeRoutes);
  api.route("/hr", hrRoutes);
  api.route("/chat", chatRoutes);
  // Dashboard TV: the lobby screen's bots (public display and report links use secret keys; the rest needs tv.view / tv.manage)
  api.route("/tv", tvRoutes);
  // Technical TV dashboard (own display key)
  api.route("/noc", nocRoutes);
  api.route("/assistant", assistantRoutes);
  api.route("/messages", messageRoutes);
  api.route("/board", boardRoutes);
  api.route("/portal", portalRoutes);
  api.route("/portal", portalCompanyRoutes);
  // the delegated technicians of a self-managed company (their own tickets only)
  api.route("/portal/delegate", delegateRoutes);
  api.route("/portal/grid", clientGridRoutes);
  api.use("/dashboard/*", requireStaff);
  api.route("/dashboard", dashboardRoutes);
  api.use("/tickets/*", requireStaff);
  api.use("/tickets", requireStaff);
  api.route("/tickets", ticketRoutes);
  api.use("/ticket-boards/*", requireStaff);
  api.use("/ticket-boards", requireStaff);
  api.route("/ticket-boards", ticketBoardRoutes);
  api.use("/dashboards/*", requireStaff);
  api.use("/dashboards", requireStaff);
  api.route("/dashboards", dashboardsRoutes);
  api.all("*", (c) => c.json({ error: "not_found" }, 404));

  api.onError((err, c) => {
    if (err instanceof HTTPException) {
      // an MCP client that gets a 401 learns where to sign in (RFC 9728)
      if (err.status === 401 && c.req.path === "/api/mcp") {
        const b = baseUrl(c);
        if (b) c.header("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(b)}"`);
      }
      const fields = Array.isArray(err.cause) ? err.cause : undefined;
      return c.json({ error: err.message, ...(fields ? { fields } : {}) }, err.status);
    }
    // Flotte: database errors carry the query values (coordinates), so only the name or code is logged
    if (c.req.path.startsWith("/api/fleet")) {
      const x = err as { code?: unknown; name?: unknown } | null;
      console.error("[api]", c.req.method, logPath(c.req.path), String(x?.code ?? x?.name ?? "error").slice(0, 40));
    } else console.error("[api]", c.req.method, logPath(c.req.path), err);
    return c.json({ error: "server_error" }, 500);
  });

  // OAuth discovery, registration, authorization, token and revocation: public, outside /api (see routes/oauth.ts)
  app.route("/", oauthPublicRoutes);
  app.route("/api", api);

  // Production: serve the built SPA from ./dist with an index.html fallback.
  const dist = path.join(config.root, "dist");
  if (fs.existsSync(path.join(dist, "index.html"))) {
    const indexHtml = fs.readFileSync(path.join(dist, "index.html"), "utf8");
    app.use(
      "/assets/*",
      serveStatic({
        root: path.relative(process.cwd(), dist),
        onFound: (_p, c) => {
          c.header("Cache-Control", "public, max-age=31536000, immutable");
        },
      }),
    );
    // Other files and the page itself: always revalidated, so an update shows
    // up right away (the hashed /assets above stay cached for a year)
    const files = serveStatic({
      root: path.relative(process.cwd(), dist),
      onFound: (_p, c) => {
        c.header("Cache-Control", "no-cache");
      },
    });
    // only real files (a name with an extension): a page address such as /tv must be the app's page,
    // never a folder of dist served as its index.html (dist/tv/ is the lobby screen, reached by /tv/index.html)
    app.use("*", (c, next) => (/\.[a-z0-9]+$/i.test(c.req.path) ? files(c, next) : next()));
    app.get("*", (c) => {
      c.header("Cache-Control", "no-cache");
      return c.html(indexHtml);
    });
  }

  return app;
}
