import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, PlugZap, RefreshCw, Unplug } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { MondaySyncPanel } from "@/components/MondaySyncPanel";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { PageHeader, Pane } from "./ui";

export type IntegrationView = {
  type: string;
  name: string;
  description: { fr: string; en: string };
  assigned: boolean;
  enabled: boolean;
  connected: boolean;
  fields: { key: string; label: { fr: string; en: string }; secret: boolean; required: boolean; placeholder: string | null; value: string | null; hasValue: boolean }[];
  lastTest: { ok: boolean; at: string; verified: boolean; detail?: string } | null;
  hasData: boolean;
  /** the parent company shares it with its children (the switch is on the parent's card) */
  shareWithChildren?: boolean;
  /** the company uses its parent's: the parent's name (read only) */
  inheritedFrom?: string | null;
  hasChildren?: boolean;
};
const KEY = ["client-integrations"];

/** Client portal › Intégrations: the integrations AKAB made available to the company, each set up with the company's own credentials. */
export function ClientIntegrationsPage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const can = useCan();
  const { data = [], isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<IntegrationView[]>("/client-integrations") });
  return (
    <div className="space-y-5">
      {embedded ? <p className="text-sm text-muted-foreground">{t("clientIntegrations.subtitle")}</p> : <PageHeader icon={PlugZap} title={t("clientIntegrations.title")} subtitle={t("clientIntegrations.subtitle")} />}
      {!can("clientIntegrations.manage") && <p className="text-xs text-muted-foreground">{t("clientIntegrations.readOnly")}</p>}
      {isLoading ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : data.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.map((v) => (
            <IntegrationCard key={v.type} view={v} />
          ))}
        </div>
      ) : (
        <Pane className="p-8 text-center text-sm text-muted-foreground">{t("clientIntegrations.none")}</Pane>
      )}
    </div>
  );
}

/** One integration's card. In the client portal it works on the company's own routes; AKAB's admin passes `base` (and the list's `queryKey`) to set it up on a client's behalf. */
export function IntegrationCard({ view, base, queryKey = KEY, showData = true }: { view: IntegrationView; base?: string; queryKey?: readonly unknown[]; showData?: boolean }) {
  const path = base ?? `/client-integrations/${view.type}`;
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const can = useCan();
  // a company using its parent's setup cannot change it from here
  // AKAB sets it up on a client's behalf through the admin routes (base), which check their own right; a client needs the right in its portal
  const manage = (Boolean(base) || can("clientIntegrations.manage")) && !view.inheritedFrom;
  const lang = i18n.language === "en" ? "en" : "fr";
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(view.fields.filter((f) => !f.secret).map((f) => [f.key, f.value ?? ""])));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const done = (next: IntegrationView) => qc.setQueryData<IntegrationView[]>(queryKey, (list) => (list ?? []).map((x) => (x.type === next.type ? next : x)));
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.code : t("common.error"));

  const save = useMutation({
    mutationFn: (p: { values?: Record<string, string>; enabled?: boolean }) => api.put<IntegrationView>(path, p),
    onSuccess: (next, p) => {
      done(next);
      if (p.values) {
        // the secrets typed are not kept in the page once saved
        setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !next.fields.find((f) => f.key === k)?.secret)));
        toast.success(t("clientIntegrations.saveOk"));
      }
      void qc.invalidateQueries({ queryKey: ["client-integrations", view.type, "data"] });
    },
    onError: fail,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; verified: boolean; detail?: string; view: IntegrationView }>(`${path}/test`, {}),
    onSuccess: (r) => {
      done(r.view);
      const reason = r.detail ? (t(`clientIntegrations.reasons.${r.detail}`, { defaultValue: r.detail }) as string) : "";
      setMessage(r.ok ? { ok: true, text: r.verified ? t("clientIntegrations.testOk") : t("clientIntegrations.testSaved") } : { ok: false, text: t("clientIntegrations.testFailed", { reason }) });
    },
    onError: fail,
  });
  const share = useMutation({
    mutationFn: (v: boolean) => api.put<IntegrationView>(base ? base.replace(/\/setup$/, "/share") : `${path}/share`, { share: v }),
    onSuccess: (next) => done(next),
    onError: fail,
  });
  const disconnect = useMutation({
    mutationFn: () => api.del<IntegrationView>(path),
    onSuccess: (next) => {
      done(next);
      setValues(Object.fromEntries(next.fields.filter((f) => !f.secret).map((f) => [f.key, ""])));
      setMessage(null);
    },
    onError: fail,
  });

  const name = t(`clientIntegrations.types.${view.type}.name`, { defaultValue: view.name }) as string;
  const description = t(`clientIntegrations.types.${view.type}.description`, { defaultValue: view.description[lang] }) as string;
  const state = view.connected && view.enabled ? "connected" : view.connected ? "off" : "notSet";
  const help = t(`clientIntegrations.help.${view.type}`, { defaultValue: "" }) as string;
  const dirty = view.fields.some((f) => (f.secret ? Boolean(values[f.key]) : (values[f.key] ?? "") !== (f.value ?? "")));
  return (
    <Pane className="space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <PlugZap className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{name}</h3>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : "text-muted-foreground")}>
          <span className="size-1.5 rounded-full bg-current" /> {t(`clientIntegrations.status.${state}`)}
        </Badge>
      </div>
      {view.inheritedFrom && <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">{t("clientIntegrations.inherited", { parent: view.inheritedFrom })}</p>}
      {!view.inheritedFrom && help && <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">{help}</p>}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!manage || !dirty) return;
          const typed = Object.fromEntries(view.fields.filter((f) => (f.secret ? Boolean(values[f.key]) : (values[f.key] ?? "") !== (f.value ?? ""))).map((f) => [f.key, values[f.key] ?? ""]));
          save.mutate({ values: typed });
        }}
      >
        {view.fields.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`${view.type}-${f.key}`} className="flex items-center gap-2">
              {f.label[lang]}
              {f.hasValue && f.secret && <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">{t("clientIntegrations.saved")}</span>}
            </Label>
            <Input
              id={`${view.type}-${f.key}`}
              type={f.secret ? "password" : "text"}
              autoComplete="off"
              disabled={!manage}
              value={values[f.key] ?? ""}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              placeholder={f.secret && f.hasValue ? "••••••••••••" : (f.placeholder ?? "")}
              className="font-mono text-xs"
            />
            {f.secret && f.hasValue && <p className="text-[11px] text-muted-foreground">{t("clientIntegrations.keep")}</p>}
          </div>
        ))}
        {manage && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="submit" size="sm" disabled={save.isPending || !dirty} className="bg-grad-gold font-semibold text-[#1a1204] hover:brightness-105">
              {save.isPending && <Loader2 className="size-4 animate-spin" />} {t("clientIntegrations.save")}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!view.connected || test.isPending} onClick={() => test.mutate()}>
              {test.isPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t("clientIntegrations.test")}
            </Button>
            {view.connected && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => void confirm({ title: t("clientIntegrations.disconnectTitle", { name }), description: t("clientIntegrations.disconnectText"), confirmLabel: t("clientIntegrations.disconnect") }).then((ok) => ok && disconnect.mutate())}
              >
                <Unplug className="size-4" /> {t("clientIntegrations.disconnect")}
              </Button>
            )}
            <label className="ml-auto flex items-center gap-2 text-sm">
              {t("clientIntegrations.enabled")}
              <Switch checked={view.enabled} disabled={!view.connected || save.isPending} onCheckedChange={(v) => save.mutate({ enabled: v })} />
            </label>
          </div>
        )}
        {message && <p className={cn("text-xs", message.ok ? "text-emerald-400" : "text-destructive")}>{message.text}</p>}
      </form>
      {manage && view.hasChildren && view.assigned && (
        <label className="flex items-start gap-3 rounded-lg border p-3 text-sm">
          <Switch checked={Boolean(view.shareWithChildren)} disabled={!view.connected || share.isPending} onCheckedChange={(v) => share.mutate(v)} className="mt-0.5" />
          <span>
            <span className="block font-medium">{t("clientIntegrations.share")}</span>
            <span className="block text-xs text-muted-foreground">{t("clientIntegrations.shareHint")}</span>
          </span>
        </label>
      )}
      {showData && view.hasData && view.enabled && view.connected && <Data type={view.type} />}
      {view.type === "monday" && manage && !base && view.enabled && view.connected && <MondaySyncPanel base="/client-integrations/monday/sync" />}
    </Pane>
  );
}

/** What the integration shows in the portal (read only) */
function Data({ type }: { type: string }) {
  const { t } = useTranslation();
  const [find, setFind] = useState("");
  const { data, isLoading, isError } = useQuery({ queryKey: ["client-integrations", type, "data"], queryFn: () => api.get<{ boards?: { id: string; name: string; kind: string }[]; kind?: string; items?: { id: string; name: string; detail?: string }[] }>(`/client-integrations/${type}/data`), retry: false });
  if (isLoading) return <Skeleton className="h-16 rounded-xl" />;
  if (isError || !data) return <p className="text-xs text-muted-foreground">{t("clientIntegrations.dataError")}</p>;
  if (data.items) {
    return (
      <div className="border-t pt-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(`clientIntegrations.items.${data.kind ?? "domains"}`)}</p>
        {data.items.length ? (
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {data.items.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2 truncate rounded-lg border bg-background/40 px-3 py-1.5 text-sm">
                <span className="truncate">{b.name}</span>
                {b.detail && <span className="shrink-0 text-xs text-muted-foreground">{b.detail}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{t("clientIntegrations.noItems")}</p>
        )}
      </div>
    );
  }
  return (
    <div className="border-t pt-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientIntegrations.boards")}</p>
      {data.boards?.length ? (
        <>
          {data.boards.length > 8 && <Input className="mb-2 h-8" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("clientIntegrations.findBoard")} />}
          {/* the whole name, wrapped: one board per line */}
          <ul className="grid gap-1.5">
            {data.boards.filter((b) => b.name.toLowerCase().includes(find.trim().toLowerCase())).map((b) => (
              <li key={b.id} title={b.name} className="flex items-start gap-2 break-words rounded-lg border bg-background/40 px-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]">{b.name}</span>
                <span className="shrink-0 pt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{b.kind}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t("clientIntegrations.noBoards")}</p>
      )}
    </div>
  );
}
