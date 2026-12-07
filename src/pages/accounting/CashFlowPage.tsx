import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CashBrief } from "./CashBrief";
import { CashActuals } from "./CashActuals";
import { CashCosts } from "./CashCosts";
import { CashDetected, DETECTIONS_KEY, type Detection } from "./CashDetected";
import { CashOverview, CASH_KEY, type CashFlowData } from "./CashOverview";
import { CashSettings } from "./CashSettings";
import { DropInvoice } from "./DropInvoice";
import { PayrollPlan } from "./PayrollPlan";
import { RecurringPayments } from "./RecurringPayments";
import { VendorBills } from "./VendorBills";

type Tab = "brief" | "overview" | "actuals" | "recurring" | "detected" | "costs" | "payroll" | "bills" | "drop" | "settings";

/** Comptabilité › Suivi du cash flow: cash now, twelve months ahead, recurring and detected spending, payroll, vendor bills. */
export function CashFlowPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const tabs: Tab[] = ["brief", "overview", "actuals", "recurring", "detected", "costs", ...(can("hr.manage") ? (["payroll"] as const) : []), "bills", "drop", "settings"];
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && tabs.includes(asked) ? asked : "brief";

  const overview = useQuery({ queryKey: CASH_KEY, queryFn: () => api.get<CashFlowData>("/cash-flow") });
  const detections = useQuery({ queryKey: DETECTIONS_KEY, queryFn: () => api.get<{ detectedAt: string | null; detections: Detection[] }>("/cash-flow/detections?auto=1") });
  const pending = detections.data?.detections.filter((d) => d.status === "pending").length ?? 0;

  const go = (next: Tab) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set("tab", next);
        if (next !== "overview") n.delete("month");
        return n;
      },
      { replace: true },
    );

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight">{t("cashFlow.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("cashFlow.subtitle")}</p>
      </header>

      <nav className="flex flex-wrap gap-1 border-b" role="tablist">
        {tabs.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => go(k)}
            className={cn(
              "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === k ? "border-[color:var(--gold)] text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {k === "costs" ? t("costCheck.tab") : k === "drop" ? t("vendorInvoice.tab") : t(`cashFlow.tabs.${k}`)}
            {k === "detected" && pending > 0 && <span className="rounded-full bg-[color:var(--gold)] px-1.5 text-xs font-semibold text-black">{pending}</span>}
          </button>
        ))}
      </nav>

      {tab === "brief" && <CashBrief />}
      {tab === "overview" && <CashOverview />}
      {tab === "actuals" && <CashActuals />}
      {tab === "recurring" && <RecurringPayments />}
      {tab === "detected" && <CashDetected connected={overview.data?.cashNow.connected ?? true} />}
      {tab === "costs" && <CashCosts />}
      {tab === "payroll" && <PayrollPlan />}
      {tab === "bills" && <VendorBills />}
      {tab === "drop" && <DropInvoice />}
      {tab === "settings" && <CashSettings />}
    </div>
  );
}
