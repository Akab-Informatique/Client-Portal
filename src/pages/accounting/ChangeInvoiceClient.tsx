import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeftRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/session";
import { money } from "@/pages/crm/shared";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

type Inv = { id: string; number: string; status: string; source?: string; paidCents?: number; totalCents: number; clientId?: string; company?: string; payments?: unknown[] };
type ClientRow = { id: string; name: string; active?: boolean; email?: string | null; billingEmail?: string | null };

/** Change the client of an invoice: it is voided (QuickBooks too) and made again for the right client. */
export function ChangeClientButton({ invoice, clientId, clientName, compact }: { invoice: Inv; clientId?: string; clientName?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const can = useCan();
  const [open, setOpen] = useState(false);
  if (!can("accounting.manage") || invoice.status === "voided" || (invoice.paidCents ?? 0) > 0 || (invoice.payments?.length ?? 0) > 0) return null;
  return (
    <>
      <Button type="button" size={compact ? "icon" : "sm"} variant="ghost" className={compact ? "size-7" : "h-7 text-xs"} onClick={() => setOpen(true)} title={t("invChange.action")}>
        <ArrowLeftRight className="size-3.5" /> {!compact && t("invChange.action")}
      </Button>
      {open && <ChangeClientDialog invoice={invoice} clientId={clientId ?? invoice.clientId} clientName={clientName ?? invoice.company ?? ""} onClose={() => setOpen(false)} />}
    </>
  );
}

function ChangeClientDialog({ invoice, clientId, clientName, onClose }: { invoice: Inv; clientId?: string; clientName: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [find, setFind] = useState("");
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [day, setDay] = useState(today());
  const [send, setSend] = useState(false);
  const clients = useQuery({ queryKey: ["crm", "clients"], queryFn: () => api.get<ClientRow[]>("/crm/clients"), staleTime: 60_000 });
  const list = (clients.data ?? []).filter((c) => c.active !== false && c.id !== clientId);
  const matches = list.filter((c) => !find.trim() || norm(c.name).includes(norm(find))).slice(0, 10);
  const target = list.find((c) => c.id === picked);
  const email = target ? target.billingEmail || target.email || "" : "";
  const errText = (e: unknown) => (e instanceof ApiError ? t(`invChange.errors.${e.code}`, { defaultValue: t("common.error") }) : t("common.error"));
  const make = useMutation({
    mutationFn: () => api.post<{ id: string }>("/crm/clients", { name: name.trim(), phone: phone.trim() }),
    onSuccess: async (c) => {
      await qc.invalidateQueries({ queryKey: ["crm", "clients"] });
      setPicked(c.id);
      setAdding(false);
      toast.success(t("invChange.addMade", { name: name.trim() }));
    },
    onError: (e) => toast.error(errText(e)),
  });
  const change = useMutation({
    mutationFn: () => api.post<{ newNumber: string; quickbooks: { sent: boolean; error?: string }; emailed: boolean; emailError?: string }>(`/crm/invoices/${invoice.id}/change-client`, { clientId: picked, issuedOn: day, sendEmail: send }),
    onSuccess: (r) => {
      void qc.invalidateQueries();
      if (r.quickbooks.error) toast.warning(t("invChange.doneQbError", { number: r.newNumber }));
      else toast.success(t("invChange.done", { number: r.newNumber }));
      if (send && !r.emailed) toast.error(t("invChange.emailFailed"));
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowLeftRight className="size-5 text-primary" /> {t("invChange.title", { number: invoice.number })}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{t("invChange.current", { client: clientName, total: money(invoice.totalCents, i18n.language) })}</p>
          <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("invChange.search")} className="h-8" />
          <ul className="max-h-44 overflow-y-auto rounded-lg border">
            {matches.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setPicked(c.id)} className={cn("w-full px-2 py-1 text-left text-sm hover:bg-accent/40", picked === c.id && "bg-[color:var(--gold)]/15 text-primary")}>
                  {c.name}
                </button>
              </li>
            ))}
          </ul>
          {!adding ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                setAdding(true);
                setName(find.trim());
              }}
            >
              {t("invChange.add")}
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("invChange.addName")} className="h-8 flex-1" />
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t("invChange.addPhone")} className="h-8 w-36" />
              <Button size="sm" className="h-8 text-xs" disabled={name.trim().length < 2 || phone.trim().length < 7 || make.isPending} onClick={() => make.mutate()}>
                {make.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("invChange.addMake", { name: name.trim() })}
              </Button>
            </div>
          )}
          <div className="space-y-1">
            <Label>{t("invChange.date")}</Label>
            <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="h-8 w-44" />
          </div>
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={send} onCheckedChange={setSend} /> {t("invChange.send")}
            </label>
            {send && target && <p className={cn("text-xs", email ? "text-muted-foreground" : "text-amber-300")}>{email ? t("invChange.sendTo", { email }) : t("invChange.sendNone")}</p>}
          </div>
          <p className="rounded-lg border border-amber-400/40 bg-amber-400/5 p-2 text-xs">{target ? t("invChange.explain", { number: invoice.number, client: target.name }) : t("invChange.explainNone")}</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105" disabled={!picked || !day || change.isPending} onClick={() => change.mutate()}>
            {change.isPending && <Loader2 className="size-4 animate-spin" />} {t("invChange.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
