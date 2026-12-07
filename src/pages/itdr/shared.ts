import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { Ban, CheckCircle2, KeyRound, LogOut, MailX, ShieldAlert, ShieldCheck, type LucideIcon } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/session";
import { OWN_TENANT, type ResponseAction, type Severity, type TenantView } from "@shared/itdr";

export { OWN_TENANT };

/** Severity colours: critical red, high orange, medium amber, low sky, info slate */
export const SEVERITY_STYLE: Record<Severity, { pill: string; dot: string; text: string; bar: string }> = {
  critical: { pill: "border-red-500/40 bg-red-500/10 text-red-300", dot: "bg-red-400", text: "text-red-300", bar: "bg-red-400" },
  high: { pill: "border-orange-500/40 bg-orange-500/10 text-orange-300", dot: "bg-orange-400", text: "text-orange-300", bar: "bg-orange-400" },
  medium: { pill: "border-amber-500/40 bg-amber-500/10 text-amber-300", dot: "bg-amber-400", text: "text-amber-300", bar: "bg-amber-400" },
  low: { pill: "border-sky-500/40 bg-sky-500/10 text-sky-300", dot: "bg-sky-400", text: "text-sky-300", bar: "bg-sky-400" },
  info: { pill: "border-slate-500/40 bg-slate-500/10 text-slate-300", dot: "bg-slate-400", text: "text-slate-300", bar: "bg-slate-400" },
};

export const ACTION_ICONS: Record<ResponseAction, LucideIcon> = {
  revoke_sessions: LogOut,
  disable_account: Ban,
  enable_account: CheckCircle2,
  force_password_change: KeyRound,
  confirm_compromised: ShieldAlert,
  dismiss_risk: ShieldCheck,
  delete_inbox_rule: MailX,
};

/** Destructive-looking actions get the red button */
export const DANGEROUS_ACTIONS: ResponseAction[] = ["disable_account", "force_password_change", "confirm_compromised", "delete_inbox_rule"];

export const TABS = ["overview", "suspects", "alerts", "identities", "signins", "posture", "retro", "tenants", "settings"] as const;
export type Tab = (typeof TABS)[number];

/** The tenants the person may watch (AKAB first, then linked clients) */
export function useTenants() {
  return useQuery({ queryKey: ["itdr", "tenants"], queryFn: () => api.get<{ tenants: TenantView[] }>("/itdr/tenants"), staleTime: 30_000 });
}

/** The three ITDR rights in one place */
export function useItdrRights() {
  const can = useCan();
  return { respond: can("itdr.respond"), manage: can("itdr.manage") };
}

export function errorCode(e: unknown): string {
  return e instanceof ApiError ? e.code : "generic";
}

/** A short translated message for an API error code (m365_* and unknown codes fall back to the generic text) */
export function useErrorText() {
  const { t } = useTranslation();
  return (e: unknown) => {
    const code = errorCode(e);
    return t(`itdr.errors.${code}`, { defaultValue: code.startsWith("m365_") ? `${t("itdr.errors.generic")} (${code})` : t("itdr.errors.generic") });
  };
}

export type ActionResult = { ok: true } | { ok: false; code: string };

/**
 * Runs a response action on a user of a tenant. Toasts the result and, for a password reset, keeps the one-time
 * temporary password in `temp` (the caller shows it with TempPasswordDialog and calls `clearTemp`).
 */
export function useUserAction(tenant: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const [temp, setTemp] = useState<{ password: string; who: string } | null>(null);
  const m = useMutation({
    mutationFn: (v: { userId: string; action: ResponseAction; who: string; extra?: { ruleId?: string; force?: boolean } }) =>
      api.post<{ ok: true; tempPassword?: string }>(`/itdr/tenants/${encodeURIComponent(tenant)}/users/${encodeURIComponent(v.userId)}/actions/${v.action}`, { confirm: true, ...(v.extra ?? {}) }),
  });
  const run = async (userId: string, action: ResponseAction, who: string, extra?: { ruleId?: string; force?: boolean }): Promise<ActionResult> => {
    try {
      const r = await m.mutateAsync({ userId, action, who, extra });
      if (r.tempPassword) setTemp({ password: r.tempPassword, who });
      toast.success(t("itdr.actionUi.done"));
      void qc.invalidateQueries({ queryKey: ["itdr"] });
      return { ok: true };
    } catch (e) {
      const code = errorCode(e);
      if (code !== "protected_account") toast.error(errText(e));
      return { ok: false, code };
    }
  };
  return { run, pending: m.isPending, temp, clearTemp: () => setTemp(null) };
}

export * from "./ActionUi";
