import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type View = { enabled: boolean; ready: boolean; wssUrl: string; domain: string; stun: string[]; turnUrl: string; turnUser: string; hasTurnCredential: boolean; dialPrefix: string; lastTest: { ok: boolean; at: string; error?: string } | null };
const KEY = ["phone", "admin"];

/** The state of the integration (the same rules as its badge) */
export function usePhoneState(): string | null {
  const { data } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/phone") });
  if (!data) return null;
  if (data.ready) return data.lastTest && !data.lastTest.ok ? "error" : "connected";
  return data.wssUrl && data.domain ? "disabled" : "notConfigured";
}

export function PhoneStatus() {
  const { t } = useTranslation();
  const state = usePhoneState();
  if (!state) return null;
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "connected" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className="size-1.5 rounded-full bg-current" />
      {t(`integrations.status.${state}`)}
    </Badge>
  );
}

/** Admin › Intégrations › Téléphonie (FreePBX): the connection of the VoIP page's softphone (WSS address, SIP domain, STUN / TURN). Each person's extension is in their user sheet. */
export function PhonePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: s, isLoading } = useQuery({ queryKey: KEY, queryFn: () => api.get<View>("/admin/phone") });
  const [f, setF] = useState({ enabled: false, wssUrl: "", domain: "", stun: "", turnUrl: "", turnUser: "", turnCredential: "", dialPrefix: "" });
  useEffect(() => {
    if (s) setF({ enabled: s.enabled, wssUrl: s.wssUrl, domain: s.domain, stun: s.stun.join("\n"), turnUrl: s.turnUrl, turnUser: s.turnUser, turnCredential: "", dialPrefix: s.dialPrefix });
  }, [s]);
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`phone.admin.errors.${e.code}`, { defaultValue: t("phone.admin.errors.generic") }) : t("common.error"));
  const body = (enabled = f.enabled) => ({
    enabled,
    wssUrl: f.wssUrl.trim(),
    domain: f.domain.trim(),
    stun: f.stun.split("\n").map((x) => x.trim()).filter(Boolean),
    turnUrl: f.turnUrl.trim(),
    turnUser: f.turnUser.trim(),
    // only sent when typed: an empty box keeps the saved one
    ...(f.turnCredential ? { turnCredential: f.turnCredential } : {}),
    dialPrefix: f.dialPrefix.trim(),
  });
  const save = useMutation({
    mutationFn: (enabled?: boolean) => api.put<View>("/admin/phone", body(enabled)),
    onSuccess: (next) => {
      qc.setQueryData(KEY, next);
      // everyone's softphone picks the new settings up
      void qc.invalidateQueries({ queryKey: ["phone", "config"] });
      toast.success(t("phone.admin.saved"));
    },
    onError: err,
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; error?: string }>("/admin/phone/test"),
    onSuccess: (r) => {
      if (r.ok) toast.success(t("phone.admin.testOk"));
      else toast.error(t(`phone.admin.errors.${r.error}`, { defaultValue: t("phone.admin.errors.generic") }));
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: err,
  });
  if (isLoading || !s) return <Skeleton className="h-64 rounded-2xl" />;
  const incomplete = !f.wssUrl.trim() || !f.domain.trim();
  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl border bg-card/80">
        <div className="flex flex-wrap items-center gap-4 border-b px-6 py-5">
          <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
            <Phone className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-semibold">{t("phone.admin.title")}</h3>
            <p className="text-xs text-muted-foreground">{t("phone.admin.subtitle")}</p>
          </div>
          <label className="flex items-center gap-3 text-sm font-medium">
            {t("phone.admin.enabled")}
            <Switch checked={f.enabled} disabled={save.isPending || (incomplete && !f.enabled)} onCheckedChange={(v) => { setF((x) => ({ ...x, enabled: v })); save.mutate(v); }} />
          </label>
        </div>
        <form
          className="grid gap-4 px-6 py-6 md:grid-cols-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save.mutate(undefined);
          }}
        >
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="pbx-wss">{t("phone.admin.wssUrl")}</Label>
            <Input id="pbx-wss" value={f.wssUrl} onChange={(e) => setF({ ...f, wssUrl: e.target.value })} placeholder="wss://pbx.example.com:8089/ws" className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">{t("phone.admin.wssHelp")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pbx-domain">{t("phone.admin.domain")}</Label>
            <Input id="pbx-domain" value={f.domain} onChange={(e) => setF({ ...f, domain: e.target.value })} placeholder="pbx.example.com" className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">{t("phone.admin.domainHelp")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pbx-prefix">{t("phone.admin.dialPrefix")}</Label>
            <Input id="pbx-prefix" value={f.dialPrefix} onChange={(e) => setF({ ...f, dialPrefix: e.target.value })} maxLength={6} className="w-28 font-mono" />
            <p className="text-xs text-muted-foreground">{t("phone.admin.dialPrefixHelp")}</p>
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="pbx-stun">{t("phone.admin.stun")}</Label>
            <Textarea id="pbx-stun" rows={2} value={f.stun} onChange={(e) => setF({ ...f, stun: e.target.value })} className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">{t("phone.admin.stunHelp")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pbx-turn">{t("phone.admin.turnUrl")}</Label>
            <Input id="pbx-turn" value={f.turnUrl} onChange={(e) => setF({ ...f, turnUrl: e.target.value })} placeholder="turn:turn.example.com:3478" className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pbx-turnu">{t("phone.admin.turnUser")}</Label>
            <Input id="pbx-turnu" value={f.turnUser} onChange={(e) => setF({ ...f, turnUser: e.target.value })} autoComplete="off" className="font-mono text-xs" />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="pbx-turnc">{t("phone.admin.turnCredential")}</Label>
            <Input id="pbx-turnc" type="password" autoComplete="new-password" value={f.turnCredential} onChange={(e) => setF({ ...f, turnCredential: e.target.value })} className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">{s.hasTurnCredential ? t("phone.admin.turnSaved") : t("phone.admin.turnHelp")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 md:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-1 size-4 animate-spin" />}
              {t("phone.admin.save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={test.isPending || save.isPending || incomplete}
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
            {s.lastTest && (
              <span className={cn("text-xs", s.lastTest.ok ? "text-emerald-400" : "text-red-400")}>
                {s.lastTest.ok ? t("phone.admin.testOk") : t(`phone.admin.errors.${s.lastTest.error}`, { defaultValue: t("phone.admin.errors.generic") })} · {t("phone.admin.lastTest", { when: relativeTime(s.lastTest.at) })}
              </span>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
