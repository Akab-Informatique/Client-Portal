import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BrainCircuit, Crosshair, Maximize2, Minimize2, FileText, Loader2, RefreshCw, Search, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GlassBackdrop } from "@/components/brand/GlassBackdrop";
import { api, ApiError } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { ConnectGuide } from "./ConnectGuide";
import { GraphCanvas, type GLink, type GNode } from "./GraphCanvas";
import { relColor, tagColor, typeColor } from "./colors";

type GraphData = { graph: { nodes: GNode[]; links: GLink[]; hyperedges: unknown[] } | null; hasReport?: boolean; vault?: { enabled: boolean; configured: boolean; lastBuild: { at: string; ok: boolean; error?: string } | null; running: boolean }; meta?: { source?: string; nodes: number; edges: number; communities: number; version: string | null; uploadedAt: string; uploadedBy: string | null } };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** HexaLink AI: the knowledge graph of the internal Obsidian vault, uploaded from the owner's PC. */
export function GraphifyPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [tab, setTab] = useState<"graph" | "report">("graph");
  const { data, isLoading, isError } = useQuery({ queryKey: ["graphify"], queryFn: () => api.get<GraphData>("/graphify") });
  const manage = can("graphify.manage");
  return (
    <div className="relative">
      <GlassBackdrop />
      <div className="relative space-y-4">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <BrainCircuit className="size-6 text-primary" /> {t("graphify.title")}
            </h1>
            <p className="text-sm text-muted-foreground">{t("graphify.subtitle")}</p>
            {data?.meta && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("graphify.counts", { nodes: data.meta.nodes, edges: data.meta.edges, communities: data.meta.communities })} · {data.meta.source === "livesync" ? `${t("graphify.rebuild.source")} · ${dateTime(data.meta.uploadedAt)}` : t("graphify.uploaded", { when: dateTime(data.meta.uploadedAt), who: data.meta.uploadedBy ?? "—" })}
              </p>
            )}
            {data?.vault?.lastBuild && !data.vault.lastBuild.ok && <p className="mt-1 text-xs text-red-400">{t("graphify.rebuild.lastError", { code: t(`obsidian.errors.${data.vault.lastBuild.error}`, { defaultValue: data.vault.lastBuild.error ?? "" }) })}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ConnectGuide />
            {data?.graph && (
              <div className="flex gap-1 rounded-xl border bg-card/60 p-1">
                {(["graph", "report"] as const).map((k) => (
                  <button key={k} type="button" onClick={() => setTab(k)} className={cn("rounded-lg px-3 py-1.5 text-sm", tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                    {t(`graphify.tabs.${k}`)}
                  </button>
                ))}
              </div>
            )}
            {manage && <ManageButtons hasGraph={Boolean(data?.graph)} vaultOn={Boolean(data?.vault?.enabled)} />}
          </div>
        </header>
        {isLoading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-destructive">{t("graphify.loadFailed")}</p>
        ) : !data?.graph ? (
          <div className="mx-auto max-w-xl rounded-2xl border bg-card/60 p-8 text-center">
            <BrainCircuit className="mx-auto mb-3 size-10 text-primary/70" />
            <h2 className="text-lg font-semibold">{t("graphify.empty.title")}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{data?.vault?.enabled ? t("graphify.rebuild.building") : t("graphify.empty.text")}</p>
          </div>
        ) : tab === "graph" ? (
          <GraphView nodes={data.graph.nodes} links={data.graph.links} />
        ) : (
          <Report />
        )}
      </div>
    </div>
  );
}

function GraphView({ nodes: allNodes, links: allLinks }: { nodes: GNode[]; links: GLink[] }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const tagList = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of allNodes) for (const x of n.tags ?? []) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 60);
  }, [allNodes]);
  const nodes = useMemo(() => (tag ? allNodes.filter((n) => n.tags?.includes(tag)) : allNodes), [allNodes, tag]);
  const links = useMemo(() => {
    if (!tag) return allLinks;
    const ok = new Set(nodes.map((n) => n.id));
    return allLinks.filter((l) => ok.has(l.source) && ok.has(l.target));
  }, [allLinks, nodes, tag]);
  const [hidden, setHidden] = useState<Set<number | null>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; tick: number } | null>(null);
  const [resetTick, setResetTick] = useState(0);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const communities = useMemo(() => {
    const m = new Map<number | null, { name: string; count: number; type: string }>();
    for (const n of nodes) {
      const c = m.get(n.community) ?? { name: n.community_name || (n.community === null ? t("graphify.noCommunity") : `#${n.community}`), count: 0, type: n.file_type };
      c.count++;
      m.set(n.community, c);
    }
    return [...m.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [nodes, t]);
  const matchList = useMemo(() => {
    const f = fold(q.trim());
    if (!f) return null;
    return nodes.filter((n) => !hidden.has(n.community) && fold(n.label).includes(f));
  }, [q, nodes, hidden]);
  const matches = useMemo(() => (matchList ? new Set(matchList.map((n) => n.id)) : null), [matchList]);
  const neighbours = useMemo(() => {
    if (!selected) return [];
    const out: { node: GNode; relation: string }[] = [];
    for (const l of links) {
      const other = l.source === selected ? l.target : l.target === selected ? l.source : null;
      const nd = other ? byId.get(other) : null;
      if (nd) out.push({ node: nd, relation: l.relation });
    }
    return out;
  }, [selected, links, byId]);
  const sel = selected ? byId.get(selected) : null;
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [full]);
  const goto = (id: string) => {
    setSelected(id);
    setFocus({ id, tick: Date.now() });
  };
  const toggle = (c: number | null) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(c)) n.delete(c);
      else n.add(c);
      return n;
    });

  return (
    <div className={cn("grid gap-3", full ? "fixed inset-0 z-[60] gap-0 bg-[#0b0b0d] lg:grid-cols-[300px_minmax(0,1fr)]" : "lg:grid-cols-[280px_minmax(0,1fr)]")}>
      <aside className={cn("space-y-3 bg-card/60 p-3 lg:overflow-y-auto", full ? "max-h-screen border-r" : "rounded-2xl border lg:max-h-[calc(100vh-14rem)]")}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matchList?.[0]) goto(matchList[0].id);
            }}
            placeholder={t("graphify.search")}
            className="pl-8"
          />
        </div>
        {matchList && (
          <ul className="max-h-48 space-y-0.5 overflow-y-auto text-sm">
            {matchList.length === 0 && <li className="px-2 py-1 text-muted-foreground">{t("graphify.noMatch")}</li>}
            {matchList.slice(0, 30).map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => goto(n.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: typeColor(n.file_type) }} />
                  <span className="truncate">{n.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("graphify.communities")}</h3>
            {hidden.size > 0 && (
              <button type="button" onClick={() => setHidden(new Set())} className="text-xs text-primary hover:underline">
                {t("graphify.allOn")}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {communities.map(([c, info]) => {
              const off = hidden.has(c);
              return (
                <button
                  key={String(c)}
                  type="button"
                  onClick={() => toggle(c)}
                  className={cn("flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition", off ? "border-border/50 text-muted-foreground/50 line-through" : "bg-background/40 hover:bg-accent")}
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ background: off ? "#555" : typeColor(info.type) }} />
                  <span className="truncate">{info.name}</span>
                  <span className="text-muted-foreground">{info.count}</span>
                </button>
              );
            })}
          </div>
        </div>
        {tagList.length > 0 && (
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("graphify.tags")}</h3>
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
              {tagList.map(([x, n]) => (
                <button key={x} type="button" onClick={() => setTag(tag === x ? "" : x)} style={{ borderColor: tagColor(x), color: tagColor(x), background: `color-mix(in srgb, ${tagColor(x)} ${tag === x ? 30 : 10}%, transparent)` }} className="rounded-full border px-2 py-0.5 text-xs transition hover:brightness-125">
                  #{x} <span className="opacity-60">{n}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-[11px] leading-snug text-muted-foreground">{t("graphify.hint")}</p>
      </aside>
      <div className={cn("relative overflow-hidden", full ? "h-screen" : "h-[calc(100vh-14rem)] min-h-[420px] rounded-2xl border")}>
        <GraphCanvas nodes={nodes} links={links} hidden={hidden} onToggleCommunity={toggle} matches={matches} selectedId={selected} focus={focus} resetTick={resetTick} onSelect={setSelected} />
        <Button type="button" size="sm" variant="secondary" className="absolute bottom-3 left-3" onClick={() => setResetTick((x) => x + 1)}>
          <Crosshair className="size-4" /> {t("graphify.reset")}
        </Button>
        <Button type="button" size="sm" variant="secondary" className="absolute bottom-3 left-36" onClick={() => setFull((f) => !f)}>
          {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />} {t(full ? "graphify.exitFull" : "graphify.full")}
        </Button>
        {sel && (
          <div className="absolute right-3 top-3 max-h-[calc(100%-1.5rem)] w-72 overflow-y-auto rounded-2xl border bg-card/95 p-4 shadow-xl backdrop-blur">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-semibold leading-tight">{sel.label}</h3>
              <button type="button" aria-label={t("graphify.node.close")} onClick={() => setSelected(null)} className="rounded p-0.5 text-muted-foreground hover:text-foreground">
                <X className="size-4" />
              </button>
            </div>
            <dl className="mt-3 space-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">{t("graphify.node.community")}</dt>
                <dd className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: typeColor(sel.file_type) }} />
                  {sel.community_name || (sel.community === null ? t("graphify.noCommunity") : `#${sel.community}`)}
                </dd>
              </div>
              {sel.file_type && (
                <div>
                  <dt className="text-xs text-muted-foreground">{t("graphify.node.type")}</dt>
                  <dd><span className="rounded-full px-2 py-0.5 text-xs font-medium text-black" style={{ background: typeColor(sel.file_type) }}>{sel.file_type}</span></dd>
                </div>
              )}
              {sel.tags && sel.tags.length > 0 && (
                <div>
                  <dt className="text-xs text-muted-foreground">{t("graphify.tags")}</dt>
                  <dd className="flex flex-wrap gap-1">
                    {sel.tags.map((x) => (
                      <button key={x} type="button" onClick={() => setTag(x)} style={{ borderColor: tagColor(x), color: tagColor(x), background: `color-mix(in srgb, ${tagColor(x)} 10%, transparent)` }} className="rounded-full border px-2 py-0.5 text-xs hover:brightness-125">#{x}</button>
                    ))}
                  </dd>
                </div>
              )}
              {sel.source_file && (
                <div>
                  <dt className="text-xs text-muted-foreground">{t("graphify.node.file")}</dt>
                  <dd className="break-all font-mono text-xs">{sel.source_file}</dd>
                </div>
              )}
            </dl>
            <h4 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("graphify.node.neighbours", { n: neighbours.length })}</h4>
            {neighbours.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("graphify.node.noNeighbours")}</p>
            ) : (
              <ul className="space-y-0.5">
                {neighbours.map((n, i) => (
                  <li key={`${n.node.id}-${i}`}>
                    <button type="button" onClick={() => goto(n.node.id)} className="w-full rounded-md px-2 py-1 text-left text-sm hover:bg-accent">
                      <span className="flex items-center gap-2">
                        <span className="size-2 shrink-0 rounded-full" style={{ background: typeColor(n.node.file_type) }} />
                        <span className="truncate">{n.node.label}</span>
                      </span>
                      {n.relation && <span className="ml-4 block truncate text-xs" style={{ color: relColor(n.relation) }}>{n.relation.replace(/_/g, " ")}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Report() {
  const { t } = useTranslation();
  const { data, isLoading } = useQuery({ queryKey: ["graphify", "report"], queryFn: () => api.get<{ report: string | null }>("/graphify/report") });
  if (isLoading) return <p className="text-sm text-muted-foreground">{t("graphify.report.loading")}</p>;
  if (!data?.report) return (
    <div className="flex items-center gap-2 rounded-2xl border bg-card/60 p-6 text-sm text-muted-foreground">
      <FileText className="size-4" /> {t("graphify.report.none")}
    </div>
  );
  return <pre className="max-h-[calc(100vh-14rem)] overflow-auto whitespace-pre-wrap rounded-2xl border bg-card/60 p-5 font-mono text-xs leading-relaxed">{data.report}</pre>;
}

function ManageButtons({ hasGraph, vaultOn }: { hasGraph: boolean; vaultOn: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const graphFile = useRef<HTMLInputElement>(null);
  const reportFile = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: async () => {
      const g = graphFile.current?.files?.[0];
      if (!g) throw new Error("invalid");
      let graph: unknown;
      try {
        graph = JSON.parse(await g.text());
      } catch {
        throw new Error("invalid");
      }
      const r = reportFile.current?.files?.[0];
      return api.put<{ nodes: number; edges: number }>("/graphify", { graph, report: r ? await r.text() : undefined });
    },
    onSuccess: (r) => {
      toast.success(t("graphify.import.done", { nodes: r.nodes, edges: r.edges }));
      setImporting(false);
      qc.invalidateQueries({ queryKey: ["graphify"] });
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : e instanceof Error ? e.message : "error";
      toast.error(code === "graph_too_big" ? t("graphify.import.tooBig") : code === "invalid" ? t("graphify.import.invalid") : t("graphify.import.failed", { code }));
    },
  });
  const rebuild = useMutation({
    mutationFn: () => api.post<{ notes: number; links: number }>("/graphify/rebuild"),
    onSuccess: (r) => {
      toast.success(t("graphify.rebuild.done", { notes: r.notes, links: r.links }));
      qc.invalidateQueries({ queryKey: ["graphify"] });
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : "error";
      toast.error(t("graphify.rebuild.failed", { code: t(`obsidian.errors.${code}`, { defaultValue: code }) }));
      qc.invalidateQueries({ queryKey: ["graphify"] });
    },
  });
  const del = useMutation({
    mutationFn: () => api.del("/graphify"),
    onSuccess: () => {
      toast.success(t("graphify.delete.done"));
      setConfirmDelete(false);
      qc.invalidateQueries({ queryKey: ["graphify"] });
    },
  });
  return (
    <>
      {vaultOn && (
        <Button disabled={rebuild.isPending} onClick={() => rebuild.mutate()}>
          {rebuild.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {rebuild.isPending ? t("graphify.rebuild.running") : t("graphify.rebuild.button")}
        </Button>
      )}
      <Button variant={vaultOn ? "outline" : "default"} onClick={() => setImporting(true)}>
        <Upload className="size-4" /> {t("graphify.import.button")}
      </Button>
      {hasGraph && (
        <Button variant="outline" onClick={() => setConfirmDelete(true)}>
          <Trash2 className="size-4" /> {t("graphify.delete.button")}
        </Button>
      )}
      <Dialog open={importing} onOpenChange={setImporting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("graphify.import.title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <label className="block space-y-1">
              <span className="text-muted-foreground">{t("graphify.import.graphFile")}</span>
              <input ref={graphFile} type="file" accept=".json,application/json" className="block w-full text-sm" />
            </label>
            <label className="block space-y-1">
              <span className="text-muted-foreground">{t("graphify.import.reportFile")}</span>
              <input ref={reportFile} type="file" accept=".md,text/markdown,text/plain" className="block w-full text-sm" />
            </label>
          </div>
          <DialogFooter>
            <Button disabled={upload.isPending} onClick={() => upload.mutate()}>
              {upload.isPending && <Loader2 className="size-4 animate-spin" />} {t("graphify.import.submit")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("graphify.delete.title")}</DialogTitle>
            <DialogDescription>{t("graphify.delete.text")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive" disabled={del.isPending} onClick={() => del.mutate()}>
              {t("graphify.delete.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
