import { holidaysBetween } from "../../../shared/holidays";

export type WorkCfg = { workStart: string; workEnd: string; toleranceMin: number };

const FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
  weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Work time = Monday to Friday, not a Québec holiday, within [start - tol, end + tol] (inclusive), Québec time. */
export function isWorkTime(now: Date, cfg: WorkCfg): boolean {
  const parts = FMT.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wd = get("weekday");
  if (wd === "Sat" || wd === "Sun") return false;
  const day = `${get("year")}-${get("month")}-${get("day")}`;
  if (holidaysBetween(day, day).has(day)) return false;
  const min = (Number(get("hour")) % 24) * 60 + Number(get("minute"));
  return min >= minutesOf(cfg.workStart) - cfg.toleranceMin && min <= minutesOf(cfg.workEnd) + cfg.toleranceMin;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Instant of a Québec wall-clock time (DST-safe: tries both offsets). */
function localInstant(day: string, minutes: number): Date {
  const [y, m, d] = day.split("-").map(Number);
  for (const off of [4, 5]) {
    const t = new Date(Date.UTC(y, m - 1, d, 0, minutes + off * 60));
    const parts = FMT.formatToParts(t);
    const get = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
    if (`${get("year")}-${get("month")}-${get("day")}` === day && (Number(get("hour")) % 24) * 60 + Number(get("minute")) === minutes) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, 0, minutes + 5 * 60));
}

/**
 * Null while in work time. Otherwise the last work minute (work end + tolerance, e.g. Friday 17:45)
 * of the most recent work day before now, walking back day by day (30 days at most).
 */
export function offHoursSince(now: Date, cfg: WorkCfg): Date | null {
  if (isWorkTime(now, cfg)) return null;
  const parts = FMT.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  const nowMin = (Number(get("hour")) % 24) * 60 + Number(get("minute"));
  const endMin = minutesOf(cfg.workEnd) + cfg.toleranceMin;
  let cursor = new Date(`${today}T00:00:00Z`);
  let last = cursor;
  for (let i = 0; i <= 30; i++) {
    const day = ymd(cursor);
    const dow = cursor.getUTCDay();
    const workDay = dow !== 0 && dow !== 6 && !holidaysBetween(day, day).has(day);
    if (workDay && (i > 0 || nowMin > endMin)) return localInstant(day, endMin);
    last = cursor;
    cursor = new Date(cursor.getTime() - 86400000);
  }
  return localInstant(ymd(last), endMin);
}

/**
 * The start of the next work window (work start - tolerance) strictly after now: the next Monday-Friday,
 * non-holiday day (today included when it has not started yet). 30 days at most, then 24 h from now.
 */
export function nextWorkStart(now: Date, cfg: WorkCfg): Date {
  const parts = FMT.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  let cursor = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00Z`);
  const startMin = Math.max(0, minutesOf(cfg.workStart) - cfg.toleranceMin);
  for (let i = 0; i <= 30; i++) {
    const day = ymd(cursor);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6 && !holidaysBetween(day, day).has(day)) {
      const t = localInstant(day, startMin);
      if (t.getTime() > now.getTime()) return t;
    }
    cursor = new Date(cursor.getTime() + 86400000);
  }
  return new Date(now.getTime() + 86400000);
}
