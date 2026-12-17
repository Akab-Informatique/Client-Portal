import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { LifeBuoy } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Shared by the client ticket grid and the ticket it opens over itself. */
export type Choice = { key: string; label: string; kind: string };

export const KIND_TONE: Record<string, string> = {
  complete: "border-emerald-500/40 text-emerald-400",
  new: "border-sky-500/40 text-sky-400",
  inProgress: "border-amber-500/40 text-amber-400",
  waitingCustomer: "border-violet-500/40 text-violet-400",
  waitingVendor: "border-violet-500/40 text-violet-400",
  needsAttention: "border-red-500/40 text-red-400",
  escalated: "border-primary/60 bg-primary/10 text-primary",
  critical: "border-red-500/50 text-red-400",
  high: "border-orange-500/50 text-orange-400",
  medium: "border-amber-500/40 text-amber-400",
  low: "border-emerald-500/40 text-emerald-400",
};

export function useGridError() {
  const { t } = useTranslation();
  return (e: unknown) => {
    const code = e instanceof ApiError ? e.message : "generic";
    toast.error(t(`clientGrid.errors.${code}`, { defaultValue: t("clientGrid.errors.generic") }));
  };
}

/** A select that saves as soon as it changes, coloured by the kind of its value */
export function ChoiceSelect({ value, options, disabled, onPick, className }: { value: Choice; options: Choice[]; disabled: boolean; onPick: (key: string) => void; className?: string }) {
  const { t } = useTranslation();
  // while AKAB has the ticket the client only sees « escalated » and cannot change it
  const escalated = value.key === "escalated";
  const shown = escalated ? { ...value, label: t("clientGrid.escalatedBadge") } : value;
  disabled = disabled || escalated;
  const list = escalated ? [shown] : options.some((o) => o.key === value.key) ? options : [value, ...options];
  return (
    <select
      value={shown.key}
      disabled={disabled}
      onChange={(e) => onPick(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      className={cn("h-8 max-w-full rounded-md border bg-transparent px-2 text-xs font-medium outline-none focus:ring-1 focus:ring-primary", KIND_TONE[value.kind], disabled && "cursor-default appearance-none", className)}
    >
      {list.map((o) => (
        <option key={o.key} value={o.key} className="bg-background text-foreground">
          {o.label}
        </option>
      ))}
    </select>
  );
}

/**
 * "Ask AKAB for help": a lifebuoy. Escalated = lit in gold (AKAB is on it); otherwise a quiet icon that asks first.
 * Nothing is shown on a closed ticket that was never escalated, or to someone who cannot change tickets.
 */
export function HelpButton({ escalated, canAsk, pending, onAsk, size = "sm" }: { escalated: boolean; canAsk: boolean; pending?: boolean; onAsk: () => void; size?: "sm" | "md" }) {
  const { t } = useTranslation();
  if (!escalated && !canAsk) return null;
  const box = size === "md" ? "size-9" : "size-8";
  const icon = size === "md" ? "size-5" : "size-4";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {escalated ? (
          <span aria-label={t("clientGrid.helpEscalated")} className={cn("inline-flex items-center justify-center rounded-full border border-primary/60 bg-primary/15 text-primary shadow-[0_0_12px_-2px] shadow-primary/50", box)} onClick={(e) => e.stopPropagation()}>
            <LifeBuoy className={icon} />
          </span>
        ) : (
          <button
            type="button"
            aria-label={t("clientGrid.help")}
            disabled={pending}
            onClick={(e) => {
              e.stopPropagation();
              onAsk();
            }}
            className={cn("inline-flex items-center justify-center rounded-full border border-border text-muted-foreground transition hover:border-primary/60 hover:bg-primary/10 hover:text-primary disabled:opacity-50", box)}
          >
            <LifeBuoy className={icon} />
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent>{escalated ? t("clientGrid.helpEscalated") : t("clientGrid.help")}</TooltipContent>
    </Tooltip>
  );
}
