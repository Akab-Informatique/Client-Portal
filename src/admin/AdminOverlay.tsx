import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Activity, ArrowLeft, Briefcase, Building2, ChevronRight, Clock, FileText, History, Inbox, KeyRound, ListChecks, ListOrdered, Mail, PlugZap, Receipt, ShieldCheck, Tags, Ticket, Truck, Users, Workflow, X, type LucideIcon } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { PermissionKey } from "@shared/permissions";
import { ActivitySection, RolesSection, StaffSection } from "./sections";
import { IntegrationsSection } from "./IntegrationsSection";
import { EmailSection } from "./EmailSection";
import { BillingSection } from "./BillingSection";
import { NotificationBell } from "@/components/NotificationBell";
import { ContractTypesSection } from "./ContractTypesSection";
import { VendorsSection } from "./VendorsSection";
import { ApiKeysSection } from "./ApiKeysSection";
import { TimeExpenseSection } from "./TimeExpenseSection";
import { WorkflowsSection } from "./WorkflowsSection";
import { QueuesSection } from "./QueuesSection";
import { ClassesSection } from "./ClassesSection";
import { TicketSetupSection } from "./TicketSetupSection";
import { MailIntakeSection } from "./MailIntakeSection";
import { PipelineSection } from "./PipelineSection";
import { ClientAccessSection } from "./ClientAccess";
import { HealthSection } from "./HealthSection";
import { ClientIntegrationsSection } from "./ClientIntegrationsSection";

type Section = { key: string; labelKey: string; icon: LucideIcon; permission: PermissionKey[]; render: () => React.ReactNode };

const SECTIONS: Section[] = [
  { key: "staff", labelKey: "admin.sections.staff", icon: Users, permission: ["admin.staff"], render: () => <StaffSection /> },
  { key: "clients", labelKey: "admin.sections.clients", icon: Building2, permission: ["admin.clients"], render: () => <ClientAccessSection /> },
  { key: "billing", labelKey: "admin.sections.billing", icon: Receipt, permission: ["admin.billing"], render: () => <BillingSection /> },
  { key: "contracttypes", labelKey: "admin.sections.contracttypes", icon: FileText, permission: ["admin.billing"], render: () => <ContractTypesSection /> },
  { key: "apikeys", labelKey: "admin.sections.apikeys", icon: KeyRound, permission: ["admin.integrations"], render: () => <ApiKeysSection /> },
  { key: "vendors", labelKey: "admin.sections.vendors", icon: Truck, permission: ["admin.billing"], render: () => <VendorsSection /> },
  { key: "time", labelKey: "admin.sections.time", icon: Clock, permission: ["admin.billing"], render: () => <TimeExpenseSection /> },
  { key: "roles", labelKey: "admin.sections.roles", icon: ShieldCheck, permission: ["admin.roles"], render: () => <RolesSection /> },
  { key: "email", labelKey: "admin.sections.email", icon: Mail, permission: ["admin.email"], render: () => <EmailSection /> },
  { key: "integrations", labelKey: "admin.sections.integrations", icon: PlugZap, permission: ["admin.integrations"], render: () => <IntegrationsSection /> },
  { key: "mailintake", labelKey: "admin.sections.mailintake", icon: Inbox, permission: ["outlook.anyMailbox"], render: () => <MailIntakeSection /> },
  { key: "ticketsetup", labelKey: "admin.sections.ticketsetup", icon: Ticket, permission: ["admin.tickets"], render: () => <TicketSetupSection /> },
  { key: "classes", labelKey: "admin.sections.classes", icon: Tags, permission: ["admin.classes"], render: () => <ClassesSection /> },
  { key: "queues", labelKey: "admin.sections.queues", icon: ListOrdered, permission: ["admin.queues"], render: () => <QueuesSection /> },
  { key: "pipeline", labelKey: "admin.sections.pipeline", icon: ListChecks, permission: ["pipeline.manage"], render: () => <PipelineSection /> },
  { key: "workflows", labelKey: "admin.sections.workflows", icon: Workflow, permission: ["admin.workflows"], render: () => <WorkflowsSection /> },
  { key: "clientintegrations", labelKey: "admin.sections.clientintegrations", icon: Building2, permission: ["admin.clients"], render: () => <ClientIntegrationsSection /> },
  { key: "health", labelKey: "admin.sections.health", icon: Activity, permission: ["admin.staff", "admin.integrations"], render: () => <HealthSection /> },
  {
    key: "activity",
    labelKey: "admin.sections.activity",
    icon: History,
    permission: ["admin.staff", "admin.clients", "admin.roles", "admin.integrations", "admin.email", "admin.workflows", "admin.queues", "admin.classes", "admin.tickets"],
    render: () => <ActivitySection />,
  },
];

/**
 * The settings are one home page of groups (named like the main menu) and one page per setting; no side menu.
 * A group with several settings shows them as tabs on each of its pages. API keys sit with the integrations.
 */
type Group = { id: string; labelKey: string; icon: LucideIcon; keys: string[] };
const GROUPS: Group[] = [
  { id: "people", labelKey: "admin.groups.people", icon: Users, keys: ["staff", "clients", "roles"] },
  { id: "operations", labelKey: "admin.groups.operations", icon: Briefcase, keys: ["ticketsetup", "queues", "classes", "workflows", "pipeline", "mailintake", "time"] },
  { id: "accounting", labelKey: "admin.groups.accounting", icon: Receipt, keys: ["billing", "contracttypes", "vendors"] },
  { id: "communications", labelKey: "admin.groups.communications", icon: Mail, keys: ["email"] },
  { id: "integrations", labelKey: "admin.groups.integrations", icon: PlugZap, keys: ["integrations", "clientintegrations", "apikeys"] },
  { id: "system", labelKey: "admin.groups.system", icon: Activity, keys: ["health", "activity"] },
];

/**
 * Admin settings as a full-screen overlay on top of the app (URL: ?admin=<section>; ?admin=home is the home page of groups),
 * so it never replaces the technician's current page.
 */
export function AdminOverlay({ section }: { section: string | null }) {
  const { t } = useTranslation();
  const can = useCan();
  const [, setParams] = useSearchParams();
  const allowed = SECTIONS.filter((s) => can(...s.permission));
  const open = section !== null && allowed.length > 0;
  const byKey = new Map(allowed.map((x) => [x.key, x]));
  const active = section ? byKey.get(section) : undefined;
  // the groups the person may see (a group with nothing allowed is left out)
  const groups = GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => byKey.has(k)) })).filter((g) => g.keys.length);
  const groupOfActive = groups.find((g) => g.keys.includes(active?.key ?? ""));

  const go = (key: string | null) =>
    setParams((p) => {
      if (key) p.set("admin", key);
      else p.delete("admin");
      p.delete("integration");
      p.delete("template");
      p.delete("tab");
      return p;
    });

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && go(null)}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content asChild forceMount aria-describedby={undefined} onOpenAutoFocus={(e) => e.preventDefault()}>
              <motion.div
                className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-3xl border bg-background shadow-2xl outline-none sm:inset-4 lg:inset-6"
                initial={{ opacity: 0, scale: 0.97, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: 10 }}
                transition={{ type: "spring", bounce: 0.12, duration: 0.45 }}
              >
                <header className="flex shrink-0 items-center gap-3 border-b px-5 py-3 sm:px-8">
                  <button type="button" onClick={() => go("home")} className="flex items-center gap-3 rounded-lg text-left transition-opacity hover:opacity-80" aria-label={t("admin.home")}>
                    <LogoMark className="h-7" />
                    <div>
                      <DialogPrimitive.Title className="font-display text-base font-bold leading-tight">{t("admin.title")}</DialogPrimitive.Title>
                      <p className="hidden text-xs text-muted-foreground sm:block">{t("admin.subtitle")}</p>
                    </div>
                  </button>
                  {active && (
                    <nav className="ml-2 hidden items-center gap-1.5 text-sm text-muted-foreground md:flex" aria-label="breadcrumb">
                      <ChevronRight className="size-4" />
                      {groupOfActive && <span>{t(groupOfActive.labelKey)}</span>}
                      {groupOfActive && <ChevronRight className="size-4" />}
                      <span className="font-medium text-foreground">{t(active.labelKey)}</span>
                    </nav>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <NotificationBell />
                    <DialogPrimitive.Close className="flex size-9 items-center justify-center rounded-full border bg-card text-muted-foreground transition-colors hover:border-[color:var(--gold)]/50 hover:text-foreground" aria-label={t("common.close")}>
                      <X className="size-4" />
                    </DialogPrimitive.Close>
                  </div>
                </header>

                <div className="flex-1 overflow-y-auto scrollbar-thin">
                  <AnimatePresence mode="wait">
                    <motion.div key={active?.key ?? "home"} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }} className="mx-auto max-w-6xl p-5 sm:p-8">
                      {active ? (
                        <>
                          <button type="button" onClick={() => go("home")} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
                            <ArrowLeft className="size-4" /> {t("admin.backToSettings")}
                          </button>
                          {groupOfActive && groupOfActive.keys.length > 1 && (
                            <div className="mb-6 flex flex-wrap gap-1 border-b" role="tablist" aria-label={t(groupOfActive.labelKey)}>
                              {groupOfActive.keys.map((k) => {
                                const x = byKey.get(k)!;
                                const on = k === active.key;
                                return (
                                  <button
                                    key={k}
                                    type="button"
                                    role="tab"
                                    aria-selected={on}
                                    onClick={() => go(k)}
                                    className={cn("-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors", on ? "border-[color:var(--gold)] text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
                                  >
                                    <x.icon className={cn("size-4", on && "text-primary")} /> {t(x.labelKey)}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          {active.render()}
                        </>
                      ) : (
                        <Home groups={groups} byKey={byKey} go={go} />
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

/** The home page: every group with the settings it holds, each a tile with a few words on what it is for. */
function Home({ groups, byKey, go }: { groups: (Group & { keys: string[] })[]; byKey: Map<string, Section>; go: (key: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-8">
      <div>
        <h2 className="font-display text-2xl font-bold">{t("admin.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("admin.homeHint")}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {groups.map((g) => (
          <section key={g.id} className="rounded-2xl border bg-card/50 p-4">
            <h3 className="mb-3 flex items-center gap-2 px-1 font-display text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <g.icon className="size-4 text-primary" /> {t(g.labelKey)}
            </h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {g.keys.map((k) => {
                const x = byKey.get(k)!;
                return (
                  <button key={k} type="button" onClick={() => go(k)} className="group flex items-start gap-3 rounded-xl border bg-background/50 p-3 text-left transition-colors hover:border-[color:var(--gold)]/40 hover:bg-[color:var(--gold)]/5">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-grad-gold group-hover:text-[#1a1204]">
                      <x.icon className="size-[18px]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{t(x.labelKey)}</span>
                      <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{t(`admin.hints.${k}`)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
