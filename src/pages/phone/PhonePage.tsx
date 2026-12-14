import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Delete as DeleteKey, Phone, PhoneCall } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePhone } from "@/lib/phone/context";
import { CallHistory } from "./CallHistory";
import { InstallApp } from "./InstallApp";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
type Tab = "phone" | "history" | "freepbx" | "voipms";

/** The registration state of the phone, as a small badge (also reusable on a client's page later) */
export function PhoneStatusBadge() {
  const { t } = useTranslation();
  const { snapshot, ready } = usePhone();
  const state = ready ? snapshot.status : "off";
  return (
    <Badge variant="outline" className={cn("gap-1.5", state === "registered" ? "border-emerald-500/40 text-emerald-400" : state === "error" ? "border-red-500/40 text-red-400" : "text-muted-foreground")}>
      <span className={cn("size-1.5 rounded-full bg-current", state === "connecting" && "animate-pulse")} />
      {t(`phone.status.${state}`)}
    </Badge>
  );
}

/** The dial pad and number box: the way to call out (a "call this number" button elsewhere uses `usePhone().dial`) */
function Dialer() {
  const { t } = useTranslation();
  const phone = usePhone();
  const [n, setN] = useState("");
  const call = phone.snapshot.call;
  const busy = Boolean(call && call.state !== "ended");
  const online = phone.snapshot.status === "registered";
  const go = () => {
    if (!n.trim() || busy || !online) return;
    phone.dial(n).catch((e) => toast.error(t(`phone.errors.${e instanceof Error ? e.message : "generic"}`, { defaultValue: t("phone.errors.generic") })));
  };
  return (
    <div className="mx-auto w-full max-w-sm space-y-4">
      <div className="flex gap-2">
        <Input value={n} onChange={(e) => setN(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} inputMode="tel" autoComplete="off" placeholder={t("phone.dial.placeholder")} className="h-12 font-mono text-lg" aria-label={t("phone.dial.placeholder")} />
        <Button type="button" variant="outline" size="icon" className="h-12 w-12 shrink-0" aria-label={t("phone.dial.clear")} title={t("phone.dial.clear")} onClick={() => setN((v) => v.slice(0, -1))} disabled={!n}>
          <DeleteKey className="size-5" />
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {KEYS.map((k) => (
          <Button key={k} type="button" variant="outline" className="h-14 text-xl font-semibold" onClick={() => setN((v) => (v + k).slice(0, 40))}>
            {k}
          </Button>
        ))}
      </div>
      <Button type="button" className="h-12 w-full bg-emerald-600 text-base text-white hover:bg-emerald-500" disabled={!n.trim() || busy || !online} onClick={go}>
        <PhoneCall className="mr-2 size-5" /> {t("phone.dial.call")}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{t("phone.dial.hint")}</p>
    </div>
  );
}

/** Centre de commande › VoIP: the softphone; the FreePBX and VoIP.ms tabs are empty for now (the connection settings are in Admin › Intégrations, each person's extension in their user sheet) */
export function PhonePage() {
  const { t } = useTranslation();
  const can = useCan();
  const phone = usePhone();
  const [params, setParams] = useSearchParams();
  const tabs: Tab[] = ["phone", "history", ...(can("phone.manage") ? (["freepbx"] as const) : []), ...(can("admin.integrations") ? (["voipms"] as const) : [])];
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && tabs.includes(asked) ? asked : "phone";
  const pick = (k: Tab) => setParams((p) => { const n = new URLSearchParams(p); if (k === "phone") n.delete("tab"); else n.set("tab", k); return n; }, { replace: true });
  const status = phone.snapshot;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-4">
        <span className="flex size-11 items-center justify-center rounded-xl bg-grad-gold text-[#1a1204]">
          <Phone className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold">{t("phone.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("phone.subtitle")}</p>
        </div>
        <PhoneStatusBadge />
      </header>

      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-1 rounded-xl border bg-card/60 p-1 w-fit">
          {tabs.map((k) => (
            <button key={k} type="button" onClick={() => pick(k)} className={cn("rounded-lg px-3 py-1.5 text-sm", tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              {t(`phone.tabs.${k}`)}
            </button>
          ))}
        </div>
      )}

      {tab === "phone" && (
        <section className="rounded-2xl border bg-card/80 p-6">
          {!phone.ready ? (
            <p className="mx-auto max-w-md text-center text-sm text-muted-foreground">{t(`phone.notReady.${phone.reason ?? "generic"}`, { defaultValue: t("phone.notReady.generic") })}</p>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
                {t("phone.yourExtension")} <span className="rounded bg-muted px-2 py-0.5 font-mono text-foreground">{phone.extension}</span>
              </div>
              {status.error && <p className={cn("text-center text-sm", status.status === "error" ? "text-red-400" : "text-amber-400")}>{t(`phone.errors.${status.error}`, { defaultValue: t("phone.errors.generic") })}</p>}
              <Dialer />
              <InstallApp />
            </div>
          )}
        </section>
      )}
      {tab === "history" && <CallHistory />}
      {/* empty for now: these tabs will hold the PBX and VoIP.ms functions (the connection settings are in Admin › Intégrations) */}
      {(tab === "freepbx" || tab === "voipms") && (
        <section className="rounded-2xl border border-dashed bg-card/40 p-16 text-center text-sm text-muted-foreground">{t("phone.soon")}</section>
      )}
    </div>
  );
}
