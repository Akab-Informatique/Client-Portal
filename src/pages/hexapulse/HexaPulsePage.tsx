import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, ArrowRightLeft, Check, Copy, ExternalLink, Hourglass, KeyRound, ShieldCheck, Laptop, Loader2, MonitorPlay, MonitorSmartphone, Plus, RefreshCw, Search, Server, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Source = "datto" | "hexapulse" | "both";
type Device = {
  key: string;
  source: Source;
  clientId: string | null;
  clientName: string | null;
  hostname: string;
  os: string;
  ip: string;
  lastUser: string;
  kind: string;
  online: boolean;
  pending: null | { expiresAt: string };
  lastSeen: string | null;
  datto: null | { uid: string; siteName: string; patchesPending: number; patchStatus: string; rebootRequired: boolean; antivirus: string; antivirusStatus: string; remoteUrl: string | null; portalUrl: string | null; lastSeen: string | null };
  agent: null | { id: string; version: string; platform: string; arch: string; cpu: string; ramMb: number; diskTotalGb: number; diskFreeGb: number; rebootRequired: boolean; lastSeen: string | null };
};
type Overview = {
  datto: { connected: boolean; syncedAt: string | null };
  agents: number;
  sources: Record<Source, number>;
  clients: { id: string; name: string; count: number; offline: number }[];
  devices: Device[];
  publicUrl: string;
};

const ALL = "all";
const DAY = 86_400_000;
const isServer = (d: Device) => /server/i.test(d.kind);
const isLaptop = (d: Device) => /laptop|notebook/i.test(d.kind);
const diskFreePct = (d: Device) => (d.agent && d.agent.diskTotalGb > 0 ? Math.round((d.agent.diskFreeGb / d.agent.diskTotalGb) * 100) : null);
const reboot = (d: Device) => Boolean(d.datto?.rebootRequired || d.agent?.rebootRequired);
const stale = (d: Device) => !d.online && !d.pending && (!d.lastSeen || Date.now() - new Date(d.lastSeen).getTime() > 7 * DAY);

/** What needs a look on a computer (red = act now) */
function todoOf(d: Device, t: (k: string, o?: Record<string, unknown>) => string) {
  const out: { tone: "red" | "amber"; text: string }[] = [];
  if (stale(d)) out.push({ tone: "amber", text: t("hexapulse.todo.offline") });
  const patches = d.datto?.patchesPending ?? 0;
  if (patches > 0) out.push({ tone: patches >= 5 ? "red" : "amber", text: t("hexapulse.todo.patches", { count: patches }) });
  if (reboot(d)) out.push({ tone: "amber", text: t("hexapulse.todo.reboot") });
  const free = diskFreePct(d);
  if (free !== null && free < 10) out.push({ tone: "red", text: t("hexapulse.todo.disk", { pct: free }) });
  if (d.datto && !d.datto.antivirus) out.push({ tone: "amber", text: t("hexapulse.todo.noAv") });
  return out;
}
const chip = (tone: "red" | "amber") => (tone === "red" ? "border-red-400/40 bg-red-400/10 text-red-300" : "border-amber-400/40 bg-amber-400/10 text-amber-300");

/** The two sources of a computer, as two small badges: D (Datto RMM, blue) and H (HexaPulse, gold); a dashed one = not from that source */
function Sources({ source, className }: { source: Source; className?: string }) {
  const { t } = useTranslation();
  const d = source !== "hexapulse";
  const h = source !== "datto";
  return (
    <span className={cn("flex justify-end gap-1", className)} title={t(`hexapulse.source.${source}Short`)}>
      <span className={cn("grid size-5 place-items-center rounded-md border text-[10px] font-bold", d ? "border-sky-300/40 bg-sky-300/10 text-sky-300" : "border-dashed border-muted-foreground/30 text-muted-foreground/40")}>D</span>
      <span className={cn("grid size-5 place-items-center rounded-md border text-[10px] font-bold", h ? "border-transparent bg-[image:var(--grad-gold)] text-[#1a1204]" : "border-dashed border-muted-foreground/30 text-muted-foreground/40")}>H</span>
    </span>
  );
}

/** My IT tools › HexaPulse: AKAB's own RMM. The computers of a client, seen by Datto RMM and / or the HexaPulse agent (read only for now) */
export function HexaPulsePage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const client = params.get("client") ?? ALL;
  const source = (params.get("source") ?? ALL) as Source | typeof ALL;
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const can = useCan();
  const setParam = (k: string, v: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      if (v === ALL) n.delete(k);
      else n.set(k, v);
      return n;
    });
  const ov = useQuery({
    queryKey: ["hexapulse", "overview", client],
    queryFn: () => api.get<Overview>(`/hexapulse/overview${client === ALL ? "" : `?clientId=${encodeURIComponent(client)}`}`),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const data = ov.data;
  const all = data?.devices ?? [];
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all
      .filter((d) => source === ALL || d.source === source)
      .filter((d) => words.every((w) => `${d.hostname} ${d.lastUser} ${d.os} ${d.ip} ${d.kind} ${d.clientName ?? ""}`.toLowerCase().includes(w)))
      .sort((a, b) => todoOf(b, () => "").length - todoOf(a, () => "").length || a.hostname.localeCompare(b.hostname));
  }, [all, q, source]);
  const open = all.find((d) => d.key === openKey) ?? null;
  const tiles: [string, number, string][] = [
    ["all", all.length, "text-foreground"],
    ["online", all.filter((d) => d.online).length, "text-emerald-300"],
    ["offline", all.filter((d) => !d.online).length, "text-amber-300"],
    ["attention", all.filter((d) => todoOf(d, () => "").length > 0).length, "text-red-300"],
  ];
  const sources: [Source | typeof ALL, number][] = [
    [ALL, all.length],
    ["datto", data?.sources.datto ?? 0],
    ["hexapulse", data?.sources.hexapulse ?? 0],
    ["both", data?.sources.both ?? 0],
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <Activity className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 title={t("hexapulse.subtitle")} className="font-display text-2xl font-semibold">{t("hexapulse.title")}</h1>
        </div>
        <Select value={client} onValueChange={(v) => setParam("client", v)}>
          <SelectTrigger className="w-64" aria-label={t("hexapulse.client")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("hexapulse.allClients")}</SelectItem>
            {(data?.clients ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name || t("hexapulse.noClient")} · {c.count}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {can("hexapulse.manage") && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-1 size-4" />
            {t("hexapulse.add.button")}
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={ov.isFetching} onClick={() => void ov.refetch()}>
          <RefreshCw className={cn("mr-1 size-4", ov.isFetching && "animate-spin")} />
          {t("hexapulse.refresh")}
        </Button>
      </div>

      {/* where the data comes from: both sources, side by side */}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div className="glass flex items-center gap-3 rounded-2xl border px-4 py-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-sky-300/40 bg-sky-300/10 text-sm font-bold text-sky-300">D</span>
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("hexapulse.status.datto")}</p>
            <p className="truncate text-xs text-muted-foreground">{data?.datto.connected ? t("hexapulse.status.dattoOk", { when: data.datto.syncedAt ? relativeTime(data.datto.syncedAt) : "—" }) : t("hexapulse.status.dattoOff")}</p>
          </div>
          <span className={cn("ml-auto size-2.5 rounded-full", data?.datto.connected ? "bg-emerald-400" : "bg-muted-foreground/50")} />
        </div>
        <div title={t("hexapulse.agentSoon")} className="glass flex items-center gap-3 rounded-2xl border px-4 py-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[image:var(--grad-gold)] text-sm font-bold text-[#1a1204]">H</span>
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("hexapulse.status.agent")}</p>
            <p className="truncate text-xs text-muted-foreground">{data && data.agents > 0 ? t("hexapulse.status.agentCount", { count: data.agents }) : t("hexapulse.status.agentNone")}</p>
          </div>
          <span className={cn("ml-auto size-2.5 rounded-full", data && data.agents > 0 ? "bg-emerald-400" : "bg-muted-foreground/50")} />
        </div>
      </div>

      {ov.isLoading ? (
        <Loader2 className="mx-auto my-16 size-5 animate-spin text-muted-foreground" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {tiles.map(([key, n, tone]) => (
              <div key={key} className="glass rounded-2xl border px-3.5 py-3">
                <p className={cn("font-mono text-2xl font-semibold leading-tight", tone)}>{n}</p>
                <p className="text-xs text-muted-foreground">{t(`hexapulse.tile.${key}`)}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("hexapulse.search")} className="pl-9" />
            </div>
            <div className="flex gap-1 rounded-xl border bg-card/40 p-1" role="group" aria-label={t("hexapulse.source.label")}>
              {sources.map(([key, n]) => (
                <button key={key} type="button" aria-pressed={source === key} onClick={() => setParam("source", key)} className={cn("rounded-lg px-2.5 py-1 text-xs font-medium transition-colors", source === key ? "bg-[color:var(--gold)]/15 text-primary" : "text-muted-foreground hover:text-foreground")}>
                  {t(`hexapulse.source.${key}`)} <span className="font-mono opacity-70">{n}</span>
                </button>
              ))}
            </div>
          </div>

          {all.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-12 text-center text-sm text-muted-foreground">{t("hexapulse.emptyAll")}</p>
          ) : list.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">{t("hexapulse.empty")}</p>
          ) : (
            <>
              <div className="hidden grid-cols-[minmax(10rem,1.2fr)_minmax(8rem,.8fr)_minmax(12rem,1.5fr)_minmax(9rem,1fr)_7rem_3.5rem] gap-3 px-4 text-[11px] font-medium uppercase tracking-wider text-muted-foreground lg:grid">
                <span>{t("hexapulse.col.device")}</span>
                <span>{t("hexapulse.col.user")}</span>
                <span>{t("hexapulse.col.state")}</span>
                <span>{t("hexapulse.col.system")}</span>
                <span />
                <span className="text-right">{t("hexapulse.col.source")}</span>
              </div>
              {list.map((d) => {
                const Icon = isServer(d) ? Server : isLaptop(d) ? Laptop : MonitorSmartphone;
                const todo = todoOf(d, t);
                const worst = todo.some((x) => x.tone === "red") ? "bg-red-400" : todo.length ? "bg-amber-400" : "bg-emerald-400";
                return (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setOpenKey(d.key)}
                    className={cn("glass relative grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 overflow-hidden rounded-2xl border px-4 py-2.5 pl-5 text-left transition-colors hover:border-[color:var(--gold)]/40 lg:grid-cols-[minmax(10rem,1.2fr)_minmax(8rem,.8fr)_minmax(12rem,1.5fr)_minmax(9rem,1fr)_7rem_3.5rem]", openKey === d.key && "border-[color:var(--gold)]/60 bg-[color:var(--gold)]/[0.05]")}
                  >
                    <span aria-hidden className={cn("absolute inset-y-2.5 left-0 w-[3px] rounded-full", worst)} />
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="relative grid size-9 shrink-0 place-items-center rounded-xl border bg-background/40">
                        <Icon className="size-[18px] text-muted-foreground" />
                        <span className={cn("absolute -right-0.5 -top-0.5 size-2.5 rounded-full ring-2 ring-background", d.online ? "bg-emerald-400" : "bg-muted-foreground/60")} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{d.hostname}</span>
                        <span className="block truncate text-xs text-muted-foreground">{d.clientName ?? t("hexapulse.noClient")}</span>
                      </span>
                    </span>
                    <span className="hidden min-w-0 truncate text-sm lg:block">{d.lastUser || t("hexapulse.noUser")}</span>
                    <span className="col-span-2 flex flex-wrap gap-1 lg:col-span-1">
                      {todo.length === 0 ? <span className="text-xs text-muted-foreground">{t("hexapulse.fine")}</span> : todo.map((x, i) => <span key={i} className={cn("rounded-full border px-2 py-px text-[11.5px]", chip(x.tone))}>{x.text}</span>)}
                    </span>
                    <span className="hidden min-w-0 lg:block">
                      <span className="block truncate text-sm font-medium">{d.os || "—"}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">{d.ip}</span>
                    </span>
                    <span className="hidden text-xs text-muted-foreground lg:block">{d.pending ? <span className="inline-flex items-center gap-1 text-amber-300"><Hourglass className="size-3" />{t("hexapulse.pending.short")}</span> : d.online ? t("hexapulse.online") : d.lastSeen ? relativeTime(d.lastSeen) : t("hexapulse.never")}</span>
                    <Sources source={d.source} className="hidden lg:flex" />
                  </button>
                );
              })}
            </>
          )}
        </>
      )}

      <AddDevice open={adding} onClose={() => setAdding(false)} defaultClient={client === ALL || client === "none" ? "" : client} publicUrl={data?.publicUrl ?? ""} />
      <Sheet open={Boolean(open)} onOpenChange={(o) => !o && setOpenKey(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
          {open && <Detail d={open} onGone={() => setOpenKey(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Detail({ d, onGone }: { d: Device; onGone: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const [moving, setMoving] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.del(`/hexapulse/agents/${d.agent?.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["hexapulse"] });
      toast.success(t("hexapulse.remove.done"));
      onGone();
    },
    onError: () => toast.error(t("common.error")),
  });
  const when = (iso: string | null) => (iso ? relativeTime(iso) : t("hexapulse.never"));
  const todo = todoOf(d, t);
  /** one line = a label, a value and the source badge that gave it */
  type Row = [label: string, value: string, from: "D" | "H"];
  const identity: Row[] = [
    [t("hexapulse.detail.client"), d.clientName ?? t("hexapulse.noClient"), "D"],
    [t("hexapulse.detail.os"), d.os || "—", d.datto ? "D" : "H"],
    [t("hexapulse.detail.ip"), d.ip || "—", d.datto ? "D" : "H"],
    [t("hexapulse.detail.user"), d.lastUser || "—", d.datto ? "D" : "H"],
    [t("hexapulse.detail.lastSeen"), d.online ? t("hexapulse.online") : when(d.lastSeen), d.agent ? "H" : "D"],
  ];
  if (d.datto) identity.push([t("hexapulse.detail.site"), d.datto.siteName, "D"]);
  const health: Row[] = [];
  if (d.agent) {
    health.push([t("hexapulse.detail.agentVersion"), d.agent.version || "—", "H"]);
    if (d.agent.cpu || d.agent.ramMb) health.push([t("hexapulse.detail.hardware"), [d.agent.cpu, d.agent.ramMb ? `${Math.round(d.agent.ramMb / 1024)} Go` : ""].filter(Boolean).join(" · "), "H"]);
    if (d.agent.diskTotalGb) health.push([t("hexapulse.detail.disk"), `${d.agent.diskFreeGb} / ${d.agent.diskTotalGb} Go`, "H"]);
  }
  if (d.datto) {
    health.push([t("hexapulse.detail.patches"), d.datto.patchesPending > 0 ? t("hexapulse.todo.patches", { count: d.datto.patchesPending }) : d.datto.patchStatus || "—", "D"]);
    health.push([t("hexapulse.detail.antivirus"), [d.datto.antivirus, d.datto.antivirusStatus].filter(Boolean).join(" · ") || "—", "D"]);
  }
  health.push([t("hexapulse.detail.reboot"), reboot(d) ? t("hexapulse.detail.rebootYes") : t("hexapulse.detail.rebootNo"), d.agent ? "H" : "D"]);
  const badge = (from: "D" | "H") => (
    <span className={cn("grid size-5 place-items-center rounded-md border text-[10px] font-bold", from === "D" ? "border-sky-300/40 bg-sky-300/10 text-sky-300" : "border-transparent bg-[image:var(--grad-gold)] text-[#1a1204]")}>{from}</span>
  );
  return (
    <div className="space-y-4 p-5">
      <div>
        <SheetTitle className="font-display text-2xl">{d.hostname}</SheetTitle>
        <SheetDescription className="mt-1">{d.clientName ?? t("hexapulse.noClient")}</SheetDescription>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-px text-xs", d.online ? "border-emerald-400/40 text-emerald-300" : "border-muted-foreground/40 text-muted-foreground")}>
            <span className={cn("size-2 rounded-full", d.online ? "bg-emerald-400" : "bg-muted-foreground/60")} /> {t(d.online ? "hexapulse.online" : "hexapulse.offline")}
          </span>
          <Sources source={d.source} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {d.datto?.remoteUrl && (
            <Button asChild size="sm">
              <a href={d.datto.remoteUrl} target="_blank" rel="noopener noreferrer">
                <MonitorPlay className="size-4" /> {t("hexapulse.detail.remote")}
              </a>
            </Button>
          )}
          {d.datto?.portalUrl && (
            <Button asChild size="sm" variant="outline">
              <a href={d.datto.portalUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" /> {t("hexapulse.detail.openDatto")}
              </a>
            </Button>
          )}
          {d.agent && can("hexapulse.manage") && (
            <Button size="sm" variant="outline" onClick={() => setMoving(true)}>
              <ArrowRightLeft className="size-4" /> {t("hexapulse.move.button")}
            </Button>
          )}
          {d.agent && can("hexapulse.manage") && (
            <Button size="sm" variant="ghost" className="text-red-300 hover:text-red-200" disabled={remove.isPending} onClick={() => window.confirm(t("hexapulse.remove.confirm", { name: d.hostname })) && remove.mutate()}>
              <Trash2 className="size-4" /> {t("hexapulse.remove.button")}
            </Button>
          )}
          {d.clientId && (
            <Button asChild size="sm" variant="ghost">
              <Link to={`/crm/${d.clientId}`}>{t("hexapulse.detail.openClient")}</Link>
            </Button>
          )}
        </div>
      </div>

      {d.agent && <MoveDevice open={moving} onClose={() => setMoving(false)} agentId={d.agent.id} hostname={d.hostname} currentClientId={d.clientId} onMoved={onGone} />}
      {d.pending && (
        <section className="rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-200">
          <p className="flex items-center gap-2 font-medium"><Hourglass className="size-4" /> {t("hexapulse.pending.title")}</p>
          <p className="mt-1 text-xs">{t("hexapulse.pending.text", { when: new Date(d.pending.expiresAt).toLocaleString() })}</p>
        </section>
      )}
      {todo.length > 0 && (
        <section className="glass rounded-2xl border p-4">
          <ul className="space-y-1.5">
            {todo.map((x, i) => (
              <li key={i} className="flex items-center gap-2 text-sm">
                <span className={cn("size-2 rounded-full", x.tone === "red" ? "bg-red-400" : "bg-amber-400")} /> {x.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      {[
        [t("hexapulse.detail.identity"), identity],
        [t("hexapulse.detail.health"), health],
      ].map(([title, rows]) => (
        <section key={title as string} className="glass rounded-2xl border p-4">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">{title as string}</h3>
          <dl className="grid grid-cols-[8rem_1fr_auto] items-center gap-x-3 gap-y-1.5 text-sm">
            {(rows as Row[]).map(([k, v, from]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0 truncate">{v}</dd>
                <dd>{badge(from)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <section title={t("hexapulse.elevate.tip")} className="glass flex items-center gap-3 rounded-2xl border border-dashed p-4">
        <ShieldCheck className="size-5 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t("hexapulse.elevate.title")}</p>
          <p className="text-xs text-muted-foreground">{t("hexapulse.elevate.state")}</p>
        </div>
        <Button size="sm" variant="outline" disabled>{t("hexapulse.elevate.rules")}</Button>
      </section>
      <p className="text-xs text-muted-foreground">{d.agent ? t("hexapulse.detail.conflict") : t("hexapulse.detail.onlyDatto")}</p>
    </div>
  );
}

/** Prepares an agent install: pick the client and the system, get a one-time code and the command to run on the computer */
function AddDevice({ open, onClose, defaultClient, publicUrl }: { open: boolean; onClose: () => void; defaultClient: string; publicUrl: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [clientId, setClientId] = useState(defaultClient);
  const [hostname, setHostname] = useState("");
  const [platform, setPlatform] = useState("Windows");
  const [mode, setMode] = useState<"one" | "many">("one");
  const [made, setMade] = useState<{ code: string; server: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const clients = useQuery({ queryKey: ["hexapulse", "clients"], queryFn: () => api.get<{ clients: { id: string; name: string }[] }>("/hexapulse/clients"), enabled: open, staleTime: 60_000 });
  const create = useMutation({
    mutationFn: () => api.post<{ code: string; server: string; expiresAt: string }>("/hexapulse/agents", { clientId, hostname, platform }),
    onSuccess: (r) => {
      setMade(r);
      void qc.invalidateQueries({ queryKey: ["hexapulse"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.code : t("common.error")),
  });
  const close = () => {
    setMade(null);
    setHostname("");
    setCopied(false);
    onClose();
  };
  const cmd = made ? `hexapulse-agent install --server ${made.server || publicUrl || "https://portail.akab.ca"} --code ${made.code}` : "";
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("hexapulse.add.title")}</DialogTitle>
          <DialogDescription>{t("hexapulse.add.help")}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 rounded-xl border bg-card/40 p-1" role="group">
          {(["one", "many"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cn("flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors", mode === m ? "bg-[color:var(--gold)]/15 text-primary" : "text-muted-foreground hover:text-foreground")}>
              {t(`hexapulse.add.mode_${m}`)}
            </button>
          ))}
        </div>
        {mode === "many" ? (
          <DeployKeys clientId={clientId} setClientId={setClientId} publicUrl={publicUrl} />
        ) : !made ? (
          <div className="space-y-3">
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">{t("hexapulse.client")}</span>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger><SelectValue placeholder={t("hexapulse.add.pickClient")} /></SelectTrigger>
                <SelectContent>
                  {(clients.data?.clients ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">{t("hexapulse.add.hostname")}</span>
              <Input value={hostname} onChange={(e) => setHostname(e.target.value)} maxLength={80} placeholder="PC-ACCUEIL-01" />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">{t("hexapulse.add.system")}</span>
              <Select value={platform} onValueChange={setPlatform}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["Windows", "macOS", "Linux"].map((p) => (
                    <SelectItem key={p} value={p}>{p}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={close}>{t("hexapulse.add.cancel")}</Button>
              <Button disabled={!clientId || create.isPending} onClick={() => create.mutate()}>
                {create.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
                {t("hexapulse.add.create")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">{t("hexapulse.add.ready", { when: new Date(made.expiresAt).toLocaleString() })}</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-xl border bg-background/60 p-3 font-mono text-xs">{cmd}</pre>
            <p className="text-xs text-amber-300">{t("hexapulse.add.once")}</p>
            <p className="text-xs text-muted-foreground">{t("hexapulse.add.soon")}</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => void navigator.clipboard.writeText(cmd).then(() => setCopied(true))}>
                {copied ? <Check className="mr-1 size-4" /> : <Copy className="mr-1 size-4" />}
                {t("hexapulse.add.copy")}
              </Button>
              <Button onClick={close}>{t("hexapulse.add.done")}</Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

type Key = { id: string; name: string; prefix: string; uses: number; maxUses: number | null; expiresAt: string | null; createdAt: string; state: "active" | "expired" | "full" | "revoked" };

/** A client's reusable deployment keys: one key to install the agent on many computers (GPO, Intune, an RMM script) */
function DeployKeys({ clientId, setClientId, publicUrl }: { clientId: string; setClientId: (v: string) => void; publicUrl: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [days, setDays] = useState("30");
  const [fresh, setFresh] = useState<{ key: string; server: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const clients = useQuery({ queryKey: ["hexapulse", "clients"], queryFn: () => api.get<{ clients: { id: string; name: string }[] }>("/hexapulse/clients"), staleTime: 60_000 });
  const keys = useQuery({ queryKey: ["hexapulse", "keys", clientId], queryFn: () => api.get<{ keys: Key[] }>(`/hexapulse/keys?clientId=${clientId}`), enabled: Boolean(clientId) });
  const create = useMutation({
    mutationFn: () => api.post<{ key: string; server: string }>("/hexapulse/keys", { clientId, name, maxUses: maxUses ? Number(maxUses) : null, expiresInDays: days === "never" ? null : Number(days) }),
    onSuccess: (r) => {
      setFresh(r);
      setCopied(false);
      setName("");
      void qc.invalidateQueries({ queryKey: ["hexapulse", "keys", clientId] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.code : t("common.error")),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/hexapulse/keys/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["hexapulse", "keys", clientId] }),
    onError: () => toast.error(t("common.error")),
  });
  const cmd = fresh ? `hexapulse-agent install --server ${fresh.server || publicUrl || "https://portail.akab.ca"} --key ${fresh.key}` : "";
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t("hexapulse.keys.help")}</p>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t("hexapulse.client")}</span>
        <Select value={clientId} onValueChange={(v) => { setClientId(v); setFresh(null); }}>
          <SelectTrigger><SelectValue placeholder={t("hexapulse.add.pickClient")} /></SelectTrigger>
          <SelectContent>
            {(clients.data?.clients ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>
      {clientId && (
        <>
          {fresh ? (
            <div className="space-y-2 rounded-xl border border-[color:var(--gold)]/40 bg-[color:var(--gold)]/[0.05] p-3">
              <p className="text-sm font-medium">{t("hexapulse.keys.ready")}</p>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg border bg-background/60 p-2 font-mono text-xs">{cmd}</pre>
              <p className="text-xs text-amber-300">{t("hexapulse.add.once")}</p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(cmd).then(() => setCopied(true))}>
                  {copied ? <Check className="mr-1 size-4" /> : <Copy className="mr-1 size-4" />}
                  {t("hexapulse.add.copy")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>{t("hexapulse.add.done")}</Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-[1fr_6rem_8rem_auto] items-end gap-2">
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">{t("hexapulse.keys.name")}</span><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t("hexapulse.keys.namePh")} /></label>
              <label className="space-y-1 text-xs"><span className="text-muted-foreground">{t("hexapulse.keys.max")}</span><Input value={maxUses} onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ""))} placeholder="∞" inputMode="numeric" /></label>
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">{t("hexapulse.keys.expires")}</span>
                <Select value={days} onValueChange={setDays}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["7", "30", "90", "365", "never"].map((d) => (
                      <SelectItem key={d} value={d}>{d === "never" ? t("hexapulse.keys.never") : t("hexapulse.keys.days", { count: Number(d) })}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <Button size="sm" disabled={create.isPending} onClick={() => create.mutate()}>
                {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />} {t("hexapulse.keys.create")}
              </Button>
            </div>
          )}
          <ul className="space-y-1.5">
            {(keys.data?.keys ?? []).map((k) => (
              <li key={k.id} className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
                <KeyRound className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{k.name || k.prefix + "…"} <span className="font-mono text-xs text-muted-foreground">{k.prefix}…</span></span>
                <span className="font-mono text-xs text-muted-foreground">{k.uses}/{k.maxUses ?? "∞"}</span>
                <span className={cn("rounded-full border px-2 py-px text-[11px]", k.state === "active" ? "border-emerald-400/40 text-emerald-300" : "border-muted-foreground/40 text-muted-foreground")}>{t(`hexapulse.keys.state_${k.state}`)}</span>
                {k.state === "active" && (
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-red-300" disabled={revoke.isPending} onClick={() => window.confirm(t("hexapulse.keys.revokeConfirm")) && revoke.mutate(k.id)}>{t("hexapulse.keys.revoke")}</Button>
                )}
              </li>
            ))}
            {keys.data && keys.data.keys.length === 0 && !fresh && <li className="text-xs text-muted-foreground">{t("hexapulse.keys.none")}</li>}
          </ul>
        </>
      )}
    </div>
  );
}

/** Moves a HexaPulse computer to another client */
function MoveDevice({ open, onClose, agentId, hostname, currentClientId, onMoved }: { open: boolean; onClose: () => void; agentId: string; hostname: string; currentClientId: string | null; onMoved: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [to, setTo] = useState("");
  const clients = useQuery({ queryKey: ["hexapulse", "clients"], queryFn: () => api.get<{ clients: { id: string; name: string }[] }>("/hexapulse/clients"), enabled: open, staleTime: 60_000 });
  const move = useMutation({
    mutationFn: () => api.patch(`/hexapulse/agents/${agentId}`, { clientId: to }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["hexapulse"] });
      toast.success(t("hexapulse.move.done"));
      onClose();
      onMoved();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.code : t("common.error")),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("hexapulse.move.title", { name: hostname })}</DialogTitle>
          <DialogDescription>{t("hexapulse.move.help")}</DialogDescription>
        </DialogHeader>
        <Select value={to} onValueChange={setTo}>
          <SelectTrigger><SelectValue placeholder={t("hexapulse.add.pickClient")} /></SelectTrigger>
          <SelectContent>
            {(clients.data?.clients ?? []).filter((c) => c.id !== currentClientId).map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{t("hexapulse.add.cancel")}</Button>
          <Button disabled={!to || move.isPending} onClick={() => move.mutate()}>{t("hexapulse.move.confirm")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
