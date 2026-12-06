import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Send, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageHeader } from "./ui";

type Item = { id: string; sender: string; recipients: string[]; subject: string; size: number; receivedAt: string; expiresAt: string | null; type: string; released: boolean; requested: boolean; danger: boolean; canRelease: boolean };
type Listing = { messages: Item[]; more: boolean; days: number; all: boolean };
type Status = { label: string; all: boolean; email: string; canRelease: boolean };
type Result = { released: number; requested: number; refused: number; ticket: string | null };

/** Client portal › Quarantaine courriel: the company's own Microsoft 365 quarantine. A person sees their own mail; with the right, the whole company's. */
export function ClientQuarantinePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [days, setDays] = useState(7);
  const [q, setQ] = useState("");
  const status = useQuery({ queryKey: ["client-quarantine", "status"], queryFn: () => api.get<Status>("/client-quarantine/status"), retry: false });
  const list = useQuery({ queryKey: ["client-quarantine", "list", days], queryFn: () => api.get<Listing>(`/client-quarantine/messages?days=${days}`), enabled: Boolean(status.data), staleTime: 20_000, retry: false });
  const rows = useMemo(() => {
    const w = q.trim().toLowerCase();
    return (list.data?.messages ?? []).filter((m) => !w || `${m.sender} ${m.recipients.join(" ")} ${m.subject}`.toLowerCase().includes(w));
  }, [list.data, q]);
  const release = useMutation({
    mutationFn: (id: string) => api.post<Result>("/client-quarantine/release", { ids: [id] }),
    onSuccess: (r) => {
      if (r.released) toast.success(t("clientq.released"));
      else if (r.requested) toast.success(t("clientq.requestedTicket", { ticket: r.ticket ?? "" }));
      else toast.error(t("clientq.refused"));
      void qc.invalidateQueries({ queryKey: ["client-quarantine"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? t(`clientq.errors.${e.code}`, { defaultValue: t("common.error") }) : t("common.error")),
  });
  const err = (e: unknown) => (e instanceof ApiError ? t(`clientq.errors.${e.code}`, { defaultValue: t("common.error") }) : t("common.error"));
  return (
    <div className="space-y-6">
      <PageHeader icon={ShieldAlert} title={t("clientq.title")} subtitle={status.data ? t(status.data.all ? "clientq.subtitleAll" : "clientq.subtitleMine", { email: status.data.email }) : t("clientq.subtitleMine", { email: "" })} />
      {status.isError ? (
        <p className="rounded-2xl border border-dashed py-14 text-center text-sm text-muted-foreground">{err(status.error)}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("clientq.search")} className="max-w-sm" />
            <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
              {[7, 30].map((n) => (
                <button key={n} onClick={() => setDays(n)} className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", days === n ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                  {t(`clientq.d${n}`)}
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("clientq.help")}</p>
          {list.isLoading || status.isLoading ? (
            <Skeleton className="h-64 rounded-2xl" />
          ) : list.isError ? (
            <div className="flex items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/5 px-5 py-4 text-sm text-red-300">
              <AlertTriangle className="size-4 shrink-0" />
              {err(list.error)}
            </div>
          ) : rows.length === 0 ? (
            <p className="rounded-2xl border border-dashed py-14 text-center text-sm text-muted-foreground">{t("clientq.empty")}</p>
          ) : (
            <ul className="divide-y overflow-hidden rounded-2xl border bg-card/80">
              {rows.map((m) => (
                <li key={m.id} className={cn("relative flex flex-wrap items-start gap-4 px-5 py-3.5", m.released && "opacity-60")}>
                  <span className={cn("absolute inset-y-0 left-0 w-0.5", m.danger ? "bg-red-500" : "bg-amber-400")} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{m.subject || "—"}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {m.sender} → {m.recipients.slice(0, 2).join(", ")}
                      {m.recipients.length > 2 ? ` +${m.recipients.length - 2}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {dateTime(m.receivedAt)}
                      {m.expiresAt ? ` · ${t("clientq.expires", { date: dateTime(m.expiresAt) })}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <div className="flex items-center gap-2">
                      {m.released && <Badge variant="outline">{t("clientq.releasedBadge")}</Badge>}
                      <Badge variant="outline" className={cn(m.danger && "border-red-500/40 text-red-300")}>
                        {t(`clientq.type.${m.type}`, { defaultValue: m.type })}
                      </Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">{relativeTime(m.receivedAt)}</span>
                    {status.data?.canRelease && !m.released && (
                      <Button variant="outline" size="sm" disabled={release.isPending} onClick={() => release.mutate(m.id)}>
                        {release.isPending && release.variables === m.id ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Send className="mr-1 size-3.5" />}
                        {t(m.danger ? "clientq.request" : "clientq.release")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {list.data?.more && <p className="text-center text-xs text-muted-foreground">{t("clientq.more")}</p>}
        </>
      )}
    </div>
  );
}
