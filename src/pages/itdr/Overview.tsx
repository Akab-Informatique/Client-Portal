import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, ChevronRight, Loader2, ShieldCheck } from "lucide-react";
import { CAPABILITIES, MAIL_PERMISSIONS, REQUIRED_APP_PERMISSIONS, SEVERITIES, type Capability, type Overview } from "@shared/itdr";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SEVERITY_STYLE } from "./shared";

/** Why a capability is red, in words: a missing permission, a missing licence, a refused sign-in, Microsoft not answering, or simply never read yet */
type Cause = "permission" | "licence" | "signin" | "unreachable" | "never";
function causeOf(error: string | undefined): Cause {
  if (error === "not_permitted") return "permission";
  if (error === "license_required") return "licence";
  if (error === "unauthorized") return "signin";
  if (error === "rate_limited" || error === "unreachable") return "unreachable";
  return "never";
}
/** The Graph permissions (and licence) a capability needs */
function needsOf(c: Capability) {
  const req = REQUIRED_APP_PERMISSIONS.filter((p) => p.capability === c);
  const perms = req.length ? req.map((p) => p.permission) : MAIL_PERMISSIONS.filter((p) => p.capability === c).map((p) => p.permission);
  const licence = req.find((p) => p.needs)?.needs;
  return { perms: [...new Set(perms)], licence };
}

function ScoreRing({ score }: { score: number | null }) {
  const r = 54;
  const c = 2 * Math.PI * r;
  const v = score ?? 0;
  const tone = score === null ? "stroke-muted-foreground/40" : score >= 80 ? "stroke-emerald-400" : score >= 60 ? "stroke-amber-400" : "stroke-red-400";
  return (
    <svg viewBox="0 0 140 140" className="size-36 shrink-0" role="img" aria-label={score === null ? "—" : `${score}/100`}>
      <circle cx="70" cy="70" r={r} fill="none" strokeWidth="12" className="stroke-border" />
      <circle cx="70" cy="70" r={r} fill="none" strokeWidth="12" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (c * v) / 100} transform="rotate(-90 70 70)" className={cn("transition-all duration-700", tone)} />
      <text x="70" y="76" textAnchor="middle" className="fill-foreground font-display text-4xl font-semibold">
        {score === null ? "—" : score}
      </text>
    </svg>
  );
}

function Trend({ data }: { data: Overview["trend"] }) {
  const { t } = useTranslation();
  const W = 560;
  const H = 150;
  const pad = 6;
  const max = Math.max(1, ...data.map((d) => d.signIns));
  const maxAlerts = Math.max(1, ...data.map((d) => d.alerts));
  const step = data.length > 1 ? (W - pad * 2) / (data.length - 1) : 0;
  const x = (i: number) => pad + i * step;
  const y = (v: number) => H - 22 - (v / max) * (H - 36);
  const line = (key: "signIns" | "failed") => data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(" ");
  const area = data.length ? `${line("signIns")} L${x(data.length - 1).toFixed(1)},${H - 22} L${x(0).toFixed(1)},${H - 22} Z` : "";
  const bw = Math.max(4, Math.min(14, step * 0.45));
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label={t("itdr.overview.trendTitle")}>
        <defs>
          <linearGradient id="itdr-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffce1a" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#ffce1a" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={pad} x2={W - pad} y1={H - 22} y2={H - 22} className="stroke-border" />
        {data.map((d, i) => (
          <rect key={d.day} x={x(i) - bw / 2} width={bw} y={H - 22 - (d.alerts / maxAlerts) * 30} height={(d.alerts / maxAlerts) * 30} rx="2" className="fill-red-400/50" />
        ))}
        {area && <path d={area} fill="url(#itdr-area)" />}
        <path d={line("signIns")} fill="none" stroke="#ffce1a" strokeWidth="2" strokeLinejoin="round" />
        <path d={line("failed")} fill="none" stroke="#f87171" strokeWidth="2" strokeLinejoin="round" />
        {data.map((d, i) => (i % 3 === 0 || i === data.length - 1 ? (
          <text key={d.day} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[10px]">
            {d.day.slice(5)}
          </text>
        ) : null))}
        {data.map((d, i) => (
          <circle key={d.day} cx={x(i)} cy={y(d.signIns)} r="6" fill="transparent">
            <title>{`${d.day} · ${d.signIns} / ${d.failed} / ${d.alerts}`}</title>
          </circle>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#ffce1a]" />{t("itdr.overview.trendSignIns")}</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-red-400" />{t("itdr.overview.trendFailed")}</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-red-400/50" />{t("itdr.overview.trendAlerts")}</span>
      </div>
    </div>
  );
}

function Card({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border bg-background/40 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function OverviewTab({ tenant }: { tenant: string }) {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const q = useQuery({ queryKey: ["itdr", "overview", tenant], queryFn: () => api.get<Overview>(`/itdr/tenants/${encodeURIComponent(tenant)}/overview`), retry: false, refetchInterval: 60_000 });
  const go = (patch: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) n.set(k, v);
    setSp(n);
  };

  if (q.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (q.isError || !q.data)
    return (
      <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
        <AlertTriangle className="size-4" />
        {t("itdr.overview.loadFailed", { code: q.error instanceof ApiError ? q.error.code : "error" })}
      </div>
    );

  const o = q.data;
  const open = SEVERITIES.reduce((n, s) => n + (o.alertsBySeverity[s] ?? 0), 0);
  const mfaPct = o.counts.users > 0 ? Math.round((o.counts.mfaRegistered / o.counts.users) * 100) : 0;
  const missing = CAPABILITIES.filter((c) => o.tenant.capabilities[c] && !o.tenant.capabilities[c]!.ok);
  const verdict = o.score === null ? null : o.score >= 80 ? "good" : o.score >= 60 ? "fair" : "poor";
  const maxCountry = Math.max(1, ...o.countries.map((c) => c.signIns));

  const tiles: { key: string; value: string; sub?: string; tone?: string; go?: Record<string, string> }[] = [
    { key: "open", value: String(open), tone: o.alertsBySeverity.critical > 0 ? "text-red-300" : open > 0 ? "text-amber-300" : "text-emerald-300", go: { tab: "alerts" } },
    { key: "risky", value: String(o.counts.riskyUsers), tone: o.counts.riskyUsers > 0 ? "text-orange-300" : "", go: { tab: "identities" } },
    { key: "mfa", value: `${mfaPct} %`, sub: t("itdr.overview.mfaOf", { n: o.counts.mfaRegistered, total: o.counts.users }), tone: mfaPct >= 95 ? "text-emerald-300" : mfaPct >= 70 ? "text-amber-300" : "text-red-300", go: { tab: "identities" } },
    { key: "admins", value: String(o.counts.admins), go: { tab: "identities" } },
    { key: "failed", value: String(o.counts.failed24h), sub: t("itdr.overview.tiles.signins") + ` ${o.counts.signIns24h}`, go: { tab: "signins" } },
    { key: "legacy", value: String(o.counts.legacy24h), tone: o.counts.legacy24h > 0 ? "text-amber-300" : "", go: { tab: "signins" } },
  ];

  return (
    <div className="space-y-4">
      {missing.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-amber-300">
            <AlertTriangle className="size-4 shrink-0" />
            {t("itdr.capabilities.title")}
          </p>
          <p className="mt-1 text-muted-foreground">{t("itdr.capabilities.text")}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {missing.map((c) => {
              const cause = causeOf(o.tenant.capabilities[c]?.error);
              const n = needsOf(c);
              return (
                <li key={c} className="rounded-md border border-amber-500/30 px-2 py-1 text-xs" title={o.tenant.capabilities[c]?.error ?? ""}>
                  <span className="font-medium">{t(`itdr.capabilities.${c}`)}</span>{" "}
                  <span className={cause === "licence" ? "text-sky-300" : cause === "permission" ? "text-amber-300" : "text-red-300"}>— {t(`itdr.capabilities.cause.${cause}`)}</span>
                  {cause === "permission" && <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">{n.perms.join(", ")}</span>}
                  {cause === "licence" && <span className="mt-0.5 block text-[11px] text-muted-foreground">{n.licence ?? "Entra ID P1 / P2"}</span>}
                </li>
              );
            })}
          </ul>
          <Button variant="link" size="sm" className="mt-1 h-auto p-0 text-amber-300" onClick={() => go({ tab: "tenants" })}>
            {t("itdr.capabilities.manage")}
          </Button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_1fr]">
        <Card title={t("itdr.overview.scoreTitle")}>
          <div className="flex items-center gap-4">
            <ScoreRing score={o.score} />
            <div className="min-w-0">
              <p className={cn("font-display text-lg font-semibold", verdict === "good" ? "text-emerald-300" : verdict === "fair" ? "text-amber-300" : verdict === "poor" ? "text-red-300" : "text-muted-foreground")}>{verdict ? t(`itdr.overview.verdict.${verdict}`) : t("itdr.overview.scoreUnknown")}</p>
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => go({ tab: "posture" })}>
                <ShieldCheck className="mr-1 size-4" />
                {t("itdr.overview.seePosture")}
              </Button>
            </div>
          </div>
        </Card>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {tiles.map((x) => (
            <button key={x.key} type="button" onClick={() => x.go && go(x.go)} className="rounded-xl border bg-background/40 px-3 py-2.5 text-left transition-colors hover:bg-accent/40">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(`itdr.overview.tiles.${x.key}`)}</p>
              <p className={cn("font-mono text-2xl font-semibold", x.tone)}>{x.value}</p>
              {x.sub && <p className="truncate text-xs text-muted-foreground">{x.sub}</p>}
              {x.key === "open" && (
                <div className="mt-1.5 flex gap-1" title={t("itdr.overview.bySeverity")}>
                  {SEVERITIES.filter((s) => (o.alertsBySeverity[s] ?? 0) > 0).map((s) => (
                    <span key={s} className={cn("rounded px-1.5 text-[11px] font-medium", SEVERITY_STYLE[s].pill)}>{o.alertsBySeverity[s]}</span>
                  ))}
                </div>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("itdr.overview.trendTitle")}>
          <Trend data={o.trend} />
        </Card>
        <Card title={t("itdr.overview.countriesTitle")}>
          {o.countries.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("itdr.overview.countriesEmpty")}</p>
          ) : (
            <ul className="space-y-1.5">
              {o.countries.slice(0, 8).map((c) => (
                <li key={c.country} className="grid grid-cols-[2.5rem_1fr_auto] items-center gap-2 text-sm">
                  <span className="font-mono text-xs">{c.country || "??"}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-border/60">
                    <span className="block h-full rounded-full bg-grad-gold" style={{ width: `${Math.max(3, (c.signIns / maxCountry) * 100)}%` }} />
                  </span>
                  <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {c.signIns}
                    {c.failed > 0 && <span className="text-red-300"> · {c.failed} {t("itdr.overview.failedHeader").toLowerCase()}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card
        title={t("itdr.overview.latestTitle")}
        action={
          <Button variant="ghost" size="xs" onClick={() => go({ tab: "alerts" })}>
            {t("itdr.overview.seeAll")}
            <ChevronRight className="size-3" />
          </Button>
        }
      >
        {o.latestAlerts.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("itdr.overview.latestEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border/50">
            {o.latestAlerts.slice(0, 6).map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => go({ tab: "alerts", alert: a.id })} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-left text-sm hover:bg-accent/30">
                  <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", SEVERITY_STYLE[a.severity].pill)}>{t(`itdr.severity.${a.severity}`)}</span>
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block truncate font-medium">{a.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[t(`itdr.kinds.${a.kind}`), a.upn].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">{relativeTime(a.lastSeenAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
