import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plug, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";

type Grant = { id: string; name: string; write: boolean; rights: number; createdAt: string; lastUsedAt: string | null };

/** Profile › Applications connectées: the OAuth grants (Claude…) the person allowed; Révoquer cuts them at once. */
export function ConnectedAppsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data } = useQuery({ queryKey: ["oauth-grants"], queryFn: () => api.get<Grant[]>("/me/oauth-grants") });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/me/oauth-grants/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["oauth-grants"] });
      toast.success(t("oauth.apps.revoked"));
    },
    onError: () => toast.error(t("common.error")),
  });
  return (
    <section className="rounded-2xl border bg-background/40 p-4">
      <h3 className="mb-1 flex items-center gap-2 font-display text-sm font-semibold">
        <Plug className="size-4 text-primary" /> {t("oauth.apps.title")}
      </h3>
      <p className="mb-3 text-xs text-muted-foreground">{t("oauth.apps.text")}</p>
      {!data?.length ? (
        <p className="text-xs text-muted-foreground">{t("oauth.apps.none")}</p>
      ) : (
        <ul className="space-y-1.5">
          {data.map((g) => (
            <li key={g.id} className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{g.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {g.write ? t("oauth.apps.write") : t("oauth.apps.read")} · {t("oauth.apps.rights", { n: g.rights })} · {t("oauth.apps.since", { date: new Date(g.createdAt).toLocaleDateString() })}
                  {g.lastUsedAt ? ` · ${t("oauth.apps.last", { date: new Date(g.lastUsedAt).toLocaleDateString() })}` : ""}
                </span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground hover:text-destructive"
                aria-label={t("oauth.apps.revoke")}
                onClick={() => void confirm({ title: t("oauth.apps.revokeTitle", { name: g.name }), description: t("oauth.apps.revokeText"), confirmLabel: t("oauth.apps.revoke"), destructive: true }).then((ok) => ok && revoke.mutate(g.id))}
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
