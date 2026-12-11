import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { MODULES } from "@shared/permissions";

type Ctx = { client: { name: string; redirectHost: string }; user: { name: string; email: string }; rights: string[]; scopeWrite: boolean };

const LABELS = new Map<string, { fr: string; en: string }>();
for (const m of MODULES) for (const p of m.permissions) LABELS.set(p.key, p.label);

/**
 * /oauth/consent: where claude.ai (or another MCP app) sends a person to allow access. The portal's normal sign-in
 * (with its second step) has already happened when this page shows. The app's name is untrusted text: only ever
 * shown as text, beside the address it will return to.
 */
export function OAuthConsentPage({ staff }: { staff: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const qs = useMemo(() => window.location.search.replace(/^\?/, ""), []);
  const params = useMemo(() => Object.fromEntries(new URLSearchParams(qs)), [qs]);
  const ctx = useQuery({ queryKey: ["oauth-context", qs], enabled: staff, retry: false, queryFn: () => api.get<Ctx>(`/oauth/context?${qs}`) });
  const [write, setWrite] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const rights = ctx.data?.rights ?? [];
  const picked = rights.filter((r) => !off.has(r));
  const send = useMutation({
    mutationFn: (approve: boolean) => api.post<{ redirect: string }>("/oauth/consent", { ...params, approve, write, rights: picked }),
    onSuccess: (r) => {
      window.location.assign(r.redirect);
    },
    onError: (e) => setError(e instanceof ApiError && e.code === "no_rights" ? t("oauth.noRights") : t("oauth.failed")),
  });
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: string[] }[] = [];
    for (const m of MODULES) {
      const items = m.permissions.map((p) => p.key).filter((k) => rights.includes(k));
      if (items.length) out.push({ key: m.key, label: m.label[lang], items });
    }
    return out;
  }, [rights, lang]);
  const toggle = (k: string) =>
    setOff((o) => {
      const n = new Set(o);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="glass w-full max-w-xl space-y-5 rounded-3xl border p-6 sm:p-8">
        <Logo className="mx-auto h-11" />
        <h1 className="text-center font-display text-2xl font-bold">{t("oauth.title")}</h1>
        {!staff ? (
          <p className="text-center text-sm text-muted-foreground">{t("oauth.staffOnly")}</p>
        ) : ctx.isLoading ? (
          <Loader2 className="mx-auto size-6 animate-spin" />
        ) : ctx.isError || !ctx.data ? (
          <p className="text-center text-sm text-red-300">{t("oauth.invalid", { code: ctx.error instanceof ApiError ? ctx.error.code : "error" })}</p>
        ) : (
          <>
            <div className="space-y-1 text-center">
              <p className="text-sm">{t("oauth.intro", { app: ctx.data.client.name, user: ctx.data.user.name })}</p>
              <p className="text-xs text-muted-foreground">{t("oauth.from", { host: ctx.data.client.redirectHost })}</p>
              <p className="text-xs text-amber-300/90">{t("oauth.untrusted")}</p>
            </div>
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">{t("oauth.mode")}</h2>
              <label className="flex items-center gap-3 rounded-xl border px-3 py-2">
                <Switch checked={write} onCheckedChange={setWrite} />
                <span className="text-sm">
                  <span className="block font-medium">{write ? t("oauth.readWrite") : t("oauth.readOnly")}</span>
                  <span className="block text-xs text-muted-foreground">{write ? t("oauth.readWriteHint") : t("oauth.readOnlyHint")}</span>
                </span>
              </label>
            </section>
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">{t("oauth.rights", { n: picked.length, total: rights.length })}</h2>
              <p className="text-xs text-muted-foreground">{t("oauth.rightsHint")}</p>
              <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border p-3">
                {groups.map((g) => (
                  <div key={g.key}>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</p>
                    {g.items.map((k) => (
                      <label key={k} className="flex items-center gap-2 py-0.5 text-sm">
                        <input type="checkbox" checked={!off.has(k)} onChange={() => toggle(k)} />
                        {LABELS.get(k)?.[lang] ?? k}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </section>
            {error && <p className="text-xs text-red-300">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={send.isPending} onClick={() => send.mutate(false)}>
                {t("oauth.deny")}
              </Button>
              <Button disabled={send.isPending || !picked.length} onClick={() => send.mutate(true)}>
                {send.isPending ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />} {t("oauth.allow")}
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
