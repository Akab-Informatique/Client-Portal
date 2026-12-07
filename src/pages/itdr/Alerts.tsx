import { useDeferredValue, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Eye, Loader2, RotateCcw, Search, ShieldOff, Ticket } from "lucide-react";
import { DETECTION_KINDS, SEVERITIES, type ActionLogRow, type AlertStatus, type AlertView, type PopupData, type AuditEvent, type ResponseAction, type Severity, type SignIn } from "@shared/itdr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ActionButton, SEVERITY_STYLE, useErrorText, useItdrRights } from "./shared";
import { SentMailSection } from "./SentMail";

const PAGE = 25;
const STATUSES: (AlertStatus | "all")[] = ["open", "ack", "resolved", "false_positive", "all"];

type Detail = { alert: AlertView; signIns: SignIn[]; events: AuditEvent[]; recommended: ResponseAction[] };

export function SeverityPill({ s }: { s: Severity }) {
  const { t } = useTranslation();
  return <span className={cn("inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium", SEVERITY_STYLE[s].pill)}>{t(`itdr.severity.${s}`)}</span>;
}

function StatusBadge({ s }: { s: AlertStatus }) {
  const { t } = useTranslation();
  const tone = s === "open" ? "border-amber-500/40 text-amber-300" : s === "ack" ? "border-sky-500/40 text-sky-300" : s === "resolved" ? "border-emerald-500/40 text-emerald-300" : "text-muted-foreground";
  return (
    <Badge variant="outline" className={tone}>
      {t(`itdr.status.${s}`)}
    </Badge>
  );
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.map(show).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function Evidence({ detail }: { detail: Record<string, unknown> }) {
  const { t } = useTranslation();
  const rows = Object.entries(detail).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("itdr.alerts.panel.noEvidence")}</p>;
  return (
    <dl className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-3 gap-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{t(`itdr.detailKeys.${k}`, { defaultValue: k })}</dt>
          <dd className="min-w-0 break-words font-mono text-xs leading-5">{show(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function AlertPanel({ tenant, id, onClose }: { tenant: string; id: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const { respond } = useItdrRights();
  const q = useQuery({ queryKey: ["itdr", "alert", tenant, id], queryFn: () => api.get<Detail>(`/itdr/tenants/${encodeURIComponent(tenant)}/alerts/${id}`), enabled: id !== null, retry: false });
  const [note, setNote] = useState("");
  useEffect(() => setNote(q.data?.alert.note ?? ""), [q.data?.alert.id, q.data?.alert.note]);

  const patch = useMutation({
    mutationFn: (b: { status?: AlertStatus; note?: string }) => api.patch(`/itdr/tenants/${encodeURIComponent(tenant)}/alerts/${id}`, b),
    onSuccess: () => {
      toast.success(t("itdr.alerts.panel.saved"));
      void qc.invalidateQueries({ queryKey: ["itdr"] });
    },
    onError: (e) => toast.error(errText(e)),
  });

  const d = q.data;
  const a = d?.alert;
  // Names of the people behind the ids (the pop-up feed knows the technicians and who acknowledged)
  const popup = useQuery({ queryKey: ["itdr", "popup"], queryFn: () => api.get<PopupData>("/itdr/popup"), enabled: id !== null, retry: false, staleTime: 30_000 });
  const names = new Map<string, string>();
  for (const p of popup.data?.technicians ?? []) names.set(p.id, p.name);
  for (const pa of popup.data?.alerts ?? []) for (const k of pa.acknowledgedBy) names.set(k.id, k.name);
  const nameOf = (uid: string) => names.get(uid) ?? uid.slice(0, 8);
  const log = useQuery({ queryKey: ["itdr", "actions", tenant, id], queryFn: () => api.get<{ items: ActionLogRow[] }>(`/itdr/tenants/${encodeURIComponent(tenant)}/actions?limit=200`), enabled: id !== null, retry: false });
  const alertLog = (log.data?.items ?? []).filter((x) => x.alertId === id);
  const who = a?.upn ?? a?.userId ?? "";
  const ruleId = typeof a?.detail.ruleId === "string" ? a.detail.ruleId : undefined;

  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b p-4">
          <SheetTitle className="pr-8 text-base leading-snug">{a?.title ?? "…"}</SheetTitle>
          <SheetDescription asChild>
            <div className="flex flex-wrap items-center gap-2">
              {a && <SeverityPill s={a.severity} />}
              {a && <StatusBadge s={a.status} />}
              {a && <span className="text-xs">{t(`itdr.kinds.${a.kind}`)}</span>}
            </div>
          </SheetDescription>
        </SheetHeader>
        {q.isLoading && <Loader2 className="mx-auto my-12 size-5 animate-spin text-muted-foreground" />}
        {q.isError && (
          <p className="m-4 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-300">
            <AlertTriangle className="size-4" />
            {t("itdr.alerts.panel.failed", { code: q.error instanceof ApiError ? q.error.code : "error" })}
          </p>
        )}
        {a && d && (
          <div className="space-y-5 p-4">
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <p className="text-muted-foreground">{t("itdr.alerts.panel.firstSeen")}</p>
                <p>{dateTime(a.firstSeenAt)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">{t("itdr.alerts.panel.lastSeen")}</p>
                <p>{dateTime(a.lastSeenAt)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">{t("itdr.alerts.panel.count")}</p>
                <p className="font-mono">{a.count}</p>
              </div>
            </div>
            {a.upn && <p className="break-all text-sm font-medium">{a.upn}</p>}
            {a.handledBy && a.handledAt && <p className="text-xs text-muted-foreground">{t("itdr.alerts.panel.handledBy", { who: a.handledBy, when: relativeTime(a.handledAt) })}</p>}

            <section className="space-y-1.5 rounded-lg border p-3 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <Ticket className="size-4 text-muted-foreground" />
                <span className="text-muted-foreground">{t("itdrAlert.panel.ticket")}</span>
                {a.ticketId ? (
                  <a className="font-medium underline underline-offset-2" href={`/tickets?t=${a.ticketId}`}>
                    {a.ticketNumber ?? a.ticketId}
                  </a>
                ) : (
                  <span className="text-muted-foreground">{t("itdrAlert.panel.noTicket")}</span>
                )}
              </p>
              <p className="text-xs">
                <span className="text-muted-foreground">{t("itdrAlert.panel.acknowledged")} : </span>
                {a.acknowledgedBy.length ? a.acknowledgedBy.map(nameOf).join(", ") : t("itdrAlert.panel.nobody")}
              </p>
              {a.assignedTo && <p className="text-xs">{t("itdrAlert.panel.assignedTo", { name: nameOf(a.assignedTo) })}</p>}
              {a.takenBy && <p className="text-xs font-medium text-emerald-300">{t("itdrAlert.panel.takenBy", { name: nameOf(a.takenBy) })}</p>}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.evidence")}</h3>
              <Evidence detail={a.detail} />
            </section>

            <section>
              <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.recommended")}</h3>
              {!respond && <p className="mb-2 text-xs text-muted-foreground">{t("itdr.alerts.panel.readOnly")}</p>}
              {a.userId && respond ? (
                <div className="flex flex-wrap gap-2">
                  {d.recommended.filter((x) => x !== "delete_inbox_rule" || ruleId).map((x) => (
                    <ActionButton key={x} tenant={tenant} userId={a.userId!} action={x} who={who} extra={x === "delete_inbox_rule" ? { ruleId } : undefined} />
                  ))}
                  {d.recommended.length === 0 && <p className="text-sm text-muted-foreground">{t("itdr.alerts.panel.noActions")}</p>}
                </div>
              ) : (
                respond && <p className="text-sm text-muted-foreground">{t("itdr.alerts.panel.noActions")}</p>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.signIns")}</h3>
              {d.signIns.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("itdr.alerts.panel.noSignIns")}</p>
              ) : (
                <ol className="relative space-y-3 border-l pl-4">
                  {d.signIns.slice(0, 20).map((s) => (
                    <li key={s.id} className="relative text-sm">
                      <span className={cn("absolute -left-[1.3rem] top-1.5 size-2.5 rounded-full ring-2 ring-background", s.ok ? "bg-emerald-400" : "bg-red-400")} />
                      <p className="flex flex-wrap items-center gap-x-2">
                        <span className="font-medium">{dateTime(s.at)}</span>
                        <span className={cn("text-xs", s.ok ? "text-emerald-300" : "text-red-300")}>{s.ok ? t("itdr.alerts.panel.ok") : s.failure || t("itdr.alerts.panel.failedSignIn")}</span>
                        {s.mfa !== null && <span className="text-xs text-muted-foreground">{s.mfa ? t("itdr.alerts.panel.mfa") : t("itdr.alerts.panel.noMfa")}</span>}
                      </p>
                      <p className="break-words text-xs text-muted-foreground">{[s.app, s.client, s.ip, [s.city, s.country].filter(Boolean).join(" "), s.device].filter(Boolean).join(" · ")}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {d.events.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.events")}</h3>
                <ul className="space-y-1.5 text-xs">
                  {d.events.slice(0, 10).map((e) => (
                    <li key={e.id} className="rounded-md border px-2.5 py-1.5">
                      <span className="font-medium">{e.activity}</span> <span className="text-muted-foreground">· {e.actor || "—"} · {dateTime(e.at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <h3 className="mb-2 text-sm font-medium">{t("itdrAlert.panel.actions")}</h3>
              {alertLog.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("itdrAlert.panel.noActions")}</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {alertLog.map((x) => (
                    <li key={x.id} className="rounded-md border px-2.5 py-1.5">
                      <span className="font-medium">{x.action}</span>{" "}
                      <span className={x.ok ? "text-emerald-300" : "text-red-300"}>{x.ok ? "OK" : x.error ?? "!"}</span>
                      <span className="text-muted-foreground"> · {t(`itdrAlert.panel.modes.${x.mode}`)} · {x.actor || "—"} · {dateTime(x.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {a.userId && respond && <SentMailSection tenant={tenant} userId={a.userId} />}

            {respond && (
              <>
                <section>
                  <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.statusTitle")}</h3>
                  <div className="flex flex-wrap gap-2">
                    {a.status === "open" && (
                      <Button size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ status: "ack" })}>
                        <Eye className="mr-1 size-4" />
                        {t("itdr.alerts.panel.ack")}
                      </Button>
                    )}
                    {a.status !== "resolved" && (
                      <Button size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ status: "resolved" })}>
                        <CheckCircle2 className="mr-1 size-4" />
                        {t("itdr.alerts.panel.resolve")}
                      </Button>
                    )}
                    {a.status !== "false_positive" && (
                      <Button size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate({ status: "false_positive" })}>
                        <ShieldOff className="mr-1 size-4" />
                        {t("itdr.alerts.panel.falsePositive")}
                      </Button>
                    )}
                    {a.status !== "open" && (
                      <Button size="sm" variant="ghost" disabled={patch.isPending} onClick={() => patch.mutate({ status: "open" })}>
                        <RotateCcw className="mr-1 size-4" />
                        {t("itdr.alerts.panel.reopen")}
                      </Button>
                    )}
                  </div>
                </section>
                <section>
                  <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.note")}</h3>
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} placeholder={t("itdr.alerts.panel.notePlaceholder")} />
                  <Button size="sm" className="mt-2" disabled={patch.isPending || note === (a.note ?? "")} onClick={() => patch.mutate({ note })}>
                    {t("itdr.alerts.panel.saveNote")}
                  </Button>
                </section>
              </>
            )}
            {!respond && a.note && (
              <section>
                <h3 className="mb-2 text-sm font-medium">{t("itdr.alerts.panel.note")}</h3>
                <p className="whitespace-pre-wrap text-sm">{a.note}</p>
              </section>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function AlertsTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState<AlertStatus | "all">("open");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const q = useDeferredValue(search.trim());
  useEffect(() => setPage(0), [status, severity, kind, q, tenant]);

  const params = new URLSearchParams({ status, limit: String(PAGE), offset: String(page * PAGE) });
  if (severity) params.set("severity", severity);
  if (kind) params.set("kind", kind);
  if (q) params.set("q", q);
  const list = useQuery({ queryKey: ["itdr", "alerts", tenant, params.toString()], queryFn: () => api.get<{ items: AlertView[]; total: number }>(`/itdr/tenants/${encodeURIComponent(tenant)}/alerts?${params}`), retry: false, refetchInterval: 30_000 });

  const openId = sp.get("alert");
  const setOpen = (id: string | null) => {
    const n = new URLSearchParams(sp);
    id ? n.set("alert", id) : n.delete("alert");
    setSp(n);
  };
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const chip = (on: boolean) => cn("rounded-full border px-3 py-1 text-xs transition-colors", on ? "border-[color:var(--gold)]/50 bg-[color:var(--gold)]/10 text-foreground" : "text-muted-foreground hover:bg-accent/40");

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("itdr.alerts.search")} className="pl-8" />
          </div>
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="h-9 max-w-full rounded-md border bg-transparent px-2 text-sm" aria-label={t("itdr.alerts.filtersKind")}>
            <option value="" className="bg-background">{t("itdr.alerts.allKinds")}</option>
            {DETECTION_KINDS.map((k) => (
              <option key={k} value={k} className="bg-background">{t(`itdr.kinds.${k}`)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("itdr.alerts.filtersStatus")}>
          {STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={chip(status === s)}>
              {t(`itdr.status.${s}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("itdr.alerts.filtersSeverity")}>
          <button type="button" aria-pressed={severity === ""} onClick={() => setSeverity("")} className={chip(severity === "")}>
            {t("itdr.alerts.allSeverities")}
          </button>
          {SEVERITIES.map((s) => (
            <button key={s} type="button" aria-pressed={severity === s} onClick={() => setSeverity(severity === s ? "" : s)} className={cn(chip(severity === s), "flex items-center gap-1.5")}>
              <span className={cn("size-2 rounded-full", SEVERITY_STYLE[s].dot)} />
              {t(`itdr.severity.${s}`)}
            </button>
          ))}
        </div>
      </div>

      {list.isLoading && <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />}
      {list.isError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
          <AlertTriangle className="size-4" />
          {t("itdr.alerts.loadFailed", { code: list.error instanceof ApiError ? list.error.code : "error" })}
        </div>
      )}
      {list.data && (
        <>
          <div className="overflow-hidden rounded-xl border">
            <div className="hidden grid-cols-[6rem_minmax(0,1fr)_minmax(0,14rem)_3.5rem_6.5rem_7.5rem] gap-3 border-b bg-background/40 px-4 py-2 text-[11px] uppercase tracking-wide text-muted-foreground xl:grid">
              <span>{t("itdr.alerts.cols.severity")}</span>
              <span>{t("itdr.alerts.cols.title")}</span>
              <span>{t("itdr.alerts.cols.user")}</span>
              <span>{t("itdr.alerts.cols.count")}</span>
              <span>{t("itdr.alerts.cols.last")}</span>
              <span>{t("itdr.alerts.cols.status")}</span>
            </div>
            <ul className="divide-y divide-border/50">
              {items.length === 0 && <li className="p-8 text-center text-sm text-muted-foreground">{t("itdr.alerts.empty")}</li>}
              {items.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpen(a.id)} className={cn("grid w-full grid-cols-2 items-center gap-x-3 gap-y-1 px-4 py-3 text-left text-sm transition-colors hover:bg-accent/30 xl:grid-cols-[6rem_minmax(0,1fr)_minmax(0,14rem)_3.5rem_6.5rem_7.5rem]", a.status === "open" && a.severity === "critical" && "bg-red-500/[0.04]")}>
                    <span>
                      <SeverityPill s={a.severity} />
                    </span>
                    <span className="order-last col-span-2 min-w-0 xl:order-none xl:col-span-1">
                      <span className="block truncate font-medium">{a.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{t(`itdr.kinds.${a.kind}`)}</span>
                    </span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">{a.upn ?? "—"}</span>
                    <span className="hidden font-mono text-xs xl:block">×{a.count}</span>
                    <span className="hidden text-xs text-muted-foreground xl:block">{relativeTime(a.lastSeenAt)}</span>
                    <span className="justify-self-end xl:justify-self-start">
                      <StatusBadge s={a.status} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t("itdr.alerts.total", { count: total })}</span>
            {total > PAGE && (
              <span className="flex items-center gap-2">
                <Button size="xs" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                  {t("itdr.alerts.prev")}
                </Button>
                <span>
                  {page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)}
                </span>
                <Button size="xs" variant="outline" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>
                  {t("itdr.alerts.next")}
                </Button>
              </span>
            )}
          </div>
        </>
      )}
      <AlertPanel tenant={tenant} id={openId} onClose={() => setOpen(null)} />
    </div>
  );
}
