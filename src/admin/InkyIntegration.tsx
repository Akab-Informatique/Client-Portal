import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, MailWarning } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InkyQuarantineSetup } from "./InkyQuarantineSetup";

type Region = "us" | "eu";
type View = { enabled: boolean; hasKey: boolean; ready: boolean; region: Region; ownTeamId: string | null; lastTest: { ok: boolean; at: string; error?: string; detail?: string; teams?: number; scope?: string } | null };
type Teams = { own: string | null; teams: { id: string; kind: "org" | "team"; label: string; disabled: boolean }[] };
const KEY = ["admin", "inky"];

/** The state of the integration (the same rules as its badge) */
export function useInkyState(): string | null {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/inky") });
  if (!data) return null;
  if (data.ready) return data.lastTest && !data.lastTest.ok ? "error" : "connected";
  return data.hasKey ? "disabled" : "notConfigured";
}

export function InkyStatus() {
  const { t } = useTranslation();
  const state = useInkyState();
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

/** Admin > Integrations > INKY: the API key (sealed, never shown again), the region, AKAB's own team, on / off and a test */
export function InkyPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/inky") });
  const teams = useQuery({ queryKey: [...KEY, "teams"], queryFn: () => api.get<Teams>("/admin/inky/teams"), enabled: Boolean(s?.ready), retry: false });
  const [key, setKey] = useState("");
  const err = (e: unknown) => {
    const code = e instanceof ApiError ? (e.fields?.find((f) => f.message.startsWith("inky_"))?.message ?? e.code) : "";
    toast.error(e instanceof ApiError ? t(`inky.errors.${code}`, { defaultValue: t("inky.errors.generic") }) : t("common.error"));
  };
  const save = useMutation({
    mutationFn: (p: { enabled: boolean; region: Region; apiKey?: string; ownTeamId?: string | null }) => api.put<View>("/admin/inky", p),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      void qc.invalidateQueries({ queryKey: [...KEY, "teams"] });
      void qc.invalidateQueries({ queryKey: ["inky"] });
      setKey("");
      toast.success(t("common.saved"));
    },
    onError: err,
  });
  const scopeText = (scope?: string) => t(scope === "org" ? "inky.admin.scopeOrg" : "inky.admin.scopeTeam");
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; teams?: number; scope?: string; error?: string }>("/admin/inky/test"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("inky.admin.testOk", { count: r.teams ?? 0, scope: scopeText(r.scope) }));
      else toast.error(t(`inky.errors.${r.error}`, { defaultValue: t("inky.errors.generic") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-64 rounded-2xl" />;
  const base = { enabled: s.enabled, region: s.region, ...(key.trim() ? { apiKey: key.trim() } : {}) };
  return (
    <div className="space-y-6">
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <MailWarning className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{t("inky.admin.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("inky.admin.subtitle")}</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          {t("integrations.enabled")}
          <Switch checked={s.enabled} disabled={save.isPending || (!s.hasKey && !key.trim())} onCheckedChange={(v) => save.mutate({ ...base, enabled: v })} />
        </label>
      </div>
      <form
        className="space-y-5 px-6 py-6"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (key.trim()) save.mutate(base);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="inky-key">{t("inky.admin.key")}</Label>
          <Input id="inky-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t("inky.admin.keyPlaceholder")} className="font-mono text-xs" />
          <p className="text-xs text-muted-foreground">{s.hasKey ? t("inky.admin.keySaved") : t("inky.admin.keyHelp")}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>{t("inky.admin.region")}</Label>
            <Select value={s.region} onValueChange={(v) => save.mutate({ enabled: s.enabled, region: v as Region })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="us">{t("inky.admin.regionUs")}</SelectItem>
                <SelectItem value="eu">{t("inky.admin.regionEu")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {s.ready && teams.data && (
            <div className="space-y-2">
              <Label>{t("inky.admin.own")}</Label>
              <Select value={s.ownTeamId ?? "auto"} onValueChange={(v) => save.mutate({ enabled: s.enabled, region: s.region, ownTeamId: v === "auto" ? null : v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t("inky.admin.ownAuto")}</SelectItem>
                  {teams.data.teams
                    .filter((x) => x.kind === "team" && !x.disabled)
                    .map((x) => (
                      <SelectItem key={x.id} value={x.id}>
                        {x.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!key.trim() || save.isPending}>
            {t("inky.admin.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={(!s.hasKey && !key.trim()) || test.isPending || save.isPending}
            // Test checks the saved key: a key typed and not saved yet is saved first
            onClick={async () => {
              if (key.trim()) {
                try {
                  await save.mutateAsync(base);
                } catch {
                  return;
                }
              }
              test.mutate();
            }}
          >
            {test.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("inky.admin.test")}
          </Button>
          {s.lastTest && (
            <span className={cn("text-xs", s.lastTest.ok ? "text-emerald-400" : "text-red-400")}>
              {s.lastTest.ok ? t("inky.admin.testOk", { count: s.lastTest.teams ?? 0, scope: scopeText(s.lastTest.scope) }) : t(`inky.errors.${s.lastTest.error}`, { defaultValue: t("inky.errors.generic") })}{s.lastTest.detail ? ` (${s.lastTest.detail})` : ""} · {t("inky.admin.lastTest", { when: relativeTime(s.lastTest.at) })}
            </span>
          )}
        </div>
      </form>
    </section>
    <InkyQuarantineSetup inkyReady={s.ready} />
    </div>
  );
}
