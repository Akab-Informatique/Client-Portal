import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Loader2 } from "lucide-react";
import type { ResponseAction } from "@shared/itdr";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ACTION_ICONS, DANGEROUS_ACTIONS, useItdrRights, useUserAction, type ActionResult } from "./shared";

/** Confirmation naming the account and what happens. A protected account (break-glass…) asks an extra tick to force it. */
export function ConfirmActionDialog({ open, onOpenChange, action, who, onConfirm, busy }: { open: boolean; onOpenChange: (o: boolean) => void; action: ResponseAction; who: string; onConfirm: (extra: { force?: boolean }) => Promise<ActionResult>; busy?: boolean }) {
  const { t } = useTranslation();
  const [needForce, setNeedForce] = useState(false);
  const [force, setForce] = useState(false);
  const go = async () => {
    const r = await onConfirm(needForce && force ? { force: true } : {});
    if (r.ok) {
      onOpenChange(false);
      setNeedForce(false);
      setForce(false);
    } else if (r.code === "protected_account") setNeedForce(true);
  };
  const Icon = ACTION_ICONS[action];
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon className="size-4" />
            {t(`itdr.actions.${action}.label`)}
          </DialogTitle>
          <DialogDescription>{t(`itdr.actions.${action}.confirm`, { who })}</DialogDescription>
        </DialogHeader>
        <p className="rounded-lg border bg-background/40 px-3 py-2 text-sm">
          <span className="text-xs uppercase tracking-wide text-muted-foreground">{t("itdr.actionUi.account")}</span>
          <span className="block break-all font-medium">{who}</span>
        </p>
        {needForce && (
          <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            <Checkbox checked={force} onCheckedChange={(v) => setForce(v === true)} className="mt-0.5" />
            <span>
              <span className="block text-amber-300">{t("itdr.actionUi.forceNeeded")}</span>
              <span className="text-muted-foreground">{t("itdr.actionUi.force")}</span>
            </span>
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("itdr.actionUi.cancel")}
          </Button>
          <Button variant={DANGEROUS_ACTIONS.includes(action) ? "destructive" : "default"} disabled={busy || (needForce && !force)} onClick={() => void go()}>
            {busy && <Loader2 className="mr-1 size-4 animate-spin" />}
            {t("itdr.actionUi.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The temporary password, shown once */
export function TempPasswordDialog({ value, onClose }: { value: { password: string; who: string } | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open={value !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("itdr.actionUi.tempTitle")}</DialogTitle>
          <DialogDescription>{t("itdr.actionUi.tempText")}</DialogDescription>
        </DialogHeader>
        <p className="break-all text-xs text-muted-foreground">{value?.who}</p>
        <div className="flex items-center gap-2 rounded-lg border bg-background/60 p-3">
          <code className="min-w-0 flex-1 break-all font-mono text-base">{value?.password}</code>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void navigator.clipboard?.writeText(value?.password ?? "");
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check className="mr-1 size-4" /> : <Copy className="mr-1 size-4" />}
            {copied ? t("itdr.actionUi.copied") : t("itdr.actionUi.copy")}
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>{t("itdr.actionUi.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A response-action button: hidden without `itdr.respond`, opens the confirm dialog, runs the action,
 * shows the one-time temporary password for a reset. `who` is what the dialog names (name / UPN).
 */
export function ActionButton({ tenant, userId, action, who, extra, size = "sm", variant, className, disabled, showLabel = true }: { tenant: string; userId: string; action: ResponseAction; who: string; extra?: { ruleId?: string }; size?: "xs" | "sm" | "default"; variant?: "default" | "outline" | "destructive" | "secondary" | "ghost"; className?: string; disabled?: boolean; showLabel?: boolean }) {
  const { t } = useTranslation();
  const { respond } = useItdrRights();
  const [open, setOpen] = useState(false);
  const act = useUserAction(tenant);
  if (!respond) return null;
  const Icon = ACTION_ICONS[action];
  return (
    <>
      <Button size={size} variant={variant ?? (DANGEROUS_ACTIONS.includes(action) ? "outline" : "outline")} className={className} disabled={disabled} title={t(`itdr.actions.${action}.help`)} onClick={() => setOpen(true)}>
        <Icon className="mr-1 size-4" />
        {showLabel && t(`itdr.actions.${action}.label`)}
      </Button>
      <ConfirmActionDialog open={open} onOpenChange={setOpen} action={action} who={who} busy={act.pending} onConfirm={(e) => act.run(userId, action, who, { ...extra, ...e })} />
      <TempPasswordDialog value={act.temp} onClose={act.clearTemp} />
    </>
  );
}
