/**
 * A work day: start to end, minus the lunch. The lunch is 1 h of which 30 min are paid, so 30 min come off —
 * but only when the day worked without the lunch hour is 5 h or more; a shorter day has no lunch to take off.
 */
export const LUNCH_MINUTES = 60;
export const PAID_LUNCH_MINUTES = 30;
export const LUNCH_FROM_MINUTES = 5 * 60;

/** Minutes taken off a work day that goes from `start` to `end` (minutes since midnight) */
export function unpaidLunch(start: number, end: number): number {
  return end - start - LUNCH_MINUTES >= LUNCH_FROM_MINUTES ? LUNCH_MINUTES - PAID_LUNCH_MINUTES : 0;
}

/** One stretch of work of a day (minutes since midnight). A day can have several: 8:00–12:00, then 12:30–14:00 */
export type Shift = { start: number; end: number };

export const shiftsOverlap = (a: Shift, b: Shift) => a.start < b.end && b.start < a.end;

/**
 * The lunch taken off each stretch of a day, in the order given. The day is looked at from its first start to its last end
 * with the rule above; the breaks between the stretches already count as lunch, only what is missing comes off, on the longest
 * stretch. One stretch: exactly the rule above.
 */
export function lunchOfDay(shifts: Shift[]): number[] {
  const out = shifts.map(() => 0);
  if (!shifts.length) return out;
  const first = Math.min(...shifts.map((s) => s.start));
  const last = Math.max(...shifts.map((s) => s.end));
  const worked = shifts.reduce((n, s) => n + (s.end - s.start), 0);
  const missing = Math.max(0, unpaidLunch(first, last) - (last - first - worked));
  let longest = 0;
  shifts.forEach((s, i) => {
    const more = s.end - s.start - (shifts[longest].end - shifts[longest].start);
    // same length: the earliest, whatever the order given
    if (more > 0 || (more === 0 && s.start < shifts[longest].start)) longest = i;
  });
  out[longest] = Math.min(missing, Math.max(0, shifts[longest].end - shifts[longest].start));
  return out;
}
