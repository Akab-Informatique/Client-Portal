import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight, DatabaseBackup, ExternalLink, HardDrive, Loader2, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Health = "ok" | "warning" | "critical" | "paused";
type Asset = { id: string; name: string; kind: string; ip: string; lastBackup: string | null; ageHours: number | null; status: string; replication: string; health: Health; reasons: string[]; info: Record<string, string> };
type Alert = { severity: string; type: string; message: string; at: string | null; asset: string };
type Device = { id: string; kind: "appliance" | "assets" | "saas" | "endpoint"; name: string; client: string; online: boolean | null; freePct: number | null; version: string; alerts: Alert[]; assets: Asset[]; health: Health; reasons: string[] };
type Overview = { tickets?: { lineId: string; ticketId: number }[]; devices: Device[]; diag?: { customers: number; appliances: number; assets: number; alerts: number; domains: number; endpoints: number; entra: number; shapes: Record<string, string> }; fetchedAt: string };
type Status = { configured: boolean; enabled: boolean; ready: boolean };
type Filter = "all" | "ok" | "warning" | "critical";

const TONE: Record<Health, string> = {
  ok: "border-emerald-500/40 text-emerald-300",
  warning: "border-amber-500/40 text-amber-300",
  critical: "border-red-500/40 text-red-300",
  paused: "text-muted-foreground",
};
const DOT: Record<Health, string> = { ok: "bg-emerald-400", warning: "bg-amber-400", critical: "bg-red-400", paused: "bg-muted-foreground/60" };

/** What counts as one device in a line: each protected system, or the line itself when it holds none */
const unitsOf = (d: Device): { health: Health }[] => (d.assets.length ? d.assets : [{ health: d.health }]);

function HealthBadge({ h }: { h: Health }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn("gap-1.5", TONE[h])}>
      <span className={cn("size-1.5 rounded-full", DOT[h])} />
      {t(`uniview.health.${h}`)}
    </Badge>
  );
}

/** My IT tools › Uniview: the health of every Datto backup device and its protected servers (read only) */
export function UniviewPage() {
  const { t } = useTranslation();
  const status = useQuery({ queryKey: ["uniview", "status"], queryFn: () => api.get<Status>("/uniview/status") });
  const ready = status.data?.ready === true;
  const ov = useQuery({ queryKey: ["uniview", "overview"], queryFn: () => api.get<Overview>("/uniview/overview"), enabled: ready, staleTime: 5 * 60_000, retry: false });
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const data = ov.data;
  // worst first, then by client
  const [sel, setSel] = useState<{ device: Device; asset: Asset } | null>(null);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const rank: Record<Health, number> = { critical: 0, warning: 1, ok: 2, paused: 3 };
    return (data?.devices ?? [])
      .filter((d) => (filter === "all" || unitsOf(d).some((u) => u.health === filter)) && words.every((w) => `${d.name} ${d.client} ${d.id} ${d.assets.map((a) => a.name).join(" ")}`.toLowerCase().includes(w)))
      .sort((a, b) => rank[a.health] - rank[b.health] || a.client.localeCompare(b.client) || a.name.localeCompare(b.name));
  }, [data, q, filter]);
  /** The count is of devices (protected systems), a line without any counts as one */
  const count = (h: Health) => (data?.devices ?? []).reduce((n, d) => n + unitsOf(d).filter((u) => u.health === h).length, 0);
  const total = (data?.devices ?? []).reduce((n, d) => n + d.assets.length, 0);

  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
        <DatabaseBackup className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-2xl font-semibold">{t("uniview.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("uniview.subtitle")}</p>
      </div>
      {ready && (
        <Button variant="outline" size="sm" disabled={ov.isFetching} onClick={() => void ov.refetch()}>
          <RefreshCw className={cn("mr-1 size-4", ov.isFetching && "animate-spin")} />
          {t("uniview.refresh")}
        </Button>
      )}
    </div>
  );

  if (status.isLoading) return <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />;
  if (!ready)
    return (
      <div className="space-y-6">
        {header}
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="font-medium">{t("uniview.notConfigured")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("uniview.notConfiguredHint")}</p>
        </div>
      </div>
    );

  const tiles: [Filter | "assets", number, string][] = data
    ? [
        ["all", data.devices.length, ""],
        ["ok", count("ok"), "text-emerald-300"],
        ["warning", count("warning"), "text-amber-300"],
        ["critical", count("critical"), "text-red-300"],
        ["assets", total, ""],
      ]
    : [];

  return (
    <div className="space-y-5">
      {header}
      {ov.isLoading && <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />}
      {ov.isError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
          <AlertTriangle className="size-4" />
          {t("uniview.failed", { code: ov.error instanceof ApiError ? ov.error.code : "error" })}
        </div>
      )}
      {data && (
        <>
          <div className="grid gap-2 sm:grid-cols-5">
            {tiles.map(([key, n, tone]) => {
              const clickable = key !== "assets";
              const label = key === "all" ? "devices" : key;
              return (
                <button key={key} type="button" disabled={!clickable} aria-pressed={filter === key} onClick={() => clickable && setFilter(filter === key && key !== "all" ? "all" : (key as Filter))} className={cn("rounded-xl border bg-background/40 px-3 py-2.5 text-left transition-colors enabled:hover:bg-accent/40", filter === key && "border-[color:var(--gold)]/50 bg-[color:var(--gold)]/[0.06]")}>
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{t(`uniview.tile.${label}`)}</p>
                  <p className={cn("font-mono text-xl font-semibold", tone)}>{n}</p>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("uniview.search")} className="pl-8" />
            </div>
            <span className="text-xs text-muted-foreground">{t("uniview.updatedAt", { when: relativeTime(data.fetchedAt) })}</span>
          </div>
          <div className="overflow-hidden rounded-xl border">
            {list.length === 0 && (
              <div className="space-y-2 p-8 text-center text-sm text-muted-foreground">
                <p>{t("uniview.empty")}</p>
                {data.devices.length === 0 && data.diag && (
                  <p className="font-mono text-xs">
                    {t("uniview.diag")} : {Object.entries(data.diag).filter(([k]) => k !== "shapes").map(([k, v]) => `${k} ${v}`).join(" · ")}
                    {Object.entries(data.diag.shapes).map(([k, v]) => ` · ${k} → ${v}`).join("")}
                  </p>
                )}
              </div>
            )}
            {list.map((d) => {
              const isOpen = open.has(d.id);
              return (
                <Fragment key={d.id}>
                  <button
                    type="button"
                    onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n; })}
                    className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-b border-border/50 px-4 py-3 text-left text-sm hover:bg-accent/30"
                  >
                    <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
                    <span className="min-w-48 flex-1">
                      <span className="block truncate font-medium">{d.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{[d.client, t(`uniview.kind.${d.kind}`), d.version].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {d.assets.length} {t("uniview.assets")}
                    </span>
                    <span className="w-40 text-xs text-muted-foreground">{[d.freePct != null ? t("uniview.free", { pct: d.freePct }) : "", d.alerts.length ? t("uniview.alertsCount", { count: d.alerts.length }) : ""].filter(Boolean).join(" · ") || "—"}</span>
                    <span className="hidden w-52 truncate text-xs text-muted-foreground lg:block" title={d.reasons.map((r) => t(`uniview.reason.${r}`)).join(", ")}>
                      {d.reasons.map((r) => t(`uniview.reason.${r}`)).join(", ")}
                    </span>
                    <HealthBadge h={d.health} />
                  </button>
                  {isOpen && (
                    <div className="border-b border-border/50 bg-background/30 px-4 py-2">
                      {d.alerts.length > 0 && (
                        <ul className="mb-2 space-y-1 px-2 text-xs">
                          {d.alerts.slice(0, 5).map((a, i) => (
                            <li key={i} className={a.severity === "warning" ? "text-amber-300" : "text-red-300"}>
                              {a.message || a.type}
                            </li>
                          ))}
                        </ul>
                      )}
                      <ul className="divide-y divide-border/40">
                        {d.assets.filter((a) => filter === "all" || a.health === filter).map((a) => (
                          <li key={a.id} onClick={() => setSel({ device: d, asset: a })} className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-2 py-2 text-sm hover:bg-accent/30">
                            <HardDrive className="size-4 text-muted-foreground" />
                            <span className="min-w-40 flex-1 truncate font-medium">
                              {a.name}
                              <span className="ml-2 text-xs font-normal text-muted-foreground">{[a.kind, a.ip].filter(Boolean).join(" · ")}</span>
                            </span>
                            <span className="w-52 text-xs text-muted-foreground">
                              {t("uniview.lastBackup")} : {a.lastBackup ? relativeTime(a.lastBackup) : t("uniview.never")}
                            </span>
                            <span className="hidden w-48 truncate text-xs text-muted-foreground md:block">{a.reasons.map((r) => t(`uniview.reason.${r}`)).join(", ")}</span>
                            <HealthBadge h={a.health} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        </>
      )}
      <Dialog open={Boolean(sel)} onOpenChange={(o) => !o && setSel(null)}>
        <DialogContent className="max-w-lg">{sel && <AssetWindow device={sel.device} asset={sel.asset} ticketId={data?.tickets?.find((x) => x.lineId === `${sel.device.id}|${sel.asset.id || sel.asset.name}` || x.lineId === sel.device.id)?.ticketId} />}</DialogContent>
      </Dialog>
    </div>
  );
}

const row = (label: string, value: string | null | undefined) => (value ? { label, value } : null);

/** The window over the page: everything the portal says about one protected device and the line it belongs to */
type Backup = { start: string | null; end: string | null; sizeBytes: number; type: string; status: string; replication: string };
function History({ assetKey }: { assetKey: string }) {
  const { t } = useTranslation();
  const { data, isLoading } = useQuery({ queryKey: ["uniview", "backups", assetKey], queryFn: () => api.get<{ backups: Backup[] }>(`/uniview/backups?key=${encodeURIComponent(assetKey)}`), retry: false });
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{t("uniview.win.history")}</p>
      {isLoading ? (
        <Loader2 className="size-4 animate-spin" />
      ) : !data?.backups.length ? (
        <p className="text-xs text-muted-foreground">{t("uniview.win.historyNone")}</p>
      ) : (
        <ul className="max-h-40 space-y-0.5 overflow-auto text-xs">
          {data.backups.map((b, i) => (
            <li key={i} className="flex justify-between gap-2">
              <span>{b.start ? new Date(b.start).toLocaleString() : ""}</span>
              <span className={/fail/i.test(b.status) ? "text-red-300" : /warn/i.test(b.status) ? "text-amber-300" : "text-emerald-300"}>{b.status}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AssetWindow({ device: d, asset: a, ticketId }: { device: Device; asset: Asset; ticketId?: number }) {
  const { t } = useTranslation();
  const rows = [
    row(t("uniview.win.customer"), d.client),
    row(t("uniview.win.group"), `${d.name} · ${t(`uniview.kind.${d.kind}`)}`),
    row(t("uniview.win.type"), a.kind),
    row(t("uniview.win.address"), a.ip),
    row(t("uniview.win.lastBackup"), a.lastBackup ? `${new Date(a.lastBackup).toLocaleString()} (${relativeTime(a.lastBackup)})` : t("uniview.never")),
    row(t("uniview.win.status"), a.status),
    row(t("uniview.win.replication"), a.replication),
    ...Object.entries(a.info).map(([k, v]) => row(t(`uniview.info.${k}`, { defaultValue: k }), v === "yes" ? t("uniview.yes") : v === "no" ? t("uniview.no") : /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).toLocaleString() : v)),
    d.kind === "appliance" ? row(t("uniview.win.appliance"), [d.online === false ? t("uniview.offline") : t("uniview.online"), d.freePct != null ? t("uniview.free", { pct: d.freePct }) : "", d.version].filter(Boolean).join(" · ")) : null,
  ].filter((r): r is { label: string; value: string } => Boolean(r));
  return (
    <>
      <DialogTitle className="flex items-center gap-3">
        <HardDrive className="size-5 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{a.name}</span>
        <HealthBadge h={a.health} />
      </DialogTitle>
      <DialogDescription>{a.reasons.length ? a.reasons.map((r) => t(`uniview.reason.${r}`)).join(", ") : t("uniview.win.allGood")}</DialogDescription>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 break-words font-medium">{r.value}</dd>
          </div>
        ))}
      </dl>
      {d.alerts.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
          <p className="font-medium">{t("uniview.alertsCount", { count: d.alerts.length })}</p>
          {d.alerts.slice(0, 5).map((al, i) => (
            <p key={i} className={al.severity === "warning" ? "text-amber-300" : "text-red-300"}>
              {al.message || al.type}
            </p>
          ))}
        </div>
      )}
      {d.kind === "appliance" && a.info.key && <History assetKey={a.info.key} />}
      <div className="flex justify-end gap-2">
        {ticketId && (
          <Button asChild variant="outline" size="sm">
            <a href={`/tickets?t=${ticketId}`}>{t("uniview.win.ticket", { n: ticketId })}</a>
          </Button>
        )}
        <Button asChild variant="outline" size="sm">
          <a href="https://portal.backup.net" target="_blank" rel="noopener noreferrer">
            <ExternalLink className="mr-1 size-4" />
            {t("uniview.win.openPortal")}
          </a>
        </Button>
      </div>
    </>
  );
}
