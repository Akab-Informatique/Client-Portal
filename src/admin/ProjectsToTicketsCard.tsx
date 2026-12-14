import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, SearchCheck, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useConfirm } from "@/components/ConfirmDialog";
import { Card } from "./BillingSection";

type Row = {
  system: "new" | "archive";
  id: string;
  number: string;
  name: string;
  client: string;
  status: string;
  targetKind: string;
  tasks: { done: number; total: number };
  notes: number;
  files: number;
  charges: { total: number; locked: number };
  time: { entries: number; hours: number };
  billingLines: { sourceId: string; status: string; amountCents: number }[];
  bank: { mode: string; bought: number; used: number; left: number };
  hoursBefore: number;
  hoursAfter: { ticket: number; bankBought: number; total: number; billedFlag: boolean };
  balanced: boolean;
  skipped: boolean;
  warnings: string[];
};
type Plan = { rows: Row[]; totals: { toConvert: number; tasks: number; notes: number; files: number; charges: number; timeHours: number; billingLines: number; hoursBefore: number; hoursAfter: number; balanced: boolean } };
type Result = { converted: { number: string; name: string; ticketId: number; ticketNumber: string; hours: number; billingLinesKept: boolean }[]; failures: { number: string; error: string }[] };

const money = (c: number) => (c / 100).toLocaleString(undefined, { style: "currency", currency: "CAD" });

/** Temporary: projects become long-term tickets. Dry run first, then the conversion. */
export function ProjectsToTicketsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const plan = useQuery({ queryKey: ["admin", "projects-to-tickets"], queryFn: () => api.get<Plan>("/admin/projects-to-tickets/plan"), enabled: false });
  const apply = useMutation({
    mutationFn: () => api.post<Result>("/admin/projects-to-tickets/apply", { confirm: true }),
    onSuccess: (r) => {
      toast.success(t("projTicket.done", { count: r.converted.length }));
      if (r.failures.length) toast.error(t("projTicket.failures", { list: r.failures.map((f) => `${f.number} (${f.error})`).join(" · ") }));
      qc.setQueryData(["admin", "projects-to-tickets", "result"], r);
      void plan.refetch();
      void qc.invalidateQueries({ queryKey: ["tickets"] });
      void qc.invalidateQueries({ queryKey: ["proj"] });
    },
    onError: () => toast.error(t("projTicket.failed")),
  });
  const result = qc.getQueryData<Result>(["admin", "projects-to-tickets", "result"]);
  const p = plan.data;
  return (
    <Card title={t("projTicket.title")} text={t("projTicket.text")}>
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" disabled={plan.isFetching} onClick={() => void plan.refetch()}>
          {plan.isFetching ? <Loader2 className="size-4 animate-spin" /> : <SearchCheck className="size-4" />} {t("projTicket.dry")}
        </Button>
        <Button
          variant="outline"
          disabled={apply.isPending || !p || p.totals.toConvert === 0}
          onClick={() => void confirm({ title: t("projTicket.confirmTitle"), description: t("projTicket.confirmText") }).then((ok) => ok && apply.mutate())}
        >
          {apply.isPending ? <Loader2 className="size-4 animate-spin" /> : <Ticket className="size-4" />} {t("projTicket.apply")}
        </Button>
      </div>
      {p && (
        <div className="space-y-3 border-t pt-3 text-sm">
          <p>{t("projTicket.totals", { toConvert: p.totals.toConvert, tasks: p.totals.tasks, notes: p.totals.notes, files: p.totals.files, charges: p.totals.charges, hours: p.totals.timeHours, lines: p.totals.billingLines })}</p>
          <p className={p.totals.balanced ? "font-medium text-emerald-400" : "font-medium text-amber-300"}>
            {t("projTicket.hoursCheck", { before: p.totals.hoursBefore, after: p.totals.hoursAfter })} — {p.totals.balanced ? t("projTicket.balanced") : t("projTicket.unbalanced")}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-muted-foreground">
                  {["cNumber", "cClient", "cStatus", "cTasks", "cNotes", "cFiles", "cCharges", "cTime", "cBilling", "cBefore", "cAfter", "cWarnings"].map((k) => (
                    <th key={k} className="px-2 py-1 font-medium">{t(`projTicket.${k}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.rows.map((r) => (
                  <tr key={`${r.system}:${r.id}`} className="border-t align-top">
                    <td className="px-2 py-1 whitespace-nowrap">{r.number}<div className="text-muted-foreground">{r.name}</div></td>
                    <td className="px-2 py-1">{r.client}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{r.status} → {r.targetKind}</td>
                    <td className="px-2 py-1">{r.tasks.done}/{r.tasks.total}</td>
                    <td className="px-2 py-1">{r.notes}</td>
                    <td className="px-2 py-1">{r.files}</td>
                    <td className="px-2 py-1">{r.charges.total}{r.charges.locked ? ` (${r.charges.locked} 🔒)` : ""}</td>
                    <td className="px-2 py-1">{r.time.hours} ({r.time.entries})</td>
                    <td className="px-2 py-1">{r.billingLines.map((l) => `${l.status} ${money(l.amountCents)}`).join(", ") || "—"}</td>
                    <td className="px-2 py-1">{r.hoursBefore} h</td>
                    <td className={`px-2 py-1 ${r.balanced ? "" : "text-amber-300"}`}>
                      {r.hoursAfter.total} h
                      <div className="text-muted-foreground">{t("projTicket.afterDetail", { ticket: r.hoursAfter.ticket, bought: r.bank.bought, used: r.bank.used, left: r.bank.left, billed: r.hoursAfter.billedFlag ? t("projTicket.yes") : t("projTicket.no") })}</div>
                    </td>
                    <td className="px-2 py-1 text-amber-300">{r.warnings.join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {result && (
        <div className="space-y-1 border-t pt-3 text-sm">
          <p className="font-medium">{t("projTicket.results")}</p>
          {result.converted.map((c) => (
            <p key={c.ticketId}>
              {c.number} → <a className="underline" href={`/pipeline?section=tickets&t=${c.ticketId}`}>{c.ticketNumber}</a> ({c.hours} h) — {c.billingLinesKept ? t("projTicket.kept") : t("projTicket.notKept")}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}
