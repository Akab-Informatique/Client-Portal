import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Send, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/components/ConfirmDialog";
import { api, ApiError } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";

type Item = { id: string; messageId: string; sender: string; recipients: string[]; subject: string; size: number; receivedAt: string; expiresAt: string | null; type: string; policy: string; direction: string; released: boolean; releaseStatus: string; requested: boolean; reportedFalsePositive: boolean };
type Listing = { messages: Item[]; more: boolean; days: number; hidden: number };
/** akab: AKAB's own tenant; canAct: false when it is and the person lacks inky.releaseAkab (the server refuses anyway) */
type Status = { ready: boolean; linked: boolean; label: string | null; akab?: boolean; canAct?: boolean };
type Result = { results: { id: string; ok: boolean; error?: string }[]; released?: number; deleted?: number; failed: number; noted: boolean };

const DANGER = new Set(["Malware", "Phish", "HighConfPhish"]);
const errText = (t: TFunction, e: unknown) => (e instanceof ApiError ? t(`inkyms.errors.${e.code}`, { defaultValue: t("common.error") }) : t("common.error"));

/** The Microsoft 365 quarantine of one INKY client: look, release (inky.release), delete (inky.purge). Every action is logged on the server. */
export function MsQuarantine({ team }: { team: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [days, setDays] = useState(7);
  const [type, setType] = useState("all");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [falsePositive, setFalsePositive] = useState(false);
  const [ticket, setTicket] = useState("");
  const base = `/inky/ms/${encodeURIComponent(team)}`;
  const status = useQuery({ queryKey: ["inky", "ms", team, "status"], queryFn: () => api.get<Status>(`${base}/status`) });
  const ok = status.data?.ready && status.data.linked;
  const list = useQuery({ queryKey: ["inky", "ms", team, "list", days], queryFn: () => api.get<Listing>(`${base}/messages?days=${days}`), enabled: Boolean(ok), staleTime: 20_000, retry: false });
  const rows = useMemo(() => {
    const w = q.trim().toLowerCase();
    return (list.data?.messages ?? []).filter((m) => (type === "all" || m.type === type) && (!w || `${m.sender} ${m.recipients.join(" ")} ${m.subject}`.toLowerCase().includes(w)));
  }, [list.data, q, type]);
  const types = useMemo(() => [...new Set((list.data?.messages ?? []).map((m) => m.type).filter(Boolean))], [list.data]);
  const after = (r: Result, key: "released" | "deleted") => {
    const n = r[key] ?? 0;
    (r.failed ? toast.warning : toast.success)(t(key === "released" ? "inkyms.page.done" : "inkyms.page.deleted", { ok: n, failed: r.failed }));
    const bad = r.results.find((x) => !x.ok);
    if (bad?.error) toast.error(bad.error.slice(0, 160));
    setPicked(new Set());
    setAsking(false);
    void qc.invalidateQueries({ queryKey: ["inky", "ms", team] });
  };
  const release = useMutation({
    mutationFn: (ids: string[]) => api.post<Result>(`${base}/release`, { ids, reportFalsePositive: falsePositive, ...(ticket.trim() ? { ticket: ticket.trim().toUpperCase() } : {}) }),
    onSuccess: (r) => after(r, "released"),
    onError: (e) => toast.error(errText(t, e)),
  });
  const purge = useMutation({ mutationFn: (ids: string[]) => api.post<Result>(`${base}/delete`, { ids }), onSuccess: (r) => after(r, "deleted"), onError: (e) => toast.error(errText(t, e)) });
  if (status.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (!status.data?.ready) return <Note text={t("inkyms.page.notReady")} />;
  if (!status.data.linked) return <Note text={t("inkyms.page.notLinked")} />;
  const mayAct = status.data.canAct !== false;
  const canRelease = mayAct && can("inky.release");
  const canPurge = mayAct && can("inky.purge");
  const toggle = (id: string) => setPicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set(s).add(id)));
  const all = rows.length > 0 && rows.every((m) => picked.has(m.id));
  const ids = [...picked];
  return (
    <div className="space-y-4">
      <p className="rounded-2xl border bg-card/80 px-5 py-4 text-sm text-muted-foreground">{t("inkyms.page.intro")}</p>
      {!mayAct && <p className="rounded-2xl border border-amber-500/30 bg-amber-500/5 px-5 py-3 text-sm text-amber-300">{t("inkyms.page.akabOnly")}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("inkyms.page.search")} className="max-w-sm" />
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("inkyms.page.type.all")}</SelectItem>
            {types.map((x) => (
              <SelectItem key={x} value={x}>
                {t(`inkyms.page.type.${x}`, { defaultValue: x })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
          {[7, 30].map((n) => (
            <button key={n} onClick={() => (setDays(n), setPicked(new Set()))} className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", days === n ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {t(`inky.period.d${n}`)}
            </button>
          ))}
        </div>
        {picked.size > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{t("inkyms.page.selected", { count: picked.size })}</span>
            {canRelease && (
              <Button size="sm" onClick={() => setAsking(true)}>
                <Send className="mr-1 size-4" />
                {t("inkyms.page.releaseBulk")}
              </Button>
            )}
            {canPurge && (
              <Button
                size="sm"
                variant="destructive"
                disabled={purge.isPending}
                onClick={async () => {
                  if (await confirm({ title: t("inkyms.page.askDelete", { count: picked.size }), description: t("inkyms.page.askDeleteHelp"), confirmLabel: t("inkyms.page.deleteBulk") })) purge.mutate(ids);
                }}
              >
                <Trash2 className="mr-1 size-4" />
                {t("inkyms.page.deleteBulk")}
              </Button>
            )}
          </div>
        )}
      </div>
      {list.isLoading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : list.isError ? (
        <div className="flex items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/5 px-5 py-4 text-sm text-red-300">
          <AlertTriangle className="size-4 shrink-0" />
          {errText(t, list.error)}
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed py-14 text-center text-sm text-muted-foreground">{t("inkyms.page.empty")}</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card/80">
          <div className="flex items-center gap-3 border-b px-5 py-2.5 text-xs text-muted-foreground">
            <Checkbox checked={all} onCheckedChange={() => setPicked(all ? new Set() : new Set(rows.map((m) => m.id)))} aria-label="all" />
            <span>{rows.length}</span>
          </div>
          <ul className="divide-y">
            {rows.map((m) => (
              <li key={m.id} className={cn("relative flex flex-wrap items-start gap-4 px-5 py-3.5", m.released && "opacity-60")}>
                <span className={cn("absolute inset-y-0 left-0 w-0.5", DANGER.has(m.type) ? "bg-red-500" : "bg-amber-400")} />
                <Checkbox checked={picked.has(m.id)} onCheckedChange={() => toggle(m.id)} className="mt-1" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{m.subject || "—"}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {t("inkyms.page.from")} {m.sender} · {t("inkyms.page.to")} {m.recipients.slice(0, 2).join(", ")}
                    {m.recipients.length > 2 ? ` +${m.recipients.length - 2}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("inkyms.page.received")} {dateTime(m.receivedAt)}
                    {m.expiresAt ? ` · ${t("inkyms.page.expires")} ${dateTime(m.expiresAt)}` : ""}
                    {m.policy ? ` · ${m.policy}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <div className="flex items-center gap-2">
                    {m.requested && <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-300">{t("inkyms.page.requested")}</Badge>}
                    {m.released && <Badge variant="outline">{t("inkyms.page.released")}</Badge>}
                    <Badge variant="outline" className={cn(DANGER.has(m.type) && "border-red-500/40 text-red-300")}>
                      {t(`inkyms.page.type.${m.type}`, { defaultValue: m.type })}
                    </Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">{relativeTime(m.receivedAt)}</span>
                  {canRelease && !m.released && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setPicked(new Set([m.id]));
                        setAsking(true);
                      }}
                    >
                      <Send className="mr-1 size-3.5" />
                      {t("inkyms.page.release")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(list.data?.hidden ?? 0) > 0 && <p className="text-center text-xs text-muted-foreground">{t("inkyms.page.hidden", { count: list.data!.hidden })}</p>}
      {list.data?.more && <p className="text-center text-xs text-muted-foreground">{t("inkyms.page.showMore")}</p>}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("inkyms.page.askRelease", { count: picked.size })}</DialogTitle>
            <DialogDescription>{t("inkyms.page.askReleaseHelp")}</DialogDescription>
          </DialogHeader>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox checked={falsePositive} onCheckedChange={(v) => setFalsePositive(v === true)} className="mt-0.5" />
            {t("inkyms.page.reportFp")}
          </label>
          <div className="space-y-1.5">
            <label className="text-xs text-muted-foreground">{t("inkyms.page.ticket")}</label>
            <Input value={ticket} onChange={(e) => setTicket(e.target.value.slice(0, 20))} placeholder="T20261012.0001" className="w-56 font-mono" />
          </div>
          <DialogFooter>
            <Button disabled={release.isPending || picked.size === 0} onClick={() => release.mutate(ids)}>
              {release.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
              {t("inkyms.page.release")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Note({ text }: { text: string }) {
  return <p className="rounded-2xl border border-dashed py-14 text-center text-sm text-muted-foreground">{text}</p>;
}
