import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, History, Loader2, Play, ShieldAlert, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SEVERITIES, type RetroFinding, type RetroResult, type RetroScanView, type Severity } from "@shared/itdr";
import { SEVERITY_STYLE, useErrorText } from "./shared";
import { UserDrawer } from "./UserDrawer";

const CHIPS = [1, 3, 7, 14, 30];
const selectCls = "h-9 rounded-md border bg-transparent px-2 text-sm";
const iso = (d: Date) => d.toISOString().slice(0, 10);

function PerDayChart({ rows }: { rows: RetroResult["perDay"] }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  const W = 600;
  const H = 120;
  const max = Math.max(1, ...rows.map((r) => r.signIns));
  const maxF = Math.max(1, ...rows.map((r) => r.findings));
  const bw = W / rows.length;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full" role="img" aria-label={t("itdrRetro.perDay")}>
        <line x1="0" x2={W} y1={H} y2={H} stroke="currentColor" strokeOpacity="0.2" />
        {rows.map((r, i) => {
          const h = (r.signIns / max) * (H - 14);
          const hf = (r.failed / max) * (H - 14);
          const x = i * bw + bw * 0.15;
          const w = bw * 0.7;
          return (
            <g key={r.day}>
              <title>{`${r.day} · ${r.signIns} / ${r.failed} / ${r.findings}`}</title>
              <rect x={x} y={H - h} width={w} height={h} rx="2" fill="currentColor" fillOpacity="0.18" />
              <rect x={x} y={H - hf} width={w} height={hf} rx="2" fill="#fb923c" fillOpacity="0.8" />
              {r.findings > 0 && <circle cx={x + w / 2} cy={Math.max(6, 14 - (r.findings / maxF) * 4)} r={3 + (r.findings / maxF) * 4} fill="#f87171" />}
              {(rows.length <= 10 || i % Math.ceil(rows.length / 10) === 0) && (
                <text x={x + w / 2} y={H + 13} textAnchor="middle" className="fill-muted-foreground text-[9px]">{r.day.slice(5)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <p className="mt-1 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-foreground/20" />{t("itdrRetro.read.signIns")}</span>
        <span className="flex items-center gap-1"><span className="size-2 rounded-sm bg-orange-400" />{t("itdrRetro.perDayFailed")}</span>
        <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-red-400" />{t("itdrRetro.perDayFindings")}</span>
      </p>
    </div>
  );
}

/** Rétro-analyse tab: re-reads the past period of the logs to find out what live collection missed (needs itdr.respond) */
export function RetroTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const base = `/itdr/tenants/${encodeURIComponent(tenant)}/retro`;

  const [mode, setMode] = useState<"days" | "range">("days");
  const [days, setDays] = useState(7);
  const today = iso(new Date());
  const [from, setFrom] = useState(iso(new Date(Date.now() - 7 * 86400_000)));
  const [to, setTo] = useState(today);
  const [scanId, setScanId] = useState<string | null>(null);
  const [onlyMissed, setOnlyMissed] = useState(false);
  const [sev, setSev] = useState("");
  const [kind, setKind] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [userOpen, setUserOpen] = useState<string | null>(null);

  useEffect(() => {
    setScanId(null);
    setPicked(new Set());
    setSel(null);
  }, [tenant]);

  const history = useQuery({ queryKey: ["itdr", "retro", tenant], queryFn: () => api.get<{ items: RetroScanView[] }>(base), retry: false });
  // Resume a scan already running (or show the latest one) when the tab opens
  useEffect(() => {
    if (scanId || !history.data) return;
    const first = history.data.items.find((s) => s.status === "running") ?? history.data.items[0];
    if (first) setScanId(first.id);
  }, [history.data, scanId]);

  const scan = useQuery({
    queryKey: ["itdr", "retro", tenant, scanId],
    queryFn: () => api.get<RetroScanView>(`${base}/${scanId}`),
    enabled: !!scanId,
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === "running" ? 2000 : false),
  });
  const cur = scan.data;
  const running = cur?.status === "running";
  const wasRunning = useMemo(() => ({ v: false }), []);
  useEffect(() => {
    if (running) wasRunning.v = true;
    else if (wasRunning.v && cur) {
      wasRunning.v = false;
      void qc.invalidateQueries({ queryKey: ["itdr", "retro", tenant] });
    }
  }, [running, cur, qc, tenant, wasRunning]);

  const start = useMutation({
    mutationFn: () => api.post<{ id: string }>(base, mode === "days" ? { days } : { from, to }),
    onSuccess: (r) => {
      toast.success(t("itdrRetro.started"));
      setScanId(r.id);
      setPicked(new Set());
      setSel(null);
      void qc.invalidateQueries({ queryKey: ["itdr", "retro", tenant] });
    },
    onError: (e) => toast.error(e instanceof ApiError && e.code === "scan_running" ? t("itdrRetro.alreadyRunning") : errText(e)),
  });

  const promote = useMutation({
    mutationFn: () => api.post<{ promoted?: number }>(`${base}/${scanId}/promote`, { fingerprints: [...picked] }),
    onSuccess: (r) => {
      toast.success(t("itdrRetro.promoted", { n: r.promoted ?? picked.size }));
      setPicked(new Set());
      void qc.invalidateQueries({ queryKey: ["itdr"] });
    },
    onError: (e) => toast.error(errText(e)),
  });

  const result = cur?.status === "done" ? cur.result : null;
  const findings = result?.findings ?? [];
  const missedTotal = result ? SEVERITIES.reduce((n, s) => n + (result.missed[s] ?? 0), 0) : 0;
  const kinds = useMemo(() => [...new Set(findings.map((f) => f.kind))], [findings]);
  const shown = findings.filter((f) => (!onlyMissed || !f.alreadyAlerted) && (!sev || f.severity === sev) && (!kind || f.kind === kind));
  const pickable = shown.filter((f) => !f.alreadyAlerted && !f.promoted);
  const selected = findings.find((f) => f.fingerprint === sel) ?? null;
  const toggle = (fp: string) => setPicked((p) => { const n = new Set(p); n.has(fp) ? n.delete(fp) : n.add(fp); return n; });
  const allPicked = pickable.length > 0 && pickable.every((f) => picked.has(f.fingerprint));
  const startDisabled = start.isPending || running || (mode === "days" ? !(days >= 1 && days <= 30) : !from || !to || from > to || from < iso(new Date(Date.now() - 30 * 86400_000)) || to > today);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border bg-background/40 p-5">
        <h2 className="font-display text-lg font-semibold">{t("itdrRetro.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("itdrRetro.intro")}</p>
        <p className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {t("itdrRetro.limit")}
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="inline-flex rounded-lg border p-0.5 text-sm">
            {(["days", "range"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={cn("rounded-md px-3 py-1", mode === m ? "bg-accent font-medium" : "text-muted-foreground hover:text-foreground")}>
                {t(`itdrRetro.mode.${m}`)}
              </button>
            ))}
          </div>
          {mode === "days" ? (
            <>
              <div className="flex flex-wrap gap-1">
                {CHIPS.map((n) => (
                  <button key={n} type="button" onClick={() => setDays(n)} className={cn("h-9 rounded-full border px-3 text-sm", days === n ? "border-[color:var(--gold)] bg-[color:var(--gold)]/10 font-medium" : "text-muted-foreground hover:text-foreground")}>
                    {t("itdrRetro.daysChip", { n })}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                {t("itdrRetro.daysLabel")}
                <Input type="number" min={1} max={30} value={days} onChange={(e) => setDays(Math.min(30, Math.max(1, Number(e.target.value) || 1)))} className="h-9 w-20" />
              </label>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <label className="flex items-center gap-2">{t("itdrRetro.from")}<Input type="date" value={from} min={iso(new Date(Date.now() - 30 * 86400_000))} max={today} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" /></label>
              <label className="flex items-center gap-2">{t("itdrRetro.to")}<Input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" /></label>
            </div>
          )}
          <Button disabled={startDisabled} onClick={() => start.mutate()}>
            {start.isPending || running ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Play className="mr-1 size-4" />}
            {running ? t("itdrRetro.running") : t("itdrRetro.run")}
          </Button>
        </div>
      </div>

      {running && cur && (
        <div className="rounded-xl border bg-background/40 p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin text-muted-foreground" />{cur.step ?? t("itdrRetro.running")}</span>
            <span className="font-mono text-muted-foreground">{cur.progress} %</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-accent" role="progressbar" aria-valuenow={cur.progress} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-grad-gold transition-[width] duration-500" style={{ width: `${cur.progress}%` }} />
          </div>
        </div>
      )}

      {cur?.status === "failed" && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
          <AlertTriangle className="size-4 shrink-0" />
          {t("itdrRetro.failed", { error: cur.error ?? "?" })}
        </div>
      )}
      {scan.isError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
          <AlertTriangle className="size-4" />
          {t("itdrRetro.loadFailed", { code: scan.error instanceof ApiError ? scan.error.code : "error" })}
        </div>
      )}

      {result && cur && (
        <>
          <div className={cn("rounded-2xl border p-5", missedTotal > 0 ? "border-red-500/30 bg-red-500/5" : "border-emerald-500/30 bg-emerald-500/5")}>
            <div className="flex flex-wrap items-center gap-3">
              <span className={cn("flex size-11 items-center justify-center rounded-xl", missedTotal > 0 ? "bg-red-500/15 text-red-300" : "bg-emerald-500/15 text-emerald-300")}>
                {missedTotal > 0 ? <ShieldAlert className="size-5" /> : <CheckCircle2 className="size-5" />}
              </span>
              <div className="min-w-0 flex-1 basis-56">
                <p className={cn("font-display text-xl font-semibold", missedTotal > 0 ? "text-red-300" : "text-emerald-300")}>
                  {missedTotal > 0 ? t("itdrRetro.missed", { count: missedTotal }) : t("itdrRetro.nothingMissed")}
                </p>
                <p className="text-sm text-muted-foreground">{missedTotal > 0 ? t("itdrRetro.missedHelp") : t("itdrRetro.nothingMissedHelp")}</p>
              </div>
              <div className="flex gap-1">
                {SEVERITIES.filter((s) => (result.missed[s] ?? 0) > 0).map((s) => (
                  <span key={s} className={cn("rounded px-1.5 text-xs font-medium", SEVERITY_STYLE[s].pill)}>{result.missed[s]}</span>
                ))}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {(["signIns", "auditEvents", "users", "rules", "grants"] as const).map((k) => (
                <div key={k} className="rounded-lg border bg-background/40 px-3 py-2">
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(`itdrRetro.read.${k}`)}</p>
                  <p className="font-mono text-lg font-semibold">{result.read[k].toLocaleString()}</p>
                </div>
              ))}
            </div>
            {result.read.firstEventAt && result.read.lastEventAt && (
              <p className="mt-2 text-xs text-muted-foreground">{t("itdrRetro.covered", { from: dateTime(result.read.firstEventAt), to: dateTime(result.read.lastEventAt) })}</p>
            )}
            {result.unavailable.length > 0 && (
              <p className="mt-2 text-xs text-amber-300">
                {t("itdrRetro.partial")} {result.unavailable.map((c) => t(`itdr.capabilities.${c}`)).join(" · ")}
              </p>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_minmax(0,18rem)]">
            <div className="rounded-xl border bg-background/40 p-4">
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("itdrRetro.perDay")}</h3>
              <PerDayChart rows={result.perDay} />
            </div>
            <div className="rounded-xl border bg-background/40 p-4">
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("itdrRetro.topUsers")}</h3>
              {result.topUsers.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("itdrRetro.none")}</p>
              ) : (
                <ul className="space-y-1.5">
                  {result.topUsers.slice(0, 8).map((u) => (
                    <li key={u.userId}>
                      <button type="button" onClick={() => setUserOpen(u.userId)} className="flex w-full items-center gap-2 text-left text-sm hover:text-foreground">
                        <span className={cn("size-2 shrink-0 rounded-full", SEVERITY_STYLE[u.worst].dot)} />
                        <span className="min-w-0 flex-1 truncate">{u.upn}</span>
                        <span className="font-mono text-xs text-muted-foreground">{u.findings}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="mr-2 font-display text-base font-semibold">{t("itdrRetro.findings")} ({shown.length})</h3>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={onlyMissed} onCheckedChange={(v) => setOnlyMissed(v === true)} />
                {t("itdrRetro.onlyMissed")}
              </label>
              <select value={sev} onChange={(e) => setSev(e.target.value)} className={selectCls} aria-label={t("itdrRetro.col.sev")}>
                <option value="" className="bg-background">{t("itdrRetro.allSeverities")}</option>
                {SEVERITIES.map((s) => <option key={s} value={s} className="bg-background">{t(`itdr.severity.${s}`, { defaultValue: s })}</option>)}
              </select>
              <select value={kind} onChange={(e) => setKind(e.target.value)} className={selectCls} aria-label={t("itdrRetro.allKinds")}>
                <option value="" className="bg-background">{t("itdrRetro.allKinds")}</option>
                {kinds.map((k) => <option key={k} value={k} className="bg-background">{t(`itdr.kinds.${k}`)}</option>)}
              </select>
              <div className="ml-auto flex items-center gap-2">
                {pickable.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => setPicked(allPicked ? new Set() : new Set(pickable.map((f) => f.fingerprint)))}>
                    {t("itdrRetro.selectAll")}
                  </Button>
                )}
                <Button size="sm" disabled={picked.size === 0 || promote.isPending} onClick={() => promote.mutate()} title={t("itdrRetro.promoteHelp")}>
                  {promote.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
                  {t("itdrRetro.promote", { n: picked.size })}
                </Button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border bg-background/40">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="w-8 px-3 py-2" />
                      <th className="px-3 py-2 font-medium">{t("itdrRetro.col.sev")}</th>
                      <th className="px-3 py-2 font-medium">{t("itdrRetro.col.finding")}</th>
                      <th className="hidden px-3 py-2 font-medium md:table-cell">{t("itdrRetro.col.user")}</th>
                      <th className="hidden px-3 py-2 font-medium sm:table-cell">{t("itdrRetro.col.day")}</th>
                      <th className="px-3 py-2 font-medium">{t("itdrRetro.col.state")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.length === 0 && (
                      <tr><td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">{t("itdrRetro.none")}</td></tr>
                    )}
                    {shown.map((f) => (
                      <FindingRow key={f.fingerprint} f={f} checked={picked.has(f.fingerprint)} active={sel === f.fingerprint} onCheck={() => toggle(f.fingerprint)} onOpen={() => setSel(sel === f.fingerprint ? null : f.fingerprint)} />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {selected && (
              <div className="rounded-xl border bg-background/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("itdrRetro.evidence")}</h4>
                  <span className="text-sm font-medium">{selected.title}</span>
                  {selected.userId && (
                    <Button size="sm" variant="outline" className="ml-auto" onClick={() => setUserOpen(selected.userId)}>
                      <User className="mr-1 size-4" />
                      {t("itdrRetro.openUser")}
                    </Button>
                  )}
                </div>
                <pre className="mt-2 max-h-72 overflow-auto rounded-lg border bg-background/60 p-3 text-xs">{JSON.stringify(selected.detail, null, 2)}</pre>
              </div>
            )}
          </div>
        </>
      )}

      <div className="rounded-xl border bg-background/40 p-4">
        <h3 className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          <History className="size-3.5" />
          {t("itdrRetro.history")}
        </h3>
        {history.isLoading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (history.data?.items.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">{t("itdrRetro.historyNone")}</p>
        ) : (
          <ul className="divide-y">
            {history.data!.items.map((s) => (
              <li key={s.id} className={cn("flex flex-wrap items-center gap-3 py-2 text-sm", s.id === scanId && "font-medium")}>
                <span className="font-mono text-xs text-muted-foreground">{dateTime(s.startedAt)}</span>
                <span>{s.fromDay} → {s.toDay} · {t("itdrRetro.days", { n: s.days })}</span>
                <span className={cn("rounded-full border px-2 py-0.5 text-[11px]", s.status === "done" ? "border-emerald-500/30 text-emerald-300" : s.status === "failed" ? "border-red-500/40 text-red-300" : "border-amber-500/40 text-amber-300")}>{t(`itdrRetro.status.${s.status}`)}</span>
                {s.status === "running" && <span className="font-mono text-xs text-muted-foreground">{s.progress} %</span>}
                <Button size="sm" variant="ghost" className="ml-auto" disabled={s.id === scanId} onClick={() => { setScanId(s.id); setPicked(new Set()); setSel(null); }}>
                  {t("itdrRetro.open")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <UserDrawer tenant={tenant} userId={userOpen} onClose={() => setUserOpen(null)} />
    </div>
  );
}

function FindingRow({ f, checked, active, onCheck, onOpen }: { f: RetroFinding; checked: boolean; active: boolean; onCheck: () => void; onOpen: () => void }) {
  const { t } = useTranslation();
  const canPick = !f.alreadyAlerted && !f.promoted;
  const badge = f.promoted ? "promoted" : f.alreadyAlerted ? "alerted" : "new";
  const sev: Severity = f.severity;
  return (
    <tr tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} className={cn("cursor-pointer border-b last:border-0 hover:bg-accent/40 focus:bg-accent/40 focus:outline-none", active && "bg-accent/40")}>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
        {canPick && <Checkbox checked={checked} onCheckedChange={onCheck} aria-label={t("itdrRetro.select")} />}
      </td>
      <td className="px-3 py-2">
        <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", SEVERITY_STYLE[sev].pill)}>{t(`itdr.severity.${sev}`, { defaultValue: sev })}</span>
      </td>
      <td className="max-w-[22rem] px-3 py-2">
        <p className="truncate font-medium">{f.title}</p>
        <p className="truncate text-xs text-muted-foreground">{t(`itdr.kinds.${f.kind}`)}</p>
      </td>
      <td className="hidden max-w-[14rem] truncate px-3 py-2 text-xs text-muted-foreground md:table-cell">{f.upn ?? "—"}</td>
      <td className="hidden whitespace-nowrap px-3 py-2 font-mono text-xs text-muted-foreground sm:table-cell">{f.day}</td>
      <td className="px-3 py-2">
        <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", badge === "new" ? "border-red-500/40 bg-red-500/10 text-red-300" : badge === "promoted" ? "border-sky-500/40 bg-sky-500/10 text-sky-300" : "border-emerald-500/30 text-emerald-300")}>
          {t(`itdrRetro.badge.${badge}`)}
        </span>
      </td>
    </tr>
  );
}
