import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Globe } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type View = { enabled: boolean; hasToken: boolean; customerNumber: string; lastSync: { ok: boolean; at: string; error?: string; domains?: number; removed?: number } | null; ready: boolean; lastTest: { ok: boolean; at: string; error?: string; domains?: number } | null };
const KEY = ["admin", "godaddy"];

/** The state of the integration (the same rules as its badge) */
export function useGoDaddyState(): string | null {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/godaddy") });
  if (!data) return null;
  if (data.ready) return data.lastTest && !data.lastTest.ok ? "error" : "connected";
  return data.hasToken ? "disabled" : "notConfigured";
}

export function GoDaddyStatus() {
  const { t } = useTranslation();
  const state = useGoDaddyState();
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

/** Admin > Integrations > UniFi: the API key (sealed, never shown again), on / off and a test. Read only. */
export function GoDaddyPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/godaddy") });
  const [key, setTok] = useState("");
  const [cust, setCust] = useState<string | null>(null);
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`godaddy.errors.${e.code}`, { defaultValue: t("godaddy.errors.generic") }) : t("common.error"));
  const save = useMutation({
    mutationFn: (p: { enabled: boolean; token?: string; customerNumber?: string }) => api.put<View>("/admin/godaddy", p),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      setTok("");
      setCust(null);
      toast.success(t("common.saved"));
    },
    onError: err,
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ ok: boolean; domains?: number; removed?: number; error?: string }>("/admin/godaddy/sync"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("godaddy.syncOk", { count: r.domains ?? 0, removed: r.removed ?? 0 }));
      else toast.error(t(`godaddy.errors.${r.error}`, { defaultValue: t("godaddy.errors.generic") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; domains?: number; error?: string }>("/admin/godaddy/test"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("godaddy.testOk", { count: r.domains ?? 0 }));
      else toast.error(t(`godaddy.errors.${r.error}`, { defaultValue: t("godaddy.errors.generic") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-48 rounded-2xl" />;
  return (
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <Globe className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{t("godaddy.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("godaddy.subtitle")}</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          {t("integrations.enabled")}
          <Switch checked={s.enabled} disabled={save.isPending || (!s.hasToken && !key.trim())} onCheckedChange={(v) => save.mutate({ enabled: v, ...(key.trim() ? { token: key.trim() } : {}) })} />
        </label>
      </div>
      <form
        className="space-y-4 px-6 py-6"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (key.trim() || cust !== null) save.mutate({ enabled: s.enabled, ...(key.trim() ? { token: key.trim() } : {}), ...(cust !== null ? { customerNumber: cust } : {}) });
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="godaddy-key">{t("godaddy.token")}</Label>
          <Input id="godaddy-key" type="password" autoComplete="off" value={key} onChange={(e) => setTok(e.target.value)} placeholder={t("godaddy.tokenPlaceholder")} className="font-mono text-xs" />
          <p className="text-xs text-muted-foreground">{s.hasToken ? t("godaddy.tokenSaved") : t("godaddy.tokenHelp")}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="godaddy-cust">{t("godaddy.customer")}</Label>
          <Input id="godaddy-cust" autoComplete="off" value={cust ?? s.customerNumber} onChange={(e) => setCust(e.target.value)} className="max-w-xs" />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={(!key.trim() && cust === null) || save.isPending}>
            {t("godaddy.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={(!s.hasToken && !key.trim()) || test.isPending || save.isPending}
            // Test checks the saved key: a key typed and not saved yet is saved first
            onClick={async () => {
              if (key.trim()) {
                try {
                  await save.mutateAsync({ enabled: s.enabled, token: key.trim() });
                } catch {
                  return;
                }
              }
              test.mutate();
            }}
          >
            {test.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("godaddy.test")}
          </Button>
          <Button type="button" variant="outline" disabled={!s.hasToken || sync.isPending} onClick={() => sync.mutate()}>
            {sync.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("godaddy.sync")}
          </Button>
          {s.lastTest && (
            <span className={cn("text-xs", s.lastTest.ok ? "text-emerald-400" : "text-red-400")}>
              {s.lastTest.ok ? t("godaddy.testOk", { count: s.lastTest.domains ?? 0 }) : t(`godaddy.errors.${s.lastTest.error}`, { defaultValue: t("godaddy.errors.generic") })} · {t("godaddy.lastTest", { when: relativeTime(s.lastTest.at) })}
            </span>
          )}
          {s.lastSync && (
            <span className={cn("text-xs", s.lastSync.ok ? "text-emerald-400" : "text-red-400")}>
              {s.lastSync.ok ? t("godaddy.syncOk", { count: s.lastSync.domains ?? 0, removed: s.lastSync.removed ?? 0 }) : t(`godaddy.errors.${s.lastSync.error}`, { defaultValue: t("godaddy.errors.generic") })} · {t("godaddy.lastSync", { when: relativeTime(s.lastSync.at) })}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
