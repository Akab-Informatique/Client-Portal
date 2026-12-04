/**
 * The file name of a vendor invoice filed in SharePoint: "<date> <vendor> <amount>", the date written the way the files already
 * in that folder write it. The owner's example is `08-26 Restaurant 51.72` where 08-26 is ambiguous (month-day, or month-year
 * 2026), so the pattern is learned from the names found in the folder:
 *  - every sample's second number is the folder's year (two digits) -> MM-YY;
 *  - a first number above 12 in any sample -> DD-MM;
 *  - otherwise MM-DD (also the default with no sample).
 * The decimal sign (point or comma) is copied from the samples too.
 */
export type DateStyle = "MM-DD" | "MM-YY" | "DD-MM";
export type NameStyle = { date: DateStyle; comma: boolean };

const SAMPLE = /^(\d{2})-(\d{2})\s+.+?\s+-?\d[\d\s]*([.,])\d{2}$/;
const stripExt = (n: string) => n.replace(/\.[A-Za-z0-9]{1,5}$/, "");

/** What the existing names say about the style (null parts: not enough to tell, defaults apply) */
export function styleOf(samples: string[], year: number): NameStyle {
  const yy = year % 100;
  const parsed = samples.map((s) => SAMPLE.exec(stripExt(s.trim()))).filter((m): m is RegExpExecArray => m !== null);
  let date: DateStyle = "MM-DD";
  if (parsed.length) {
    const a = parsed.map((m) => Number(m[1]));
    const b = parsed.map((m) => Number(m[2]));
    if (b.every((x) => x === yy) && a.every((x) => x >= 1 && x <= 12)) date = "MM-YY";
    else if (a.some((x) => x > 12)) date = "DD-MM";
  }
  const comma = parsed.length > 0 && parsed.filter((m) => m[3] === ",").length > parsed.length / 2;
  return { date, comma };
}

const clean = (s: string) =>
  s
    .replace(/[\/:*"<>?|\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();

/** `date` is YYYY-MM-DD, `totalCents` the invoice total; `ext` without the dot */
export function fileNameFor(samples: string[], date: string, vendor: string, totalCents: number, ext: string): string {
  const [y, m, d] = date.split("-");
  const st = styleOf(samples, Number(y));
  const stamp = st.date === "MM-YY" ? `${m}-${y.slice(2)}` : st.date === "DD-MM" ? `${d}-${m}` : `${m}-${d}`;
  const amount = (Math.abs(totalCents) / 100).toFixed(2);
  const shown = st.comma ? amount.replace(".", ",") : amount;
  return `${stamp} ${clean(vendor) || "Fournisseur"} ${shown}.${ext.replace(/^\./, "").toLowerCase()}`;
}

/** "(2)" is added by SharePoint itself on a conflict (conflictBehavior=rename) */
export const safeFolderName = clean;
