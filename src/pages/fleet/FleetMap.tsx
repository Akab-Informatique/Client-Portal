import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./fleet-map.css";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { toneOf, type LatLon, type MapVehicle, type Zone } from "./types";

export type FleetMapProps = {
  vehicles: MapVehicle[];
  zones: Zone[];
  /** a day's track, drawn as a gold line (fits the view when it changes) */
  path?: LatLon[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  /** click-to-place: shows a circle of radiusM that follows the click and calls onPick */
  pickMode?: { radiusM: number; onPick(p: LatLon): void };
  className?: string;
};

const GOLD = "#ffce1a";
const BLUE = "#60a5fa";

function pinIcon(v: MapVehicle, selected: boolean, label: string): L.DivIcon {
  const el = document.createElement("div");
  el.className = `fleet-pin ${toneOf(v)}${v.silentSince ? " silent" : ""}${selected ? " selected" : ""}`;
  for (const c of ["ring", "dot"]) {
    const s = document.createElement("span");
    s.className = c;
    el.appendChild(s);
  }
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = label;
  el.appendChild(tag);
  return L.divIcon({ html: el, className: "", iconSize: [26, 26], iconAnchor: [13, 13] });
}

/** Imperative Leaflet wrapper: OSM tiles, local markers, zones, one path, optional click-to-place. Destroyed on unmount. */
export function FleetMap({ vehicles, zones, path, selectedId, onSelect, pickMode, className }: FleetMapProps) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ pins: L.LayerGroup; zones: L.LayerGroup; path: L.LayerGroup; pick: L.LayerGroup } | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const fitted = useRef(false);
  const attributionRef = useRef(t("fleet.attribution"));
  // the latest callbacks, so the map and its handlers are created once
  const cb = useRef({ onSelect, pickMode });
  cb.current = { onSelect, pickMode };

  useEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current, { center: [46.2, -73.6], zoom: 8, zoomControl: true, attributionControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: attributionRef.current }).addTo(m);
    layers.current = { zones: L.layerGroup().addTo(m), path: L.layerGroup().addTo(m), pins: L.layerGroup().addTo(m), pick: L.layerGroup().addTo(m) };
    m.on("click", (e: L.LeafletMouseEvent) => {
      const p = cb.current.pickMode;
      if (!p) return;
      p.onPick({ lat: e.latlng.lat, lon: e.latlng.lng });
    });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(host.current);
    const markerMap = markers.current;
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      layers.current = null;
      markerMap.clear();
      fitted.current = false;
    };
  }, []);

  // vehicles: markers are updated in place (position, icon), added when new and removed when gone
  useEffect(() => {
    const l = layers.current;
    const m = map.current;
    if (!l || !m) return;
    const seen = new Set<string>();
    const pts: L.LatLngTuple[] = [];
    for (const v of vehicles) {
      if (!v.state || v.state.lat == null || v.state.lon == null) continue; // no fix yet: nothing to draw
      const ll: L.LatLngTuple = [v.state.lat, v.state.lon];
      pts.push(ll);
      seen.add(v.id);
      const icon = pinIcon(v, v.id === selectedId, v.name);
      const have = markers.current.get(v.id);
      if (have) {
        have.setLatLng(ll);
        have.setIcon(icon);
      } else {
        const mk = L.marker(ll, { icon, keyboard: false, title: v.name });
        mk.on("click", () => cb.current.onSelect?.(v.id));
        mk.addTo(l.pins);
        markers.current.set(v.id, mk);
      }
    }
    for (const [id, mk] of markers.current) {
      if (!seen.has(id)) {
        mk.remove();
        markers.current.delete(id);
      }
    }
    if (!fitted.current && pts.length && !path?.length) {
      fitted.current = true;
      m.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 15 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicles, selectedId]);

  // center on the chosen vehicle
  useEffect(() => {
    const v = vehicles.find((x) => x.id === selectedId);
    if (v?.state && v.state.lat != null && v.state.lon != null && map.current) map.current.panTo([v.state.lat, v.state.lon], { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // zones
  useEffect(() => {
    const l = layers.current;
    if (!l) return;
    l.zones.clearLayers();
    for (const z of zones) {
      if (z.active === false) continue;
      const color = z.kind === "home" ? BLUE : GOLD;
      L.circle([z.lat, z.lon], { radius: z.radiusM, color, weight: 2, opacity: 0.9, fillColor: color, fillOpacity: 0.12, interactive: false }).addTo(l.zones);
    }
  }, [zones]);

  // a day's track
  useEffect(() => {
    const l = layers.current;
    const m = map.current;
    if (!l || !m) return;
    l.path.clearLayers();
    if (!path || path.length === 0) return;
    const pts = path.map((p): L.LatLngTuple => [p.lat, p.lon]);
    L.polyline(pts, { color: GOLD, weight: 4, opacity: 0.9 }).addTo(l.path);
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    L.circleMarker(first, { radius: 6, color: "#0a0a0b", weight: 2, fillColor: "#34d399", fillOpacity: 1, interactive: false }).addTo(l.path);
    L.circleMarker(last, { radius: 6, color: "#0a0a0b", weight: 2, fillColor: GOLD, fillOpacity: 1, interactive: false }).addTo(l.path);
    m.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 17 });
  }, [path]);

  // pick mode: cursor and the preview circle at the last click
  const radiusM = pickMode?.radiusM;
  const picking = Boolean(pickMode);
  useEffect(() => {
    host.current?.classList.toggle("fleet-picking", picking);
    if (!picking) layers.current?.pick.clearLayers();
  }, [picking]);
  useEffect(() => {
    const l = layers.current;
    if (!l || radiusM == null) return;
    l.pick.eachLayer((c) => (c as L.Circle).setRadius?.(radiusM));
  }, [radiusM]);
  useEffect(() => {
    const m = map.current;
    const l = layers.current;
    if (!m || !l || !pickMode) return;
    const h = (e: L.LeafletMouseEvent) => {
      l.pick.clearLayers();
      L.circle(e.latlng, { radius: cb.current.pickMode?.radiusM ?? 100, color: "#60a5fa", weight: 2, fillColor: "#60a5fa", fillOpacity: 0.15, dashArray: "6 6", interactive: false }).addTo(l.pick);
    };
    m.on("click", h);
    return () => {
      m.off("click", h);
    };
  }, [picking]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className={cn("fleet-map z-0 h-full min-h-[320px] w-full overflow-hidden rounded-2xl border border-border", className)} role="application" aria-label={t("fleet.title")} />;
}
