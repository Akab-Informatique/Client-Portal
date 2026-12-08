import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Check, Download, EyeOff, Loader2, Printer } from "lucide-react";
import type { ImpactCounts, IncidentDetail, IncidentStatus, PersistenceItem, RemediationStep, TimelineRow, TimelineSource } from "@shared/itdr2";
import type { ResponseAction } from "@shared/itdr";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ConfirmActionDialog, TempPasswordDialog, useErrorText, useItdrRights, useUserAction } from "@/pages/itdr/shared";
import { AnonProvider, Empty, IpTagPill, Panel, Pill, Scroll, StatusPill, TD, TH, TONE, TagPill, useAnon } from "./shared2";

const PRINT_CSS = `@media print{html.itdr2-printing body *{visibility:hidden}html.itdr2-printing #itdr2-print,html.itdr2-printing #itdr2-print *{visibility:visible}html.itdr2-printing #itdr2-print{position:absolute;left:0;top:0;width:100%}.itdr2-noprint{display:none!important}}`;

const base = (tenant: string, key: string) => `/itdr/v2/tenants/${encodeURIComponent(tenant)}/incidents/${encodeURIComponent(key)}`;

export function IncidentPage({ tenant, incidentKey, onBack }: { tenant: string; incidentKey: string; onBack: () => void }) {
  const errText = useErrorText();
  const [anon, setAnon] = useState(false);
  const q = useQuery({
    queryKey: ["itdr2", "incident", tenant, incidentKey],
    queryFn: async () => {
      const r = await api.get<IncidentDetail | { incident: IncidentDetail }>(base(tenant, incidentKey));
      return "incident" in r ? r.incident : r;
    },
    refetchInterval: 30_000,
  });

  const print = () => {
    const el = document.documentElement;
    el.classList.add("itdr2-printing");
    const done = () => {
      el.classList.remove("itdr2-printing");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  };

  if (q.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (q.error || !q.data) return <Empty>{errText(q.error)}</Empty>;
  const inc = q.data;

  return (
    <AnonProvider value={anon}>
      <style>{PRINT_CSS}</style>
      <div id="itdr2-print" className="space-y-4">
        <Header inc={inc} anon={anon} onAnon={() => setAnon((x) => !x)} onBack={onBack} onPrint={print} />
        <Summary inc={inc} />
        <Impact inc={inc} />
        <Remediation tenant={tenant} incidentKey={incidentKey} inc={inc} />
        <Details inc={inc} />
        <Activity inc={inc} />
      </div>
    </AnonProvider>
  );
}

function Header({ inc, anon, onAnon, onBack, onPrint }: { inc: IncidentDetail; anon: boolean; onAnon: () => void; onBack: () => void; onPrint: () => void }) {
  const { t } = useTranslation();
  const a = useAnon();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="ghost" size="sm" className="itdr2-noprint" onClick={onBack}>
        <ArrowLeft className="mr-1 size-4" />
        {t("itdr2.incident.back")}
      </Button>
      <div className="min-w-0 flex-1 basis-60">
        <h1 className="break-all font-display text-xl font-semibold">{a.name(inc.name) || a.upn(inc.upn)}</h1>
        <p className="text-xs text-muted-foreground">
          {inc.tenantName} · {t("itdr2.incident.raised", { when: dateTime(inc.raisedAt) })}
        </p>
      </div>
      <StatusPill status={inc.status} />
      <Button variant={anon ? "default" : "outline"} size="sm" className="itdr2-noprint" aria-pressed={anon} onClick={onAnon}>
        <EyeOff className="mr-1 size-4" />
        {anon ? t("itdr2.incident.anonymized") : t("itdr2.incident.anonymize")}
      </Button>
      <Button size="sm" className="itdr2-noprint bg-[#0a0a0b] text-[#f4f4f1] hover:bg-[#1a1a1d]" onClick={onPrint}>
        <Printer className="mr-1 size-4" />
        {t("itdr2.incident.report")}
      </Button>
    </div>
  );
}

function Summary({ inc }: { inc: IncidentDetail }) {
  const { t } = useTranslation();
  return (
    <Panel title={t("itdr2.incident.summary")}>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {inc.tags.map((x) => (
          <TagPill key={x} tag={x} />
        ))}
      </div>
      <ul className="list-disc space-y-1.5 pl-5 text-sm">
        {inc.bullets.map((b, i) => (
          <li key={i}>{b}</li>
        ))}
      </ul>
    </Panel>
  );
}

function Impact({ inc }: { inc: IncidentDetail }) {
  const { t } = useTranslation();
  const im = inc.impact;
  const cards: { k: "accessed" | "sent" | "modified" | "deleted"; c: ImpactCounts; cls: string }[] = [
    { k: "accessed", c: im.accessed, cls: "border-sky-500/40 bg-sky-500/10 text-sky-300" },
    { k: "sent", c: im.sent, cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
    { k: "modified", c: im.modified, cls: "border-violet-500/40 bg-violet-500/10 text-violet-300" },
    { k: "deleted", c: im.deleted, cls: "border-red-500/40 bg-red-500/10 text-red-300" },
  ];
  const why = im.unavailable.length ? t("itdr2.incident.missing", { what: im.unavailable.join(", ") }) : t("itdr2.incident.notMeasured");
  const count = (n: number | null, key: "emails" | "documents") =>
    n === null ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-help text-muted-foreground">—</span>
        </TooltipTrigger>
        <TooltipContent>{why}</TooltipContent>
      </Tooltip>
    ) : (
      <span className="tabular-nums">{t(`itdr2.incident.${key}`, { n })}</span>
    );
  return (
    <Panel title={t("itdr2.incident.impactTitle")}>
      <p className="mb-4 text-sm">
        {im.accessMinutes === null ? t("itdr2.incident.impactUnknown") : t("itdr2.incident.impactText", { min: im.accessMinutes })} {im.containedAt ? t("itdr2.incident.contained", { when: dateTime(im.containedAt) }) : t("itdr2.incident.notContained")}
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((x) => (
          <div key={x.k} className={cn("rounded-lg border p-3", x.cls)}>
            <p className="text-xs font-medium uppercase tracking-wide">{t(`itdr2.incident.${x.k}`)}</p>
            <p className="mt-2 text-sm text-foreground">{count(x.c.emails, "emails")}</p>
            <p className="text-sm text-foreground">{count(x.c.documents, "documents")}</p>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Remediation({ tenant, incidentKey, inc }: { tenant: string; incidentKey: string; inc: IncidentDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const rights = useItdrRights();
  const [, setSp] = useSearchParams();
  const act = useUserAction(tenant);
  const [confirm, setConfirm] = useState<{ action: ResponseAction; ruleId?: string } | null>(null);
  const userId = inc.userId;
  const who = inc.upn || inc.name || incidentKey;
  const stepOf = (k: RemediationStep["key"]) => inc.steps.find((s) => s.key === k);

  const classify = useMutation({
    mutationFn: (status: IncidentStatus) => api.patch(base(tenant, incidentKey), { status }),
    onSuccess: (_d, status) => {
      toast.success(t("itdr2.incident.classified", { status: t(`itdr2.incidents.status.${status}`) }));
      void qc.invalidateQueries({ queryKey: ["itdr2"] });
      void qc.invalidateQueries({ queryKey: ["itdr"] });
    },
    onError: (e) => toast.error(errText(e)),
  });

  // Step 1 runs two actions in a row: sessions first, then the lock
  const lockout = async (extra: { force?: boolean }) => {
    if (!userId) return { ok: false as const, code: "no_user" };
    const r = await act.run(userId, "revoke_sessions", who, extra);
    if (!r.ok) return r;
    return act.run(userId, "disable_account", who, extra);
  };
  const run = async (extra: { force?: boolean }) => {
    if (!confirm || !userId) return { ok: false as const, code: "no_user" };
    if (confirm.action === "disable_account") return lockout(extra);
    return act.run(userId, confirm.action, who, { ...extra, ...(confirm.ruleId ? { ruleId: confirm.ruleId } : {}) });
  };

  const canAct = rights.respond && !!userId;
  const btn = (label: string, action: ResponseAction, ruleId?: string, danger = false) => (
    <Button size="sm" variant={danger ? "destructive" : "outline"} disabled={!canAct || act.pending} onClick={() => setConfirm({ action, ruleId })}>
      {label}
    </Button>
  );
  const openSent = () => setSp((p) => {
    const n = new URLSearchParams(p);
    n.set("v", "1");
    n.set("tab", "settings");
    n.set("tenant", tenant);
    return n;
  });

  const persistText = (p: PersistenceItem) => {
    switch (p.kind) {
      case "inbox_rule":
        return [p.name, p.forwardTo.length ? t("itdr2.incident.ruleForward", { to: p.forwardTo.join(", ") }) : "", p.moveTo ? t("itdr2.incident.ruleMove", { to: p.moveTo }) : "", p.deletes ? t("itdr2.incident.ruleDeletes") : "", p.enabled ? "" : t("itdr2.incident.ruleOff")].filter(Boolean).join(" · ");
      case "oauth_grant":
        return `${p.app} · ${p.scopes.slice(0, 4).join(", ")}`;
      case "mfa_method":
        return `${p.method}${p.at ? ` · ${dateTime(p.at)}` : ""}`;
      case "role":
        return p.role;
    }
  };

  const body = (k: RemediationStep["key"]): React.ReactNode => {
    switch (k) {
      case "lockout":
        return btn(t("itdr2.incident.lock"), "disable_account", undefined, true);
      case "phish":
        return (
          <Button size="sm" variant="outline" className="itdr2-noprint" onClick={openSent}>
            {t("itdr2.incident.openSent")}
          </Button>
        );
      case "persistence":
        return inc.persistence.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("itdr2.incident.persistenceNone")}</p>
        ) : (
          <ul className="space-y-2">
            {inc.persistence.map((p) => (
              <li key={`${p.kind}:${p.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border bg-background/40 px-3 py-2 text-xs">
                <Pill tone={p.kind === "inbox_rule" || p.kind === "oauth_grant" ? "red" : "yellow"}>{t(`itdr2.incident.persist.${p.kind}`)}</Pill>
                <span className="min-w-0 flex-1 break-all">{persistText(p)}</span>
                {p.kind === "inbox_rule" ? btn(t("itdr2.incident.removeRule"), "delete_inbox_rule", p.id, true) : <span className="text-muted-foreground">{t("itdr2.incident.toRemove")}</span>}
              </li>
            ))}
          </ul>
        );
      case "password":
        return btn(t("itdr2.incident.resetPassword"), "force_password_change", undefined, true);
      case "reenable":
        return btn(t("itdr2.incident.enable"), "enable_account");
      case "classify":
        return (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!rights.respond || classify.isPending} onClick={() => classify.mutate("benign")}>
              {t("itdr2.incident.markBenign")}
            </Button>
            <Button size="sm" disabled={!rights.respond || classify.isPending} onClick={() => classify.mutate("remediated")}>
              {t("itdr2.incident.markRemediated")}
            </Button>
          </div>
        );
    }
  };

  return (
    <Panel title={t("itdr2.incident.remediation")} right={!rights.respond ? <span className="text-xs text-muted-foreground">{t("itdr2.incident.needRespond")}</span> : !userId ? <span className="text-xs text-muted-foreground">{t("itdr2.incident.noUserId")}</span> : undefined}>
      <ol className="space-y-4">
        {inc.steps.map((s, i) => (
          <li key={s.key} className="flex gap-3">
            <span className={cn("mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold", s.done ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300" : "text-muted-foreground")}>{s.done ? <Check className="size-3.5" /> : i + 1}</span>
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <h3 className="text-sm font-medium">{t(`itdr2.incident.step.${s.key}.title`)}</h3>
                <p className="text-xs text-muted-foreground">{t(`itdr2.incident.step.${s.key}.help`)}</p>
                {s.done && s.doneAt && <p className="mt-0.5 text-xs text-emerald-300">{s.doneBy ? t("itdr2.incident.done", { who: s.doneBy, when: dateTime(s.doneAt) }) : t("itdr2.incident.doneNoWho", { when: dateTime(s.doneAt) })}</p>}
              </div>
              {!stepOf(s.key)?.done || s.key === "persistence" || s.key === "classify" ? <div className="itdr2-noprint">{body(s.key)}</div> : null}
            </div>
          </li>
        ))}
      </ol>
      {confirm && <ConfirmActionDialog open onOpenChange={(o) => !o && setConfirm(null)} action={confirm.action} who={who} busy={act.pending} onConfirm={async (extra) => {
        const r = await run(extra);
        if (r.ok) setConfirm(null);
        return r;
      }} />}
      <TempPasswordDialog value={act.temp} onClose={act.clearTemp} />
    </Panel>
  );
}

function Details({ inc }: { inc: IncidentDetail }) {
  const { t } = useTranslation();
  const a = useAnon();
  const u = inc.user;
  const rows: [string, React.ReactNode][] = u
    ? [
        ["upn", a.upn(u.upn)],
        ["name", a.name(u.name)],
        ["created", u.createdAt ? dateTime(u.createdAt) : "-"],
        ["enabled", u.enabled === null ? "-" : u.enabled ? t("itdr2.yes") : t("itdr2.no")],
        ["roles", u.roles.join(", ") || "-"],
        ["methods", u.methods.join(", ") || "-"],
        ["mfa", u.mfaRegistered === null ? "-" : u.mfaRegistered ? t("itdr2.yes") : t("itdr2.no")],
        ["risk", u.riskLevel ?? "-"],
      ]
    : [];
  return (
    <Panel title={t("itdr2.incident.details")}>
      {rows.length === 0 ? (
        <Empty>{t("itdr2.incident.noUserId")}</Empty>
      ) : (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {rows.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(`itdr2.incident.d.${k}`)}</dt>
              <dd className="break-words text-sm">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

type ATab = "timeline" | "logins" | "persistence" | "alerts";

function Activity({ inc }: { inc: IncidentDetail }) {
  const { t } = useTranslation();
  const a = useAnon();
  const [tab, setTab] = useState<ATab>("timeline");
  const [sources, setSources] = useState<TimelineSource[]>([]);
  const [ipFilter, setIpFilter] = useState<{ ip: string; keep: boolean } | null>(null);
  const [menu, setMenu] = useState<{ ip: string; x: number; y: number } | null>(null);

  const present = useMemo(() => Array.from(new Set(inc.timeline.map((r) => r.source))), [inc.timeline]);
  const rows = useMemo(
    () => inc.timeline.filter((r) => (sources.length === 0 || sources.includes(r.source)) && (!ipFilter || (ipFilter.keep ? r.ip === ipFilter.ip : r.ip !== ipFilter.ip))),
    [inc.timeline, sources, ipFilter],
  );

  const exportCsv = () => {
    const head = ["at", "source", "action", "target", "ip", "ipTag", "isp", "city", "region", "country", "attacker"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = [head.join(","), ...rows.map((r) => head.map((h) => esc(h === "ip" ? a.ip(r.ip) : (r as Record<string, unknown>)[h])).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
    const el = document.createElement("a");
    el.href = url;
    el.download = `incident-${inc.key}.csv`;
    el.click();
    URL.revokeObjectURL(url);
  };

  const chip = (on: boolean) => cn("rounded-md px-2.5 py-1 text-xs", on ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground");
  const ipCell = (r: TimelineRow) => (
    <button type="button" className="mr-1 underline-offset-2 hover:underline" onClick={(e) => setMenu({ ip: r.ip, x: e.clientX, y: e.clientY })} onContextMenu={(e) => { e.preventDefault(); setMenu({ ip: r.ip, x: e.clientX, y: e.clientY }); }}>
      {a.ip(r.ip)}
    </button>
  );

  return (
    <Panel
      title={t("itdr2.incident.activity")}
      right={
        tab === "timeline" ? (
          <Button size="sm" variant="outline" className="itdr2-noprint" onClick={exportCsv}>
            <Download className="mr-1 size-4" />
            {t("itdr2.exportCsv")}
          </Button>
        ) : undefined
      }
    >
      <div role="tablist" className="itdr2-noprint mb-3 inline-flex flex-wrap rounded-lg border p-0.5">
        {(["timeline", "logins", "persistence", "alerts"] as const).map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={chip(tab === x)}>
            {t(`itdr2.incident.tab.${x}`)}
          </button>
        ))}
      </div>

      {tab === "timeline" && (
        <>
          <div className="itdr2-noprint mb-3 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">{t("itdr2.incident.filterSource")}</span>
            <button type="button" className={chip(sources.length === 0)} onClick={() => setSources([])}>
              {t("itdr2.incident.allSources")}
            </button>
            {present.map((s) => (
              <button key={s} type="button" aria-pressed={sources.includes(s)} className={chip(sources.includes(s))} onClick={() => setSources((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]))}>
                {t(`itdr2.source.${s}`)}
              </button>
            ))}
            {ipFilter && (
              <Pill tone="blue">
                {ipFilter.keep ? t("itdr2.incident.ipFilter", { ip: a.ip(ipFilter.ip) }) : t("itdr2.incident.ipFilterOut", { ip: a.ip(ipFilter.ip) })}
              </Pill>
            )}
            {(sources.length > 0 || ipFilter) && (
              <button type="button" className="text-xs text-[color:var(--gold)]" onClick={() => { setSources([]); setIpFilter(null); }}>
                {t("itdr2.incident.clearFilters")}
              </button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">{t("itdr2.incident.rows", { n: rows.length })}</span>
          </div>
          {rows.length === 0 ? (
            <Empty>{t("itdr2.none")}</Empty>
          ) : (
            <Scroll>
              <table className="w-full min-w-[980px]">
                <thead className="border-b">
                  <tr>
                    {["at", "action", "target", "ip", "isp", "city", "region", "country"].map((c) => (
                      <th key={c} className={TH}>
                        {t(`itdr2.incident.col.${c}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r.id} className={cn(r.attacker && "bg-red-500/10")}>
                      <td className={cn(TD, "whitespace-nowrap")}>{dateTime(r.at)}</td>
                      <td className={TD}>
                        <span className={cn("inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", TONE[r.tone])}>{r.action}</span>
                      </td>
                      <td className={cn(TD, "max-w-56 break-words")}>{r.target}</td>
                      <td className={cn(TD, "whitespace-nowrap")}>
                        {ipCell(r)}
                        <IpTagPill tag={r.ipTag} />
                      </td>
                      <td className={TD}>{r.isp}</td>
                      <td className={TD}>{r.city}</td>
                      <td className={TD}>{r.region}</td>
                      <td className={TD}>{r.country}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          )}
        </>
      )}

      {tab === "logins" &&
        (inc.signIns.length === 0 ? (
          <Empty>{t("itdr2.none")}</Empty>
        ) : (
          <Scroll>
            <table className="w-full min-w-[900px]">
              <thead className="border-b">
                <tr>
                  {["at", "app", "result", "ip", "city", "country", "device"].map((c) => (
                    <th key={c} className={TH}>
                      {t(`itdr2.incident.col.${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {inc.signIns.map((s) => (
                  <tr key={s.id}>
                    <td className={cn(TD, "whitespace-nowrap")}>{dateTime(s.at)}</td>
                    <td className={TD}>{s.app}</td>
                    <td className={TD}>
                      <Pill tone={s.ok ? "green" : "yellow"} title={s.failure}>
                        {s.ok ? t("itdr2.incident.success") : t("itdr2.incident.failure")}
                      </Pill>
                    </td>
                    <td className={cn(TD, "whitespace-nowrap")}>
                      {a.ip(s.ip)} <IpTagPill tag={s.ipTag} />
                    </td>
                    <td className={TD}>{s.city}</td>
                    <td className={TD}>{s.country}</td>
                    <td className={TD}>{s.device}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroll>
        ))}

      {tab === "persistence" &&
        (inc.persistence.length === 0 ? (
          <Empty>{t("itdr2.incident.persistenceNone")}</Empty>
        ) : (
          <ul className="space-y-2">
            {inc.persistence.map((p) => (
              <li key={`${p.kind}:${p.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border bg-background/40 px-3 py-2 text-xs">
                <Pill tone="violet">{t(`itdr2.incident.persist.${p.kind}`)}</Pill>
                <span className="break-all">{p.kind === "inbox_rule" ? p.name : p.kind === "oauth_grant" ? p.app : p.kind === "mfa_method" ? p.method : p.role}</span>
              </li>
            ))}
          </ul>
        ))}

      {tab === "alerts" &&
        (inc.alerts.length === 0 ? (
          <Empty>{t("itdr2.incident.alertsNone")}</Empty>
        ) : (
          <ul className="space-y-2">
            {inc.alerts.map((al) => (
              <li key={al.id} className="flex flex-wrap items-center gap-2 rounded-lg border bg-background/40 px-3 py-2 text-xs">
                <Pill tone={al.severity === "critical" ? "red" : al.severity === "high" ? "orange" : "yellow"}>{al.severity}</Pill>
                <span className="min-w-0 flex-1">{al.title}</span>
                <span className="text-muted-foreground">{dateTime(al.firstSeenAt)}</span>
              </li>
            ))}
          </ul>
        ))}

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div className="fixed z-50 min-w-44 rounded-lg border bg-popover p-1 text-sm shadow-lg" style={{ left: Math.min(menu.x, window.innerWidth - 190), top: menu.y }}>
            <button type="button" className="block w-full rounded-md px-3 py-1.5 text-left hover:bg-accent" onClick={() => { setIpFilter({ ip: menu.ip, keep: true }); setMenu(null); }}>
              {t("itdr2.incident.ipInclude")}
            </button>
            <button type="button" className="block w-full rounded-md px-3 py-1.5 text-left hover:bg-accent" onClick={() => { setIpFilter({ ip: menu.ip, keep: false }); setMenu(null); }}>
              {t("itdr2.incident.ipExclude")}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
