import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CornerDownRight, LayoutList } from "lucide-react";
import { api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";

type Own = "on" | "off" | null;
type State = { needsSetup: boolean; canOptOut: boolean; own: Own; effective: boolean; inheritedFrom: { id: string; name: string } | null; children: { id: string; name: string; own: Own; effective: boolean }[] };

/** CRM › client › Portail client: mark the company as using the custom ticket interface (inherited by its children, a child may opt out) */
export function CustomTicketUiCard({ clientId }: { clientId: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const key = ["crm", "client", clientId, "custom-ticket-ui"];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<State>(`/crm/clients/${clientId}/custom-ticket-ui`), enabled: can("crm.view") });
  const save = useMutation({
    mutationFn: (value: Own) => api.put(`/crm/clients/${clientId}/custom-ticket-ui`, { value }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["crm", "client", clientId] });
      toast.success(t("crm.customUi.saved"));
    },
    onError: () => toast.error(t("common.error", { defaultValue: "Error" })),
  });
  if (!data) return null;
  const current = data.own ?? "inherit";
  const text = data.own === "off" || !data.effective ? t("crm.customUi.off") : data.own === "on" ? t("crm.customUi.on") : data.inheritedFrom ? t("crm.customUi.onInherited", { name: data.inheritedFrom.name }) : t("crm.customUi.on");
  return (
    <section className="glass space-y-3 rounded-2xl border p-4">
      <div className="flex items-center gap-2">
        <LayoutList className="size-4 text-primary" />
        <h3 className="text-sm font-semibold">{t("crm.customUi.title")}</h3>
        <span className={cn("ml-auto rounded-full border px-2 py-0.5 text-xs", data.effective ? "border-primary/50 text-primary" : "text-muted-foreground")}>{text}</span>
      </div>
      <p className="text-xs text-muted-foreground">{t("crm.customUi.help")}</p>
      {can("admin.clients") && (
        <select
          value={current}
          disabled={save.isPending}
          onChange={(e) => save.mutate(e.target.value === "inherit" ? null : (e.target.value as "on" | "off"))}
          className="h-9 w-full max-w-xs rounded-md border bg-transparent px-2 text-sm"
        >
          <option value="inherit" className="bg-background">{t("crm.customUi.inherit")}</option>
          <option value="on" className="bg-background">{t("crm.customUi.forceOn")}</option>
          {data.canOptOut && <option value="off" className="bg-background">{t("crm.customUi.forceOff")}</option>}
        </select>
      )}
      {data.needsSetup && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-300">{t("crm.customUi.needsSetup")}</p>}
      {data.children.length > 0 && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">{t("crm.customUi.children")}</p>
          <ul className="space-y-1">
            {data.children.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-lg border px-2.5 py-1 text-sm">
                <CornerDownRight className="size-3.5 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className={cn("text-xs", c.effective ? "text-primary" : "text-muted-foreground")}>{c.effective ? t("crm.customUi.on") : t("crm.customUi.off")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
