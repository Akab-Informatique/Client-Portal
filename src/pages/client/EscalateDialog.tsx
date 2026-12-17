import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { LifeBuoy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useGridError, type Choice } from "./gridShared";

type Brief = { number: string; title: string; description: string; contact: string | null; contactEmail: string | null; contactPhone: string | null; priority: Choice };

/**
 * « Escalader à AKAB »: what the problem is (required), the priority, and how to reach the person involved. AKAB gets this in the
 * ticket with a recap of what was done so far (that recap is for our technicians only). From then on the client only sees « escalated ».
 */
export function EscalateDialog({ ticketId, open, onOpenChange, priorities, initialDescription, onDone }: { ticketId: number; open: boolean; onOpenChange: (o: boolean) => void; priorities: Choice[]; initialDescription?: string; onDone: () => void }) {
  const { t } = useTranslation();
  const fail = useGridError();
  const brief = useQuery({ queryKey: ["grid", "ticket", ticketId], queryFn: () => api.get<Brief>(`/portal/grid/tickets/${ticketId}`), enabled: open });
  const [priority, setPriority] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [description, setDescription] = useState("");
  useEffect(() => {
    if (!open || !brief.data) return;
    setPriority(brief.data.priority.key);
    setEmail(brief.data.contactEmail ?? "");
    setPhone(brief.data.contactPhone ?? "");
    setDescription(initialDescription ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, brief.data?.number]);
  const send = useMutation({
    mutationFn: () => api.post(`/portal/grid/tickets/${ticketId}/escalate`, { description, priority: priority || undefined, email: email || undefined, phone: phone || undefined }),
    onSuccess: () => {
      toast.success(t("clientGrid.escalateDone"));
      onOpenChange(false);
      onDone();
    },
    onError: fail,
  });
  const d = brief.data;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LifeBuoy className="size-5 text-primary" /> {t("clientGrid.escalateDialog.title")}
          </DialogTitle>
          <DialogDescription>{d ? `${d.number} · ${d.title}` : "…"}</DialogDescription>
        </DialogHeader>
        {!d ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="esc-desc">{t("clientGrid.escalateDialog.problem")}</Label>
              <Textarea id="esc-desc" rows={5} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("clientGrid.escalateDialog.problemPlaceholder")} autoFocus />
            </div>
            <div className="space-y-1">
              <Label htmlFor="esc-prio">{t("clientGrid.escalateDialog.priority")}</Label>
              <select id="esc-prio" value={priority} onChange={(e) => setPriority(e.target.value)} className="h-9 w-full rounded-md border bg-transparent px-2 text-sm">
                {priorities.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-lg border p-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">{t("clientGrid.escalateDialog.reach", { name: d.contact ?? "—" })}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="esc-mail">{t("clientGrid.escalateDialog.email")}</Label>
                  <Input id="esc-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="esc-phone">{t("clientGrid.escalateDialog.phone")}</Label>
                  <Input id="esc-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{t("clientGrid.escalateDialog.after")}</p>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!d || description.trim().length < 3 || send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? <Loader2 className="size-4 animate-spin" /> : <LifeBuoy className="size-4" />} {t("clientGrid.escalateDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
