import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Activity, Cpu, Database, HardDrive, Loader2, Mail, RefreshCw, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SectionHeader } from "./sections";

type Health = {
  ok: boolean;
  now: string;
  uptimeSeconds: number;
  node: string;
  environment: "production" | "development";
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
  db: { ok: boolean; latencyMs: number; sizeMb: number | null };
  mailConfigured: boolean;
  counts: { staff: number | null; clientUsers: number | null; clients: number | null; sessions: number | null };
  integrations: { provider: string; enabled: boolean; lastTest: { ok: boolean; at: string; error?: string } | null }[];
};

function uptime(s: number, t: (k: string, o?: Record<string, unknown>) => string): string {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? t("admin.health.uptimeDays", { d, h }) : h ? t("admin.health.uptimeHours", { h, m }) : t("admin.health.uptimeMinutes", { m });
}

function Tile({ icon: Icon, label, value, hint, tone }: { icon: typeof Activity; label: string; value: string; hint?: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-2xl border bg-card/70 p-4">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-4" /> {label}
      </div>
      <p className={cn("mt-2 font-display text-2xl font-bold", tone === "good" && "text-emerald-400", tone === "bad" && "text-destructive")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Admin › Santé du serveur: is the portal up, the database, the memory, who is on it, and how each integration last tested. */
export function HealthSection() {
  const { t } = useTranslation();
  const { data, isLoading, isFetching, refetch } = useQuery({ queryKey: ["admin", "health"], queryFn: () => api.get<Health>("/admin/health"), refetchInterval: 30_000 });
  return (
    <div>
      <SectionHeader
        title={t("admin.health.title")}
        subtitle={t("admin.health.subtitle")}
        action={
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t("admin.health.refresh")}
          </Button>
        }
      />
      {isLoading || !data ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <div className="space-y-6">
          <div className={cn("flex items-center gap-3 rounded-2xl border px-5 py-4", data.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10")}>
            <span className={cn("size-3 rounded-full", data.ok ? "bg-emerald-400" : "bg-destructive")} />
            <div className="flex-1">
              <p className="font-semibold">{data.ok ? t("admin.health.allGood") : t("admin.health.problem")}</p>
              <p className="text-xs text-muted-foreground">
                {data.environment === "production" ? t("admin.health.production") : t("admin.health.development")} · Node {data.node} · {dateTime(data.now)}
              </p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile icon={Activity} label={t("admin.health.uptime")} value={uptime(data.uptimeSeconds, t)} />
            <Tile icon={Database} label={t("admin.health.database")} value={data.db.ok ? `${data.db.latencyMs} ms` : t("admin.health.down")} hint={data.db.sizeMb != null ? t("admin.health.dbSize", { mb: data.db.sizeMb }) : undefined} tone={data.db.ok ? "good" : "bad"} />
            <Tile icon={Cpu} label={t("admin.health.memory")} value={`${data.memory.rssMb} Mo`} hint={t("admin.health.heap", { used: data.memory.heapUsedMb, total: data.memory.heapTotalMb })} />
            <Tile icon={Mail} label={t("admin.health.mail")} value={data.mailConfigured ? t("admin.health.configured") : t("admin.health.notConfigured")} tone={data.mailConfigured ? "good" : undefined} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile icon={Users} label={t("admin.health.staff")} value={String(data.counts.staff ?? "—")} />
            <Tile icon={Users} label={t("admin.health.clientUsers")} value={String(data.counts.clientUsers ?? "—")} />
            <Tile icon={HardDrive} label={t("admin.health.clients")} value={String(data.counts.clients ?? "—")} />
            <Tile icon={Activity} label={t("admin.health.sessions")} value={String(data.counts.sessions ?? "—")} />
          </div>
          <section className="overflow-hidden rounded-2xl border bg-card/60">
            <h3 className="border-b px-5 py-3 font-display text-base font-semibold">{t("admin.health.integrations")}</h3>
            <ul className="divide-y">
              {data.integrations.map((i) => (
                <li key={i.provider} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="min-w-40 flex-1 font-medium">{i.provider}</span>
                  <Badge variant="outline" className={cn(i.enabled ? "border-emerald-500/40 text-emerald-400" : "text-muted-foreground")}>{i.enabled ? t("admin.health.on") : t("admin.health.off")}</Badge>
                  {i.lastTest ? (
                    <span className={cn("text-xs", i.lastTest.ok ? "text-emerald-400" : "text-destructive")}>
                      {i.lastTest.ok ? t("admin.health.testOk") : t("admin.health.testFailed", { error: i.lastTest.error ?? "" })} · {dateTime(i.lastTest.at)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t("admin.health.neverTested")}</span>
                  )}
                </li>
              ))}
              {!data.integrations.length && <li className="px-5 py-4 text-sm text-muted-foreground">{t("admin.health.noIntegrations")}</li>}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
