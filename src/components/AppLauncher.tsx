import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { LayoutGrid, Search, Sparkles, Star, X } from "lucide-react";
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
  return { keys, toggle };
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
  const found = query
    ? apps.filter((m) => {
        const sec = NAV_SECTIONS.find((s) => s.key === m.section);
        return fold(`${t(m.labelKey)} ${sec ? t(sec.labelKey) : ""}`).includes(query);
      })
    : [];

  const launch = (m: NavModule) => {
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
      tiles[0]!.click();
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

  const Tile = ({ m, big = false }: { m: NavModule; big?: boolean }) => {
    const pinnedNow = pins.keys.includes(m.key);
    const sec = NAV_SECTIONS.find((s) => s.key === m.section);
    const count = m.badge === "opps" ? oppsNew : 0;
    return (
      <li className="group/tile relative">
        <button
          type="button"
          data-app
          onClick={() => launch(m)}
          onMouseEnter={() => preloadRoute(m.path, qc)}
          onFocus={() => preloadRoute(m.path, qc)}
          className={cn(
            "relative flex w-full flex-col items-start gap-3 rounded-2xl border bg-card/50 p-3.5 text-left outline-none transition",
            "hover:-translate-y-0.5 hover:border-[color:var(--gold)]/50 hover:bg-card hover:shadow-[0_12px_30px_-14px_var(--gold)] focus-visible:border-[color:var(--gold)] focus-visible:ring-2 focus-visible:ring-[color:var(--gold)]/40",
            current === m.key && "border-[color:var(--gold)]/40 bg-[color:var(--gold)]/[0.06]",
            big ? "min-h-[7.5rem]" : "min-h-[6.5rem]",
          )}
        >
          <span className="relative grid size-11 place-items-center rounded-xl bg-gradient-to-br from-[color:var(--gold-light)]/25 via-[color:var(--gold)]/15 to-[color:var(--gold-2)]/10 text-primary ring-1 ring-inset ring-[color:var(--gold)]/30">
            <m.icon className="size-5" />
            {count > 0 && <span className="absolute -right-1.5 -top-1.5 grid min-w-5 place-items-center rounded-full bg-grad-gold px-1 text-[10px] font-bold text-[#1a1204]">{count}</span>}
          </span>
          <span className="min-w-0 max-w-full">
            <span className="block truncate text-sm font-semibold leading-tight">{t(m.labelKey)}</span>
            {sec && <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{t(sec.labelKey)}</span>}
          </span>
          {current === m.key && <span className="absolute right-3 top-3.5 size-1.5 rounded-full bg-grad-gold shadow-[0_0_8px_var(--gold)]" aria-hidden />}
        </button>
        <button
          type="button"
          onClick={() => pins.toggle(m.key)}
          title={t(pinnedNow ? "launcher.unpin" : "launcher.pin")}
          aria-label={`${t(pinnedNow ? "launcher.unpin" : "launcher.pin")} : ${t(m.labelKey)}`}
          aria-pressed={pinnedNow}
          className={cn(
            "absolute right-2 top-2 grid size-7 place-items-center rounded-md text-muted-foreground opacity-0 transition hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover/tile:opacity-100",
            pinnedNow && "text-[color:var(--gold)] opacity-100 hover:text-[color:var(--gold)]",
            current === m.key && "right-6",
          )}
        >
          <Star className={cn("size-3.5", pinnedNow && "fill-current")} />
        </button>
      </li>
    );
  };

  const grid = "grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";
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
              <button type="button" onClick={onClose} aria-label="Esc" className="grid size-10 place-items-center rounded-xl border text-muted-foreground transition hover:bg-accent hover:text-foreground">
                <X className="size-4" />
              </button>
            </div>

            <div className="relative flex-1 overflow-y-auto px-5 py-6 scrollbar-thin sm:px-8">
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
                <div className="space-y-9">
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
                    <div className="space-y-6">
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
