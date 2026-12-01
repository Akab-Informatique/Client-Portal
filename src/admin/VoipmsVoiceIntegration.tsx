import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, PhoneCall } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Test = { ok: boolean; at?: string; error?: string; detail?: string; balance?: string; dids?: number };
type View = { enabled: boolean; ready: boolean; username: string; hasPassword: boolean; lastTest: Test | null };
const KEY = ["phone", "admin", "voipms"];

/** The state of the integration (the same rules as its badge) */
export function useVoipmsVoiceState(): string | null {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/phone/voipms") });
  if (!data) return null;
  if (!(data.username && data.hasPassword)) return "notConfigured";
  if (!data.enabled) return "disabled";
  return data.lastTest?.ok === false ? "error" : "connected";
}

export function VoipmsVoiceStatus() {
  const { t } = useTranslation();
  const state = useVoipmsVoiceState();
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

const errorText = (t: TFunction, r: Test) => t(`integrations.voipms.errors.${r.detail}`, { defaultValue: t(`phone.voice.errors.${r.error}`, { defaultValue: t("phone.voice.errors.generic") }) });

/** Admin › Intégrations › VoIP.ms (voix): the VoIP.ms account the PBX's trunks come from (read only). The texts have their own card. */
export function VoipmsVoicePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/phone/voipms") });
  const [f, setF] = useState({ username: "", password: "" });
  useEffect(() => {
    if (s) setF({ username: s.username, password: "" });
  }, [s]);
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`phone.voice.errors.${e.code}`, { defaultValue: t("phone.voice.errors.generic") }) : t("common.error"));
  const save = useMutation({
    mutationFn: (enabled?: boolean) => api.put<View>("/admin/phone/voipms", { enabled: enabled ?? s?.enabled ?? false, username: f.username.trim(), ...(f.password ? { password: f.password } : {}) }),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      setF((x) => ({ ...x, password: "" }));
      toast.success(t("common.saved"));
    },
    onError: err,
  });
  const test = useMutation({
    mutationFn: () => api.post<Test>("/admin/phone/voipms/test"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("phone.voice.testOk", { balance: r.balance ?? "—", count: r.dids ?? 0 }));
      else toast.error(errorText(t, r));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-64 rounded-2xl" />;
  const complete = Boolean(f.username.trim() && (f.password || s.hasPassword));
  const last = s.lastTest;
  return (
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <PhoneCall className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{t("phone.voice.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("phone.voice.subtitle")}</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          {t("integrations.enabled")}
          <Switch checked={s.enabled} disabled={save.isPending || (!complete && !s.enabled)} onCheckedChange={(v) => save.mutate(v)} />
        </label>
      </div>
      <form
        className="space-y-4 px-6 py-6"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="vv-user">{t("phone.voice.username")}</Label>
            <Input id="vv-user" type="email" autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="vv-pass">{t("phone.voice.password")}</Label>
            <Input id="vv-pass" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">{s.hasPassword ? t("phone.voice.passwordSaved") : t("phone.voice.passwordHelp")}</p>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("phone.voice.ipHelp")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!complete || save.isPending}>
            {save.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("phone.admin.save")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!complete || test.isPending || save.isPending}
            // the test checks what is saved: what is typed is saved first
            onClick={async () => {
              try {
                await save.mutateAsync(undefined);
              } catch {
                return;
              }
              test.mutate();
            }}
          >
            {test.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("phone.admin.test")}
          </Button>
          {last && (
            <span className={cn("text-xs", last.ok ? "text-emerald-400" : "text-red-400")}>
              {last.ok ? t("phone.voice.testOk", { balance: last.balance ?? "—", count: last.dids ?? 0 }) : errorText(t, last)}
              {last.at && ` · ${t("phone.admin.lastTest", { when: relativeTime(last.at) })}`}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
