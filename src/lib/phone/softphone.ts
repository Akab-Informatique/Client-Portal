import { Inviter, Invitation, Registerer, RegistererState, SessionState, UserAgent, Web, type Session } from "sip.js";

/**
 * The browser softphone: SIP.js registers one's own WebRTC extension on the FreePBX over a secure WebSocket. The audio goes
 * straight between the browser and the PBX (WebRTC), the portal is not in the path. One call at a time: a second incoming
 * call is answered "busy" (486). Credentials stay in memory, never in storage.
 */
export type PhoneConfig = { wssUrl: string; domain: string; extension: string; secret: string; displayName: string; iceServers: RTCIceServer[]; dialPrefix: string };
export type PhoneStatus = "off" | "connecting" | "registered" | "error";
export type CallState = "dialing" | "ringing" | "active" | "ended";
export type Call = {
  id: number;
  direction: "in" | "out";
  /** The other party's number or extension, as the PBX gives it */
  number: string;
  name: string;
  state: CallState;
  startedAt: number;
  answeredAt: number | null;
  endedAt: number | null;
  muted: boolean;
  /** Put on hold by us */
  held: boolean;
  /** Why it ended when it did not go as hoped: busy, declined, no answer, failed */
  reason: string | null;
};
export type Snapshot = { status: PhoneStatus; error: string | null; call: Call | null };

type Listener = () => void;

/** The two-tone ring of an incoming call, made with the Web Audio API (no sound file) */
class Ringer {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  start() {
    if (this.timer !== null) return;
    try {
      this.ctx = this.ctx ?? new AudioContext();
      void this.ctx.resume();
    } catch {
      return;
    }
    const burst = () => {
      const ctx = this.ctx;
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const [offset, freq] of [[0, 440], [0.25, 480], [0.5, 440], [0.75, 480]] as const) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, now + offset);
        g.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.22);
        o.connect(g).connect(ctx.destination);
        o.start(now + offset);
        o.stop(now + offset + 0.24);
      }
    };
    burst();
    this.timer = window.setInterval(burst, 3000);
  }
  stop() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }
}

const userOf = (s: Session) => {
  const r = s.remoteIdentity;
  return { number: r?.uri?.user ?? "", name: r?.displayName ?? "" };
};

export class Softphone {
  private snap: Snapshot = { status: "off", error: null, call: null };
  private listeners = new Set<Listener>();
  private ua: UserAgent | null = null;
  private registerer: Registerer | null = null;
  private session: Session | null = null;
  private config: PhoneConfig | null = null;
  private audio: HTMLAudioElement | null = null;
  private ringer = new Ringer();
  private seq = 0;
  private retry: number | null = null;
  private retries = 0;
  private stopped = true;
  /** The last ended call stays on screen (to make a ticket) until it is dismissed */
  private endedTimer: number | null = null;
  /** Called once with every call that ended (the portal writes the call log) */
  onEnded: ((c: Call) => void) | null = null;

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = () => this.snap;
  private loggedId = 0;
  private set(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch };
    const c = this.snap.call;
    if (c && c.state === "ended" && c.id !== this.loggedId) {
      this.loggedId = c.id;
      try {
        this.onEnded?.(c);
      } catch {
        /* the log never stops the phone */
      }
    }
    for (const l of this.listeners) l();
  }
  private setCall(patch: Partial<Call> | null) {
    this.set({ call: patch === null ? null : this.snap.call ? { ...this.snap.call, ...patch } : (patch as Call) });
  }

  async start(cfg: PhoneConfig) {
    await this.stop();
    this.config = cfg;
    this.stopped = false;
    this.retries = 0;
    await this.connect();
  }

  private async connect() {
    const cfg = this.config;
    if (!cfg || this.stopped) return;
    const uri = UserAgent.makeURI(`sip:${cfg.extension}@${cfg.domain}`);
    if (!uri) {
      this.set({ status: "error", error: "phone_bad_domain" });
      return;
    }
    this.set({ status: "connecting", error: null });
    const ua = new UserAgent({
      uri,
      transportOptions: { server: cfg.wssUrl },
      authorizationUsername: cfg.extension,
      authorizationPassword: cfg.secret,
      displayName: cfg.displayName,
      logLevel: "error",
      sessionDescriptionHandlerFactoryOptions: { peerConnectionConfiguration: { iceServers: cfg.iceServers } },
      delegate: {
        onInvite: (inv) => this.incoming(inv),
        onDisconnect: (error) => {
          if (this.stopped || ua !== this.ua) return;
          this.set({ status: "connecting", error: error ? "phone_disconnected" : null });
          this.scheduleRetry();
        },
      },
    });
    this.ua = ua;
    try {
      await ua.start();
      const registerer = new Registerer(ua, { expires: 300 });
      this.registerer = registerer;
      registerer.stateChange.addListener((s) => {
        if (ua !== this.ua) return;
        if (s === RegistererState.Registered) {
          this.retries = 0;
          this.set({ status: "registered", error: null });
        } else if (s === RegistererState.Unregistered || s === RegistererState.Terminated) {
          if (!this.stopped) this.set({ status: "connecting" });
        }
      });
      await registerer.register({
        requestDelegate: {
          onReject: (r) => {
            // 401/403: the extension or its secret is wrong; nothing to retry
            this.set({ status: "error", error: r.message.statusCode === 401 || r.message.statusCode === 403 ? "phone_auth" : "phone_register" });
          },
        },
      });
    } catch {
      if (this.stopped || ua !== this.ua) return;
      this.set({ status: "connecting", error: "phone_unreachable" });
      this.scheduleRetry();
    }
  }

  private scheduleRetry() {
    if (this.retry !== null || this.stopped) return;
    // 2 s, 4 s … up to 60 s
    const wait = Math.min(60_000, 2000 * 2 ** Math.min(this.retries++, 5));
    this.retry = window.setTimeout(async () => {
      this.retry = null;
      if (this.stopped) return;
      try {
        await this.ua?.stop();
      } catch {
        /* already down */
      }
      this.ua = null;
      await this.connect();
    }, wait);
  }

  async stop() {
    this.stopped = true;
    if (this.retry !== null) window.clearTimeout(this.retry);
    this.retry = null;
    this.ringer.stop();
    const ua = this.ua;
    const reg = this.registerer;
    this.ua = null;
    this.registerer = null;
    this.session = null;
    try {
      if (reg) await reg.unregister().catch(() => undefined);
      if (ua) await ua.stop();
    } catch {
      /* closing anyway */
    }
    this.set({ status: "off", error: null, call: null });
  }

  // ── calls
  private newCall(direction: "in" | "out", number: string, name: string, state: CallState): Call {
    return { id: ++this.seq, direction, number, name, state, startedAt: Date.now(), answeredAt: null, endedAt: null, muted: false, held: false, reason: null };
  }

  private incoming(inv: Invitation) {
    // one call at a time: a second one is told "busy"
    if (this.session && this.snap.call && this.snap.call.state !== "ended") {
      void inv.reject({ statusCode: 486 }).catch(() => undefined);
      return;
    }
    this.clearEnded();
    const who = userOf(inv);
    this.session = inv;
    this.set({ call: this.newCall("in", who.number, who.name, "ringing") });
    this.ringer.start();
    this.watch(inv);
  }

  private watch(s: Session) {
    s.stateChange.addListener((state) => {
      if (s !== this.session) return;
      if (state === SessionState.Established) {
        this.ringer.stop();
        this.attachAudio(s);
        this.setCall({ state: "active", answeredAt: Date.now() });
      } else if (state === SessionState.Terminated) {
        this.ringer.stop();
        this.detachAudio();
        const c = this.snap.call;
        this.session = null;
        if (c && c.state !== "ended") {
          // never answered: missed (incoming) or no answer (outgoing)
          const reason = c.state === "active" ? null : c.direction === "in" ? "missed" : c.reason ?? "no_answer";
          this.setCall({ state: "ended", endedAt: Date.now(), reason: c.reason ?? reason });
          this.endedTimer = window.setTimeout(() => this.dismiss(), 5 * 60_000);
        }
      }
    });
  }

  private attachAudio(s: Session) {
    const sdh = s.sessionDescriptionHandler as Web.SessionDescriptionHandler | undefined;
    const pc = sdh?.peerConnection;
    if (!pc) return;
    const stream = new MediaStream();
    for (const r of pc.getReceivers()) if (r.track?.kind === "audio") stream.addTrack(r.track);
    this.audio = this.audio ?? document.createElement("audio");
    this.audio.autoplay = true;
    this.audio.srcObject = stream;
    void this.audio.play().catch(() => undefined);
  }
  private detachAudio() {
    if (this.audio) {
      this.audio.pause();
      this.audio.srcObject = null;
    }
  }

  private constraints = { audio: true, video: false };

  async answer() {
    const s = this.session;
    if (!(s instanceof Invitation) || this.snap.call?.state !== "ringing") return;
    this.ringer.stop();
    try {
      await s.accept({ sessionDescriptionHandlerOptions: { constraints: this.constraints } });
    } catch {
      this.setCall({ state: "ended", endedAt: Date.now(), reason: "failed" });
      this.session = null;
    }
  }

  async decline() {
    const s = this.session;
    if (s instanceof Invitation && this.snap.call?.state === "ringing") {
      this.ringer.stop();
      this.setCall({ state: "ended", endedAt: Date.now(), reason: "declined" });
      this.session = null;
      try {
        await s.reject({ statusCode: 603 });
      } catch {
        /* the caller hung up first */
      }
    }
  }

  async dial(number: string) {
    const cfg = this.config;
    const ua = this.ua;
    if (!cfg || !ua || this.snap.status !== "registered") throw new Error("phone_not_ready");
    if (this.session && this.snap.call && this.snap.call.state !== "ended") throw new Error("phone_busy");
    const target = UserAgent.makeURI(`sip:${number}@${cfg.domain}`);
    if (!target) throw new Error("phone_bad_number");
    this.clearEnded();
    const inviter = new Inviter(ua, target, { sessionDescriptionHandlerOptions: { constraints: this.constraints } });
    this.session = inviter;
    this.set({ call: this.newCall("out", number, "", "dialing") });
    this.watch(inviter);
    inviter.delegate = {
      onSessionDescriptionHandler: () => undefined,
    };
    try {
      await inviter.invite({
        requestDelegate: {
          onReject: (r) => {
            const code = r.message.statusCode;
            this.setCall({ reason: code === 486 || code === 600 ? "busy" : code === 404 || code === 604 ? "unknown" : code === 603 ? "declined" : "failed" });
          },
        },
      });
    } catch {
      this.setCall({ state: "ended", endedAt: Date.now(), reason: "failed" });
      this.session = null;
    }
  }

  async hangup() {
    const s = this.session;
    const c = this.snap.call;
    if (!s || !c || c.state === "ended") return;
    this.ringer.stop();
    try {
      if (s.state === SessionState.Established) await s.bye();
      else if (s instanceof Inviter) await s.cancel();
      else if (s instanceof Invitation) await s.reject({ statusCode: 603 });
    } catch {
      /* already over */
    }
    if (this.session === s) {
      this.session = null;
      this.detachAudio();
      this.setCall({ state: "ended", endedAt: Date.now(), reason: c.state === "active" ? null : "canceled" });
    }
  }

  toggleMute() {
    const s = this.session;
    const c = this.snap.call;
    const pc = (s?.sessionDescriptionHandler as Web.SessionDescriptionHandler | undefined)?.peerConnection;
    if (!pc || !c || c.state !== "active") return;
    const muted = !c.muted;
    for (const sender of pc.getSenders()) if (sender.track?.kind === "audio") sender.track.enabled = !muted;
    this.setCall({ muted });
  }

  /** Hold / resume: a re-INVITE with the media held (the other side hears the PBX's music, if any) */
  async toggleHold() {
    const s = this.session;
    const c = this.snap.call;
    if (!s || !c || c.state !== "active") return;
    const held = !c.held;
    const sdh = s.sessionDescriptionHandler as Web.SessionDescriptionHandler | undefined;
    try {
      await s.invite({ sessionDescriptionHandlerModifiers: held ? [Web.holdModifier] : [], sessionDescriptionHandlerOptions: { constraints: this.constraints } });
      // our own microphone is not sent while on hold
      const pc = sdh?.peerConnection;
      if (pc) for (const sender of pc.getSenders()) if (sender.track?.kind === "audio") sender.track.enabled = !held && !c.muted;
      this.setCall({ held });
    } catch {
      /* the PBX refused: the call goes on as it was */
    }
  }

  /** Blind transfer: the call goes to this number or extension and leaves us */
  async transfer(number: string) {
    const cfg = this.config;
    const s = this.session;
    if (!cfg || !s || this.snap.call?.state !== "active") throw new Error("phone_not_ready");
    const target = UserAgent.makeURI(`sip:${number}@${cfg.domain}`);
    if (!target) throw new Error("phone_bad_number");
    await s.refer(target);
    // the PBX takes the call over: we hang up our leg
    await this.hangup();
  }

  /** A key of the dial pad during a call (for the PBX's menus) */
  sendDtmf(tone: string) {
    const sdh = this.session?.sessionDescriptionHandler as Web.SessionDescriptionHandler | undefined;
    if (this.snap.call?.state === "active" && /^[0-9*#]$/.test(tone)) sdh?.sendDtmf(tone);
  }

  private clearEnded() {
    if (this.endedTimer !== null) window.clearTimeout(this.endedTimer);
    this.endedTimer = null;
  }
  /** Close the card of a call that ended */
  dismiss() {
    this.clearEnded();
    if (this.snap.call?.state === "ended") this.set({ call: null });
  }
}
