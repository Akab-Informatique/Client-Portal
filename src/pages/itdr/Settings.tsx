import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BellRing, Check, ChevronDown, Eye, Loader2, Mail, MailX, MessagesSquare, RefreshCw, Save, ShieldAlert, Smartphone, Zap } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePeople } from "@/pages/pipeline/TaskDialog";
import { useTenants } from "./shared";
import {
  DEFAULT_PLAYBOOK_RULES,
  MAIL_PERMISSIONS,
  SEVERITIES,
  type ActionLogRow,
  type DetectionKind,
  type ResponseAction,
  type Severity,
  type TenantSettings,
} from "../../../shared/itdr";

/** Automatic actions that make sense without a person: no password reset (the temporary password would be shown to nobody) */
const AUTO_ACTIONS: ResponseAction[] = ["revoke_sessions", "disable_account", "delete_inbox_rule", "confirm_compromised"];
const KINDS = Object.keys(DEFAULT_PLAYBOOK_RULES) as DetectionKind[];

function Card({ icon: Icon, title, children, tone }: { icon: typeof Zap; title: string; children: React.ReactNode; tone?: string }) {
  return (
    <section className={cn("space-y-4 rounded-2xl border bg-background/40 p-4", tone)}>
      <h3 className="flex items-center gap-2 font-display text-base font-semibold">
        <Icon className="size-4 text-[color:var(--gold)]" />
        {title}
      </h3>
      {children}
    </section>
  );
}

function Row({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-medium">{label}</p>
        {help && <p className="text-xs text-muted-foreground">{help}</p>}
      </div>
      {children}
    </div>
  );
}

function SeveritySelect({ value, onChange, label }: { value: Severity; onChange: (s: Severity) => void; label: string }) {
  const { t } = useTranslation();
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Severity)} className="h-9 rounded-md border bg-transparent px-2 text-sm">
      {SEVERITIES.filter((s) => s !== "info").map((s) => (
        <option key={s} value={s} className="bg-background">
          {t(`itdrSet.severity.${s}`)}
        </option>
      ))}
    </select>
  );
}

function RecipientsPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useTranslation();
  const people = usePeople().data ?? [];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={cn("flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm", value.length ? "border-[color:var(--gold)]/50" : "text-muted-foreground")}>
          {value.length ? t("itdrSet.alerting.recipientsCount", { count: value.length }) : t("itdrSet.alerting.recipientsAll")}
          <ChevronDown className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-1">
        <ul className="max-h-64 overflow-y-auto">
          {people.map((p) => {
            const on = value.includes(p.id);
            return (
              <li key={p.id}>
                <button type="button" onClick={() => onChange(on ? value.filter((i) => i !== p.id) : [...value, p.id])} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">
                  <span className={cn("flex size-4 items-center justify-center rounded border", on ? "border-[color:var(--gold)] bg-[color:var(--gold)]/30" : "border-muted-foreground/40")}>{on && <Check className="size-3" />}</span>
                  {p.name}
                </button>
              </li>
            );
          })}
        </ul>
        {value.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="mt-1 w-full rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-accent">
            {t("itdrSet.alerting.recipientsClear")}
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ActionLog({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["itdr", "actionlog", tenant], queryFn: () => api.get<{ items: ActionLogRow[] }>(`/itdr/tenants/${tenant}/actions?limit=100`), retry: false, refetchInterval: 60_000 });
  const rows = q.data?.items ?? [];
  const MODE: Record<ActionLogRow["mode"], string> = {
    watch: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    act: "border-red-500/40 bg-red-500/10 text-red-300",
    manual: "border-slate-500/40 bg-slate-500/10 text-slate-300",
  };
  return (
    <Card icon={ShieldAlert} title={t("itdrSet.log.title")}>
      <div className="-mt-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={cn("mr-1 size-3.5", q.isFetching && "animate-spin")} />
          {t("itdrSet.log.refresh")}
        </Button>
      </div>
      {q.isLoading && <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />}
      {q.isError && <p className="text-sm text-red-300">{t("itdrSet.loadFailed", { code: q.error instanceof ApiError ? q.error.code : "error" })}</p>}
      {q.data && rows.length === 0 && <p className="text-sm text-muted-foreground">{t("itdrSet.log.empty")}</p>}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                {["colWhen", "colAction", "colMode", "colUser", "colResult", "colBy"].map((c) => (
                  <th key={c} className="px-2 py-1.5 font-medium">{t(`itdrSet.log.${c}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">{dateTime(r.at)}</td>
                  <td className="px-2 py-1.5">{t(`itdrId.actionLabels.${r.action}`, { defaultValue: r.action })}</td>
                  <td className="px-2 py-1.5">
                    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium", MODE[r.mode])}>{t(`itdrSet.log.${r.mode}`)}</span>
                  </td>
                  <td className="max-w-[14rem] truncate px-2 py-1.5" title={r.upn ?? undefined}>{r.upn ?? "—"}</td>
                  <td className="px-2 py-1.5">
                    <span className={r.ok ? "text-emerald-300" : "text-red-300"}>{r.ok ? t("itdrSet.log.ok") : t("itdrSet.log.failed")}</span>
                    {r.error && <span className="block max-w-[16rem] truncate text-red-300" title={r.error}>{r.error}</span>}
                  </td>
                  <td className="px-2 py-1.5 text-muted-foreground">{r.actor ?? t("itdrSet.log.system")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Réglages tab (right `itdr.respond`): alerting, automatic containment, deleting sent mail, and what was done in this tenant */
export function SettingsTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["itdr", "settings", tenant], queryFn: () => api.get<TenantSettings>(`/itdr/tenants/${tenant}/settings`), retry: false });
  const tenants = useTenants();
  const [draft, setDraft] = useState<TenantSettings | null>(null);
  useEffect(() => setDraft(null), [tenant]);
  const cur = draft ?? q.data ?? null;
  const dirty = draft !== null;
  const edit = (f: (s: TenantSettings) => TenantSettings) => cur && setDraft(f(structuredClone(cur)));

  const save = useMutation({
    mutationFn: (s: TenantSettings) => api.put<TenantSettings>(`/itdr/tenants/${tenant}/settings`, s),
    onSuccess: (s) => {
      toast.success(t("itdrSet.saved"));
      qc.setQueryData(["itdr", "settings", tenant], s);
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["itdr", "settings"] });
    },
    onError: (e) => toast.error(t("itdrSet.saveFailed", { code: e instanceof ApiError ? e.code : "error" })),
  });

  const purgeCap = tenants.data?.tenants.find((x) => x.id === tenant)?.capabilities.mail_purge;
  const kinds = useMemo(() => [...new Set([...KINDS, ...(Object.keys(cur?.playbooks.rules ?? {}) as DetectionKind[])])], [cur]);

  if (q.isLoading) return <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />;
  if (q.isError || !cur) return <p className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-300">{t("itdrSet.loadFailed", { code: q.error instanceof ApiError ? q.error.code : "error" })}</p>;

  const { alerting, playbooks } = cur;
  const act = playbooks.mode === "act";
  const toggleAction = (k: DetectionKind, a: ResponseAction) =>
    edit((s) => {
      const list = s.playbooks.rules[k] ?? [];
      s.playbooks.rules[k] = list.includes(a) ? list.filter((x) => x !== a) : [...list, a];
      return s;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold">{t("itdrSet.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("itdrSet.subtitle")}</p>
        </div>
        {dirty && <Badge variant="outline" className="border-amber-500/40 text-amber-300">{t("itdrSet.unsaved")}</Badge>}
        <Button variant="outline" size="sm" disabled={!dirty || save.isPending} onClick={() => setDraft(null)}>{t("itdrSet.reset")}</Button>
        <Button size="sm" disabled={!dirty || save.isPending} onClick={() => draft && save.mutate(draft)}>
          {save.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Save className="mr-1 size-4" />}
          {t("itdrSet.save")}
        </Button>
      </div>

      <div className={cn("rounded-xl border p-4", alerting.previewMode ? "border-sky-500/40 bg-sky-500/5" : "border-border")}>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t("itdrSet.preview.title")}</p>
            <p className="text-sm text-muted-foreground">{alerting.previewMode ? t("itdrSet.preview.on") : t("itdrSet.preview.off")}</p>
          </div>
          <Switch checked={alerting.previewMode} onCheckedChange={(v) => edit((s) => ((s.alerting.previewMode = v), s))} aria-label={t("itdrSet.preview.title")} />
        </div>
      </div>

      <Card icon={BellRing} title={t("itdrSet.alerting.title")}>
        <Row label={t("itdrSet.alerting.enabled")} help={t("itdrSet.alerting.enabledHelp")}>
          <Switch checked={alerting.enabled} onCheckedChange={(v) => edit((s) => ((s.alerting.enabled = v), s))} aria-label={t("itdrSet.alerting.enabled")} />
        </Row>
        <div className={cn("space-y-4", (!alerting.enabled || alerting.previewMode) && "opacity-50")}>
          <Row label={t("itdrSet.alerting.ticketMin")}>
            <SeveritySelect label={t("itdrSet.alerting.ticketMin")} value={alerting.ticketMinSeverity} onChange={(v) => edit((s) => ((s.alerting.ticketMinSeverity = v), s))} />
          </Row>
          <Row label={t("itdrSet.alerting.popupMin")} help={t("itdrSet.alerting.popupHelp")}>
            <SeveritySelect label={t("itdrSet.alerting.popupMin")} value={alerting.popupMinSeverity} onChange={(v) => edit((s) => ((s.alerting.popupMinSeverity = v), s))} />
          </Row>
          <Row label={t("itdrSet.alerting.teamsMin")} help={t("itdrSet.alerting.teamsHelp")}>
            <SeveritySelect label={t("itdrSet.alerting.teamsMin")} value={alerting.teamsMinSeverity ?? "critical"} onChange={(v) => edit((s) => ((s.alerting.teamsMinSeverity = v), s))} />
          </Row>
          <Row label={t("itdrSet.alerting.channels")}>
            <div className="flex flex-wrap gap-1.5">
              {([["email", Mail], ["sms", Smartphone], ["teams", MessagesSquare]] as const).map(([k, Icon]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={alerting.channels[k]}
                  onClick={() => edit((s) => ((s.alerting.channels[k] = !s.alerting.channels[k]), s))}
                  className={cn("flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs", alerting.channels[k] ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10" : "text-muted-foreground hover:text-foreground")}
                >
                  <Icon className="size-3.5" />
                  {t(`itdrSet.alerting.${k}`)}
                </button>
              ))}
            </div>
          </Row>
          <Row label={t("itdrSet.alerting.recipients")}>
            <RecipientsPicker value={alerting.recipients} onChange={(ids) => edit((s) => ((s.alerting.recipients = ids), s))} />
          </Row>
        </div>
      </Card>

      <Card icon={Zap} title={t("itdrSet.play.title")} tone={act && playbooks.enabled ? "border-red-500/50" : undefined}>
        <div role="alert" className="space-y-1.5 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-100">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="size-4 shrink-0" />
            {t("itdrSet.play.warnTitle")}
          </p>
          <p>{t("itdrSet.play.warnAct")}</p>
          <p className="flex gap-2 text-sky-200">
            <Eye className="mt-0.5 size-4 shrink-0" />
            {t("itdrSet.play.warnWatch")}
          </p>
        </div>
        <Row label={t("itdrSet.play.enabled")}>
          <Switch checked={playbooks.enabled} onCheckedChange={(v) => edit((s) => ((s.playbooks.enabled = v), s))} aria-label={t("itdrSet.play.enabled")} />
        </Row>
        <div className={cn("space-y-4", !playbooks.enabled && "pointer-events-none opacity-50")}>
          <Row label={t("itdrSet.play.mode")}>
            <div className="flex gap-1.5" role="group">
              <button type="button" aria-pressed={!act} onClick={() => edit((s) => ((s.playbooks.mode = "watch"), s))} className={cn("flex items-center gap-1 rounded-full border px-3 py-1 text-xs", !act ? "border-sky-500/60 bg-sky-500/15 text-sky-200" : "text-muted-foreground hover:text-foreground")}>
                <Eye className="size-3.5" />
                {t("itdrSet.play.watch")}
              </button>
              <button
                type="button"
                aria-pressed={act}
                onClick={() => {
                  if (!act && !window.confirm(t("itdrSet.play.actConfirm"))) return;
                  edit((s) => ((s.playbooks.mode = "act"), s));
                }}
                className={cn("flex items-center gap-1 rounded-full border px-3 py-1 text-xs", act ? "border-red-500/60 bg-red-500/15 text-red-200" : "text-muted-foreground hover:text-foreground")}
              >
                <Zap className="size-3.5" />
                {t("itdrSet.play.act")}
              </button>
            </div>
          </Row>
          <Row label={t("itdrSet.play.minSeverity")}>
            <SeveritySelect label={t("itdrSet.play.minSeverity")} value={playbooks.minSeverity} onChange={(v) => edit((s) => ((s.playbooks.minSeverity = v), s))} />
          </Row>
          <Row label={t("itdrSet.play.maxPerHour")}>
            <Input
              type="number"
              min={1}
              max={100}
              value={playbooks.maxPerHour}
              onChange={(e) => edit((s) => ((s.playbooks.maxPerHour = Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1)))), s))}
              className="h-9 w-24"
              aria-label={t("itdrSet.play.maxPerHour")}
            />
          </Row>
          <Row label={t("itdrSet.play.includePrivileged")} help={t("itdrSet.play.includePrivilegedHelp")}>
            <Switch checked={playbooks.includePrivileged} onCheckedChange={(v) => edit((s) => ((s.playbooks.includePrivileged = v), s))} aria-label={t("itdrSet.play.includePrivileged")} />
          </Row>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="flex-1 text-sm font-medium">{t("itdrSet.play.rules")}</p>
              <Button variant="ghost" size="sm" onClick={() => edit((s) => ((s.playbooks.rules = structuredClone(DEFAULT_PLAYBOOK_RULES)), s))}>
                {t("itdrSet.play.restore")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("itdrSet.play.rulesHelp")}</p>
            <ul className="space-y-2">
              {kinds.map((k) => {
                const list = playbooks.rules[k] ?? [];
                return (
                  <li key={k} className="rounded-xl border bg-background/60 p-2.5">
                    <p className="mb-1.5 text-sm font-medium">{t(`itdr.kinds.${k}`, { defaultValue: k })}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {AUTO_ACTIONS.map((a) => {
                        const idx = list.indexOf(a);
                        return (
                          <button
                            key={a}
                            type="button"
                            aria-pressed={idx >= 0}
                            onClick={() => toggleAction(k, a)}
                            title={t(`itdrId.actionHelp.${a}`, { defaultValue: "" })}
                            className={cn("flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs", idx >= 0 ? "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/10" : "text-muted-foreground hover:text-foreground")}
                          >
                            {idx >= 0 && <span className="font-mono text-[10px] text-[color:var(--gold)]">{idx + 1}</span>}
                            {t(`itdrId.actionLabels.${a}`)}
                          </button>
                        );
                      })}
                      {list.length === 0 && <span className="text-xs text-muted-foreground">{t("itdrSet.play.none")}</span>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </Card>

      <Card icon={MailX} title={t("itdrSet.purge.title")}>
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">{t("itdrSet.purge.warn")}</div>
        <Row label={t("itdrSet.purge.enabled")}>
          <div className="flex items-center gap-2">
            {purgeCap && !purgeCap.ok && <Badge variant="outline" className="border-red-500/30 text-red-300">{t("itdrSet.mail.purgeNoCap")}</Badge>}
            <Switch checked={cur.purgeEnabled} onCheckedChange={(v) => edit((s) => ((s.purgeEnabled = v), s))} aria-label={t("itdrSet.purge.enabled")} />
          </div>
        </Row>
      </Card>

      <div className="space-y-2 rounded-2xl border bg-background/40 p-4 text-sm">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("itdrSet.perms.title")}</p>
        <p className="text-xs text-muted-foreground">{t("itdrSet.perms.intro")}</p>
        <ul className="space-y-1 text-xs">
          {MAIL_PERMISSIONS.map((p) => (
            <li key={p.permission} className="flex flex-wrap items-center gap-2">
              <code className="font-mono">{p.permission}</code>
              <span className="text-muted-foreground">{t(p.capability === "mail_forensics" ? "itdrSet.perms.read" : "itdrSet.perms.purge")}</span>
            </li>
          ))}
          <li className="text-muted-foreground">{t("itdrSet.perms.write")}</li>
        </ul>
      </div>

      <ActionLog tenant={tenant} />
    </div>
  );
}
