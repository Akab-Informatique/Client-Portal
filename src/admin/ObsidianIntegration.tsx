import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, NotebookText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type View = {
  enabled: boolean;
  url: string;
  database: string;
  username: string;
  hasPassword: boolean;
  hasPassphrase: boolean;
  intervalMin: number;
  ready: boolean;
  lastTest: { ok: boolean; at: string; error?: string; notes?: number } | null;
  lastBuild: { at: string; ok: boolean; error?: string; notes?: number; links?: number } | null;
};
const KEY = ["admin", "obsidian"];

/** The state of the integration (the same rules as its badge) */
export function useObsidianState(): string | null {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/obsidian") });
  if (!data) return null;
  if (data.ready) return (data.lastTest && !data.lastTest.ok) || (data.lastBuild && !data.lastBuild.ok) ? "error" : "connected";
  return data.hasPassphrase ? "disabled" : "notConfigured";
}

export function ObsidianStatus() {
  const { t } = useTranslation();
  const state = useObsidianState();
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

/** Admin > Integrations > Obsidian (LiveSync): the CouchDB and the end-to-end passphrase (sealed, never shown again). Read only. */
export function ObsidianAdminPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/obsidian") });
  const [f, setF] = useState<{ url?: string; database?: string; username?: string; password?: string; passphrase?: string; intervalMin?: string }>({});
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`obsidian.errors.${e.code}`, { defaultValue: t("obsidian.errors.generic") }) : t("common.error"));
  const payload = (enabled: boolean) => ({
    enabled,
    ...(f.url !== undefined ? { url: f.url } : {}),
    ...(f.database !== undefined ? { database: f.database } : {}),
    ...(f.username !== undefined ? { username: f.username } : {}),
    ...(f.password?.trim() ? { password: f.password } : {}),
    ...(f.passphrase?.trim() ? { passphrase: f.passphrase } : {}),
    ...(f.intervalMin ? { intervalMin: Number(f.intervalMin) } : {}),
  });
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.put<View>("/admin/obsidian", payload(enabled)),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      setF({});
      toast.success(t("common.saved"));
    },
    onError: err,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; notes?: number; error?: string }>("/admin/obsidian/test"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("obsidian.admin.testOk", { count: r.notes ?? 0 }));
      else toast.error(t(`obsidian.errors.${r.error}`, { defaultValue: t("obsidian.errors.generic") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-48 rounded-2xl" />;
  const dirty = Object.values(f).some((v) => v !== undefined && v !== "");
  const val = (k: "url" | "database" | "username") => f[k] ?? s[k];
  const complete = Boolean(val("username").trim() && (s.hasPassword || f.password?.trim()) && (s.hasPassphrase || f.passphrase?.trim()));
  return (
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <NotebookText className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{t("obsidian.admin.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("obsidian.admin.subtitle")}</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          {t("integrations.enabled")}
          <Switch checked={s.enabled} disabled={save.isPending || !complete} onCheckedChange={(v) => save.mutate(v)} />
        </label>
      </div>
      <form
        className="space-y-4 px-6 py-6"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate(s.enabled);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="obs-url">{t("obsidian.admin.url")}</Label>
            <Input id="obs-url" autoComplete="off" value={val("url")} onChange={(e) => setF({ ...f, url: e.target.value })} className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="obs-db">{t("obsidian.admin.database")}</Label>
            <Input id="obs-db" autoComplete="off" value={val("database")} onChange={(e) => setF({ ...f, database: e.target.value })} className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="obs-user">{t("obsidian.admin.username")}</Label>
            <Input id="obs-user" autoComplete="off" value={val("username")} onChange={(e) => setF({ ...f, username: e.target.value })} className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="obs-int">{t("obsidian.admin.interval")}</Label>
            <Input id="obs-int" type="number" min={5} max={1440} value={f.intervalMin ?? String(s.intervalMin)} onChange={(e) => setF({ ...f, intervalMin: e.target.value })} className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="obs-pw">{t("obsidian.admin.password")}</Label>
            <Input id="obs-pw" type="password" autoComplete="off" value={f.password ?? ""} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder={s.hasPassword ? t("obsidian.admin.saved") : ""} className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="obs-pp">{t("obsidian.admin.passphrase")}</Label>
            <Input id="obs-pp" type="password" autoComplete="off" value={f.passphrase ?? ""} onChange={(e) => setF({ ...f, passphrase: e.target.value })} placeholder={s.hasPassphrase ? t("obsidian.admin.saved") : ""} className="font-mono text-xs" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("obsidian.admin.help")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!dirty || save.isPending}>
            {t("obsidian.admin.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!complete || test.isPending || save.isPending}
            // Test checks the saved values: what was typed and not saved yet is saved first
            onClick={async () => {
              if (dirty) {
                try {
                  await save.mutateAsync(s.enabled);
                } catch {
                  return;
                }
              }
              test.mutate();
            }}
          >
            {test.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("obsidian.admin.test")}
          </Button>
          {s.lastTest && (
            <span className={cn("text-xs", s.lastTest.ok ? "text-emerald-400" : "text-red-400")}>
              {s.lastTest.ok ? t("obsidian.admin.testOk", { count: s.lastTest.notes ?? 0 }) : t(`obsidian.errors.${s.lastTest.error}`, { defaultValue: t("obsidian.errors.generic") })} · {relativeTime(s.lastTest.at)}
            </span>
          )}
        </div>
        {s.lastBuild && (
          <p className={cn("text-xs", s.lastBuild.ok ? "text-muted-foreground" : "text-red-400")}>
            {s.lastBuild.ok ? t("obsidian.admin.lastBuild", { when: relativeTime(s.lastBuild.at), notes: s.lastBuild.notes ?? 0 }) : t(`obsidian.errors.${s.lastBuild.error}`, { defaultValue: t("obsidian.errors.generic") })}
          </p>
        )}
      </form>
    </section>
  );
}
