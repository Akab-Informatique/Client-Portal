import type { MapNode } from "./api";

/** Sizes shared by the layout and the cards (cards get exactly the height computed here, so nothing overlaps). */
export const L = {
  rootW: 256,
  rootH: 64,
  cardW: 224,
  indent: 18,
  frameW: 496, // 2 columns of cards + padding
  framePad: 16,
  headerH: 60,
  colGap: 16,
  cardGap: 12,
  frameGap: 40,
  perRow: 4,
  stepH: 24,
  stepsToggleH: 30,
};

export type Placed = { x: number; y: number; w: number; h: number; depth?: number };
export type AutoLayout = Map<string, Placed>;

/** Height of a process card: padding, title (2 lines at most), owner line, "n steps" row, unfolded step list. */
export function cardHeight(n: MapNode, steps: number, open: boolean): number {
  const lines = n.title.length > 20 ? 2 : 1;
  return 26 + lines * 18 + (n.ownerRole ? 20 : 0) + (steps ? L.stepsToggleH : 0) + (steps && open ? steps * L.stepH + 4 : 0);
}

const byOrder = (a: MapNode, b: MapNode) => a.position - b.position || a.title.localeCompare(b.title, "fr");

/**
 * Deterministic layout, never saved: root on top; branches as frames in rows of `perRow`; inside a frame the
 * processes as cards in 2 columns (a sub-process right under its parent, indented). Steps are folded in their card.
 */
export function autoLayout(nodes: MapNode[], open: Set<string>): AutoLayout {
  const out: AutoLayout = new Map();
  const kids = new Map<string, MapNode[]>();
  for (const n of nodes) if (n.parentId) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
  for (const l of kids.values()) l.sort(byOrder);
  const stepsOf = (id: string) => (kids.get(id) ?? []).filter((k) => k.kind === "step").length;

  const root = nodes.find((n) => n.kind === "root");
  const branches = (root ? (kids.get(root.id) ?? []) : nodes.filter((n) => n.kind === "branch").sort(byOrder)).filter((n) => n.kind === "branch");

  type Unit = { items: { n: MapNode; depth: number; h: number }[]; h: number };
  const frames = branches.map((b) => {
    const units: Unit[] = [];
    const walk = (n: MapNode, depth: number, unit: Unit) => {
      const h = cardHeight(n, stepsOf(n.id), open.has(n.id));
      unit.items.push({ n, depth, h });
      unit.h += h + (unit.items.length > 1 ? L.cardGap : 0);
      for (const c of kids.get(n.id) ?? []) if (c.kind === "process") walk(c, depth + 1, unit);
    };
    for (const p of kids.get(b.id) ?? []) if (p.kind === "process") {
      const u: Unit = { items: [], h: 0 };
      walk(p, 0, u);
      units.push(u);
    }
    // greedy: next unit goes to the shorter column (order kept)
    const cols: Unit[][] = [[], []];
    const heights = [0, 0];
    for (const u of units) {
      const c = heights[0] <= heights[1] ? 0 : 1;
      cols[c].push(u);
      heights[c] += u.h + L.cardGap;
    }
    const body = Math.max(0, Math.max(...heights) - L.cardGap);
    return { b, cols, h: L.headerH + L.framePad * 2 + Math.max(body, 24) };
  });

  const rows: (typeof frames)[] = [];
  for (let i = 0; i < frames.length; i += L.perRow) rows.push(frames.slice(i, i + L.perRow));
  const totalW = Math.min(L.perRow, frames.length) * L.frameW + (Math.min(L.perRow, frames.length) - 1) * L.frameGap;
  if (root) out.set(root.id, { x: (totalW - L.rootW) / 2, y: 0, w: L.rootW, h: L.rootH });
  let y = root ? L.rootH + 70 : 0;
  for (const row of rows) {
    const rowH = Math.max(...row.map((f) => f.h));
    row.forEach((f, i) => {
      const fx = i * (L.frameW + L.frameGap);
      out.set(f.b.id, { x: fx, y, w: L.frameW, h: rowH });
      f.cols.forEach((col, ci) => {
        let cy = y + L.headerH + L.framePad;
        const colX = fx + L.framePad + ci * (L.cardW + L.colGap);
        for (const u of col) {
          for (const it of u.items) {
            const ind = it.depth * L.indent;
            out.set(it.n.id, { x: colX + ind, y: cy, w: L.cardW - ind, h: it.h, depth: it.depth });
            cy += it.h + L.cardGap;
          }
        }
      });
    });
    y += rowH + L.frameGap;
  }
  return out;
}
