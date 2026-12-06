import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Grid3x3, LayoutGrid, List, Search, Sparkles, Star, X } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { NAV_SECTIONS, STAFF_MODULES, type NavModule } from "@/modules/registry";
import { moduleVisible } from "@/modules/visible";
import { useOppBadge } from "@/pages/opps/shared";
import { preloadRoute } from "@/lib/preload";
import { useCan, useMe } from "@/lib/session";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * The "new look" preview: instead of the sidebar, a button opens a launcher — a drawer of apps (every page of the
 * portal is an app) with a search bar, the pinned apps (Mes apps) and the apps
 * the person opens most. Kept per computer; the classic layout is untouched and one click away.
 */

const LOOK_KEY = "akab.look.launcher";
const USAGE_KEY = "akab.launcher.usage";
const VIEW_KEY = "akab.launcher.view";
const RECENT_KEY = "akab.launcher.recent";
const readRecent = (): string[] => {
  try {
    const r = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(r) ? r.filter((x) => typeof x === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
};
const LOOK_EVENT = "akab-look";

/** Is the new look on (this computer)? */
export function useNewLook() {
  const me = useMe();
  const accountDefault = me.preferences.look === "launcher";
  const read = () => {
    try {
      const v = localStorage.getItem(LOOK_KEY);
      return v === null ? accountDefault : v === "1";
    } catch {
      return accountDefault;
    }
  };
  const [on, setOn] = useState(read);
  useEffect(() => {
    const sync = () => setOn(read());
    window.addEventListener(LOOK_EVENT, sync);
    window.addEventListener("storage", sync);
    sync();
    return () => {
      window.removeEventListener(LOOK_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [accountDefault]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback((v: boolean) => {
    try {
      localStorage.setItem(LOOK_KEY, v ? "1" : "0");
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new Event(LOOK_EVENT));
  }, []);
  return [on, set] as const;
}

const readUsage = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(USAGE_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
};

/** The module a page belongs to: the longest matching path, or the one that shows it as a tab (alsoPaths). */
export function moduleOfPath(pathname: string): NavModule | undefined {
  const own = STAFF_MODULES.filter((m) => !m.upcoming && (m.path === "/" ? pathname === "/" : pathname === m.path || pathname.startsWith(`${m.path}/`)));
  const best = own.sort((a, b) => b.path.length - a.path.length)[0];
  if (best && !best.hideInNav) return best;
  const tab = STAFF_MODULES.find((m) => !m.upcoming && !m.hideInNav && (m.alsoPaths ?? []).some((p) => pathname === p || pathname.startsWith(`${p}/`)));
  return tab ?? best;
}

/** Counts how often each app is opened (per computer): feeds "most used". Runs whichever look is on. */
export function useUsageTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    const m = moduleOfPath(pathname);
    if (!m) return;
    const usage = readUsage();
    usage[m.key] = (usage[m.key] ?? 0) + 1;
    try {
      localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
    } catch {
      /* ignore */
    }
  }, [pathname]);
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** "Mes apps": the launcher's own pinned apps (kept on the account, apart from the sidebar favourites). */
function usePins() {
  const me = useMe();
  const qc = useQueryClient();
  const { t } = useTranslation();
  const [keys, setKeys] = useState<string[]>(me.preferences.launcherPins ?? []);
  useEffect(() => setKeys(me.preferences.launcherPins ?? []), [me.preferences.launcherPins]);
  const toggle = (key: string) => {
    const before = keys;
    const next = before.includes(key) ? before.filter((k) => k !== key) : [...before, key];
    setKeys(next);
    api
      .put("/me/preferences", { launcherPins: next })
      .then(() => qc.invalidateQueries({ queryKey: ["auth"] }))
      .catch(() => {
        setKeys(before);
        toast.error(t("common.error"));
      });
  };
  const set = (next: string[]) => {
    const before = keys;
    setKeys(next);
    api
      .put("/me/preferences", { launcherPins: next })
      .then(() => qc.invalidateQueries({ queryKey: ["auth"] }))
      .catch(() => {
        setKeys(before);
        toast.error(t("common.error"));
      });
  };
  return { keys, toggle, set };
}

/** The square button of the top bar that opens the launcher. */
export function LauncherButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      title={t("launcher.openHint")}
      aria-label={t("launcher.open")}
      className="group relative grid size-10 shrink-0 place-items-center rounded-xl border border-[color:var(--gold)]/30 bg-[color:var(--gold)]/[0.07] text-primary transition hover:border-[color:var(--gold)]/60 hover:bg-[color:var(--gold)]/15 hover:shadow-[0_0_24px_-6px_var(--gold)]"
    >
      <LayoutGrid className="size-[18px] transition-transform group-hover:scale-110" />
    </button>
  );
}

/** The app being used, shown beside the launcher button (like a window title). */
export function CurrentApp() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const m = moduleOfPath(pathname);
  if (!m) return null;
  return (
    <span className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-sm font-medium">
      <m.icon className="size-[18px] shrink-0 text-primary" />
      <span className="truncate">{t(m.labelKey)}</span>
    </span>
  );
}

/** The switch between the classic sidebar and the new look. */
export function LookToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      title={t(on ? "launcher.toggleTitleOn" : "launcher.toggleTitleOff")}
      aria-pressed={on}
      className={cn(
        "hidden h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition sm:inline-flex",
        on ? "border-[color:var(--gold)]/50 bg-[color:var(--gold)]/10 text-primary" : "border-border text-muted-foreground hover:border-[color:var(--gold)]/40 hover:text-foreground",
      )}
    >
      <Sparkles className="size-3.5" />
      {t(on ? "launcher.toggleOn" : "launcher.toggleOff")}
      <span className="rounded bg-muted px-1 text-[9px] uppercase tracking-wide text-muted-foreground">{t("launcher.preview")}</span>
    </button>
  );
}

/** The drawer itself. */
export function AppLauncher({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const me = useMe();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const pins = usePins();
  const oppBadge = useOppBadge(can("opps.view"));
  const oppsNew = can("opps.view") ? (oppBadge.data?.new ?? 0) : 0;
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<string[]>(readRecent);
  // how the apps are laid out (per computer): compact cards, icons only, or a list
  const [view, setViewState] = useState<"icons" | "list">(() => {
    const v = (() => {
      try {
        return localStorage.getItem(VIEW_KEY);
      } catch {
        return null;
      }
    })();
    return v === "list" ? "list" : "icons";
  });
  const setView = (v: "icons" | "list") => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };
  // the new look as the default of this account (a computer's own choice still wins on that computer)
  const [isDefault, setIsDefault] = useState(me.preferences.look === "launcher");
  useEffect(() => setIsDefault(me.preferences.look === "launcher"), [me.preferences.look]);
  const makeDefault = (v: boolean) => {
    setIsDefault(v);
    api
      .put("/me/preferences", { look: v ? "launcher" : "classic" })
      .then(() => qc.invalidateQueries({ queryKey: ["auth"] }))
      .catch(() => {
        setIsDefault(!v);
        toast.error(t("common.error"));
      });
  };

  useEffect(() => {
    if (!open) return;
    setQ("");
    setUsage(readUsage());
    const id = window.setTimeout(() => input.current?.focus(), 60);
    const lock = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(id);
      document.body.style.overflow = lock;
    };
  }, [open]);

  const apps = useMemo(() => STAFF_MODULES.filter((m) => !m.upcoming && !m.hideInNav && moduleVisible(m, me, can)), [me, can]);
  const current = moduleOfPath(pathname)?.key;
  const byKey = (k: string) => apps.find((m) => m.key === k);
  const pinned = pins.keys.map(byKey).filter((m): m is NavModule => !!m);
  const used = apps
    .filter((m) => (usage[m.key] ?? 0) > 1)
    .sort((a, b) => (usage[b.key] ?? 0) - (usage[a.key] ?? 0))
    .slice(0, 8);
  const sections = NAV_SECTIONS.map((s) => ({ ...s, items: apps.filter((m) => m.section === s.key) })).filter((s) => s.items.length);
  const query = fold(q.trim());
  // every word typed must be found (name or section); names that start with it, then most used, come first
  const words = query.split(/s+/).filter(Boolean);
  const found = words.length
    ? apps
        .map((m) => {
          const sec = NAV_SECTIONS.find((s) => s.key === m.section);
          const name = fold(t(m.labelKey));
          const hay = `${name} ${sec ? fold(t(sec.labelKey)) : ""}`;
          return { m, ok: words.every((w) => hay.includes(w)), start: name.startsWith(query) || name.split(/s+/).some((w) => w.startsWith(words[0]!)) };
        })
        .filter((x) => x.ok)
        .sort((a, b) => Number(b.start) - Number(a.start) || (usage[b.m.key] ?? 0) - (usage[a.m.key] ?? 0))
        .map((x) => x.m)
    : [];
  // earlier searches that continue what is being typed (or all of them when the box is empty)
  const suggestions = recent.filter((r) => (query ? fold(r).startsWith(query) && fold(r) !== query : true)).slice(0, 5);

  const remember = (text: string) => {
    const v = text.trim();
    if (v.length < 2) return;
    const next = [v, ...readRecent().filter((x) => fold(x) !== fold(v))].slice(0, 8);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const launch = (m: NavModule) => {
    remember(q);
    navigate(m.path);
    onClose();
  };

  // arrows move between tiles (by position), Enter opens, Escape closes
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    const tiles = [...(panel.current?.querySelectorAll<HTMLElement>("[data-app]") ?? [])];
    if (!tiles.length) return;
    const at = tiles.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Enter" && at < 0 && query) {
      e.preventDefault();
      if (tiles[0]) tiles[0].click();
      else remember(q);
      return;
    }
    const go = (i: number) => {
      e.preventDefault();
      tiles[Math.max(0, Math.min(tiles.length - 1, i))]!.focus();
    };
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (at < 0) return go(0);
      const r = tiles[at]!.getBoundingClientRect();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const next = tiles
        .map((el, i) => ({ i, r: el.getBoundingClientRect() }))
        .filter((x) => (dir > 0 ? x.r.top > r.bottom - 4 : x.r.bottom < r.top + 4))
        .sort((a, b) => (dir > 0 ? a.r.top - b.r.top : b.r.top - a.r.top) || Math.abs(a.r.left - r.left) - Math.abs(b.r.left - r.left))[0];
      if (next) return go(next.i);
      if (dir < 0) {
        e.preventDefault();
        input.current?.focus();
      }
    } else if (e.key === "ArrowRight" && at >= 0) go(at + 1);
    else if (e.key === "ArrowLeft" && at > 0) go(at - 1);
    else if (e.key === "ArrowLeft" && at === 0) {
      e.preventDefault();
      input.current?.focus();
    }
  };

  const Tile = ({ m }: { m: NavModule; big?: boolean }) => {
    const pinnedNow = pins.keys.includes(m.key);
    const sec = NAV_SECTIONS.find((s) => s.key === m.section);
    const count = m.badge === "opps" ? oppsNew : 0;
    const on = current === m.key;
    const icon = (size: string, ico: string) => (
      <span className={cn("relative grid shrink-0 place-items-center bg-gradient-to-br from-[color:var(--gold-light)]/25 via-[color:var(--gold)]/15 to-[color:var(--gold-2)]/10 text-primary ring-1 ring-inset ring-[color:var(--gold)]/30", size)}>
        <m.icon className={ico} />
        {count > 0 && <span className="absolute -right-1.5 -top-1.5 grid min-w-4 place-items-center rounded-full bg-grad-gold px-1 text-[9px] font-bold text-[#1a1204]">{count}</span>}
      </span>
    );
    const star = (cls: string) => (
      <button
        type="button"
        onClick={() => pins.toggle(m.key)}
        title={t(pinnedNow ? "launcher.unpin" : "launcher.pin")}
        aria-label={`${t(pinnedNow ? "launcher.unpin" : "launcher.pin")} : ${t(m.labelKey)}`}
        aria-pressed={pinnedNow}
        className={cn("absolute grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 transition hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/tile:opacity-100", pinnedNow && "text-[color:var(--gold)] opacity-100 hover:text-[color:var(--gold)]", cls)}
      >
        <Star className={cn("size-3", pinnedNow && "fill-current")} />
      </button>
    );
    const base = "outline-none transition focus-visible:border-[color:var(--gold)] focus-visible:ring-2 focus-visible:ring-[color:var(--gold)]/40";
    const open = { "data-app": true, onClick: () => launch(m), onMouseEnter: () => preloadRoute(m.path, qc), onFocus: () => preloadRoute(m.path, qc) };
    if (view === "list")
      return (
        <li className="group/tile relative">
          <button type="button" {...open} className={cn(base, "flex w-full items-center gap-3 rounded-lg border border-transparent px-2.5 py-1.5 text-left hover:border-[color:var(--gold)]/30 hover:bg-card", on && "border-[color:var(--gold)]/30 bg-[color:var(--gold)]/[0.06]")}>
            {icon("size-7 rounded-md", "size-3.5")}
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(m.labelKey)}</span>
            {sec && <span className="hidden w-36 truncate text-xs text-muted-foreground sm:block">{t(sec.labelKey)}</span>}
            {(usage[m.key] ?? 0) > 1 && <span className="hidden w-24 text-right text-[11px] tabular-nums text-muted-foreground md:block">{t("launcher.opens", { count: usage[m.key] })}</span>}
            {on && <span className="size-1.5 rounded-full bg-grad-gold shadow-[0_0_8px_var(--gold)]" aria-hidden />}
            <span className="w-6" />
          </button>
          {star("right-2 top-1/2 -translate-y-1/2")}
        </li>
      );
    return (
        <li className="group/tile relative">
          <button type="button" {...open} className={cn(base, "flex w-full flex-col items-center gap-1.5 rounded-xl border border-transparent px-1 py-2.5 hover:border-[color:var(--gold)]/30 hover:bg-card", on && "border-[color:var(--gold)]/30 bg-[color:var(--gold)]/[0.06]")}>
            {icon("size-11 rounded-xl", "size-5")}
            <span className="line-clamp-2 w-full text-center text-[11px] font-medium leading-tight">{t(m.labelKey)}</span>
          </button>
          {star("right-0.5 top-0.5")}
        </li>
    );
  };

  const grid = view === "list" ? "flex flex-col gap-0.5" : "grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-8 xl:grid-cols-9";
  const Heading = ({ children, extra }: { children: React.ReactNode; extra?: React.ReactNode }) => (
    <h3 className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
      {children}
      {extra}
    </h3>
  );

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80] grid place-items-center" onKeyDown={onKey} role="dialog" aria-modal="true" aria-label={t("launcher.open")}>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            ref={panel}
            initial={{ y: 18, scale: 0.96, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 12, scale: 0.97, opacity: 0 }}
            transition={{ type: "spring", bounce: 0.1, duration: 0.3 }}
            className="relative flex h-[min(760px,90dvh)] w-[min(1040px,96vw)] flex-col overflow-hidden rounded-3xl border border-[color:var(--gold)]/25 bg-background/95 shadow-[0_30px_120px_-30px_var(--gold),0_0_0_1px_rgba(255,255,255,0.04)] backdrop-blur-2xl"
          >
            <div className="pointer-events-none absolute inset-x-0 top-0 h-56 bg-grid opacity-50 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
            <div className="relative flex items-center gap-3 border-b px-5 py-4 sm:px-8">
              <LogoMark className="h-7 shrink-0" />
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  ref={input}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t("launcher.searchPlaceholder")}
                  aria-label={t("launcher.searchPlaceholder")}
                  className="h-12 w-full rounded-xl border bg-card/70 pl-10 pr-4 text-base outline-none transition placeholder:text-muted-foreground focus:border-[color:var(--gold)]/60 focus:ring-2 focus:ring-[color:var(--gold)]/25"
                />
              </div>
              <div className="hidden items-center rounded-xl border p-0.5 sm:flex" role="group" aria-label={t("launcher.view")}>
                {([["icons", Grid3x3], ["list", List]] as const).map(([k, Ico]) => (
                  <button key={k} type="button" aria-pressed={view === k} title={t(`launcher.view_${k}`)} onClick={() => setView(k)} className={cn("grid size-8 place-items-center rounded-lg text-muted-foreground transition hover:text-foreground", view === k && "bg-[color:var(--gold)]/15 text-primary")}>
                    <Ico className="size-4" />
                  </button>
                ))}
              </div>
              <button type="button" onClick={onClose} aria-label="Esc" className="grid size-10 place-items-center rounded-xl border text-muted-foreground transition hover:bg-accent hover:text-foreground">
                <X className="size-4" />
              </button>
            </div>

            <div className="relative flex-1 overflow-y-auto px-5 py-6 scrollbar-thin sm:px-8">
              {suggestions.length > 0 && (
                <div className="mb-5 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t("launcher.recent")}</span>
                  {suggestions.map((r) => (
                    <button key={r} type="button" onClick={() => (setQ(r), input.current?.focus())} className="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground transition hover:border-[color:var(--gold)]/50 hover:text-foreground">
                      <Search className="size-3" /> {r}
                    </button>
                  ))}
                </div>
              )}
              {query ? (
                found.length ? (
                  <section>
                    <Heading>{t("launcher.results")}</Heading>
                    <ul className={grid}>
                      {found.map((m) => (
                        <Tile key={m.key} m={m} />
                      ))}
                    </ul>
                  </section>
                ) : (
                  <p className="py-16 text-center text-muted-foreground">{t("launcher.noResults", { q: q.trim() })}</p>
                )
              ) : (
                <div className="space-y-6">
                  <section>
                    <Heading extra={<Star className="size-3 fill-current text-[color:var(--gold)]" />}>{t("launcher.pinned")}</Heading>
                    {pinned.length ? (
                      <ul className={grid}>
                        {pinned.map((m) => (
                          <Tile key={m.key} m={m} big />
                        ))}
                      </ul>
                    ) : (
                      <p className="rounded-2xl border border-dashed px-4 py-5 text-sm text-muted-foreground">{t("launcher.pinnedEmpty")}</p>
                    )}
                  </section>
                  <section>
                    <Heading>{t("launcher.mostUsed")}</Heading>
                    {used.length ? (
                      <ul className={grid}>
                        {used.map((m) => (
                          <Tile key={m.key} m={m} />
                        ))}
                      </ul>
                    ) : (
                      <p className="rounded-2xl border border-dashed px-4 py-5 text-sm text-muted-foreground">{t("launcher.mostUsedEmpty")}</p>
                    )}
                  </section>
                  <section>
                    <Heading>{t("launcher.all")}</Heading>
                    <div className="space-y-4">
                      {sections.map((s) => (
                        <div key={s.key}>
                          <p className="mb-2 text-xs font-medium text-muted-foreground/90">{t(s.labelKey)}</p>
                          <ul className={grid}>
                            {s.items.map((m) => (
                              <Tile key={m.key} m={m} />
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}
            </div>
            <div className="relative flex items-center justify-between gap-4 border-t px-5 py-2.5 text-[11px] text-muted-foreground sm:px-8">
              <span className="hidden sm:block">{t("launcher.hintKeys")}</span>
              <label className="ml-auto flex cursor-pointer items-center gap-2 hover:text-foreground">
                <input type="checkbox" checked={isDefault} onChange={(e) => makeDefault(e.target.checked)} className="size-3.5 accent-[color:var(--gold)]" />
                {t("launcher.makeDefault")}
              </label>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * Quick keys (new look only): HOLD Alt + Space and a light overlay shows your apps — Mes apps first, then the most used —
 * each with a number; press 1–9 while holding to jump there; letting go hides it. A quick tap opens the full launcher
 * (search) instead. Returns what the layout needs: the overlay's state and the launcher toggle.
 */
export function useQuickKeys(enabled: boolean, toggleLauncher: () => void, open = false) {
  const [peek, setPeek] = useState(false);
  const isOpen = useRef(open);
  isOpen.current = open;
  const peekRef = useRef(false);
  const state = useRef({ down: 0, used: false, held: false });
  useEffect(() => {
    if (!enabled) {
      setPeek(false);
      return;
    }
    const s = state.current;
    const HOLD_MS = 220;
    let timer: number | undefined;
    const end = () => {
      window.clearTimeout(timer);
      if (!s.held) return;
      const quick = Date.now() - s.down < HOLD_MS && !s.used;
      s.held = false;
      s.used = false;
      // a quick tap opens the launcher; a long press leaves the overlay open (click a number or press it; Esc, Ctrl + L or a click outside closes it)
      if (quick) {
        setPeek(false);
        toggleLauncher();
      }
    };
    // Alt + Space belongs to the operating system's window menu on Windows, so Ctrl + L (the browser's address bar is overridden), Ctrl + Space and the key left of 1 (` ou §) work too
    const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const trigger = (e: KeyboardEvent) => ((e.altKey || e.ctrlKey) && !e.shiftKey && !e.metaKey && e.code === "Space") || (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.code === "KeyL") || (e.code === "Backquote" && !e.altKey && !e.ctrlKey && !e.metaKey && !editable(e.target));
    const down = (e: KeyboardEvent) => {
      if (trigger(e)) {
        e.preventDefault();
        if (e.repeat || s.held) return;
        if (peekRef.current) {
          setPeek(false);
          return;
        }
        if (isOpen.current) {
          toggleLauncher();
          return;
        }
        s.held = true;
        s.used = false;
        s.down = Date.now();
        // the overlay shows once the key has been held a moment (a tap does not flash it)
        timer = window.setTimeout(() => s.held && setPeek(true), HOLD_MS);
      } else if (s.held && /^(Digit|Numpad)[1-9]$/.test(e.code)) {
        s.used = true; // QuickPeek reads the digit; the tap must not open the launcher afterwards
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "KeyL" || e.code === "Backquote" || e.key === "Alt" || e.key === "Control") end();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", end);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", end);
    };
  }, [enabled, toggleLauncher]);
  peekRef.current = peek;
  return { peek, hidePeek: () => setPeek(false) };
}

/** One app of the quick keys: sortable (drag to rearrange), with its number. */
function PeekItem({ m, i, pinned, onOpen, onRemove }: { m: NavModule; i: number; pinned: boolean; onOpen: () => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: m.key });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn("group/peek relative", isDragging && "z-10 opacity-80")}>
      <div {...attributes} {...listeners} role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} className="flex cursor-grab items-center gap-2.5 rounded-2xl border bg-card/60 p-2.5 outline-none transition hover:border-[color:var(--gold)]/50 hover:bg-card focus-visible:border-[color:var(--gold)] active:cursor-grabbing">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[color:var(--gold)]/12 text-primary ring-1 ring-inset ring-[color:var(--gold)]/30">
          <m.icon className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{t(m.labelKey)}</span>
        <kbd className="grid size-6 shrink-0 place-items-center rounded-md border border-[color:var(--gold)]/40 bg-[color:var(--gold)]/10 text-xs font-bold text-primary">{i + 1}</kbd>
      </div>
      {pinned && (
        <button type="button" onClick={onRemove} title={t("launcher.unpin")} aria-label={`${t("launcher.unpin")} : ${t(m.labelKey)}`} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border bg-background text-muted-foreground opacity-0 transition hover:text-foreground focus-visible:opacity-100 group-hover/peek:opacity-100">
          <X className="size-3" />
        </button>
      )}
    </li>
  );
}

/** The quick overlay: held keys show it, a long press leaves it open so the apps can be clicked, dragged into the order wanted, or opened with their number. */
export function QuickPeek({ open, onDone }: { open: boolean; onDone: () => void }) {
  const { t } = useTranslation();
  const me = useMe();
  const can = useCan();
  const navigate = useNavigate();
  const pins = usePins();
  const apps = useMemo(() => (open ? STAFF_MODULES.filter((m) => !m.upcoming && !m.hideInNav && moduleVisible(m, me, can)) : []), [open, me, can]);
  const list = useMemo(() => {
    if (!open) return [] as NavModule[];
    const usage = readUsage();
    const mine = pins.keys.map((k) => apps.find((m) => m.key === k)).filter((m): m is NavModule => !!m);
    const rest = apps.filter((m) => !mine.includes(m)).sort((a, b) => (usage[b.key] ?? 0) - (usage[a.key] ?? 0));
    return [...mine, ...rest].slice(0, 9);
  }, [open, apps, pins.keys]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const go = (m: NavModule) => {
    navigate(m.path);
    onDone();
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onDone();
        return;
      }
      const d = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
      const m = d ? list[Number(d) - 1] : undefined;
      if (!m) return;
      e.preventDefault();
      go(m);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, list, onDone]);
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const keys = list.map((m) => m.key);
    const moved = arrayMove(keys, keys.indexOf(String(e.active.id)), keys.indexOf(String(e.over.id)));
    // the order seen becomes yours (Mes apps); pins beyond the nine shown keep their place at the end
    pins.set([...moved, ...pins.keys.filter((k) => !moved.includes(k))]);
  };
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className="fixed inset-0 z-[85] grid place-items-center bg-black/35 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onDone()}>
          <motion.div initial={{ y: 14, scale: 0.97 }} animate={{ y: 0, scale: 1 }} exit={{ y: 8, scale: 0.98 }} transition={{ duration: 0.12 }} role="dialog" aria-label={t("launcher.open")} className="w-[min(560px,92vw)] rounded-3xl border border-[color:var(--gold)]/30 bg-background/92 p-4 shadow-[0_30px_120px_-30px_var(--gold)] backdrop-blur-2xl">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={list.map((m) => m.key)} strategy={rectSortingStrategy}>
                <ul className="grid grid-cols-3 gap-2.5">
                  {list.map((m, i) => (
                    <PeekItem key={m.key} m={m} i={i} pinned={pins.keys.includes(m.key)} onOpen={() => go(m)} onRemove={() => pins.toggle(m.key)} />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
            <p className="mt-3 text-center text-[11px] text-muted-foreground">{t("launcher.peekHint")}</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
