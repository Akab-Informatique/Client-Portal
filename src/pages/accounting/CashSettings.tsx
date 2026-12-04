import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { money } from "@/pages/crm/shared";
import { CASH_KEY, type CashFlowData } from "./CashOverview";

/** Suivi du cash flow › Réglages: where the cash comes from (QuickBooks bank accounts or a typed balance), and the clients' usual delays. */
export function CashSettings() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const manage = useCan()("accounting.manage");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: CASH_KEY, queryFn: () => api.get<CashFlowData>("/cash-flow") });
  const [f, setF] = useState({ source: "quickbooks" as "quickbooks" | "manual", balance: "", ids: [] as string[], pay: "0", late: "14" });
  const s = q.data?.settings;
  useEffect(() => {
    if (!s) return;
    setF({ source: s.balanceSource, balance: String(s.balanceCents / 100), ids: s.bankAccountIds, pay: String(s.payDelayDays), late: String(s.lateDelayDays) });
  }, [s?.balanceSource, s?.balanceCents, s?.payDelayDays, s?.lateDelayDays, s?.bankAccountIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const save = useMutation({
    mutationFn: () =>
      api.put("/cash-flow/settings", {
        balanceSource: f.source,
        balance: Number(f.balance.replace(/[\s$]/g, "").replace(",", ".")) || 0,
        bankAccountIds: f.ids,
        payDelayDays: Math.max(0, Math.round(Number(f.pay) || 0)),
        lateDelayDays: Math.max(0, Math.round(Number(f.late) || 0)),
      }),
    onSuccess: () => {
      toast.success(t("cashFlow.settings.saved"));
      void qc.invalidateQueries({ queryKey: ["cash-flow"] });
    },
    onError: () => toast.error(t("cashFlow.settings.saveFailed")),
  });

  if (!q.data) return <Skeleton className="h-64 rounded-2xl" />;
  const all = q.data.cashNow.allAccounts;
  return (
    <form
      className="glass max-w-2xl space-y-5 rounded-2xl border p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (manage) save.mutate();
      }}
    >
      <h2 className="text-lg font-semibold">{t("cashFlow.settings.title")}</h2>
      {!manage && <p className="text-sm text-muted-foreground">{t("cashFlow.settings.readOnly")}</p>}

      <fieldset className="space-y-2" disabled={!manage}>
        <legend className="mb-1 text-sm font-medium">{t("cashFlow.settings.source")}</legend>
        {(["quickbooks", "manual"] as const).map((k) => (
          <label key={k} className={cn("flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm", f.source === k && "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/5")}>
            <input type="radio" name="cash-source" className="accent-[color:var(--gold)]" checked={f.source === k} onChange={() => set({ source: k })} />
            {t(k === "quickbooks" ? "cashFlow.settings.sourceQb" : "cashFlow.settings.sourceManual")}
          </label>
        ))}
      </fieldset>

      <div className="space-y-1">
        <Label htmlFor="cs-balance">{t("cashFlow.settings.balance")}</Label>
        <Input id="cs-balance" inputMode="decimal" className="max-w-56 tabular-nums" disabled={!manage} value={f.balance} onChange={(e) => set({ balance: e.target.value })} />
        <p className="text-xs text-muted-foreground">{t("cashFlow.settings.balanceHint")}</p>
      </div>

      {all.length > 0 && (
        <fieldset className="space-y-2" disabled={!manage}>
          <legend className="text-sm font-medium">{t("cashFlow.settings.accounts")}</legend>
          <ul className="divide-y rounded-xl border">
            {all.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Checkbox id={`acc-${a.id}`} checked={f.ids.includes(a.id)} onCheckedChange={(v) => set({ ids: v ? [...f.ids, a.id] : f.ids.filter((x) => x !== a.id) })} />
                <Label htmlFor={`acc-${a.id}`} className="flex flex-1 cursor-pointer items-center justify-between gap-3 font-normal">
                  <span className="truncate">{a.name}</span>
                  <span className="tabular-nums text-muted-foreground">{money(a.balanceCents, lang)}</span>
                </Label>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t("cashFlow.settings.accountsHint")}</p>
        </fieldset>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="cs-pay">{t("cashFlow.settings.payDelay")}</Label>
          <Input id="cs-pay" inputMode="numeric" disabled={!manage} value={f.pay} onChange={(e) => set({ pay: e.target.value.replace(/\D/g, "") })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="cs-late">{t("cashFlow.settings.lateDelay")}</Label>
          <Input id="cs-late" inputMode="numeric" disabled={!manage} value={f.late} onChange={(e) => set({ late: e.target.value.replace(/\D/g, "") })} />
        </div>
      </div>

      {manage && (
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("cashFlow.settings.save")}
        </Button>
      )}
    </form>
  );
}
