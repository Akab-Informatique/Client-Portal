import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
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
  dtmf: (tone: string) => void;
  dismiss: () => void;
};

const Ctx = createContext<PhoneApi | null>(null);

const EMPTY: Snapshot = { status: "off", error: null, call: null };
const NONE: PhoneApi = { ready: false, reason: null, extension: null, snapshot: EMPTY, dial: async () => undefined, answer: async () => undefined, decline: async () => undefined, hangup: async () => undefined, toggleMute: () => undefined, dtmf: () => undefined, dismiss: () => undefined };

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
  const snapshot = useSyncExternalStore(sp.subscribe, sp.getSnapshot);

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
      dtmf: (t) => sp.sendDtmf(t),
      dismiss: () => sp.dismiss(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, data, cfg.isError, snapshot],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The phone (everything off when the person has none): safe to call anywhere */
export const usePhone = () => useContext(Ctx) ?? NONE;
