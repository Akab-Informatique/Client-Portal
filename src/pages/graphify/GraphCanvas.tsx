import { useEffect, useRef } from "react";

export type GNode = { id: string; label: string; community: number | null; community_name: string; file_type: string; source_file: string };
export type GLink = { source: string; target: string; relation: string; confidence: string };

/** Colours that read on the dark theme; community n takes PALETTE[n % length] */
export const PALETTE = ["#f5b82e", "#4cc9f0", "#e56b9f", "#7bd88f", "#b28dff", "#ff8a4c", "#5ee0c4", "#e8e06a", "#6c9bff", "#ff6b6b", "#c3a6ff", "#9bd14f"];
export const colorOf = (c: number | null) => (c === null ? "#8a8a93" : PALETTE[((c % PALETTE.length) + PALETTE.length) % PALETTE.length]);

type SimState = { sim: Sim[]; index: Map<string, number>; edges: [number, number][]; adj: number[][]; cam: { x: number; y: number; k: number }; alpha: number; hover: number; drag: null | { type: "pan" | "node"; i: number; sx: number; sy: number; cx: number; cy: number; moved: boolean }; size: { w: number; h: number }; props: Props; raf: number; dirty: boolean };
type Sim = { x: number; y: number; vx: number; vy: number; r: number; deg: number; fixed: boolean };

type Props = {
  nodes: GNode[];
  links: GLink[];
  hidden: Set<number | null>;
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
export function GraphCanvas({ nodes, links, hidden, matches, selectedId, focus, resetTick, onSelect }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef<SimState>({
    sim: [] as Sim[],
    index: new Map<string, number>(),
    edges: [] as [number, number][],
    adj: [] as number[][],
    cam: { x: 0, y: 0, k: 1 },
    alpha: 1,
    hover: -1,
    drag: null as null | { type: "pan" | "node"; i: number; sx: number; sy: number; cx: number; cy: number; moved: boolean },
    size: { w: 600, h: 400 },
    props: null as unknown as Props,
    raf: 0,
    dirty: true,
  });
  state.current.props = { nodes, links, hidden, matches, selectedId, focus, resetTick, onSelect };
  const tip = useRef<HTMLDivElement>(null);

  // build the simulation when the data changes
  useEffect(() => {
    const s = state.current;
    const n = nodes.length;
    s.index = new Map(nodes.map((nd, i) => [nd.id, i]));
    s.edges = [];
    s.adj = nodes.map(() => []);
    for (const l of links) {
      const a = s.index.get(l.source);
      const b = s.index.get(l.target);
      if (a === undefined || b === undefined || a === b) continue;
      s.edges.push([a, b]);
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
  }, [hidden, matches, selectedId]);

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

    let last = 0;
    const loop = (now: number) => {
      s.raf = requestAnimationFrame(loop);
      if (s.alpha > 0.02 && !reduce) {
        step(s);
        s.dirty = true;
      }
      // keep the light pulses and the breathing moving (about 40 pictures a second), but not in a hidden tab
      if (!reduce && !document.hidden && s.edges.length <= 6000 && now - last > 25) s.dirty = true;
      if (!s.dirty) return;
      s.dirty = false;
      last = now;
      draw(ctx, s, dpr, now, reduce);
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

const spriteCache = new Map<string, HTMLCanvasElement>();
/** Soft round glow of one colour, drawn once and stamped for every node */
function glowSprite(color: string) {
  let c = spriteCache.get(color);
  if (c) return c;
  c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, color + "ff");
  gr.addColorStop(0.18, color + "99");
  gr.addColorStop(0.45, color + "30");
  gr.addColorStop(1, color + "00");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  spriteCache.set(color, c);
  return c;
}

function draw(ctx: CanvasRenderingContext2D, s: SimState, dpr: number, now: number, reduce: boolean) {
  const { w, h } = s.size;
  const { nodes, hidden, matches, selectedId } = s.props;
  const k = s.cam.k;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#0b0b0d";
  ctx.fillRect(0, 0, w, h);
  // dot field that pans and zooms with the graph, faded when too dense
  const dotPx = 48 * k;
  if (dotPx > 10) {
    const a = Math.min(0.2, (dotPx - 10) / 120);
    ctx.fillStyle = `rgba(255,226,74,${a})`;
    const ox = ((s.cam.x % dotPx) + dotPx) % dotPx;
    const oy = ((s.cam.y % dotPx) + dotPx) % dotPx;
    for (let x = ox; x < w; x += dotPx) for (let y = oy; y < h; y += dotPx) ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
  }
  // vignette
  const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
  vg.addColorStop(0, "rgba(11,11,13,0)");
  vg.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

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
  const t = now / 1000;
  const many = s.edges.length > 2500;
  const col = (i: number) => colorOf(nodes[i].community);

  // links: gradient from one community colour to the other, light adds up where they cross
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  const particles: { x: number; y: number; c: string; a: number }[] = [];
  const pCap = k < 0.5 ? 150 : 500;
  for (let e = 0; e < s.edges.length; e++) {
    const [i, j] = s.edges[e];
    if (hidden.has(nodes[i].community) || hidden.has(nodes[j].community)) continue;
    const p = s.sim[i];
    const q = s.sim[j];
    if ((p.x < x0 && q.x < x0) || (p.x > x1 && q.x > x1) || (p.y < y0 && q.y < y0) || (p.y > y1 && q.y > y1)) continue;
    const touches = centre >= 0 && (i === centre || j === centre);
    const on = centre >= 0 ? touches : matches ? matches.has(nodes[i].id) && matches.has(nodes[j].id) : true;
    const base = touches ? 0.95 : on ? (dim ? 0.55 : many ? 0.2 : 0.3) : 0.04;
    const ca = col(i);
    const cb = col(j);
    if (many && !touches) {
      ctx.strokeStyle = ca;
    } else {
      const g = ctx.createLinearGradient(p.x, p.y, q.x, q.y);
      g.addColorStop(0, ca);
      g.addColorStop(1, cb);
      ctx.strokeStyle = g;
    }
    if (touches || (on && !many && s.edges.length < 1200)) {
      // soft halo pass
      ctx.globalAlpha = base * (touches ? 0.28 : 0.1);
      ctx.lineWidth = (touches ? 6 : 4) / k;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    ctx.globalAlpha = base;
    ctx.lineWidth = (touches ? 1.8 : 0.9) / k;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
    if (!reduce && on && particles.length < pCap && (touches || !dim) && (touches || e % (k < 0.5 ? 4 : 2) === 0)) {
      const ph = (t * (touches ? 0.45 : 0.22) + ((e * 0.61803) % 1)) % 1;
      particles.push({ x: p.x + (q.x - p.x) * ph, y: p.y + (q.y - p.y) * ph, c: ph < 0.5 ? ca : cb, a: touches ? 1 : 0.7 });
    }
  }
  // travelling light pulses (data flowing along the links)
  for (const pt of particles) {
    ctx.globalAlpha = pt.a * 0.55;
    const r = 5 / k;
    ctx.drawImage(glowSprite(pt.c), pt.x - r, pt.y - r, r * 2, r * 2);
    ctx.globalAlpha = pt.a;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 0.9 / k, 0, Math.PI * 2);
    ctx.fill();
  }

  // nodes: glowing halo, coloured core, hot centre
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    if (hidden.has(nd.community)) continue;
    const p = s.sim[i];
    if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
    const on = !dim || lit(i);
    const c = colorOf(nd.community);
    const isSel = i === sel;
    const breathe = isSel && !reduce ? 1 + 0.18 * Math.sin(t * 2.4) : 1;
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = on ? (isSel ? 0.95 : 0.7) : 0.08;
    const hr = p.r * (isSel ? 4.2 : 3.2) * breathe;
    ctx.drawImage(glowSprite(c), p.x - hr, p.y - hr, hr * 2, hr * 2);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = on ? 1 : 0.2;
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    // thin halo ring
    ctx.strokeStyle = c;
    ctx.globalAlpha = on ? 0.55 : 0.1;
    ctx.lineWidth = 1 / k;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 2.5 / k + (p.r > 8 ? 1 : 0), 0, Math.PI * 2);
    ctx.stroke();
    if (isSel || (matches && matches.has(nd.id))) {
      ctx.strokeStyle = "#fff";
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.6 / k;
      ctx.beginPath();
      ctx.arc(p.x, p.y, (p.r + 5 / k) * (isSel ? breathe : 1), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  // labels: big nodes when zoomed out, everything near the focus, more when zoomed in
  ctx.font = `${12 / k}px "Instrument Sans", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(244,244,241,0.95)";
  ctx.shadowColor = "rgba(255,206,26,0.55)";
  ctx.shadowBlur = 6;
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    if (hidden.has(nd.community)) continue;
    const p = s.sim[i];
    const show = (centre >= 0 && focusSet.has(i)) || (matches && matches.has(nd.id)) || (!dim && (k > 1.6 || (k > 0.7 && p.deg >= 6) || p.deg >= 14));
    if (!show) continue;
    const sx = p.x * k + s.cam.x;
    const sy = p.y * k + s.cam.y;
    if (sx < -50 || sx > w + 50 || sy < -20 || sy > h + 20) continue;
    ctx.fillText(nd.label.length > 38 ? `${nd.label.slice(0, 37)}…` : nd.label, p.x, p.y + p.r + 12 / k);
  }
  ctx.shadowBlur = 0;
}
