import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ApiError } from "@/lib/api";

export type GUser = { id: string; email: string; name: string; suspended: boolean; admin: boolean; lastLogin: string | null; orgUnit: string };
export type GUserDetail = GUser & {
  givenName: string;
  familyName: string;
  aliases: string[];
  recoveryEmail: string;
  recoveryPhone: string;
  twoStep: boolean;
  twoStepEnforced: boolean;
  mustChangePassword: boolean;
  archived: boolean;
  title: string;
  department: string;
  workPhone: string;
  created: string | null;
};
export type GGroup = { id: string; email: string; name: string; description: string; members: number };

export function errorText(t: (k: string, o?: Record<string, unknown>) => string, e: unknown): string {
  if (e instanceof ApiError) return t(`clientGoogle.errors.${e.code.replace(/^google_/, "")}`, { defaultValue: t("clientGoogle.errors.generic", { code: e.code }) });
  return t("common.error");
}

/** Something secret shown once (a temporary password, backup codes) to the person who asked for it */
export function SecretDialog({ title, hint, values, onClose }: { title: string; hint: string; values: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{hint}</DialogDescription>
        <div className="flex items-start gap-2 rounded-xl border bg-background/50 p-3">
          <div className="flex-1 space-y-1">
            {values.map((v) => (
              <code key={v} className="block select-all break-all font-mono text-sm">
                {v}
              </code>
            ))}
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard?.writeText(values.join("\n"));
              setCopied(true);
            }}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("clientGoogle.password.once")}</p>
        <div className="flex justify-end">
          <Button onClick={onClose}>{t("clientGoogle.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A temporary password is shown once, to the person who made or reset the account */
export function PasswordDialog({ email, password, onClose }: { email: string; password: string; onClose: () => void }) {
  const { t } = useTranslation();
  return <SecretDialog title={t("clientGoogle.password.title")} hint={t("clientGoogle.password.hint", { email })} values={[password]} onClose={onClose} />;
}
