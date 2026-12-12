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

/** Last work minute before the current off-hours window (null while in work time). */
export function offHoursSince(now: Date, cfg: WorkCfg): Date | null {
  if (isWorkTime(now, cfg)) return null;
  const minute = Math.floor(now.getTime() / 60000) * 60000;
  const limit = 4 * 24 * 60 + 60;
  let last = minute;
  for (let i = 1; i <= limit; i++) {
    const t = new Date(minute - i * 60000);
    if (isWorkTime(t, cfg)) return t;
    last = t.getTime();
  }
  return new Date(last);
}
