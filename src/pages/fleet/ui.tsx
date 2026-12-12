import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiError, api } from "@/lib/api";
import { currentLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Staff } from "./types";

const DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" });
/** Today's date (YYYY-MM-DD) in Québec time. */
export const quebecToday = () => DAY.format(new Date());

/** A mutation that toasts the outcome (error codes from fleet.errors) and refreshes every ["fleet"] query. */
export function useFleetMutation<A, R>(fn: (a: A) => Promise<R>, opts: { ok?: string; after?: (r: R) => void } = {}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["fleet"] });
      if (opts.ok) toast.success(t(opts.ok));
      opts.after?.(r);
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : "";
      toast.error(t(`fleet.errors.${code}`, { defaultValue: t("common.error") }));
    },
  });
}

export const useStaff = () => useQuery({ queryKey: ["fleet", "staff"], queryFn: () => api.get<Staff[]>("/fleet/staff"), staleTime: 5 * 60_000 });

export function Field({ label, help, children, className }: { label: string; help?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="block space-y-1.5">
        <span className="block text-sm leading-none font-medium">{label}</span>
        {children}
      </label>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

export const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Confirmation dialog for deletions and cancellations. */
export function Confirm({ open, title, text, confirmLabel, busy, onConfirm, onClose }: { open: boolean; title: string; text: string; confirmLabel: string; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("fleet.common.cancel")}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Holds a pending item to confirm; `ask(x)` opens, `current` is the item (null = closed). */
export function useAsk<T>() {
  const [current, set] = useState<T | null>(null);
  return { current, ask: (x: T) => set(x), close: () => set(null) };
}

/** A Switch-like checkbox row is avoided: plain native checkbox keeps the form light. */
export function CheckRow({ checked, onChange, label, help, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; help?: string; disabled?: boolean }) {
  return (
    <label className={cn("flex items-start gap-3 text-sm", disabled && "opacity-60")}>
      <input type="checkbox" className="mt-0.5 size-4 accent-[#ffce1a]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{label}</span>
        {help && <span className="block text-xs text-muted-foreground">{help}</span>}
      </span>
    </label>
  );
}

const QC = "America/Toronto";
/** Québec wall-clock now as a datetime-local value (YYYY-MM-DDTHH:mm), shifted by plusMs. */
export function quebecLocalInput(plusMs = 0): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: QC, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + plusMs)).replace(" ", "T");
}
const offsetMin = (ms: number) => {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: QC, timeZoneName: "longOffset" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-])(\d\d):(\d\d)/.exec(part);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
};
/** A datetime-local value read as Québec time, as an ISO instant. */
export function quebecToIso(v: string): string {
  const [d = "", tm = ""] = v.split("T");
  const [y, mo, da] = d.split("-").map(Number) as [number, number, number];
  const [hh, mi] = tm.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, mo - 1, da, hh, mi);
  const first = guess - offsetMin(guess) * 60_000;
  return new Date(guess - offsetMin(first) * 60_000).toISOString();
}
/** Date and time of an instant, always in Québec time. */
export const quebecDateTime = (iso: string) => new Intl.DateTimeFormat(currentLocale() === "en" ? "en-CA" : "fr-CA", { dateStyle: "medium", timeStyle: "short", timeZone: QC }).format(new Date(iso));

const UNIT_KEY: Record<string, string> = { V: "volt", km: "km", "km/h": "kmh", "%": "pct" };
/** A unit coming from the server, through i18n. */
export const unitLabel = (t: (k: string) => string, unit: string) => (UNIT_KEY[unit] ? t(`fleet.units.${UNIT_KEY[unit]}`) : unit);
