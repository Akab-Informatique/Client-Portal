import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, DatabaseBackup } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type View = { enabled: boolean; clientId: string; hasSecret: boolean; ready: boolean; lastTest: { ok: boolean; at: string; error?: string; detail?: string; devices?: number } | null };
const KEY = ["admin", "uniview"];

/** The state of the integration (the same rules as its badge) */
export function useUniviewState(): string | null {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/uniview") });
  if (!data) return null;
  if (data.ready) return data.lastTest && !data.lastTest.ok ? "error" : "connected";
  return data.hasSecret ? "disabled" : "notConfigured";
}

export function UniviewStatus() {
  const { t } = useTranslation();
  const state = useUniviewState();
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

/** Admin > Integrations > UniFi: the API key (sealed, never shown again), on / off and a test. Read only. */
export function UniviewAdminPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/uniview") });
  const [key, setKey] = useState("");
  const [pub, setPub] = useState<string | null>(null);
  const pubValue = pub ?? s?.clientId ?? "";
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`uniview.errors.${e.code}`, { defaultValue: t("uniview.errors.generic") }) : t("common.error"));
  const save = useMutation({
    mutationFn: (p: { enabled: boolean; clientId?: string; clientSecret?: string }) => api.put<View>("/admin/uniview", p),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      setKey("");
      setPub(null);
      toast.success(t("common.saved"));
    },
    onError: err,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; devices?: number; error?: string }>("/admin/uniview/test"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("uniview.admin.testOk", { count: r.devices ?? 0 }));
      else toast.error(t(`uniview.errors.${r.error}`, { defaultValue: t("uniview.errors.generic") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-48 rounded-2xl" />;
  return (
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <DatabaseBackup className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{t("uniview.admin.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("uniview.admin.subtitle")}</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          {t("integrations.enabled")}
          <Switch checked={s.enabled} disabled={save.isPending || !pubValue.trim() || (!s.hasSecret && !key.trim())} onCheckedChange={(v) => save.mutate({ enabled: v, clientId: pubValue.trim(), ...(key.trim() ? { clientSecret: key.trim() } : {}) })} />
        </label>
      </div>
      <form
        className="space-y-4 px-6 py-6"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate({ enabled: s.enabled, clientId: pubValue.trim(), ...(key.trim() ? { clientSecret: key.trim() } : {}) });
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="uniview-pub">{t("uniview.admin.clientId")}</Label>
          <Input id="uniview-pub" autoComplete="off" value={pubValue} onChange={(e) => setPub(e.target.value)} className="font-mono text-xs" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="uniview-key">{t("uniview.admin.clientSecret")}</Label>
          <Input id="uniview-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t("uniview.admin.secretPlaceholder")} className="font-mono text-xs" />
          <p className="text-xs text-muted-foreground">{s.hasSecret ? t("uniview.admin.secretSaved") : t("uniview.admin.help")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={(!key.trim() && pubValue === s.clientId) || !pubValue.trim() || save.isPending}>
            {t("uniview.admin.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!pubValue.trim() || (!s.hasSecret && !key.trim()) || test.isPending || save.isPending}
            // Test checks the saved key: a key typed and not saved yet is saved first
            onClick={async () => {
              if (key.trim() || pubValue !== s.clientId) {
                try {
                  await save.mutateAsync({ enabled: s.enabled, clientId: pubValue.trim(), ...(key.trim() ? { clientSecret: key.trim() } : {}) });
                } catch {
                  return;
                }
              }
              test.mutate();
            }}
          >
            {test.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("uniview.admin.test")}
          </Button>
          {s.lastTest && (
            <span className={cn("text-xs", s.lastTest.ok ? "text-emerald-400" : "text-red-400")}>
              {s.lastTest.ok ? t("uniview.admin.testOk", { count: s.lastTest.devices ?? 0 }) : t(`uniview.errors.${s.lastTest.error}`, { defaultValue: t("uniview.errors.generic") })} {!s.lastTest.ok && s.lastTest.detail ? ` (${s.lastTest.detail})` : ""} · {t("uniview.admin.lastTest", { when: relativeTime(s.lastTest.at) })}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
