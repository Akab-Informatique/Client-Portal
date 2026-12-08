import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { CaPolicy, TenantView } from "@shared/itdr";
import { api } from "@/lib/api";
import { useErrorText } from "@/pages/itdr/shared";
import { TenantNeeded } from "./TenantNeeded";
import { ALL, Empty, Panel, Pill, Scroll, TD, TH, listOf, type Tone } from "./shared2";

const STATE: Record<CaPolicy["state"], Tone> = { enabled: "green", enabledForReportingButNotEnforced: "yellow", disabled: "grey" };

/** Conditional access policies read by V1 (GET /api/itdr/tenants/:t/policies) */
export function PoliciesTab({ tenant, tenants, onPick }: { tenant: string; tenants: TenantView[]; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const q = useQuery({ queryKey: ["itdr2", "policies", tenant], queryFn: () => api.get<unknown>(`/itdr/tenants/${encodeURIComponent(tenant)}/policies`), enabled: tenant !== ALL });
  if (tenant === ALL) return <TenantNeeded tenants={tenants} onPick={onPick} />;
  const rows = listOf<CaPolicy>(q.data, "policies");
  const yn = (b: boolean) => <Pill tone={b ? "green" : "grey"}>{b ? t("itdr2.yes") : t("itdr2.no")}</Pill>;
  return (
    <Panel title={t("itdr2.policies.title")}>
      {q.isLoading && <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />}
      {q.error != null && <Empty>{errText(q.error)}</Empty>}
      {!q.isLoading && !q.error && rows.length === 0 && <Empty>{t("itdr2.policies.none")}</Empty>}
      {rows.length > 0 && (
        <Scroll>
          <table className="w-full min-w-[640px]">
            <thead className="border-b">
              <tr>
                {["name", "state", "legacy", "mfa", "all"].map((c) => (
                  <th key={c} className={TH}>
                    {t(`itdr2.policies.col.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className={`${TD} text-sm font-medium`}>{p.name}</td>
                  <td className={TD}>
                    <Pill tone={STATE[p.state] ?? "grey"}>{t(`itdr2.policies.state.${p.state}`)}</Pill>
                  </td>
                  <td className={TD}>{yn(p.blocksLegacy)}</td>
                  <td className={TD}>{yn(p.requiresMfa)}</td>
                  <td className={TD}>{yn(p.appliesToAll)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
    </Panel>
  );
}
