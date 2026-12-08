import { useTranslation } from "react-i18next";
import type { TenantView } from "@shared/itdr";
import { Button } from "@/components/ui/button";
import { Empty } from "./shared2";

/** Pages that need one tenant: ask to pick one (buttons) when "all tenants" is selected */
export function TenantNeeded({ tenants, onPick }: { tenants: TenantView[]; onPick: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl border bg-card/60 p-4">
      <Empty>{t("itdr2.pickTenant")}</Empty>
      <div className="flex flex-wrap justify-center gap-2 pb-4">
        {tenants.map((x) => (
          <Button key={x.id} variant="outline" size="sm" onClick={() => onPick(x.id)}>
            {x.name}
          </Button>
        ))}
      </div>
    </div>
  );
}
