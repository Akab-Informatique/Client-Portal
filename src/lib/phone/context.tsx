import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Softphone, type PhoneConfig, type Snapshot } from "./softphone";

type ConfigAnswer = ({ ready: true } & PhoneConfig) | { ready: false; reason: string };

type PhoneApi = {
  /** The phone is set up for this person (the PBX and an extension), whether or not it is online yet */
  ready: boolean;
  reason: string | null;
  extension: string | null;
  snapshot: Snapshot;
  /** Number to dial: digits as typed; the outside-line prefix is added to 10-digit numbers */
  dial: (number: string) => Promise<void>;
  answer: () => Promise<void>;
  decline: () => Promise<void>;
  hangup: () => Promise<void>;
  toggleMute: () => void;
  toggleHold: () => Promise<void>;
  transfer: (number: string) => Promise<void>;
  dtmf: (tone: string) => void;
  dismiss: () => void;
};

const Ctx = createContext<PhoneApi | null>(null);

const EMPTY: Snapshot = { status: "off", error: null, call: null };
const NONE: PhoneApi = { ready: false, reason: null, extension: null, snapshot: EMPTY, dial: async () => undefined, answer: async () => undefined, decline: async () => undefined, hangup: async () => undefined, toggleMute: () => undefined, toggleHold: async () => undefined, transfer: async () => undefined, dtmf: () => undefined, dismiss: () => undefined };

/** Numbers as the PBX dials them: 10 digits (a leading 1 dropped) with the outside-line prefix, an extension or a short code as is */
export function dialable(raw: string, prefix: string): string {
  const keys = raw.replace(/[^\d+*#]/g, "");
  const digits = keys.replace(/\D/g, "");
  if (!digits || /^[*#]/.test(keys) || digits.length <= 6) return keys;
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return national.length === 10 ? `${prefix}${national}` : keys.startsWith("+") ? digits : national;
}

/**
 * The portal's softphone for the whole session: it stays registered on every page, so a call keeps going while the person
 * works on a ticket, and an incoming call shows its card anywhere. Mounted only for people with `phone.use`.
 */
export function PhoneProvider({ children }: { children: ReactNode }) {
  // the credentials are kept in memory only: no persistence, forgotten soon after the page closes
  const cfg = useQuery({ queryKey: ["phone", "config"], queryFn: () => api.get<ConfigAnswer>("/phone/config"), staleTime: 5 * 60_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false, retry: false });
  const phone = useRef<Softphone | null>(null);
  if (!phone.current) phone.current = new Softphone();
  const sp = phone.current;
  const qc = useQueryClient();
  const snapshot = useSyncExternalStore(sp.subscribe, sp.getSnapshot);
  // every call that ends is written to the call log (the browser is the only one that sees the PBX)
  useEffect(() => {
    sp.onEnded = (c) => {
      const outcome = c.answeredAt ? "answered" : c.direction === "in" ? (c.reason === "declined" ? "declined" : "missed") : c.reason === "busy" ? "busy" : c.reason === "canceled" ? "canceled" : c.reason === "failed" || c.reason === "unknown" ? "failed" : "no_answer";
      void api
        .post<{ id: string }>("/phone/calls", { direction: c.direction, number: c.number.slice(0, 40), name: c.name.slice(0, 120), outcome, startedAt: new Date(c.startedAt).toISOString(), answeredAt: c.answeredAt ? new Date(c.answeredAt).toISOString() : null, endedAt: c.endedAt ? new Date(c.endedAt).toISOString() : null })
        .then((r) => {
          callLogId.set(c.id, r.id);
          void qc.invalidateQueries({ queryKey: ["phone", "calls"] });
        })
        .catch(() => undefined);
    };
    return () => {
      sp.onEnded = null;
    };
  }, [sp, qc]);
  // a call while the tab is in the background: a system notification (asked once, never insisted on)
  const call = snapshot.call;
  useEffect(() => {
    if (!call || call.state !== "ringing" || !document.hidden || typeof Notification === "undefined") return;
    const show = () => {
      try {
        const n = new Notification(call.name || call.number || "AKAB", { body: call.number, tag: "akab-call", requireInteraction: true });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      } catch {
        /* not allowed here */
      }
    };
    if (Notification.permission === "granted") show();
    else if (Notification.permission === "default") void Notification.requestPermission().then((p) => p === "granted" && document.hidden && show());
  }, [call?.id, call?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const data = cfg.data;
  const ready = Boolean(data?.ready);
  const key = data?.ready ? `${data.wssUrl}|${data.domain}|${data.extension}|${data.secret}|${JSON.stringify(data.iceServers)}` : "";
  useEffect(() => {
    if (!data?.ready) {
      void sp.stop();
      return;
    }
    void sp.start({ wssUrl: data.wssUrl, domain: data.domain, extension: data.extension, secret: data.secret, displayName: data.displayName, iceServers: data.iceServers, dialPrefix: data.dialPrefix });
    return () => void sp.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const value = useMemo<PhoneApi>(
    () => ({
      ready,
      reason: data && !data.ready ? data.reason : cfg.isError ? "generic" : null,
      extension: data?.ready ? data.extension : null,
      snapshot,
      dial: async (number) => {
        const prefix = data?.ready ? data.dialPrefix : "";
        const target = dialable(number, prefix);
        if (!target) throw new Error("phone_bad_number");
        // ask for the microphone before the call, so a refusal is told clearly
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true });
          s.getTracks().forEach((t) => t.stop());
        } catch {
          throw new Error("mic");
        }
        await sp.dial(target);
      },
      answer: async () => {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true });
          s.getTracks().forEach((t) => t.stop());
        } catch {
          throw new Error("mic");
        }
        await sp.answer();
      },
      decline: () => sp.decline(),
      hangup: () => sp.hangup(),
      toggleMute: () => sp.toggleMute(),
      toggleHold: () => sp.toggleHold(),
      transfer: (n) => sp.transfer(dialable(n, data?.ready ? data.dialPrefix : "")),
      dtmf: (t) => sp.sendDtmf(t),
      dismiss: () => sp.dismiss(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, data, cfg.isError, snapshot],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The call log row written for a call (by the browser's call id), to tie a ticket to it afterwards */
export const callLogId = new Map<number, string>();

/** The phone (everything off when the person has none): safe to call anywhere */
export const usePhone = () => useContext(Ctx) ?? NONE;
