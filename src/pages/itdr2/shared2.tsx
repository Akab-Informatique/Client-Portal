import { createContext, useContext, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { AppWindow, Cloud, Crown, Fingerprint, Fish, Forward, Globe, History, Mail, Send, ShieldAlert, Smartphone, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { IncidentStatus, IncidentTag, IpTag, TimelineRow } from "@shared/itdr2";
import { cn } from "@/lib/utils";

export const ALL = "all";
export const V2_TABS = ["home", "incidents", "reports", "posture", "policies", "tenants", "settings"] as const;
export type V2Tab = (typeof V2_TABS)[number];

/** The page state lives in the address: tenant, v2tab, incident */
export function useV2Params() {
  const [sp, setSp] = useSearchParams();
  const tenant = sp.get("tenant") || ALL;
  const raw = sp.get("v2tab") as V2Tab | null;
  const tab: V2Tab = raw && (V2_TABS as readonly string[]).includes(raw) ? raw : "home";
  const incident = sp.get("incident");
  const go = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v === null ? n.delete(k) : n.set(k, v);
    setSp(n);
  };
  return { tenant, tab, incident, go, sp };
}

/** Accepts either a bare array or an envelope holding one (the server contract does not say) */
export function listOf<T>(data: unknown, ...keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const o = data as Record<string, unknown>;
    for (const k of [...keys, "items", "incidents", "policies"]) if (Array.isArray(o[k])) return o[k] as T[];
  }
  return [];
}

// ---- pills ----
export type Tone = TimelineRow["tone"];
export const TONE: Record<Tone, string> = {
  red: "border-red-500/40 bg-red-500/10 text-red-300",
  orange: "border-orange-500/40 bg-orange-500/10 text-orange-300",
  yellow: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  blue: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  violet: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  grey: "border-slate-500/40 bg-slate-500/10 text-slate-300",
};

export function Pill({ tone, children, className, icon: Icon, title }: { tone: Tone; children: ReactNode; className?: string; icon?: LucideIcon; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", TONE[tone], className)}>
      {Icon && <Icon className="size-3" />}
      {children}
    </span>
  );
}

export const STATUS_TONE: Record<IncidentStatus, Tone> = { open: "red", remediated: "green", benign: "grey" };

export function StatusPill({ status }: { status: IncidentStatus }) {
  const { t } = useTranslation();
  return <Pill tone={STATUS_TONE[status]}>{t(`itdr2.incidents.status.${status}`)}</Pill>;
}

export const TAG_META: Record<IncidentTag, { icon: LucideIcon; tone: Tone }> = {
  phishing: { icon: Fish, tone: "orange" },
  sent_emails: { icon: Send, tone: "yellow" },
  inbox_rule: { icon: Mail, tone: "violet" },
  external_forward: { icon: Forward, tone: "red" },
  malicious_app: { icon: AppWindow, tone: "red" },
  mfa_added: { icon: Smartphone, tone: "yellow" },
  privilege: { icon: Crown, tone: "violet" },
  legacy_auth: { icon: History, tone: "orange" },
  foreign_login: { icon: Globe, tone: "blue" },
  datacenter_ip: { icon: Cloud, tone: "blue" },
  ms_risk: { icon: ShieldAlert, tone: "orange" },
  token_theft: { icon: Fingerprint, tone: "red" },
};

export function TagPill({ tag }: { tag: IncidentTag }) {
  const { t } = useTranslation();
  const m = TAG_META[tag];
  if (!m) return null;
  return (
    <Pill tone={m.tone} icon={m.icon}>
      {t(`itdr2.tags.${tag}`)}
    </Pill>
  );
}

export function IpTagPill({ tag }: { tag: IpTag | null }) {
  const { t } = useTranslation();
  if (!tag) return null;
  return (
    <Pill tone={tag === "company" || tag === "microsoft" ? "grey" : "blue"} className="px-1.5 text-[10px]">
      {t(`itdr2.ipTag.${tag}`)}
    </Pill>
  );
}

// ---- anonymization (on screen only) ----
const AnonCtx = createContext(false);
export const AnonProvider = AnonCtx.Provider;
export function useAnon() {
  const anon = useContext(AnonCtx);
  return {
    anon,
    upn: (s: string | null | undefined) => (!s ? "" : anon ? s.replace(/^(.).*@(.).*(\..+)$/, "$1***@$2***$3") : s),
    name: (s: string | null | undefined) => (!s ? "" : anon ? s.split(/\s+/).map((w) => `${w[0] ?? ""}.`).join(" ") : s),
    ip: (s: string | null | undefined) => (!s ? "" : anon ? s.replace(/^(\d+)\.(\d+)\..*$/, "$1.$2.x.x").replace(/^([0-9a-f]+):([0-9a-f]+):.*$/i, "$1:$2:x") : s),
  };
}

/** A white-label-free card: thin border, title in the header, dense content below */
export function Panel({ title, right, children, className, tint }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; tint?: string }) {
  return (
    <section className={cn("min-w-0 rounded-xl border bg-card/60", tint, className)}>
      {(title || right) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="font-display text-sm font-semibold">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Horizontal scroll wrapper for every table */
export function Scroll({ children }: { children: ReactNode }) {
  return <div className="-mx-4 overflow-x-auto px-4">{children}</div>;
}

export const TH = "whitespace-nowrap px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground";
export const TD = "px-3 py-2 align-top text-xs";

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>;
}
