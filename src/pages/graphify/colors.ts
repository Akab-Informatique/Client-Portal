/** One place for every colour of the graph, so the canvas, the legends, the cards and the tag chips agree. */

/** Note types: saturated, stable by type key (never by community index) */
export const TYPE_COLORS: Record<string, string> = {
  client: "#f5b82e",
  projet: "#3ea6ff",
  "procédure": "#a678ff",
  outil: "#2ed3b7",
  ressource: "#3fd16a",
  "réunion": "#ff7a45",
  journal: "#9aa5b8",
  "décision": "#ff4d6d",
  index: "#ffffff",
  contact: "#ff5fb0",
  finance: "#a3d62f",
  "légal": "#c0553a",
  marketing: "#e040fb",
  supervision: "#00b8d9",
  inbox: "#d4a373",
  archive: "#6b7280",
  note: "#8a8a93",
};
const TYPE_FALLBACK = ["#ffd166", "#06d6a0", "#ef476f", "#4d96ff", "#b5e48c", "#f78fb3"];
const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};
const keyOf = (s: string) => (s || "").normalize("NFC").toLowerCase().trim();
export function typeColor(type: string | undefined | null): string {
  const k = keyOf(type ?? "");
  return TYPE_COLORS[k] ?? (k ? TYPE_FALLBACK[hash(k) % TYPE_FALLBACK.length] : TYPE_COLORS.note);
}

/** Relations: slightly lighter, distinct from the node colours; référence is a neutral grey */
export const REL_COLORS: Record<string, string> = {
  projet: "#7cc4ff",
  contact: "#8fe3a4",
  client: "#ffd27a",
  "filiale de": "#ff9ccf",
  "procédure": "#c9a8ff",
  "voir aussi": "#ffab7a",
  historique: "#7eeadb",
  "référence": "#8b8f98",
};
const REL_FALLBACK = ["#f2e38a", "#9db8ff", "#ff9a9a", "#bfe38a", "#d6c2ff", "#8fe0c0"];
export const relKey = keyOf;
export function relColor(rel: string): string {
  const k = keyOf(rel);
  return REL_COLORS[k] ?? REL_FALLBACK[hash(k) % REL_FALLBACK.length];
}

/** Stable tint per tag */
export function tagColor(tag: string): string {
  return `hsl(${hash(keyOf(tag)) % 360} 70% 62%)`;
}
