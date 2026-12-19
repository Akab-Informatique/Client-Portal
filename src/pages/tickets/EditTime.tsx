import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useConfirm } from "@/components/ConfirmDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { hm, parseHm, type TicketContract } from "./shared";

export type TimeNote = {
  id: string;
  text: string;
  internalText?: string;
  hours?: number;
  billable?: boolean;
  offsetHours?: number;
  billedHours?: number;
  contractId?: string | null;
  workTypeId?: string | null;
  day?: string;
  overage?: "bill" | "extra" | "free" | "debt" | null;
};

const OVERAGES = ["bill", "extra", "free", "debt"] as const;

/**
 * Change a time entry of a ticket — every setting: hours, what is billed (it can be more than the hours worked), the contract it
 * is under, the type of work, the day, the notes — or delete it. Its technician can until their week is submitted and the time is
 * approved for invoicing; a manager any time before it is invoiced. The same entry on the timesheet follows.
 */
export function EditTimeDialog({ ticketId, note, contracts = [], ticketContractId = null, onClose }: { ticketId: number; note: TimeNote; contracts?: TicketContract[]; ticketContractId?: string | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const worked = note.hours ?? 0;
  const billedNow = note.billable === false ? 0 : (note.billedHours ?? Math.max(0, worked - (note.offsetHours ?? 0)));
  // the contract the entry is under: its own, else the ticket's
  const original = contracts.find((k) => (note.contractId ? k.sourceId === note.contractId : k.id === ticketContractId))?.id ?? "";
  const [hours, setHours] = useState(hm(worked));
  const [billable, setBillable] = useState(note.billable !== false);
  const [billed, setBilled] = useState(hm(billedNow));
  const [summary, setSummary] = useState(note.text);
  const [internal, setInternal] = useState(note.internalText ?? "");
  const [contractId, setContractId] = useState(original);
  const [day, setDay] = useState(note.day ?? "");
  const [workType, setWorkType] = useState(note.workTypeId ?? "");
  const [overage, setOverage] = useState<(typeof OVERAGES)[number] | "">(note.overage ?? "");
  const [needOver, setNeedOver] = useState(false);
  const { data: workTypes = [] } = useQuery({ queryKey: ["tickets", "work-types"], queryFn: () => api.get<{ value: string; label: string }[]>("/tickets/work-types"), staleTime: 10 * 60_000 });
  const contract = contracts.find((k) => k.id === contractId) ?? null;
  const h = parseHm(hours);
  const b = parseHm(billed);
  // an hours bank: past what is left, what becomes of the extra hours (this entry's own hours are free again while it is changed)
  const bank = contract?.mode === "banked" ? contract.bank : null;
  const over = bank && h ? Math.max(0, Math.round((h - (bank.left + (contractId === original ? worked : 0))) * 100) / 100) : 0;
  const askOver = Boolean(bank) && (over > 0 || needOver);
  const valid = h !== null && h > 0 && h <= 24 && (!billable || (b !== null && b >= 0 && b <= 100)) && summary.trim().length > 0 && (!askOver || overage !== "");
  const entryId = note.id.replace(/^t-/, "");
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["tickets"] });
    void qc.invalidateQueries({ queryKey: ["time"] });
    void qc.invalidateQueries({ queryKey: ["billables"] });
    onClose();
  };
  const errorText = (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "";
    return code === "timesheet_locked" ? t("timesheet.locked") : code === "entry_billed" ? t("timesheet.entryBilled") : code === "bank_over_choice_required" ? t("tickets.bank.choose") : code === "bank_over_no_debt" ? t("tickets.bank.debtHint") : t("common.error");
  };
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/tickets/${ticketId}/time/${entryId}`, {
        hours: h,
        billable,
        ...(billable ? { billedHours: b } : {}),
        summary,
        internal,
        ...(contractId !== original ? { contractId: contractId || null } : {}),
        ...(workType !== (note.workTypeId ?? "") ? { workTypeId: workType || null } : {}),
        ...(day && day !== note.day ? { date: day } : {}),
        ...(askOver && overage ? { overage } : {}),
      }),
    onSuccess: () => {
      toast.success(t("common.saved"));
      done();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "bank_over_choice_required") setNeedOver(true);
      toast.error(errorText(e));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/tickets/${ticketId}/time/${entryId}`),
    onSuccess: () => {
      toast.success(t("tickets.timer.entryDeleted"));
      done();
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const ask = () => void confirm({ title: t("tickets.timer.deleteEntry"), description: t("tickets.timer.deleteEntryText", { hours: hm(worked) }), confirmLabel: t("common.delete"), destructive: true }).then((ok) => ok && remove.mutate());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil className="size-5 text-primary" /> {t("tickets.timer.editEntry")}
          </DialogTitle>
          <DialogDescription>{t("tickets.timer.editEntryHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="et-hours">{t("timesheet.hours")}</Label>
              <Input id="et-hours" inputMode="numeric" className="font-mono" value={hours} onChange={(e) => setHours(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="et-billed">{t("tickets.timer.billedField")}</Label>
              <Input id="et-billed" inputMode="numeric" className="font-mono" disabled={!billable} value={billable ? billed : "0:00"} onChange={(e) => setBilled(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="et-day">{t("tickets.timer.workDay")}</Label>
              <Input id="et-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </div>
            {workTypes.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="et-type">{t("tickets.timer.workType")}</Label>
                <Select value={workType || "default"} onValueChange={(v) => setWorkType(v === "default" ? "" : v)}>
                  <SelectTrigger id="et-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="default">{t("tickets.timer.workTypeDefault")}</SelectItem>
                    {workTypes.map((w) => (
                      <SelectItem key={w.value} value={w.value}>
                        {w.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          {contracts.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="et-contract">{t("tickets.contractBilling.label")}</Label>
              <Select value={contractId} onValueChange={setContractId}>
                <SelectTrigger id="et-contract" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {contracts.map((k) => (
                    <SelectItem key={k.id} value={k.id}>
                      {k.name}
                      {k.shared && k.ownerName ? ` (${k.ownerName})` : ""}
                      {k.isDefault ? ` · ${t("tickets.contractBilling.default")}` : ""}
                      {k.prepaid ? ` · ${t("hourBank.prepaid")}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {contract && !contract.billed && contractId !== original && <p className="text-[11px] text-amber-300">{t("tickets.timer.contractNotBilled")}</p>}
            </div>
          )}
          {askOver && bank && (
            <div className="space-y-1.5 rounded-lg border border-sky-500/30 bg-sky-500/[0.06] p-2.5 text-xs">
              <p>
                {t("tickets.bank.left", { left: bank.left, available: bank.available })} {over > 0 && <span className="font-semibold text-amber-300">{t("tickets.bank.over", { over })}</span>}
              </p>
              <Select value={overage} onValueChange={(v) => setOverage(v as (typeof OVERAGES)[number])}>
                <SelectTrigger className="w-full" aria-label={t("tickets.bank.choose")}>
                  <SelectValue placeholder={t("tickets.bank.choose")} />
                </SelectTrigger>
                <SelectContent position="popper">
                  {(contract?.prepaid ? OVERAGES.filter((o) => o !== "debt") : OVERAGES).map((o) => (
                    <SelectItem key={o} value={o}>
                      {t(`tickets.bank.${o}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {overage && <p className="text-[11px] text-muted-foreground">{t(`tickets.bank.${overage}Hint`, { rate: ((bank.rateCents ?? 0) / 100).toLocaleString(i18n.language, { style: "currency", currency: "CAD" }) })}</p>}
            </div>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={billable} onCheckedChange={(v) => setBillable(v === true)} /> {t("tickets.timer.billable")}
          </label>
          <Textarea value={summary} rows={3} onChange={(e) => setSummary(e.target.value)} placeholder={t("tickets.timer.summary")} />
          <Textarea value={internal} rows={2} onChange={(e) => setInternal(e.target.value)} placeholder={t("tickets.timer.internal")} />
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" disabled={remove.isPending} onClick={ask}>
              {remove.isPending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} {t("common.delete")}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={!valid || save.isPending} className="bg-grad-gold font-semibold text-[#1a1204]">
                {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("common.save")}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
