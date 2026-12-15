import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Mail, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TemplateEditor } from "@/admin/EmailSection";
import { ApiError, api } from "@/lib/api";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";

type Settings = {
  templates: "inherit" | "custom" | "general";
  ticketReply: "inherit" | "on" | "off";
  hasParent: boolean;
  parentName: string | null;
  effective: { templates: "custom" | "general"; templatesFrom: string | null; ticketReply: boolean; ticketReplyFrom: string | null };
};
type TemplateRow = { key: string; edited: { fr: boolean; en: boolean } };

const SELECT = "h-9 w-full rounded-md border bg-transparent px-2 text-sm outline-none focus:ring-2 focus:ring-[color:var(--gold)]/40 disabled:opacity-60";

/**
 * CRM › client › Info › Courriels aux contacts: the new-ticket acknowledgement on / off, and the company's own email
 * templates (its children follow them unless they say otherwise). Reading needs crm.view, changing crm.edit.
 */
export function ClientEmailCard({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("crm.edit");
  const qc = useQueryClient();
  const base = `/client-email/${clientId}`;
  const [editing, setEditing] = useState<string | null>(null);
  const settings = useQuery({ queryKey: ["client-email", clientId], queryFn: () => api.get<Settings>(`${base}/settings`), enabled: can("crm.view") });
  const s = settings.data;
  const custom = s?.effective.templates === "custom" && s.templates === "custom";
  const templates = useQuery({ queryKey: ["client-email", clientId, "templates"], queryFn: () => api.get<TemplateRow[]>(`${base}/templates`), enabled: Boolean(custom) });
  const save = useMutation({
    mutationFn: (p: Partial<Pick<Settings, "templates" | "ticketReply">>) => api.put<Settings>(`${base}/settings`, p),
    onSuccess: (r) => {
      qc.setQueryData(["client-email", clientId], r);
      void qc.invalidateQueries({ queryKey: ["client-email", clientId, "templates"] });
      toast.success(t("clientEmail.saved"));
    },
    onError: (e) => toast.error(t(`clientEmail.errors.${e instanceof ApiError ? e.message : "generic"}`, { defaultValue: t("clientEmail.errors.generic") })),
  });
  if (!s) return null;
  const parent = s.parentName;

  return (
    <section className="glass space-y-4 rounded-2xl border p-4 lg:col-span-full">
      <div className="flex items-center gap-2">
        <Mail className="size-4 text-primary" />
        <h2 className="text-sm font-semibold">{t("clientEmail.title")}</h2>
      </div>
      <p className="text-xs text-muted-foreground">{t("clientEmail.hint")}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-xs text-muted-foreground">{t("clientEmail.reply.label")}</span>
          <select className={SELECT} disabled={!canEdit || save.isPending} value={s.ticketReply} onChange={(e) => save.mutate({ ticketReply: e.target.value as Settings["ticketReply"] })}>
            <option value="inherit" className="bg-background">{parent ? t("clientEmail.reply.inherit", { name: parent }) : t("clientEmail.reply.inheritTop")}</option>
            <option value="on" className="bg-background">{t("clientEmail.reply.on")}</option>
            <option value="off" className="bg-background">{t("clientEmail.reply.off")}</option>
          </select>
          <span className={cn("block text-xs", s.effective.ticketReply ? "text-emerald-400" : "text-amber-400")}>
            {t("clientEmail.reply.now", { state: s.effective.ticketReply ? t("clientEmail.reply.stateOn") : t("clientEmail.reply.stateOff") })}
            {s.effective.ticketReplyFrom && ` (${t("clientEmail.reply.from", { name: s.effective.ticketReplyFrom })})`}
          </span>
          <span className="block text-[11px] text-muted-foreground">{t("clientEmail.reply.workflowNote")}</span>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs text-muted-foreground">{t("clientEmail.templates.label")}</span>
          <select className={SELECT} disabled={!canEdit || save.isPending} value={s.templates} onChange={(e) => save.mutate({ templates: e.target.value as Settings["templates"] })}>
            <option value="inherit" className="bg-background">{parent ? t("clientEmail.templates.inherit", { name: parent }) : t("clientEmail.templates.inheritTop")}</option>
            <option value="custom" className="bg-background">{t("clientEmail.templates.custom")}</option>
            <option value="general" className="bg-background">{t("clientEmail.templates.general")}</option>
          </select>
          <span className="block text-xs text-muted-foreground">
            {t("clientEmail.templates.now", { state: s.effective.templates === "custom" ? t("clientEmail.templates.stateCustom") : t("clientEmail.templates.stateGeneral") })}
            {s.effective.templatesFrom && ` (${t("clientEmail.templates.from", { name: s.effective.templatesFrom })})`}
          </span>
        </label>
      </div>

      {custom && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-xs font-medium">{t("clientEmail.templates.list")}</p>
          <ul className="divide-y rounded-xl border">
            {(templates.data ?? []).map((tp) => {
              const own = tp.edited.fr || tp.edited.en;
              return (
                <li key={tp.key} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{t(`email.templates.names.${tp.key}`)}</span>
                  <span className={cn("rounded-full border px-2 py-0.5 text-[11px]", own ? "border-primary/50 text-primary" : "text-muted-foreground")}>{own ? t("clientEmail.templates.own") : t("clientEmail.templates.inherited")}</span>
                  {canEdit && (
                    <Button size="sm" variant="outline" onClick={() => setEditing(tp.key)}>
                      <Pencil className="mr-1.5 size-3.5" /> {t("clientEmail.templates.edit")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-muted-foreground">{t("clientEmail.templates.customHint")}</p>
        </div>
      )}

      <Dialog
        open={editing != null}
        onOpenChange={(o) => {
          if (!o) {
            setEditing(null);
            void qc.invalidateQueries({ queryKey: ["client-email", clientId, "templates"] });
          }
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? t("clientEmail.templates.editorTitle", { name: clientName, template: t(`email.templates.names.${editing}`) }) : ""}</DialogTitle>
            <DialogDescription className="sr-only">{t("clientEmail.hint")}</DialogDescription>
          </DialogHeader>
          {editing && <TemplateEditor tkey={editing} base={base} onBack={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}
