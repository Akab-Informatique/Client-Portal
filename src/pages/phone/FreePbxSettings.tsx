import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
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
type Person = { id: string; name: string; email: string; extension: string | null };
const KEY = ["phone", "admin"];

/** VoIP page › FreePBX: the connection (WSS address, SIP domain, STUN / TURN) and each technician's extension */
export function FreePbxSettings() {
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
      <Extensions />
    </div>
  );
}

function Extensions() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data = [], isLoading } = useQuery({ queryKey: [...KEY, "extensions"], queryFn: () => api.get<Person[]>("/admin/phone/extensions") });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: [...KEY, "extensions"] });
    void qc.invalidateQueries({ queryKey: ["phone", "config"] });
  };
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`phone.admin.errors.${e.code}`, { defaultValue: t("phone.admin.errors.generic") }) : t("common.error"));
  const save = useMutation({
    mutationFn: (p: { id: string; extension: string; secret?: string }) => api.put(`/admin/phone/extensions/${p.id}`, { extension: p.extension, ...(p.secret ? { secret: p.secret } : {}) }),
    onSuccess: () => {
      toast.success(t("phone.admin.saved"));
      refresh();
    },
    onError: err,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.del(`/admin/phone/extensions/${id}`), onSuccess: refresh, onError: err });
  return (
    <section className="overflow-hidden rounded-2xl border bg-card/80">
      <div className="border-b px-6 py-5">
        <h3 className="font-display text-lg font-semibold">{t("phone.admin.extensions")}</h3>
        <p className="text-xs text-muted-foreground">{t("phone.admin.extensionsHelp")}</p>
      </div>
      <div className="divide-y">
        {isLoading ? <Skeleton className="m-6 h-24" /> : data.map((p) => (
          <Row key={p.id} p={p} saving={save.isPending} onSave={(extension, secret) => save.mutate({ id: p.id, extension, secret })} onRemove={async () => { if (await confirm({ title: t("phone.admin.remove"), description: t("phone.admin.removeConfirm", { name: p.name }), destructive: true })) remove.mutate(p.id); }} />
        ))}
      </div>
    </section>
  );
}

function Row({ p, saving, onSave, onRemove }: { p: Person; saving: boolean; onSave: (extension: string, secret?: string) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const [ext, setExt] = useState(p.extension ?? "");
  const [secret, setSecret] = useState("");
  useEffect(() => {
    setExt(p.extension ?? "");
    setSecret("");
  }, [p.extension]);
  const changed = ext.trim() !== (p.extension ?? "") || secret !== "";
  return (
    <div className="flex flex-wrap items-center gap-3 px-6 py-3">
      <div className="min-w-0 flex-1 basis-48">
        <p className="truncate text-sm font-medium">{p.name}</p>
        <p className="truncate text-xs text-muted-foreground">{p.email}</p>
      </div>
      <Input value={ext} onChange={(e) => setExt(e.target.value)} placeholder={t("phone.admin.extension")} aria-label={t("phone.admin.extension")} className="w-28 font-mono text-xs" />
      <Input type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={p.extension ? t("phone.admin.secretSaved") : t("phone.admin.secret")} aria-label={t("phone.admin.secret")} className="w-44 font-mono text-xs" />
      <Button type="button" size="sm" disabled={!changed || !ext.trim() || (!p.extension && !secret) || saving} onClick={() => onSave(ext.trim(), secret || undefined)}>
        {t("phone.admin.save")}
      </Button>
      {p.extension && (
        <Button type="button" size="icon" variant="ghost" className="text-muted-foreground hover:text-red-400" aria-label={t("phone.admin.remove")} title={t("phone.admin.remove")} onClick={onRemove}>
          <Trash2 className="size-4" />
        </Button>
      )}
    </div>
  );
}
