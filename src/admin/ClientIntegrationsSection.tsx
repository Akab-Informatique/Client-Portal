import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, ChevronRight, Loader2, PlugZap, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { IntegrationCard, type IntegrationView } from "@/pages/client/ClientIntegrationsPage";
import { useClients } from "./hooks";
import { SectionHeader } from "./sections";

type TypeRow = { available: boolean; type: string; name: string; description: { fr: string; en: string }; assigned: number; enabled: number; connected: number };

/**
 * Admin › Intégrations › Intégrations clients: which integrations (Google, Monday…) are available to which client. The client connects
 * each one itself with its own credentials; AKAB only sees whether they are filled in and how the last test went.
 */
export function ClientIntegrationsSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: clients = [], isLoading } = useClients();
  const types = useQuery({ queryKey: ["admin", "client-integrations", "types"], queryFn: () => api.get<TypeRow[]>("/admin/client-integrations/types") });
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const client = clients.find((c) => c.id === selected) ?? null;
  // parent companies with their children underneath (foldable); a search shows what matches with its parents above
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setFolded((f) => { const n = new Set(f); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const active = clients.filter((c) => c.active);
  const byId = new Map(active.map((c) => [c.id, c]));
  const kidsOf = new Map<string, typeof active>();
  for (const c of active) if (c.parentId && byId.has(c.parentId)) kidsOf.set(c.parentId, [...(kidsOf.get(c.parentId) ?? []), c]);
  const needle = q.trim().toLowerCase();
  const matches = (c: (typeof active)[number]): boolean => c.name.toLowerCase().includes(needle) || (kidsOf.get(c.id) ?? []).some(matches);
  const rows: { c: (typeof active)[number]; depth: number; kids: number }[] = [];
  const walk = (c: (typeof active)[number], depth: number, seen: Set<string>) => {
    if (seen.has(c.id)) return;
    const next = new Set(seen).add(c.id);
    const kids = (kidsOf.get(c.id) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    rows.push({ c, depth, kids: kids.length });
    if (needle || !folded.has(c.id)) for (const k of kids) if (!needle || matches(k)) walk(k, depth + 1, next);
  };
  for (const c of active) if (!c.parentId || !byId.has(c.parentId)) if (!needle || matches(c)) walk(c, 0, new Set());
  const per = useQuery({ queryKey: ["admin", "client-integrations", "client", selected], queryFn: () => api.get<IntegrationView[]>(`/admin/client-integrations/clients/${selected}`), enabled: Boolean(selected) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["admin", "client-integrations"] });
  const name = (key: string, fallback: string) => t(`clientIntegrations.types.${key}.name`, { defaultValue: fallback }) as string;

  const assign = useMutation({
    mutationFn: (p: { clientId: string; type: string; assigned: boolean }) => api.put(`/admin/client-integrations/clients/${p.clientId}/${p.type}`, { assigned: p.assigned }),
    onSuccess: refresh,
    onError: () => toast.error(t("common.error")),
  });
  const avail = useMutation({
    mutationFn: (p: { type: string; available: boolean }) => api.put(`/admin/client-integrations/types/${p.type}/available`, { available: p.available }),
    onSuccess: refresh,
    onError: () => toast.error(t("common.error")),
  });
  const all = useMutation({
    mutationFn: (type: string) => api.post<{ clients: number }>(`/admin/client-integrations/types/${type}/assign-all`, {}),
    onSuccess: (r) => {
      refresh();
      toast.success(t("clientIntegrations.admin.assignAllDone", { count: r.clients }));
    },
    onError: () => toast.error(t("common.error")),
  });

  return (
    <div>
      <SectionHeader title={t("clientIntegrations.admin.title")} subtitle={t("clientIntegrations.admin.subtitle")} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        {(types.data ?? []).map((ty) => (
          <div key={ty.type} className={cn("flex flex-wrap items-center gap-3 rounded-2xl border bg-card/60 p-4", !ty.available && "opacity-70")}>
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
              <PlugZap className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{name(ty.type, ty.name)}</p>
              <p className="text-xs text-muted-foreground">{t("clientIntegrations.admin.counts", { assigned: ty.assigned, connected: ty.connected })}</p>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              {t("clientIntegrations.admin.typeAvailable")}
              <Switch checked={ty.available} disabled={avail.isPending} onCheckedChange={(on) => avail.mutate({ type: ty.type, available: on })} />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={all.isPending || !ty.available}
              onClick={() => void confirm({ title: t("clientIntegrations.admin.assignAllTitle", { name: name(ty.type, ty.name) }), description: t("clientIntegrations.admin.assignAllText"), confirmLabel: t("clientIntegrations.admin.assignAll") }).then((ok) => ok && all.mutate(ty.type))}
            >
              {t("clientIntegrations.admin.assignAll")}
            </Button>
          </div>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="space-y-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("clientIntegrations.admin.findClient")} className="pl-9" />
          </div>
          <div className="max-h-[55vh] space-y-1 overflow-y-auto pr-1">
            {isLoading
              ? [0, 1, 2].map((i) => <Skeleton key={i} className="h-11 rounded-xl" />)
              : rows.map(({ c, depth, kids }) => (
                  <div key={c.id} className="flex items-center gap-1" style={{ paddingLeft: depth * 16 }}>
                    {kids > 0 ? (
                      <button type="button" onClick={() => toggle(c.id)} aria-label={folded.has(c.id) ? t("admin.clientAccess.unfold") : t("admin.clientAccess.fold")} className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted">
                        <ChevronRight className={cn("size-4 transition-transform", (needle || !folded.has(c.id)) && "rotate-90")} />
                      </button>
                    ) : (
                      <span className="size-6 shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => setSelected(c.id)}
                      className={cn("flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm transition-colors hover:border-[color:var(--gold)]/40", selected === c.id ? "border-[color:var(--gold)]/50 bg-[color:var(--gold)]/10" : "bg-card/50", depth > 0 && "border-l-2 border-l-[color:var(--gold)]/30")}
                    >
                      <Building2 className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{c.name}</span>
                        {kids > 0 && <span className="block text-[11px] text-muted-foreground">{t("admin.clientAccess.childCount", { count: kids })}</span>}
                      </span>
                    </button>
                  </div>
                ))}
          </div>
        </aside>
        <section className="min-w-0">
          {client ? (
            <div className="space-y-3">
              <h3 className="flex items-center gap-2 font-display text-lg font-bold">
                <Building2 className="size-5 text-primary" /> {client.name}
              </h3>
              <p className="text-xs text-muted-foreground">{t("clientIntegrations.admin.noSecrets")}</p>
              {per.isLoading ? (
                <Skeleton className="h-32 rounded-xl" />
              ) : (
                (per.data ?? []).map((v) => (
                  <div key={v.type} className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card/60 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{name(v.type, v.name)}</p>
                      <p className="text-xs text-muted-foreground">
                        {v.lastTest ? t("clientIntegrations.admin.lastTest", { result: v.lastTest.ok ? t("clientIntegrations.admin.testOk") : t("clientIntegrations.admin.testBad"), date: dateTime(v.lastTest.at) }) : t("clientIntegrations.admin.neverTested")}
                      </p>
                    </div>
                    {v.assigned && (
                      <Badge variant="outline" className={cn(v.connected && v.enabled ? "border-emerald-500/40 text-emerald-400" : "text-muted-foreground")}>
                        {t(`clientIntegrations.status.${v.connected && v.enabled ? "connected" : v.connected ? "off" : "notSet"}`)}
                      </Badge>
                    )}
                    <label className="flex items-center gap-2 text-sm">
                      {v.assigned ? t("clientIntegrations.admin.available") : t("clientIntegrations.admin.notAvailable")}
                      {assign.isPending && assign.variables?.type === v.type ? <Loader2 className="size-4 animate-spin" /> : <Switch checked={v.assigned} onCheckedChange={(on) => assign.mutate({ clientId: client.id, type: v.type, assigned: on })} />}
                    </label>
                  </div>
                  {v.assigned && (
                    <div className="ml-3 border-l-2 border-[color:var(--gold)]/30 pl-3">
                      <p className="mb-2 text-xs text-muted-foreground">{t("clientIntegrations.admin.setupFor", { name: client.name })}</p>
                      <IntegrationCard key={`${client.id}-${v.type}`} view={v} base={`/admin/client-integrations/clients/${client.id}/${v.type}/setup`} queryKey={["admin", "client-integrations", "client", client.id]} showData={false} />
                      {v.type === "monday" && <MondaySyncPanel clientId={client.id} />}
                    </div>
                  )}
                  </div>
                ))
              )}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{t("clientIntegrations.admin.pick")}</p>
          )}
        </section>
      </div>
    </div>
  );
}

type MondayStatus = { hasHandler: boolean; linked: number; lastRunAt: string | null; lastOk: boolean | null; lastError: string | null; counts: Record<string, number> };

/** Under a client's Monday card: what the coded sync did last, and a button to run it now. */
function MondaySyncPanel({ clientId }: { clientId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ["admin", "monday-sync", clientId];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.get<MondayStatus>(`/admin/client-integrations/clients/${clientId}/monday/sync`) });
  const run = useMutation({
    mutationFn: () => api.post<{ ok: boolean; error?: string }>(`/admin/client-integrations/clients/${clientId}/monday/sync`, {}),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: key });
      if (!r.ok) toast.error(r.error ?? "error");
    },
    onError: () => toast.error(t("common.error", { defaultValue: "Error" })),
  });
  if (!data) return null;
  return (
    <div className="mt-3 rounded-lg border p-3 text-sm">
      <p className="font-medium">{t("clientIntegrations.admin.mondaySync.title")}</p>
      {!data.hasHandler ? (
        <p className="mt-1 text-xs text-muted-foreground">{t("clientIntegrations.admin.mondaySync.none")}</p>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>{t("clientIntegrations.admin.mondaySync.linked", { count: data.linked })}</span>
          {data.lastRunAt && (
            <span>
              {t("clientIntegrations.admin.mondaySync.last")} : {dateTime(data.lastRunAt)} — {data.lastOk ? t("clientIntegrations.admin.mondaySync.ok") : `${t("clientIntegrations.admin.mondaySync.failed")} (${data.lastError ?? ""})`}
            </span>
          )}
          <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
            {run.isPending && <Loader2 className="size-3.5 animate-spin" />} {t("clientIntegrations.admin.mondaySync.run")}
          </Button>
        </div>
      )}
    </div>
  );
}
