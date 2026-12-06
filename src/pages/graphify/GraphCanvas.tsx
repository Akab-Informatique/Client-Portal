import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { relColor, relKey, typeColor } from "./colors";

export type GNode = { id: string; label: string; community: number | null; community_name: string; file_type: string; source_file: string; tags?: string[] };
export type GLink = { source: string; target: string; relation: string; confidence: string };

/** Legacy community palette (nodes are coloured by note type now, see colors.ts) */
export const PALETTE = ["#f5b82e", "#4cc9f0", "#e56b9f", "#7bd88f", "#b28dff", "#ff8a4c", "#5ee0c4", "#e8e06a", "#6c9bff", "#ff6b6b", "#c3a6ff", "#9bd14f"];
export const colorOf = (c: number | null) => (c === null ? "#8a8a93" : PALETTE[((c % PALETTE.length) + PALETTE.length) % PALETTE.length]);

type SimState = { rels: string[]; sim: Sim[]; index: Map<string, number>; edges: [number, number][]; adj: number[][]; cam: { x: number; y: number; k: number }; alpha: number; hover: number; drag: null | { type: "pan" | "node"; i: number; sx: number; sy: number; cx: number; cy: number; moved: boolean }; size: { w: number; h: number }; props: Props & { hiddenRel: Set<string> }; raf: number; dirty: boolean };
type Sim = { x: number; y: number; vx: number; vy: number; r: number; deg: number; fixed: boolean };

type Props = {
  nodes: GNode[];
  links: GLink[];
  hidden: Set<number | null>;
  onToggleCommunity?: (c: number | null) => void;
  matches: Set<string> | null;
  selectedId: string | null;
  focus: { id: string; tick: number } | null;
  resetTick: number;
  onSelect: (id: string | null) => void;
};

/**
 * Force-directed graph drawn on a canvas (no library, nothing loaded from outside): repulsion is worked out on a grid so a
 * few thousand nodes stay smooth, springs pull linked nodes together, a gentle pull keeps everything near the middle.
 */
export function GraphCanvas({ nodes, links, hidden, onToggleCommunity, matches, selectedId, focus, resetTick, onSelect }: Props) {
  const { t } = useTranslation();
  const [hiddenRel, setHiddenRel] = useState<Set<string>>(new Set());
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef<SimState>({
    rels: [] as string[],
    sim: [] as Sim[],
    index: new Map<string, number>(),
    edges: [] as [number, number][],
    adj: [] as number[][],
    cam: { x: 0, y: 0, k: 1 },
    alpha: 1,
    hover: -1,
    drag: null as null | { type: "pan" | "node"; i: number; sx: number; sy: number; cx: number; cy: number; moved: boolean },
    size: { w: 600, h: 400 },
    props: null as unknown as SimState["props"],
    raf: 0,
    dirty: true,
  });
  state.current.props = { nodes, links, hidden, hiddenRel, onToggleCommunity, matches, selectedId, focus, resetTick, onSelect };
  const relCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of links) m.set(relKey(l.relation), (m.get(relKey(l.relation)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [links]);
  const typeCounts = useMemo(() => {
    const m = new Map<number | null, { type: string; name: string; n: number }>();
    for (const nd of nodes) {
      const c = m.get(nd.community) ?? { type: nd.file_type, name: nd.community_name || nd.file_type || "-", n: 0 };
      c.n++;
      m.set(nd.community, c);
    }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [nodes]);
  const tip = useRef<HTMLDivElement>(null);

  // build the simulation when the data changes
  useEffect(() => {
    const s = state.current;
    const n = nodes.length;
    s.index = new Map(nodes.map((nd, i) => [nd.id, i]));
    s.edges = [];
    s.rels = [];
    s.adj = nodes.map(() => []);
    for (const l of links) {
      const a = s.index.get(l.source);
      const b = s.index.get(l.target);
      if (a === undefined || b === undefined || a === b) continue;
      s.edges.push([a, b]);
      s.rels.push(relKey(l.relation));
      s.adj[a].push(b);
      s.adj[b].push(a);
    }
    // start each community around its own point on a circle, so clusters form quickly
    const comms = [...new Set(nodes.map((x) => x.community))];
    const R = Math.sqrt(n) * 14;
    s.sim = nodes.map((nd, i) => {
      const ci = comms.indexOf(nd.community);
      const ang = (ci / Math.max(1, comms.length)) * Math.PI * 2;
      const jitter = () => (Math.random() - 0.5) * Math.sqrt(n) * 8;
      const deg = s.adj[i].length;
      return { x: Math.cos(ang) * R + jitter(), y: Math.sin(ang) * R + jitter(), vx: 0, vy: 0, r: 3 + Math.min(14, Math.sqrt(deg) * 2.2), deg, fixed: false };
    });
    s.alpha = 1;
    // settle most of the layout before the first picture
    const pre = n <= 800 ? 260 : n <= 3000 ? 120 : 50;
    for (let i = 0; i < pre; i++) step(s);
    fit(s);
    s.dirty = true;
  }, [nodes, links]);

  useEffect(() => {
    fit(state.current);
    state.current.dirty = true;
  }, [resetTick]);

  useEffect(() => {
    const s = state.current;
    if (!focus) return;
    const i = s.index.get(focus.id);
    if (i === undefined) return;
    s.cam.k = Math.max(s.cam.k, 1.4);
    s.cam.x = s.size.w / 2 - s.sim[i].x * s.cam.k;
    s.cam.y = s.size.h / 2 - s.sim[i].y * s.cam.k;
    s.dirty = true;
  }, [focus]);

  useEffect(() => {
    state.current.dirty = true;
  }, [hidden, hiddenRel, matches, selectedId]);

  // canvas size, drawing loop and pointer handling
  useEffect(() => {
    const el = wrap.current!;
    const cv = canvas.current!;
    const ctx = cv.getContext("2d")!;
    const s = state.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      const r = el.getBoundingClientRect();
      s.size = { w: r.width, h: r.height };
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
      s.dirty = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const toWorld = (px: number, py: number) => ({ x: (px - s.cam.x) / s.cam.k, y: (py - s.cam.y) / s.cam.k });
    const pick = (px: number, py: number) => {
      const w = toWorld(px, py);
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < s.sim.length; i++) {
        const nd = s.props.nodes[i];
        if (s.props.hidden.has(nd.community)) continue;
        const dx = s.sim[i].x - w.x;
        const dy = s.sim[i].y - w.y;
        const rr = s.sim[i].r + 3 / s.cam.k;
        const d = dx * dx + dy * dy;
        if (d <= rr * rr && d < bd) {
          bd = d;
          best = i;
        }
      }
      return best;
    };
    const local = (e: PointerEvent | WheelEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      const p = local(e);
      const i = pick(p.x, p.y);
      cv.setPointerCapture(e.pointerId);
      s.drag = i >= 0 ? { type: "node", i, sx: p.x, sy: p.y, cx: 0, cy: 0, moved: false } : { type: "pan", i: -1, sx: p.x, sy: p.y, cx: s.cam.x, cy: s.cam.y, moved: false };
    };
    const move = (e: PointerEvent) => {
      const p = local(e);
      const d = s.drag;
      if (d) {
        if (Math.abs(p.x - d.sx) + Math.abs(p.y - d.sy) > 3) d.moved = true;
        if (d.type === "pan") {
          s.cam.x = d.cx + (p.x - d.sx);
          s.cam.y = d.cy + (p.y - d.sy);
        } else if (d.moved) {
          const w = toWorld(p.x, p.y);
          const n = s.sim[d.i];
          n.x = w.x;
          n.y = w.y;
          n.vx = n.vy = 0;
          n.fixed = true;
          s.alpha = Math.max(s.alpha, 0.25);
        }
        s.dirty = true;
        return;
      }
      const i = pick(p.x, p.y);
      if (i !== s.hover) {
        s.hover = i;
        s.dirty = true;
      }
      const t = tip.current;
      if (t) {
        if (i >= 0) {
          t.style.display = "block";
          t.style.left = `${Math.min(p.x + 14, s.size.w - 220)}px`;
          t.style.top = `${p.y + 14}px`;
          t.textContent = s.props.nodes[i].label;
        } else t.style.display = "none";
      }
      cv.style.cursor = i >= 0 ? "pointer" : "grab";
    };
    const up = (e: PointerEvent) => {
      const d = s.drag;
      s.drag = null;
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
      if (!d) return;
      if (d.type === "node") {
        s.sim[d.i].fixed = false;
        if (!d.moved) s.props.onSelect(s.props.nodes[d.i].id);
      } else if (!d.moved) s.props.onSelect(null);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      const k = Math.min(6, Math.max(0.1, s.cam.k * Math.exp(-e.deltaY * 0.0015)));
      const w = toWorld(p.x, p.y);
      s.cam.k = k;
      s.cam.x = p.x - w.x * k;
      s.cam.y = p.y - w.y * k;
      s.dirty = true;
    };
    const leave = () => {
      s.hover = -1;
      if (tip.current) tip.current.style.display = "none";
      s.dirty = true;
    };
    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointerleave", leave);
    cv.addEventListener("wheel", wheel, { passive: false });

    const loop = () => {
      s.raf = requestAnimationFrame(loop);
      if (s.alpha > 0.02 && !reduce) {
        step(s);
        s.dirty = true;
      }
      if (!s.dirty) return;
      s.dirty = false;
      draw(ctx, s, dpr);
    };
    s.raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(s.raf);
      ro.disconnect();
      cv.removeEventListener("pointerdown", down);
      cv.removeEventListener("pointermove", move);
      cv.removeEventListener("pointerup", up);
      cv.removeEventListener("pointerleave", leave);
      cv.removeEventListener("wheel", wheel);
    };
  }, []);

  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden bg-[#0b0b0d]">
      <canvas ref={canvas} className="block h-full w-full touch-none" style={{ cursor: "grab" }} />
      <div className="absolute bottom-3 right-3 flex max-h-[60%] w-48 flex-col gap-2 overflow-auto rounded-lg border border-white/10 bg-[#0b0b0d]/90 p-2 text-xs text-zinc-200">
        <div>
          <div className="mb-1 font-semibold uppercase tracking-wide text-zinc-400">{t("graphify.legend.types")}</div>
          {typeCounts.map(([c, info]) => {
            const off = hidden.has(c);
            return (
              <button key={String(c)} type="button" aria-pressed={!off} onClick={() => onToggleCommunity?.(c)} className={`flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-white/10 ${off ? "opacity-40" : ""}`}>
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: typeColor(info.type) }} />
                <span className={`flex-1 truncate ${off ? "line-through" : ""}`}>{info.name}</span>
                <span className="text-zinc-400">{info.n}</span>
              </button>
            );
          })}
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold uppercase tracking-wide text-zinc-400">{t("graphify.legend.title")}</span>
            {hiddenRel.size > 0 && (
              <button type="button" className="text-[11px] text-amber-300 hover:underline" onClick={() => setHiddenRel(new Set())}>
                {t("graphify.legend.reset")}
              </button>
            )}
          </div>
          {relCounts.map(([rel, n]) => {
            const off = hiddenRel.has(rel);
            return (
              <button
                key={rel}
                type="button"
                aria-pressed={!off}
                onClick={() =>
                  setHiddenRel((prev) => {
                    const nx = new Set(prev);
                    if (nx.has(rel)) nx.delete(rel);
                    else nx.add(rel);
                    return nx;
                  })
                }
                className={`flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-white/10 ${off ? "opacity-40" : ""}`}
              >
                <span className="h-0.5 w-4 shrink-0 rounded" style={{ background: relColor(rel) }} />
                <span className={`flex-1 truncate ${off ? "line-through" : ""}`}>{rel || t("graphify.legend.other")}</span>
                <span className="text-zinc-400">{n}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div ref={tip} className="pointer-events-none absolute hidden max-w-[220px] rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg" />
    </div>
  );
}

/** One step of the simulation: grid-based repulsion, springs on the links, a pull to the middle */
function step(s: SimState) {
  const n = s.sim.length;
  if (!n) return;
  const a = s.alpha;
  const cell = 90;
  const grid = new Map<number, number[]>();
  const key = (cx: number, cy: number) => cx * 73856093 ^ cy * 19349663;
  for (let i = 0; i < n; i++) {
    const p = s.sim[i];
    const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell));
    const g = grid.get(k);
    if (g) g.push(i);
    else grid.set(k, [i]);
  }
  for (let i = 0; i < n; i++) {
    const p = s.sim[i];
    const cx = Math.floor(p.x / cell);
    const cy = Math.floor(p.y / cell);
    for (let ox = -1; ox <= 1; ox++)
      for (let oy = -1; oy <= 1; oy++) {
        const g = grid.get(key(cx + ox, cy + oy));
        if (!g) continue;
        for (const j of g) {
          if (j <= i) continue;
          const q = s.sim[j];
          let dx = p.x - q.x;
          let dy = p.y - q.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > cell * cell) continue;
          if (d2 < 0.01) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            d2 = dx * dx + dy * dy + 0.01;
          }
          const f = (400 * a) / d2;
          const d = Math.sqrt(d2);
          const fx = (dx / d) * f * d * 0.02 * 50;
          const fy = (dy / d) * f * d * 0.02 * 50;
          p.vx += fx;
          p.vy += fy;
          q.vx -= fx;
          q.vy -= fy;
        }
      }
  }
  for (const [i, j] of s.edges) {
    const p = s.sim[i];
    const q = s.sim[j];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
    const f = (d - 46) * 0.03 * a;
    p.vx += (dx / d) * f;
    p.vy += (dy / d) * f;
    q.vx -= (dx / d) * f;
    q.vy -= (dy / d) * f;
  }
  for (const p of s.sim) {
    if (p.fixed) continue;
    p.vx += -p.x * 0.004 * a;
    p.vy += -p.y * 0.004 * a;
    p.vx *= 0.82;
    p.vy *= 0.82;
    p.x += Math.max(-30, Math.min(30, p.vx));
    p.y += Math.max(-30, Math.min(30, p.vy));
  }
  s.alpha = Math.max(0, s.alpha * 0.985);
}

function fit(s: SimState) {
  if (!s.sim.length) return;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of s.sim) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const w = Math.max(40, x1 - x0);
  const h = Math.max(40, y1 - y0);
  const k = Math.min(2, Math.min(s.size.w / (w + 80), s.size.h / (h + 80)));
  s.cam.k = k;
  s.cam.x = s.size.w / 2 - ((x0 + x1) / 2) * k;
  s.cam.y = s.size.h / 2 - ((y0 + y1) / 2) * k;
}

function draw(ctx: CanvasRenderingContext2D, s: SimState, dpr: number) {
  const { w, h } = s.size;
  const { nodes, hidden, matches, selectedId, hiddenRel } = s.props;
  const k = s.cam.k;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#0b0b0d";
  ctx.fillRect(0, 0, w, h);
  // very faint dot grid
  const dotPx = 48 * k;
  if (dotPx > 14) {
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    const ox = ((s.cam.x % dotPx) + dotPx) % dotPx;
    const oy = ((s.cam.y % dotPx) + dotPx) % dotPx;
    for (let x = ox; x < w; x += dotPx) for (let y = oy; y < h; y += dotPx) ctx.fillRect(x - 0.5, y - 0.5, 1, 1);
  }

  ctx.translate(s.cam.x, s.cam.y);
  ctx.scale(k, k);
  const x0 = -s.cam.x / k - 40;
  const y0 = -s.cam.y / k - 40;
  const x1 = x0 + w / k + 80;
  const y1 = y0 + h / k + 80;
  const sel = selectedId ? s.index.get(selectedId) ?? -1 : -1;
  const focusSet = new Set<number>();
  const centre = sel >= 0 ? sel : s.hover;
  if (centre >= 0) {
    focusSet.add(centre);
    for (const j of s.adj[centre]) focusSet.add(j);
  }
  const dim = centre >= 0 || matches !== null;
  const lit = (i: number) => (matches ? matches.has(nodes[i].id) : true) && (centre >= 0 ? focusSet.has(i) : true);
  const many = s.edges.length > 2500;
  // line width in world units: about 1.2 px on screen at zoom 1, growing gently, never under 0.8 px
  const lw = Math.max(0.8, Math.min(2, 1.2 * Math.sqrt(k))) / k;
  const labels: { x: number; y: number; text: string; c: string }[] = [];

  // links: straight, thin, solid, coloured by relation, under the nodes
  ctx.lineCap = "butt";
  const draws: { e: number; touches: boolean; on: boolean }[] = [];
  for (let e = 0; e < s.edges.length; e++) {
    const [i, j] = s.edges[e];
    if (hidden.has(nodes[i].community) || hidden.has(nodes[j].community)) continue;
    if (hiddenRel.has(s.rels[e])) continue;
    const p = s.sim[i];
    const q = s.sim[j];
    if ((p.x < x0 && q.x < x0) || (p.x > x1 && q.x > x1) || (p.y < y0 && q.y < y0) || (p.y > y1 && q.y > y1)) continue;
    const touches = centre >= 0 && (i === centre || j === centre);
    const on = centre >= 0 ? touches : matches ? matches.has(nodes[i].id) && matches.has(nodes[j].id) : true;
    draws.push({ e, touches, on });
  }
  // dimmed first, then normal, then highlighted on top
  draws.sort((a, b) => Number(a.touches) * 2 + Number(a.on) - (Number(b.touches) * 2 + Number(b.on)));
  for (const { e, touches, on } of draws) {
    const [i, j] = s.edges[e];
    const p = s.sim[i];
    const q = s.sim[j];
    const c = relColor(s.rels[e]);
    ctx.globalAlpha = touches ? 1 : on ? (dim ? 0.5 : many ? 0.28 : 0.42) : 0.15;
    ctx.strokeStyle = c;
    ctx.fillStyle = c;
    ctx.lineWidth = touches ? lw * 2 : lw;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    const ex = q.x - ux * q.r;
    const ey = q.y - uy * q.r;
    ctx.beginPath();
    ctx.moveTo(p.x + ux * p.r, p.y + uy * p.r);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // small arrowhead toward the target (skipped on dense graphs when zoomed out)
    if (d > q.r + p.r + 6 / k && (!many || touches || k > 0.8)) {
      const al = (touches ? 8 : 5.5) / Math.max(k, 0.6);
      const aw = al * 0.45;
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - ux * al - uy * aw, ey - uy * al + ux * aw);
      ctx.lineTo(ex - ux * al + uy * aw, ey - uy * al - ux * aw);
      ctx.closePath();
      ctx.fill();
    }
    if (touches && s.rels[e]) labels.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, text: s.rels[e], c });
  }
  ctx.globalAlpha = 1;

  // nodes: flat circles with a thin darker outline, coloured by note type
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    if (hidden.has(nd.community)) continue;
    const p = s.sim[i];
    if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
    const on = !dim || lit(i);
    const c = typeColor(nd.file_type);
    ctx.globalAlpha = on ? 1 : 0.15;
    ctx.fillStyle = c;
    ctx.strokeStyle = shade(c);
    ctx.lineWidth = 1 / k;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (i === sel || (matches && matches.has(nd.id))) {
      ctx.strokeStyle = "#fff";
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = 1.5 / k;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + 3 / k, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // labels on a dark pill: big nodes when zoomed out, everything near the focus, more when zoomed in
  const fs = 12 / k;
  ctx.font = `${fs}px "Instrument Sans", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const pill = (x: number, y: number, text: string, fg: string, border?: string) => {
    const tw = ctx.measureText(text).width;
    const px = 4 / k;
    const hh = fs + 4 / k;
    ctx.fillStyle = "rgba(11,11,13,0.88)";
    ctx.beginPath();
    ctx.roundRect(x - tw / 2 - px, y - hh / 2, tw + px * 2, hh, hh / 2);
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1 / k;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.fillText(text, x, y);
  };
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    if (hidden.has(nd.community)) continue;
    const p = s.sim[i];
    const show = (centre >= 0 && focusSet.has(i)) || (matches && matches.has(nd.id)) || (!dim && (k > 1.6 || (k > 0.7 && p.deg >= 6) || p.deg >= 14));
    if (!show) continue;
    const sx = p.x * k + s.cam.x;
    const sy = p.y * k + s.cam.y;
    if (sx < -50 || sx > w + 50 || sy < -20 || sy > h + 20) continue;
    pill(p.x, p.y + p.r + 11 / k, nd.label.length > 38 ? `${nd.label.slice(0, 37)}…` : nd.label, "rgba(244,244,241,0.95)");
  }
  for (const l of labels) pill(l.x, l.y, l.text, l.c, l.c);
  ctx.textBaseline = "alphabetic";
}

/** Darker version of a #rrggbb colour, for the node outline */
function shade(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const f = 0.55;
  return `rgb(${Math.round(((n >> 16) & 255) * f)},${Math.round(((n >> 8) & 255) * f)},${Math.round((n & 255) * f)})`;
}
