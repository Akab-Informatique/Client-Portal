import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Building2, Check, ChevronsUpDown, Plus } from "lucide-react";
import type { TenantView } from "@shared/itdr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** green = collected fine, amber = last collection failed, red = not ready / off */
export function tenantDot(x: TenantView): string {
  if (!x.ready || !x.enabled) return "bg-red-400";
  if (x.lastError) return "bg-amber-400";
  return "bg-emerald-400";
}

export function tenantLabel(x: TenantView, own: string): string {
  return x.kind === "own" ? `${own} · ${x.name}` : x.clientName ? `${x.name} · ${x.clientName}` : x.name;
}

export function TenantSwitcher({ tenants, value, onChange, canManage, onLink }: { tenants: TenantView[]; value: string; onChange: (id: string) => void; canManage: boolean; onLink: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const cur = tenants.find((x) => x.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-10 w-full justify-between gap-2 sm:w-72" aria-label={t("itdr.tenant.label")}>
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="size-4 shrink-0 text-muted-foreground" />
            {cur && <span className={cn("size-2 shrink-0 rounded-full", tenantDot(cur))} />}
            <span className="truncate">{cur ? tenantLabel(cur, t("itdr.tenant.own")) : t("itdr.tenant.label")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {cur && cur.openAlerts > 0 && <Badge variant="outline" className={cn("px-1.5", cur.criticalAlerts > 0 ? "border-red-500/40 text-red-300" : "border-amber-500/40 text-amber-300")}>{cur.openAlerts}</Badge>}
            <ChevronsUpDown className="size-4 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))] p-1">
        {tenants.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t("itdr.tenant.empty")}</p>}
        <ul className="max-h-80 overflow-auto">
          {tenants.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(x.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent"
              >
                <span className={cn("size-2 shrink-0 rounded-full", tenantDot(x))} title={!x.ready ? t("itdr.tenant.notReady") : x.lastError ? t("itdr.tenant.error") : t("itdr.tenant.ok")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{tenantLabel(x, t("itdr.tenant.own"))}</span>
                  {x.domain && <span className="block truncate text-xs text-muted-foreground">{x.domain}</span>}
                </span>
                {x.openAlerts > 0 && <Badge variant="outline" className={cn("px-1.5", x.criticalAlerts > 0 ? "border-red-500/40 text-red-300" : "border-amber-500/40 text-amber-300")} title={t("itdr.tenant.alerts", { count: x.openAlerts })}>{x.openAlerts}</Badge>}
                {x.id === value && <Check className="size-4 text-[color:var(--gold)]" />}
              </button>
            </li>
          ))}
        </ul>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onLink();
            }}
            className="mt-1 flex w-full items-center gap-2 rounded-md border-t px-2.5 py-2 text-left text-sm text-[color:var(--gold)] hover:bg-accent"
          >
            <Plus className="size-4" />
            {t("itdr.tenant.linkNew")}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
