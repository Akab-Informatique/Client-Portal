import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, Link2, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ConfirmDialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CAPABILITIES, MAIL_PERMISSIONS, OWN_TENANT, REQUIRED_APP_PERMISSIONS, type Capability, type TenantView } from "../../../shared/itdr";

const errText = (e: unknown, t: TFunction) => t("itdrId.tenants.error", { error: e instanceof ApiError ? e.code : "error" });

function permsOf(c: Capability) {
  return REQUIRED_APP_PERMISSIONS.filter((p) => p.capability === c);
}

function CapChips({ tenant }: { tenant: TenantView }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-1">
      {CAPABILITIES.map((c) => {
        const s = tenant.capabilities[c];
        if (!s) return null;
        const missing = (permsOf(c).length ? permsOf(c).map((p) => p.permission) : MAIL_PERMISSIONS.filter((p) => p.capability === c).map((p) => p.permission)).join(", ");
        return (
          <span
            key={c}
            title={s.ok ? undefined : `${t("itdrId.unavailable")} — ${t("itdrId.tenants.capMissing", { perms: missing })}${s.error ? ` (${s.error})` : ""}`}
            className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]", s.ok ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" : "border-red-500/30 bg-red-500/10 text-red-300")}
          >
            {s.ok ? <Check className="size-3" /> : <X className="size-3" />}
            {t(`itdrId.tenants.cap.${c}`)}
          </span>
        );
      })}
    </div>
  );
}

function LinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", clientId: "", tenantId: "", appId: "", secret: "" });
  const clients = useQuery({ queryKey: ["crm", "clients"], queryFn: () => api.get<{ id: string; name: string; active?: boolean }[]>("/crm/clients"), enabled: open, staleTime: 60_000 });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const valid = f.name.trim() && f.tenantId.trim() && f.appId.trim() && f.secret;
  const add = useMutation({
    mutationFn: () => api.post<TenantView>("/itdr/tenants", { name: f.name.trim(), clientId: f.clientId || null, tenantId: f.tenantId.trim(), appId: f.appId.trim(), secret: f.secret }),
    onSuccess: () => {
      toast.success(t("itdrId.tenants.saved"));
      setF({ name: "", clientId: "", tenantId: "", appId: "", secret: "" });
      void qc.invalidateQueries({ queryKey: ["itdr"] });
      onClose();
    },
    onError: (e) => toast.error(errText(e, t)),
  });
  const caps = CAPABILITIES.filter((c) => permsOf(c).length > 0);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !add.isPending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Link2 className="size-4" />{t("itdrId.tenants.dialog.title")}</DialogTitle>
          <DialogDescription>{t("itdrId.tenants.dialog.intro")}</DialogDescription>
        </DialogHeader>

        <details className="group rounded-xl border bg-background/40">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm font-medium">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
            {t("itdrId.tenants.dialog.guideTitle")}
          </summary>
          <div className="space-y-3 border-t px-4 py-3 text-sm">
            <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
              {[1, 2, 3, 4, 5].map((n) => (
                <li key={n}>{t(`itdrId.tenants.dialog.step${n}`)}</li>
              ))}
            </ol>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("itdrId.tenants.dialog.permsTitle")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {caps.map((c) => (
                <div key={c} className="rounded-lg border bg-background/60 p-2.5">
                  <p className="text-xs font-medium">{t(`itdrId.tenants.cap.${c}`)}</p>
                  <ul className="mt-1 space-y-0.5">
                    {permsOf(c).map((p) => (
                      <li key={p.permission} className="flex flex-wrap items-center gap-1.5">
                        <code className="break-all font-mono text-[11px]">{p.permission}</code>
                        {p.needs && <Badge variant="outline" className="text-[10px]">{p.needs}</Badge>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <div className="rounded-lg border bg-background/60 p-2.5 sm:col-span-2">
                <p className="text-xs font-medium">{t("itdrSet.guide.mailTitle")}</p>
                <ul className="mt-1 space-y-0.5">
                  {MAIL_PERMISSIONS.map((p) => (
                    <li key={p.permission} className="flex flex-wrap items-center gap-1.5">
                      <code className="break-all font-mono text-[11px]">{p.permission}</code>
                      <span className="text-[11px] text-muted-foreground">{t(`itdrId.tenants.cap.${p.capability}`)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 rounded border border-red-500/30 bg-red-500/5 p-1.5 text-[11px] text-red-200">{t("itdrSet.guide.mailPurgeWarn")}</p>
              </div>
            </div>
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-xs text-amber-200">{t("itdrId.tenants.dialog.licences")}</p>
          </div>
        </details>

        <form
          className="grid gap-3 sm:grid-cols-2"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return toast.error(t("itdrId.tenants.dialog.invalid"));
            add.mutate();
          }}
        >
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="itdr-name">{t("itdrId.tenants.dialog.name")}</Label>
            <Input id="itdr-name" value={f.name} onChange={set("name")} maxLength={80} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="itdr-client">{t("itdrId.tenants.dialog.client")}</Label>
            <select id="itdr-client" value={f.clientId} onChange={set("clientId")} className="h-9 w-full rounded-md border bg-transparent px-2 text-sm">
              <option value="" className="bg-background">{t("itdrId.tenants.dialog.noClient")}</option>
              {(clients.data ?? []).filter((c) => c.active !== false).map((c) => (
                <option key={c.id} value={c.id} className="bg-background">{c.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="itdr-tid">{t("itdrId.tenants.dialog.tenantId")}</Label>
            <Input id="itdr-tid" value={f.tenantId} onChange={set("tenantId")} className="font-mono text-xs" spellCheck={false} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="itdr-aid">{t("itdrId.tenants.dialog.appId")}</Label>
            <Input id="itdr-aid" value={f.appId} onChange={set("appId")} className="font-mono text-xs" spellCheck={false} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="itdr-secret">{t("itdrId.tenants.dialog.secret")}</Label>
            <Input id="itdr-secret" type="password" value={f.secret} onChange={set("secret")} autoComplete="new-password" spellCheck={false} />
            <p className="text-xs text-muted-foreground">{t("itdrId.tenants.dialog.secretHint")}</p>
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" disabled={add.isPending} onClick={onClose}>{t("itdrId.cancel")}</Button>
            <Button type="submit" disabled={add.isPending || !valid}>
              {add.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Link2 className="mr-1 size-4" />}
              {t("itdrId.tenants.dialog.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Locataires tab (right `itdr.manage`): the watched tenants, link a new one, test, switch off, remove */
export function TenantsTab({ onPick }: { onPick?: (id: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [linking, setLinking] = useState(false);
  const res = useQuery({ queryKey: ["itdr", "tenants"], queryFn: () => api.get<{ tenants: TenantView[] }>("/itdr/tenants"), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["itdr"] });

  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => api.patch(`/itdr/tenants/${v.id}`, { enabled: v.enabled }),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e, t)),
  });
  const test = useMutation({
    mutationFn: (id: string) => api.post(`/itdr/tenants/${id}/test`, {}),
    onSuccess: () => {
      toast.success(t("itdrId.tenants.tested"));
      refresh();
    },
    onError: (e) => toast.error(errText(e, t)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/itdr/tenants/${id}`),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e, t)),
  });
  const ask = async (tn: TenantView) => {
    if (await confirm({ title: t("itdrId.tenants.removeTitle", { name: tn.name }), description: t("itdrId.tenants.removeText"), confirmLabel: t("itdrId.tenants.removeConfirm"), destructive: true })) remove.mutate(tn.id);
  };

  const tenants = res.data?.tenants ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold">{t("itdrId.tenants.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("itdrId.tenants.subtitle")}</p>
        </div>
        <Button size="sm" onClick={() => setLinking(true)}>
          <Plus className="mr-1 size-4" />
          {t("itdrId.tenants.link")}
        </Button>
      </div>

      {res.isLoading && <Loader2 className="mx-auto my-10 size-5 animate-spin text-muted-foreground" />}
      {res.isError && <p className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-300">{t("itdrId.loadFailed", { code: res.error instanceof ApiError ? res.error.code : "error" })}</p>}

      <div className="space-y-3">
        {tenants.map((tn) => {
          const own = tn.id === OWN_TENANT;
          return (
            <article key={tn.id} className="rounded-xl border bg-background/40 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("size-2.5 rounded-full", !tn.enabled ? "bg-slate-500" : tn.lastError ? "bg-red-400" : tn.ready ? "bg-emerald-400" : "bg-amber-400")} />
                <h3 className="min-w-0 truncate font-medium">{tn.name}</h3>
                <Badge variant="outline">{t(own ? "itdrId.tenants.own" : "itdrId.tenants.linked")}</Badge>
                {tn.clientName && <span className="truncate text-xs text-muted-foreground">{tn.clientName}</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {!own && (
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {t("itdrId.tenants.colEnabled")}
                      <Switch checked={tn.enabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: tn.id, enabled: v })} aria-label={t("itdrId.tenants.colEnabled")} />
                    </label>
                  )}
                  <Button variant="outline" size="sm" disabled={test.isPending && test.variables === tn.id} onClick={() => test.mutate(tn.id)}>
                    {test.isPending && test.variables === tn.id && <Loader2 className="mr-1 size-4 animate-spin" />}
                    {t("itdrId.tenants.test")}
                  </Button>
                  {onPick && (
                    <Button variant="outline" size="sm" onClick={() => onPick(tn.id)}>
                      {t("itdrId.tenants.open")}
                    </Button>
                  )}
                  {!own && (
                    <Button variant="ghost" size="icon" className="size-8 text-red-300" aria-label={t("itdrId.tenants.remove")} title={t("itdrId.tenants.remove")} onClick={() => void ask(tn)}>
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </div>
              <dl className="mt-2 grid gap-x-6 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
                {tn.tenantId && (
                  <div className="flex gap-2"><dt>ID</dt><dd className="truncate font-mono">{tn.tenantId}</dd></div>
                )}
                {tn.domain && <div className="flex gap-2"><dt>{t("itdrId.tenants.domain")}</dt><dd className="truncate">{tn.domain}</dd></div>}
                <div className="flex gap-2"><dt>{t("itdrId.tenants.colLast")}</dt><dd>{tn.lastCollectAt ? relativeTime(tn.lastCollectAt) : t("itdrId.tenants.never")}</dd></div>
              </dl>
              {tn.lastError && <p className="mt-2 break-words rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-1.5 text-xs text-red-300">{tn.lastError}</p>}
              <div className="mt-3">
                <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">{t("itdrId.tenants.colCaps")}</p>
                <CapChips tenant={tn} />
              </div>
              {own && <p className="mt-3 rounded-lg border border-[color:var(--gold)]/25 bg-[color:var(--gold)]/[0.05] p-2.5 text-xs">{t("itdrId.tenants.ownHint")}</p>}
            </article>
          );
        })}
        {!res.isLoading && tenants.filter((x) => x.kind === "linked").length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{t("itdrId.tenants.empty")}</p>}
      </div>

      <LinkDialog open={linking} onClose={() => setLinking(false)} />
    </div>
  );
}
