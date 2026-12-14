import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Building2, ChevronDown, ChevronUp, Grid3x3, Mic, MicOff, Pause, Play, PhoneForwarded, PhoneCall, PhoneIncoming, PhoneOff, PhoneOutgoing, Ticket, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { callLogId, usePhone } from "@/lib/phone/context";
import { useCan } from "@/lib/session";
import { cn } from "@/lib/utils";
import { NewTicketDialog } from "@/pages/tickets/NewTicketDialog";
import type { TicketList } from "@/pages/tickets/shared";
import { useTicketWorkspace } from "@/pages/tickets/workspace";

export type Lookup = {
  known: boolean;
  contact?: { id: string; name: string } | null;
  client?: { companyId: number; name: string | null; clientId: string | null };
  tickets: { id: number; number: string; title: string; status: string; statusLabel: string; statusKind: string; createdAt: string; contact: string; theirs: boolean }[];
  openCount: number;
};

/** Who is on the line: the contact or client with this number, their latest tickets (the phone's lookup) */
export function useCaller(number: string | undefined) {
  return useQuery({ queryKey: ["phone", "lookup", number], queryFn: () => api.get<Lookup>(`/phone/lookup?number=${encodeURIComponent(number!)}`), enabled: Boolean(number), staleTime: 60_000, retry: false });
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const dateText = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The running call's timer */
function useElapsed(since: number | null, until: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null || until !== null) return;
    const i = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(i);
  }, [since, until]);
  return since === null ? 0 : (until ?? now) - since;
}

/**
 * The card of the call in progress, over any page: who is calling (client, contact), their latest tickets, the buttons to
 * answer / hang up, and a New ticket button filled with the caller. It stays after the call ends so the ticket can still be made.
 */
export function CallCard() {
  const { t } = useTranslation();
  const phone = usePhone();
  const can = useCan();
  const navigate = useNavigate();
  const ws = useTicketWorkspace();
  const call = phone.snapshot.call;
  const [small, setSmall] = useState(false);
  const [keypad, setKeypad] = useState(false);
  const [ticket, setTicket] = useState(false);
  const [xfer, setXfer] = useState<string | null>(null);
  const caller = useCaller(call?.number);
  const facets = useQuery({ queryKey: ["tickets", "view=mine"], queryFn: () => api.get<TicketList>("/tickets?view=mine"), enabled: can("tickets.edit") && ticket, staleTime: 60_000 });
  // a new call opens the card big
  useEffect(() => {
    setSmall(false);
    setKeypad(false);
    setXfer(null);
  }, [call?.id]);
  const elapsed = useElapsed(call?.answeredAt ?? call?.startedAt ?? null, call?.endedAt ?? null);
  if (!call) return null;

  const fail = (e: unknown) => toast.error(t(`phone.errors.${e instanceof Error ? e.message : "generic"}`, { defaultValue: t("phone.errors.generic") }));
  const info = caller.data;
  const who = info?.contact?.name ?? info?.client?.name ?? call.name ?? "";
  const ended = call.state === "ended";
  const ringing = call.state === "ringing";
  const active = call.state === "active";
  const DirIcon = call.direction === "in" ? PhoneIncoming : PhoneOutgoing;
  const stateText = ended ? (call.reason ? t(`phone.call.reason.${call.reason}`) : t("phone.call.ended")) : ringing ? t("phone.call.ringing") : call.state === "dialing" ? t("phone.call.dialing") : t("phone.call.active");

  return (
    <>
      <div
        role="dialog"
        aria-label={call.direction === "in" ? t("phone.call.incoming") : t("phone.call.outgoing")}
        className={cn("fixed right-4 top-16 z-[90] w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border bg-card/95 shadow-2xl backdrop-blur", ringing && "ring-2 ring-primary/70 animate-pulse")}
      >
        <div className="flex items-center gap-3 border-b bg-grad-gold px-4 py-3 text-[#1a1204]">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-black/10">
            <DirIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{who || call.number || t("phone.call.unknown")}</p>
            <p className="truncate text-xs opacity-80">
              {call.direction === "in" ? t("phone.call.incoming") : t("phone.call.outgoing")} · {stateText}
              {(active || (ended && call.answeredAt)) && <span className="ml-1 font-mono tabular-nums">{clock(elapsed)}</span>}
            </p>
          </div>
          <button type="button" className="rounded p-1 hover:bg-black/10" aria-label={small ? t("phone.call.expand") : t("phone.call.minimize")} onClick={() => setSmall((v) => !v)}>
            {small ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
          </button>
          {ended && (
            <button type="button" className="rounded p-1 hover:bg-black/10" aria-label={t("phone.call.close")} onClick={phone.dismiss}>
              <X className="size-4" />
            </button>
          )}
        </div>

        {!small && (
          <div className="space-y-3 p-4">
            <p className="font-mono text-sm text-muted-foreground">{call.number}</p>

            {caller.isLoading ? (
              <div className="h-16 animate-pulse rounded-lg bg-muted/40" />
            ) : info?.known ? (
              <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
                <div className="flex items-center gap-2 text-sm">
                  <Building2 className="size-4 shrink-0 text-primary" />
                  {info.client?.clientId && can("crm.view") ? (
                    <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" title={t("phone.call.client")} onClick={() => navigate(`/crm/${info.client!.clientId}`)}>
                      {info.client.name}
                    </button>
                  ) : (
                    <span className="min-w-0 truncate font-medium">{info.client?.name}</span>
                  )}
                </div>
                {info.contact && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <User className="size-4 shrink-0" /> <span className="truncate">{info.contact.name}</span>
                  </div>
                )}
                <p className="text-xs font-medium text-primary">{t("phone.call.openTickets", { count: info.openCount })}</p>
                <div className="space-y-1">
                  {info.tickets.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t("phone.call.noTickets")}</p>
                  ) : (
                    <>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("phone.call.lastTickets")}</p>
                      {info.tickets.map((k) => (
                        <button key={k.id} type="button" className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted/50" onClick={() => ws.open(k.id)}>
                          <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">{k.number}</span>
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 font-medium">{k.title}</span>
                            <span className="text-muted-foreground">
                              {k.statusLabel} · {dateText(k.createdAt)}
                              {k.theirs && ` · ${t("phone.call.theirs")}`}
                            </span>
                          </span>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">{t("phone.call.unknown")}</p>
                <p>{t("phone.call.unknownHint")}</p>
              </div>
            )}

            {keypad && active && (
              <div className="grid grid-cols-3 gap-1.5">
                {KEYS.map((k) => (
                  <Button key={k} type="button" variant="outline" className="h-9 font-mono" onClick={() => phone.dtmf(k)}>
                    {k}
                  </Button>
                ))}
              </div>
            )}

            {xfer !== null && active && (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (xfer.trim()) void phone.transfer(xfer).catch(fail);
                }}
              >
                <Input autoFocus inputMode="tel" value={xfer} onChange={(e) => setXfer(e.target.value)} placeholder={t("phone.call.transferTo")} />
                <Button type="submit" disabled={!xfer.trim()}>{t("phone.call.transferGo")}</Button>
              </form>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {ringing && (
                <>
                  <Button className="flex-1 bg-emerald-600 text-white hover:bg-emerald-500" onClick={() => void phone.answer().catch(fail)}>
                    <PhoneCall className="mr-1.5 size-4" /> {t("phone.call.answer")}
                  </Button>
                  <Button variant="destructive" className="flex-1" onClick={() => void phone.decline()}>
                    <PhoneOff className="mr-1.5 size-4" /> {t("phone.call.decline")}
                  </Button>
                </>
              )}
              {(active || call.state === "dialing") && (
                <>
                  {active && (
                    <>
                      <Button variant="outline" size="icon" aria-label={call.muted ? t("phone.call.unmute") : t("phone.call.mute")} title={call.muted ? t("phone.call.unmute") : t("phone.call.mute")} className={cn(call.muted && "border-red-500/60 text-red-400")} onClick={phone.toggleMute}>
                        {call.muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                      </Button>
                      <Button variant="outline" size="icon" aria-label={call.held ? t("phone.call.resume") : t("phone.call.hold")} title={call.held ? t("phone.call.resume") : t("phone.call.hold")} className={cn(call.held && "border-amber-500/60 text-amber-400")} onClick={() => void phone.toggleHold()}>
                        {call.held ? <Play className="size-4" /> : <Pause className="size-4" />}
                      </Button>
                      <Button variant="outline" size="icon" aria-label={t("phone.call.transfer")} title={t("phone.call.transfer")} className={cn(xfer !== null && "border-primary text-primary")} onClick={() => setXfer((v) => (v === null ? "" : null))}>
                        <PhoneForwarded className="size-4" />
                      </Button>
                      <Button variant="outline" size="icon" aria-label={t("phone.call.keypad")} title={t("phone.call.keypad")} className={cn(keypad && "border-primary text-primary")} onClick={() => setKeypad((v) => !v)}>
                        <Grid3x3 className="size-4" />
                      </Button>
                    </>
                  )}
                  <Button variant="destructive" className="flex-1" onClick={() => void phone.hangup()}>
                    <PhoneOff className="mr-1.5 size-4" /> {t("phone.call.hangup")}
                  </Button>
                </>
              )}
              {can("tickets.edit") && (
                <Button variant="outline" className="w-full border-primary/50 text-primary hover:bg-primary/10" onClick={() => setTicket(true)}>
                  <Ticket className="mr-1.5 size-4" /> {t("phone.call.newTicket")}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {ticket && facets.data && (
        <NewTicketDialog
          open
          onOpenChange={(o) => !o && setTicket(false)}
          facets={facets.data.facets}
          onCreated={(id) => {
            const logged = callLogId.get(call.id);
            if (logged) void api.patch(`/phone/calls/${logged}`, { ticketId: id }).catch(() => undefined);
            setTicket(false);
            ws.open(id);
          }}
          initial={{
            companyId: info?.client?.companyId ?? null,
            contactId: info?.contact?.id ?? null,
            source: "phone",
            title: t("phone.call.ticketTitle", { who: who || call.number }),
            description: t("phone.call.ticketText", { direction: call.direction === "in" ? t("phone.call.directionIn") : t("phone.call.directionOut"), number: call.number, time: new Date(call.startedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) }),
          }}
        />
      )}
    </>
  );
}
