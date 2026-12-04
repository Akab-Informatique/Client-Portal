import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { IntegrationView } from "@/pages/client/ClientIntegrationsPage";

const key = (type: string) => ["admin", "own-integrations", type];

/** The state of AKAB's own account (the same rules as the badge): connected | error | disabled | notConfigured */
export function useOwnState(type: string): string | null {
  const { data } = useQuery({ queryKey: key(type), queryFn: () => api.get<IntegrationView>(`/admin/own-integrations/${type}`) });
  if (!data) return null;
  if (!data.connected) return "notConfigured";
  if (!data.enabled) return "disabled";
  return data.lastTest && !data.lastTest.ok ? "error" : "connected";
}

export function OwnStatus({ type }: { type: string }) {
  const { t } = useTranslation();
  const state = useOwnState(type);
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

/** Admin › Intégrations › <service>: AKAB's own credentials (sealed, never shown again), on / off and a test. */
export function OwnPage({ type }: { type: string }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const lang = i18n.language === "en" ? "en" : "fr";
  const { data: v, isLoading } = useQuery({ queryKey: key(type), queryFn: () => api.get<IntegrationView>(`/admin/own-integrations/${type}`) });
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const err = (e: unknown) => toast.error(e instanceof ApiError ? e.code : t("common.error"));
  const save = useMutation({
    mutationFn: (p: { values?: Record<string, string>; enabled?: boolean }) => api.put<IntegrationView>(`/admin/own-integrations/${type}`, p),
    onSuccess: (next) => {
      qc.setQueryData(key(type), next);
      setValues({});
      toast.success(t("common.saved"));
    },
    onError: err,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; detail?: string; view: IntegrationView }>(`/admin/own-integrations/${type}/test`, {}),
    onSuccess: (r) => {
      qc.setQueryData(key(type), r.view);
      setMsg(r.ok ? { ok: true, text: t("clientIntegrations.testOk") } : { ok: false, text: t("clientIntegrations.testFailed", { reason: t(`clientIntegrations.reasons.${r.detail}`, { defaultValue: r.detail ?? "" }) }) });
    },
    onError: err,
  });
  if (isLoading || !v) return <Skeleton className="h-48 rounded-2xl" />;
  const shown = (f: IntegrationView["fields"][number]) => values[f.key] ?? (f.secret ? "" : (f.value ?? ""));
  const dirty = v.fields.some((f) => (f.secret ? Boolean(values[f.key]) : values[f.key] !== undefined && values[f.key] !== (f.value ?? "")));
  return (
    <div className="max-w-2xl space-y-5">
      <form
        className="space-y-3 rounded-2xl border bg-card/60 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) save.mutate({ values });
        }}
      >
        {v.fields.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`own-${f.key}`} className="flex items-center gap-2">
              {f.label[lang]}
              {f.hasValue && f.secret && <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">{t("clientIntegrations.saved")}</span>}
            </Label>
            <Input id={`own-${f.key}`} type={f.secret ? "password" : "text"} autoComplete="off" className="font-mono text-xs" value={shown(f)} placeholder={f.secret && f.hasValue ? "••••••••••••" : (f.placeholder ?? "")} onChange={(e) => setValues((x) => ({ ...x, [f.key]: e.target.value }))} />
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" size="sm" disabled={save.isPending || !dirty} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
            {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientIntegrations.save")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!v.connected || test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t("clientIntegrations.test")}
          </Button>
          <label className="ml-auto flex items-center gap-2 text-sm">
            {t("clientIntegrations.enabled")}
            <Switch checked={v.enabled} disabled={!v.connected || save.isPending} onCheckedChange={(on) => save.mutate({ enabled: on })} />
          </label>
        </div>
        {msg && <p className={cn("text-xs", msg.ok ? "text-emerald-400" : "text-destructive")}>{msg.text}</p>}
      </form>
      <ClientAvailability type={type} />
    </div>
  );
}

type TypeRow = { type: string; available: boolean; assigned: number; connected: number };
/**
 * The switch that makes an integration available to clients: they enter their own credentials for it. Shown on the page of every
 * integration that has a client version; AKAB then offers it to one client (or all) in Intégrations clients.
 */
export function ClientAvailability({ type }: { type: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: types } = useQuery({ queryKey: ["admin", "client-integrations", "types"], queryFn: () => api.get<TypeRow[]>("/admin/client-integrations/types") });
  const row = types?.find((x) => x.type === type);
  const set = useMutation({
    mutationFn: (available: boolean) => api.put(`/admin/client-integrations/types/${type}/available`, { available }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "client-integrations"] }),
    onError: () => toast.error(t("common.error")),
  });
  if (!row) return null;
  return (
    <div className="space-y-2 rounded-2xl border bg-card/40 p-5">
      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-sm font-semibold">{t("clientIntegrations.admin.typeAvailable")}</span>
          <span className="block text-xs text-muted-foreground">{t("clientIntegrations.admin.availableHint")}</span>
        </span>
        <Switch checked={row.available} disabled={set.isPending} onCheckedChange={(on) => set.mutate(on)} />
      </label>
      {row.available && (
        <p className="text-xs text-muted-foreground">
          {t("clientIntegrations.admin.counts", { assigned: row.assigned, connected: row.connected })} ·{" "}
          <a className="text-primary underline-offset-2 hover:underline" href="/?admin=clientintegrations">
            {t("clientIntegrations.admin.assignTo")}
          </a>
        </p>
      )}
    </div>
  );
}
