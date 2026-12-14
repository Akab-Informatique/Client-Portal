import { useTranslation } from "react-i18next";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, PhoneMissed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useTicketWorkspace } from "@/pages/tickets/workspace";
import { CallLink } from "./CallLink";

type Row = { id: string; direction: "in" | "out"; number: string; name: string; clientName: string | null; outcome: string; startedAt: string; durationSec: number; ticketId: number | null; ticketNumber: string | null };
const dur = (s: number) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "–");

/** Voip › Historique: one's own calls, newest first, with who they were and the ticket made from them */
export function CallHistory() {
  const { t } = useTranslation();
  const ws = useTicketWorkspace();
  const q = useInfiniteQuery({
    queryKey: ["phone", "calls"],
    initialPageParam: "" as string,
    queryFn: ({ pageParam }) => api.get<Row[]>(`/phone/calls${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (last) => (last.length === 50 ? last[last.length - 1].startedAt : undefined),
  });
  const rows = q.data?.pages.flat() ?? [];
  if (q.isLoading) return <div className="h-32 animate-pulse rounded-2xl bg-muted/30" />;
  if (rows.length === 0) return <p className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">{t("phone.history.empty")}</p>;
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-2xl border bg-card/80">
        {rows.map((r) => {
          const missed = r.outcome !== "answered" && r.direction === "in";
          const Icon = missed ? PhoneMissed : r.direction === "in" ? ArrowDownLeft : ArrowUpRight;
          const who = r.name || r.clientName || t("phone.history.unknown");
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <Icon className={cn("size-4 shrink-0", missed ? "text-red-400" : r.direction === "in" ? "text-emerald-400" : "text-sky-400")} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{who}{r.clientName && r.name ? <span className="font-normal text-muted-foreground"> · {r.clientName}</span> : null}</p>
                <p className="text-xs text-muted-foreground">
                  <CallLink number={r.number} className="font-mono hover:underline" /> · {t(`phone.history.${r.direction}`)} · {t(`phone.history.outcome.${r.outcome}`, { defaultValue: r.outcome })} · {new Date(r.startedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {dur(r.durationSec)}
                </p>
              </div>
              {r.ticketId && (
                <button type="button" className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-xs text-amber-300 hover:bg-amber-500/25" onClick={() => ws.open(r.ticketId!)}>
                  {r.ticketNumber}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {q.hasNextPage && (
        <div className="text-center">
          <Button variant="outline" size="sm" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{t("phone.history.more")}</Button>
        </div>
      )}
    </div>
  );
}
