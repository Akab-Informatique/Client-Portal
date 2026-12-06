import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, KeyRound, Link2, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/ConfirmDialog";
import { api, ApiError } from "@/lib/api";
import { dateTime, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type Tenant = { teamId: string; tenantId: string; label: string; clientId: string | null; clientAccess: boolean; inky: boolean; lastTest: { ok: boolean; at: string; error?: string; detail?: string } | null };
type View = { protectedAddresses: string[]; enabled: boolean; ready: boolean; clientId: string; hasKey: boolean; certPem: string; thumbprint: string; expiresAt: string | null; tenants: Tenant[] };
type Teams = { own: string | null; teams: { id: string; kind: "org" | "team"; label: string; disabled: boolean }[] };
const KEY = ["admin", "inky-ms"];

/** Admin › Intégrations › INKY › Quarantaine Microsoft 365: the app, its certificate (made here) and the tenant of each client */
export function InkyQuarantineSetup({ inkyReady }: { inkyReady: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/inky-ms") });
  const teams = useQuery({ queryKey: ["admin", "inky", "teams"], queryFn: () => api.get<Teams>("/admin/inky/teams"), enabled: inkyReady, retry: false });
  const [clientId, setClientId] = useState<string | null>(null);
  const [team, setTeam] = useState("");
  const [tenant, setTenant] = useState("");
  const [mode, setMode] = useState<"inky" | "client">("inky");
  const [prot, setProt] = useState<string | null>(null);
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`inkyms.errors.${e.code}`, { defaultValue: e.fields?.[0]?.message ? t(`inkyms.errors.${e.fields[0].message}`, { defaultValue: t("common.error") }) : t("common.error") }) : t("common.error"));
  const done = (next: View) => {
    qc.setQueryData(KEY, next);
    void qc.invalidateQueries({ queryKey: ["inky", "ms"] });
  };
  const save = useMutation({ mutationFn: (p: { enabled: boolean; clientId: string }) => api.put<View>("/admin/inky-ms", p), onSuccess: (n) => (done(n), toast.success(t("common.saved"))), onError: err });
  const make = useMutation({ mutationFn: () => api.post<View>("/admin/inky-ms/certificate", {}), onSuccess: (n) => (done(n), toast.success(t("common.saved"))), onError: err });
  const link = useMutation({
    mutationFn: (p: { team: string; tenant: string }) => api.put<View>(`/admin/inky-ms/tenants/${encodeURIComponent(p.team)}`, { tenant: p.tenant }),
    onSuccess: (n) => (done(n), setTenant(""), setTeam(""), toast.success(t("common.saved"))),
    onError: err,
  });
  const clients = useQuery({ queryKey: ["admin", "inky-ms", "clients"], queryFn: () => api.get<{ id: string; name: string }[]>("/admin/inky-ms/clients"), staleTime: 5 * 60_000 });
  const setClient = useMutation({ mutationFn: (p: { team: string; clientId: string | null; clientAccess: boolean }) => api.put<View>(`/admin/inky-ms/tenants/${encodeURIComponent(p.team)}/client`, { clientId: p.clientId, clientAccess: p.clientAccess }), onSuccess: done, onError: err });
  const protect = useMutation({ mutationFn: (addresses: string[]) => api.put<View>("/admin/inky-ms/protected", { addresses }), onSuccess: (n) => (done(n), setProt(null), toast.success(t("common.saved"))), onError: err });
  const unlink = useMutation({ mutationFn: (id: string) => api.del<View>(`/admin/inky-ms/tenants/${encodeURIComponent(id)}`), onSuccess: done, onError: err });
  const test = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; error?: string }>(`/admin/inky-ms/tenants/${encodeURIComponent(id)}/test`, {}),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("inkyms.admin.testOk"));
      else toast.error(t(`inkyms.errors.${r.error}`, { defaultValue: t("common.error") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-64 rounded-2xl" />;
  const id = clientId ?? s.clientId;
  const consentUrl = (tn: string) => `https://login.microsoftonline.com/${encodeURIComponent(tn)}/adminconsent?client_id=${encodeURIComponent(s.clientId)}&redirect_uri=${encodeURIComponent(window.location.origin)}`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([s.certPem], { type: "application/x-x509-ca-cert" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "akab-quarantine.cer";
    a.click();
    URL.revokeObjectURL(url);
  };
  const choices = mode === "inky" ? (teams.data?.teams ?? []).filter((x) => x.kind === "team" && !x.disabled && !s.tenants.some((l) => l.teamId === x.id)).map((x) => ({ id: x.id, label: x.label })) : (clients.data ?? []).filter((x) => !s.tenants.some((l) => l.clientId === x.id)).map((x) => ({ id: `client:${x.id}`, label: x.name }));
  const labelOf = (teamId: string, fallback: string) => teams.data?.teams.find((x) => x.id === teamId)?.label ?? fallback;
  return (
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <ShieldCheck className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{t("inkyms.admin.title")}</h3>
          <p className="text-xs text-muted-foreground">{t("inkyms.admin.subtitle")}</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium">
          {t("inkyms.admin.enable")}
          <Switch checked={s.enabled} disabled={save.isPending || !s.hasKey || !id} onCheckedChange={(v) => save.mutate({ enabled: v, clientId: id })} />
        </label>
      </div>
      <div className="space-y-6 px-6 py-6">
        <ol className="list-decimal space-y-1.5 pl-5 text-xs text-muted-foreground">
          {(t("inkyms.admin.steps", { returnObjects: true }) as string[]).map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ol>
        <p className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-xs">
          {t("inkyms.admin.redirect")} <code className="select-all font-mono font-semibold">{window.location.origin}</code>
        </p>
        <div className="space-y-2">
          <Label>{t("inkyms.admin.cert")}</Label>
          {s.hasKey ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-xs">
              <KeyRound className="size-4 text-primary" />
              <span className="font-mono">
                {t("inkyms.admin.thumb")} {s.thumbprint}
              </span>
              {s.expiresAt && <span className="text-muted-foreground">{t("inkyms.admin.expires", { date: dateTime(s.expiresAt) })}</span>}
              <span className="flex-1" />
              <Button type="button" size="sm" variant="outline" onClick={download}>
                <Download className="mr-1 size-4" />
                {t("inkyms.admin.download")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={make.isPending}
                onClick={async () => {
                  if (await confirm({ title: t("inkyms.admin.remakeAsk"), description: t("inkyms.admin.remakeHelp"), confirmLabel: t("inkyms.admin.remake") })) make.mutate();
                }}
              >
                {t("inkyms.admin.remake")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 text-xs text-muted-foreground">{t("inkyms.admin.noCert")}</p>
              <Button type="button" onClick={() => make.mutate()} disabled={make.isPending}>
                {make.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
                {t("inkyms.admin.make")}
              </Button>
            </div>
          )}
        </div>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ enabled: s.enabled, clientId: id.trim() });
          }}
        >
          <div className="min-w-72 flex-1 space-y-2">
            <Label htmlFor="exo-client">{t("inkyms.admin.clientId")}</Label>
            <Input id="exo-client" value={id} onChange={(e) => setClientId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" className="font-mono text-xs" autoComplete="off" />
          </div>
          <Button type="submit" disabled={!id.trim() || id.trim() === s.clientId || save.isPending}>
            {t("inkyms.admin.save")}
          </Button>
        </form>
        <div className="space-y-2">
          <Label htmlFor="exo-protected">{t("inkyms.admin.protected")}</Label>
          <p className="text-xs text-muted-foreground">{t("inkyms.admin.protectedHelp")}</p>
          <textarea
            id="exo-protected"
            rows={3}
            value={prot ?? s.protectedAddresses.join("\n")}
            onChange={(e) => setProt(e.target.value)}
            placeholder="prenom@akab.ca"
            className="w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
          />
          <Button
            type="button"
            size="sm"
            disabled={prot === null || protect.isPending}
            onClick={() => protect.mutate((prot ?? "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))}
          >
            {t("inkyms.admin.save")}
          </Button>
        </div>
        <div className="space-y-3">
          <div>
            <Label>{t("inkyms.admin.tenants")}</Label>
            <p className="text-xs text-muted-foreground">{t("inkyms.admin.tenantHelp")}</p>
          </div>
          {s.tenants.length > 0 && (
            <ul className="divide-y rounded-xl border">
              {s.tenants.map((l) => (
                <li key={l.teamId} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate font-medium">
                      {labelOf(l.teamId, l.label)}
                      {!l.inky && <Badge variant="outline">{t("inkyms.admin.noInkyBadge")}</Badge>}
                    </p>
                    <p className="truncate font-mono text-xs text-muted-foreground">{l.tenantId}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      {l.inky && (
                        <Select value={l.clientId ?? "none"} onValueChange={(v) => setClient.mutate({ team: l.teamId, clientId: v === "none" ? null : v, clientAccess: l.clientAccess })}>
                          <SelectTrigger className="h-8 w-56 text-xs">
                            <SelectValue placeholder={t("inkyms.admin.clientOf")} />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">{t("inkyms.admin.noClient")}</SelectItem>
                            {(clients.data ?? []).map((x) => (
                              <SelectItem key={x.id} value={x.id}>
                                {x.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <label className="flex items-center gap-2 text-xs text-muted-foreground" title={t("inkyms.admin.clientAccessHelp")}>
                        <Switch checked={l.clientAccess} disabled={!l.clientId || setClient.isPending} onCheckedChange={(v) => setClient.mutate({ team: l.teamId, clientId: l.clientId, clientAccess: v })} />
                        {t("inkyms.admin.clientAccess")}
                      </label>
                    </div>
                  </div>
                  <span className={cn("text-xs", l.lastTest ? (l.lastTest.ok ? "text-emerald-400" : "text-red-400") : "text-muted-foreground")}>
                    {l.lastTest ? (l.lastTest.ok ? t("inkyms.admin.testOk") : t(`inkyms.errors.${l.lastTest.error}`, { defaultValue: t("common.error") })) : t("inkyms.admin.never")}
                    {l.lastTest ? ` · ${relativeTime(l.lastTest.at)}` : ""}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!s.clientId}
                    onClick={() => {
                      void navigator.clipboard?.writeText(consentUrl(l.tenantId));
                      toast.success(t("inkyms.admin.consentCopied"));
                    }}
                  >
                    <Link2 className="mr-1 size-4" />
                    {t("inkyms.admin.consent")}
                  </Button>
                  <Button type="button" size="sm" disabled={!s.hasKey || !s.clientId || test.isPending} onClick={() => test.mutate(l.teamId)}>
                    {test.isPending && test.variables === l.teamId && <Loader2 className="mr-1 size-4 animate-spin" />}
                    {t("inkyms.admin.test")}
                  </Button>
                  <Button type="button" size="icon" variant="ghost" aria-label={t("inkyms.admin.remove")} onClick={() => unlink.mutate(l.teamId)}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="inline-flex rounded-lg border bg-card/60 p-0.5">
            {(["inky", "client"] as const).map((k) => (
              <button key={k} type="button" onClick={() => (setMode(k), setTeam(""))} className={cn("rounded-md px-3 py-1.5 text-sm transition-colors", mode === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                {t(k === "inky" ? "inkyms.admin.modeInky" : "inkyms.admin.modeClient")}
              </button>
            ))}
          </div>
          {mode === "inky" && !inkyReady ? (
            <p className="text-xs text-muted-foreground">{t("inkyms.admin.needInky")}</p>
          ) : (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (team && tenant.trim()) link.mutate({ team, tenant: tenant.trim() });
              }}
            >
              <div className="w-64 space-y-2">
                <Label>{t(mode === "inky" ? "inkyms.admin.team" : "inkyms.admin.pickClient")}</Label>
                <Select value={team} onValueChange={setTeam}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((x) => (
                      <SelectItem key={x.id} value={x.id}>
                        {x.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-64 flex-1 space-y-2">
                <Label>{t("inkyms.admin.tenant")}</Label>
                <Input value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder="akab.onmicrosoft.com" className="font-mono text-xs" autoComplete="off" />
              </div>
              <Button type="submit" disabled={!team || !tenant.trim() || link.isPending}>
                {t("inkyms.admin.add")}
              </Button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
