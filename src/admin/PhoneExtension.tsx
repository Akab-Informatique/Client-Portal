import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Phone, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";

/**
 * A technician's softphone extension (user sheet › Téléphone, phone.manage): their own WebRTC extension on the FreePBX and its
 * SIP password. The password is kept encrypted, never shown again, and only given to its owner's browser.
 */
export function PhoneExtension({ userId, name }: { userId: string; name: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = ["phone", "admin", "extension", userId];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api.get<{ extension: string | null }>(`/admin/phone/extensions/${userId}`) });
  const [ext, setExt] = useState("");
  const [secret, setSecret] = useState("");
  useEffect(() => {
    setExt(data?.extension ?? "");
    setSecret("");
  }, [data?.extension]);
  const done = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["phone", "config"] });
  };
  const err = (e: unknown) => toast.error(e instanceof ApiError ? t(`phone.admin.errors.${e.code}`, { defaultValue: t("phone.admin.errors.generic") }) : t("common.error"));
  const save = useMutation({
    mutationFn: () => api.put(`/admin/phone/extensions/${userId}`, { extension: ext.trim(), ...(secret ? { secret } : {}) }),
    onSuccess: () => {
      toast.success(t("phone.admin.saved"));
      done();
    },
    onError: err,
  });
  const remove = useMutation({ mutationFn: () => api.del(`/admin/phone/extensions/${userId}`), onSuccess: done, onError: err });
  if (isLoading) return <Skeleton className="h-40 rounded-xl" />;
  const has = Boolean(data?.extension);
  const changed = ext.trim() !== (data?.extension ?? "") || secret !== "";
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Phone className="size-4" />
        </span>
        <p className="text-sm text-muted-foreground">{t("phone.admin.extensionsHelp")}</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="ph-ext">{t("phone.admin.extension")}</Label>
        <Input id="ph-ext" value={ext} onChange={(e) => setExt(e.target.value)} placeholder="1042-W" className="w-40 font-mono" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="ph-secret">{t("phone.admin.secret")}</Label>
        <Input id="ph-secret" type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={has ? t("phone.admin.secretSaved") : ""} className="max-w-xs font-mono" />
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" disabled={!changed || !ext.trim() || (!has && !secret) || save.isPending} onClick={() => save.mutate()}>
          {t("phone.admin.save")}
        </Button>
        {has && (
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground hover:text-red-400"
            onClick={async () => {
              if (await confirm({ title: t("phone.admin.remove"), description: t("phone.admin.removeConfirm", { name }), destructive: true })) remove.mutate();
            }}
          >
            <Trash2 className="mr-1 size-4" /> {t("phone.admin.remove")}
          </Button>
        )}
      </div>
    </div>
  );
}
