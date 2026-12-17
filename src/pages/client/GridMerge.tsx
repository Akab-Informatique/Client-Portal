import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { GitMerge, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useGridError } from "./gridShared";

type Target = { id: number; number: string; title: string; company: string; otherCompany: boolean };

/** Merge this ticket into another open one the person sees: the same company, or a parent / child company of the group */
export function GridMergeDialog({ ticketId, number, open, onOpenChange, onMerged }: { ticketId: number; number: string; open: boolean; onOpenChange: (o: boolean) => void; onMerged: (intoId: number) => void }) {
  const { t } = useTranslation();
  const fail = useGridError();
  const [q, setQ] = useState("");
  const [into, setInto] = useState<number | null>(null);
  const term = q.trim();
  const list = useQuery({
    queryKey: ["grid", "merge-targets", ticketId, term],
    queryFn: () => api.get<{ items: Target[] }>(`/portal/grid/tickets/${ticketId}/merge-targets?q=${encodeURIComponent(term)}`),
    enabled: open,
  });
  const targets = list.data?.items ?? [];
  const chosen = targets.find((x) => x.id === into) ?? null;
  const merge = useMutation({
    mutationFn: () => api.post<{ into: { id: number; number: string } }>(`/portal/grid/tickets/${ticketId}/merge`, { intoId: into }),
    onSuccess: (r) => {
      toast.success(t("clientGrid.merge.done", { number, into: r.into.number }));
      onOpenChange(false);
      onMerged(r.into.id);
    },
    onError: fail,
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setQ("");
          setInto(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="size-5 text-primary" /> {t("clientGrid.merge.title")}
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono text-primary">{number}</span> · {t("clientGrid.merge.text")}
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("clientGrid.merge.search")} className="pl-8" autoFocus />
        </div>
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {list.isLoading && (
            <li className="flex justify-center py-6">
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            </li>
          )}
          {!list.isLoading && targets.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">{t("clientGrid.merge.none")}</li>}
          {targets.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => setInto(x.id)}
                className={cn("flex w-full items-baseline gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-white/[0.04]", into === x.id ? "border-primary/60 bg-primary/10" : "border-transparent")}
              >
                <span className="font-mono text-xs text-primary">{x.number}</span>
                <span className="min-w-0 flex-1 truncate">{x.title}</span>
                {x.otherCompany && <span className="shrink-0 rounded-full border border-violet-500/40 px-1.5 text-[10px] text-violet-300">{x.company}</span>}
              </button>
            </li>
          ))}
        </ul>
        {chosen && <p className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs text-muted-foreground">{t("clientGrid.merge.summary", { from: number, into: chosen.number })}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!chosen || merge.isPending} onClick={() => merge.mutate()}>
            {merge.isPending ? <Loader2 className="size-4 animate-spin" /> : <GitMerge className="size-4" />} {t("clientGrid.merge.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
