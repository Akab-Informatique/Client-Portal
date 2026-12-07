import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Paperclip, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTenants } from "./shared";
import type { PurgeResult, SentMessage, TenantSettings } from "../../../shared/itdr";

const HOURS = [1, 6, 24, 72];
const RESULT_TONE: Record<string, string> = {
  deleted: "border-emerald-500/30 text-emerald-300",
  not_found: "border-slate-500/30 text-slate-300",
  failed: "border-red-500/30 text-red-300",
  skipped: "border-amber-500/30 text-amber-300",
};

/** "What did they send": the messages an account sent (metadata only) and, when allowed, delete the copies in the tenant's mailboxes */
export function SentMailSection({ tenant, userId }: { tenant: string; userId: string }) {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const settingsLink = (() => {
    const n = new URLSearchParams(sp);
    n.set("tenant", tenant);
    n.set("tab", "settings");
    n.delete("user");
    n.delete("alert");
    return `?${n.toString()}`;
  })();
  const [hours, setHours] = useState(24);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [hard, setHard] = useState(false);
  const [result, setResult] = useState<PurgeResult | null>(null);

  const sent = useQuery({
    queryKey: ["itdr", "sent", tenant, userId, hours],
    queryFn: () => api.get<{ items: SentMessage[]; capable: boolean }>(`/itdr/tenants/${tenant}/users/${userId}/sent?hours=${hours}`),
    retry: false,
  });
  const settings = useQuery({ queryKey: ["itdr", "settings", tenant], queryFn: () => api.get<TenantSettings>(`/itdr/tenants/${tenant}/settings`), retry: false });
  const tenants = useTenants();
  const purgeCap = tenants.data?.tenants.find((x) => x.id === tenant)?.capabilities.mail_purge;

  const items = sent.data?.items ?? [];
  const purgeOn = settings.data?.purgeEnabled === true;
  const canPurge = purgeOn && purgeCap?.ok !== false;
  const externalPicked = useMemo(() => [...new Set(items.filter((m) => picked.has(m.internetMessageId)).flatMap((m) => m.external))], [items, picked]);

  const purge = useMutation({
    mutationFn: () => api.post<PurgeResult>(`/itdr/tenants/${tenant}/users/${userId}/purge`, { confirm: true, internetMessageIds: [...picked], hard: hard || undefined }),
    onSuccess: (r) => {
      toast.success(t("itdrSet.mail.done"));
      setResult(r);
      setConfirming(false);
      setPicked(new Set());
    },
    onError: (e) => toast.error(t("itdrSet.mail.failed", { code: e instanceof ApiError ? e.code : "error" })),
  });

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = items.length > 0 && items.every((m) => picked.has(m.internetMessageId));

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t("itdrSet.mail.intro")}</p>
      <div className="flex flex-wrap items-center gap-1.5" role="group">
        {HOURS.map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={hours === h}
            onClick={() => (setHours(h), setPicked(new Set()), setResult(null))}
            className={cn("rounded-full border px-2.5 py-1 text-xs", hours === h ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10 text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            {t("itdrSet.mail.hours", { n: h })}
          </button>
        ))}
      </div>

      {sent.isLoading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("itdrSet.mail.loading")}
        </p>
      )}
      {sent.isError && <p className="rounded-lg border border-red-500/30 bg-red-500/5 p-2.5 text-sm text-red-300">{t("itdrSet.mail.error", { code: sent.error instanceof ApiError ? sent.error.code : "error" })}</p>}
      {sent.data && !sent.data.capable && <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-sm text-amber-200">{t("itdrSet.mail.incapable")}</p>}
      {sent.data?.capable && items.length === 0 && <p className="text-sm text-muted-foreground">{t("itdrSet.mail.empty")}</p>}

      {items.length > 0 && (
        <>
          <ul className="space-y-1.5">
            {items.map((m) => {
              const on = picked.has(m.internetMessageId);
              return (
                <li key={m.id} className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", on ? "border-[color:var(--gold)]/50 bg-[color:var(--gold)]/[0.06]" : "bg-background/40")}>
                  {canPurge && <Checkbox className="mt-0.5" checked={on} onCheckedChange={() => toggle(m.internetMessageId)} aria-label={m.subject} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{m.subject || t("itdrSet.mail.noSubject")}</span>
                      {m.hasAttachments && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label={t("itdrSet.mail.attachment")} />}
                    </div>
                    <p className="text-xs text-muted-foreground">{dateTime(m.sentAt)}</p>
                    <p className="mt-0.5 break-all text-xs text-muted-foreground">{[...m.to, ...m.cc, ...m.bcc].join(", ")}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {m.internal.length > 0 && (
                        <Badge variant="outline" className="border-emerald-500/30 text-emerald-300" title={m.internal.join(", ")}>
                          {t("itdrSet.mail.internal", { count: m.internal.length })}
                        </Badge>
                      )}
                      {m.external.length > 0 && (
                        <Badge variant="outline" className="border-orange-500/40 text-orange-300" title={m.external.join(", ")}>
                          {t("itdrSet.mail.external", { count: m.external.length })}
                        </Badge>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          {canPurge ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Checkbox checked={allOn} onCheckedChange={(v) => setPicked(v ? new Set(items.map((m) => m.internetMessageId)) : new Set())} />
                {t("itdrSet.mail.all")}
              </label>
              <span className="text-xs text-muted-foreground">{t("itdrSet.mail.selected", { count: picked.size })}</span>
              <Button variant="destructive" size="sm" className="ml-auto" disabled={picked.size === 0} onClick={() => (setHard(false), setConfirming(true))}>
                <Trash2 className="mr-1 size-4" />
                {t("itdrSet.mail.purge")}
              </Button>
            </div>
          ) : (
            <div className="rounded-lg border bg-background/40 p-2.5 text-xs text-muted-foreground">
              {!purgeOn ? t("itdrSet.mail.purgeOff") : t("itdrSet.mail.purgeNoCap")}{" "}
              {!purgeOn && (
                <Link to={settingsLink} className="text-[color:var(--gold)] underline">
                  {t("itdrSet.mail.enable")}
                </Link>
              )}
            </div>
          )}
        </>
      )}

      {sent.data && !sent.data.capable && (
        <Link to={settingsLink} className="text-xs text-[color:var(--gold)] underline">
          {t("itdrSet.mail.enable")}
        </Link>
      )}

      {result && (
        <div className="space-y-2 rounded-xl border bg-background/40 p-3 text-sm">
          <p className="font-medium">{t("itdrSet.mail.resTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("itdrSet.mail.resSummary", { deleted: result.deleted, recipients: result.recipientsChecked, notFound: result.notFound, failed: result.failed })}</p>
          {result.external.length > 0 && (
            <p className="rounded-lg border border-orange-500/30 bg-orange-500/5 p-2 text-xs text-orange-200">
              {t("itdrSet.mail.resExternal")} <span className="break-all">{result.external.join(", ")}</span>
            </p>
          )}
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {result.items.map((i, n) => (
              <li key={n} className="flex items-center gap-2 text-xs">
                <Badge variant="outline" className={RESULT_TONE[i.result]}>{t(`itdrSet.mail.item_${i.result}`)}</Badge>
                <span className="min-w-0 flex-1 truncate">{i.recipient}</span>
                {i.error && <span className="truncate text-red-300">{i.error}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialog open={confirming} onOpenChange={(o) => !o && !purge.isPending && setConfirming(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-red-300" />
              {t("itdrSet.mail.confirmTitle")}
            </DialogTitle>
            <DialogDescription>{t("itdrSet.mail.confirmText")}</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("itdrSet.mail.selected", { count: picked.size })}</p>
          <p className="rounded-lg border border-orange-500/30 bg-orange-500/5 p-2.5 text-sm text-orange-200">
            {t("itdrSet.mail.confirmExternal")}
            {externalPicked.length > 0 && <span className="mt-1 block break-all text-xs">{externalPicked.join(", ")}</span>}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={hard} onCheckedChange={(v) => setHard(v === true)} />
            {t("itdrSet.mail.hard")}
          </label>
          <DialogFooter>
            <Button variant="outline" disabled={purge.isPending} onClick={() => setConfirming(false)}>
              {t("itdrId.cancel")}
            </Button>
            <Button variant="destructive" disabled={purge.isPending} onClick={() => purge.mutate()}>
              {purge.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Trash2 className="mr-1 size-4" />}
              {t("itdrSet.mail.confirmRun")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
