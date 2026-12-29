// Real street map (OpenStreetMap data, CARTO "Voyager" style) with pickup,
// destination, route and top-down vehicle icons.
import { useEffect, useRef, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { LatLng } from '@/lib/geo';
import { DOUALA_CENTER, type MapVehicle } from '@/lib/live-map';
import { ahead, glide, spot, type Road, type Spot } from '@/lib/road';
import { radarHtml, radarSize, vehicleHtml } from '@/lib/map-art';

// Map images. CARTO's modern "Voyager" style needs a free key
// (https://carto.com/basemaps/apikey/) in VITE_CARTO_KEY; without one the
// standard OpenStreetMap images are used so the map always works.
// VITE_MAP_TILE_URL overrides both (any {z}/{x}/{y} provider).
const CARTO_KEY = (import.meta.env.VITE_CARTO_KEY as string | undefined)?.trim();
const CUSTOM_TILES = (import.meta.env.VITE_MAP_TILE_URL as string | undefined)?.trim();
const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const TILES = CUSTOM_TILES
  ? { url: CUSTOM_TILES, attribution: OSM, subdomains: 'abc', modern: true }
  : CARTO_KEY
    ? { url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_KEY)}`,
        attribution: `${OSM} &copy; <a href="https://carto.com/attributions">CARTO</a>`, subdomains: 'abc', modern: true }
    : { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: OSM, subdomains: 'abc', modern: false };

function vehicleIcon(v: MapVehicle, radarAt: LatLng | null): L.DivIcon {
  return L.divIcon({ className: 'mbx-vehicle', html: vehicleHtml(v, radarAt), iconSize: [40, 40], iconAnchor: [20, 20] });
}

const pinIcon = (color: string, label: string) => L.divIcon({
  className: 'mbx-pin',
  html: `<div class="mbx-pin-dot" style="--c:${color}"><span>${label}</span></div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});

/** Gentle arc between two points, so the route reads as a route. */
function arc(a: LatLng, b: LatLng): L.LatLngExpression[] {
  const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  const ctrl = { lat: mid.lat + dx * 0.18, lng: mid.lng - dy * 0.18 };
  const pts: L.LatLngExpression[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    pts.push([
      (1 - t) ** 2 * a.lat + 2 * (1 - t) * t * ctrl.lat + t ** 2 * b.lat,
      (1 - t) ** 2 * a.lng + 2 * (1 - t) * t * ctrl.lng + t ** 2 * b.lng,
    ]);
  }
  return pts;
}

interface LiveMapProps {
  pickup?: LatLng | null;
  destination?: LatLng | null;
  /** Stops still to be made, in order: numbered, with the way from one to the next. */
  via?: LatLng[];
  vehicles?: MapVehicle[];
  /** Radius in km of the radar turning around the pickup, while drivers are looked for. */
  radarKm?: number | null;
  /** The street route of the driver: drawn, and followed by the vehicle. */
  road?: Road | null;
  /** Minutes for the nearest vehicle, above the pickup. */
  etaMin?: number | null;
  /** A bus line: its stops in order, joined by a line. */
  stops?: Array<LatLng & { name: string }>;
  chosenStop?: number | null;
  onStop?: (index: number) => void;
  /** Tap on the map (team: place a stop). */
  onPick?: (p: LatLng) => void;
  className?: string;
}

const stopIcon = (n: number, on: boolean) => L.divIcon({
  className: 'mbx-stop',
  html: `<span style="display:flex;align-items:center;justify-content:center;width:${on ? 26 : 18}px;height:${on ? 26 : 18}px;margin:${on ? 5 : 9}px;border-radius:99px;border:3px solid ${on ? '#A8861B' : '#1D4ED8'};background:#fff;color:#0F172A;font:700 ${on ? 11 : 9}px/1 system-ui;box-shadow:0 1px 4px rgba(15,23,42,.35)">${n}</span>`,
  iconSize: [36, 36],
  iconAnchor: [18, 18],
});

export function LiveMap({ pickup, destination, via, vehicles = [], radarKm = null, road = null, etaMin = null, stops, chosenStop = null, onStop, onPick, className = '' }: LiveMapProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ route: L.LayerGroup; vehicles: L.LayerGroup } | null>(null);

  // Create the map once.
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: false })
      .setView([DOUALA_CENTER.lat, DOUALA_CENTER.lng], 13);
    L.tileLayer(TILES.url, { attribution: TILES.attribution, maxZoom: 19, subdomains: TILES.subdomains, className: TILES.modern ? '' : 'mbx-osm' }).addTo(m);
    L.control.zoom({ position: 'bottomright' }).addTo(m);
    m.attributionControl.setPrefix(false);
    layers.current = { route: L.layerGroup().addTo(m), vehicles: L.layerGroup().addTo(m) };
    map.current = m;
    // The container can resize with the layout (sticky column, mobile).
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; layers.current = null; };
  }, []);

  const viaKey = (via ?? []).map((v) => `${v.lat},${v.lng}`).join('|');
  // Pickup, destination and route; keep everything in view.
  const pLat = pickup?.lat, pLng = pickup?.lng, dLat = destination?.lat, dLng = destination?.lng;
  useEffect(() => {
    const m = map.current;
    const g = layers.current?.route;
    if (!m || !g) return;
    g.clearLayers();
    const a = pLat != null && pLng != null ? { lat: pLat, lng: pLng } : null;
    const b = dLat != null && dLng != null ? { lat: dLat, lng: dLng } : null;
    if (a && b && !road && !viaKey) {
      const line = arc(a, b);
      L.polyline(line, { color: '#0F172A', weight: 7, opacity: 0.12, lineCap: 'round' }).addTo(g);
      L.polyline(line, { color: '#047857', weight: 4, opacity: 0.95, lineCap: 'round', dashArray: '1 8' }).addTo(g);
    }
    if (a) L.marker([a.lat, a.lng], { icon: pinIcon('#047857', 'A'), keyboard: false }).addTo(g);
    if (b) L.marker([b.lat, b.lng], { icon: pinIcon('#A8861B', 'B'), keyboard: false }).addTo(g);
    m.invalidateSize({ pan: false }); // the page may have just shown the map
    if (radarKm && a) return; // the radar chooses the view
    if (road) return; // the driver does
    if (a && b) m.fitBounds(L.latLngBounds([[a.lat, a.lng], [b.lat, b.lng]]), { padding: [60, 60], maxZoom: 16 });
    else if (a) m.setView([a.lat, a.lng], 15);
    else if (b) m.setView([b.lat, b.lng], 15);
  }, [pLat, pLng, dLat, dLng, radarKm, Boolean(road), Boolean(viaKey)]);

  // Stops on the way. The street route goes to the first; the rest is drawn thinner until the car gets there.
  useEffect(() => {
    const m = map.current;
    if (!m || !viaKey) return;
    const g = L.layerGroup().addTo(m);
    const pts = viaKey.split('|').map((x) => x.split(',').map(Number) as [number, number]);
    const rest = [...(!road && pLat != null && pLng != null ? [[pLat, pLng] as [number, number]] : []), ...pts, ...(dLat != null && dLng != null ? [[dLat, dLng] as [number, number]] : [])];
    if (rest.length > 1) L.polyline(rest, { color: '#A8861B', weight: 3, opacity: 0.85, lineCap: 'round', dashArray: '2 8' }).addTo(g);
    pts.forEach((p, i) => L.marker(p, { icon: pinIcon('#7A5F0B', String(i + 1)), keyboard: false, interactive: false, zIndexOffset: 200 }).addTo(g));
    if (!road && !radarKm && rest.length > 1) m.fitBounds(L.latLngBounds(rest), { padding: [60, 60], maxZoom: 16 });
    return () => { g.remove(); };
  }, [viaKey, pLat, pLng, dLat, dLng, radarKm, Boolean(road)]);

  // The radar: a circle of the true size on the ground, drawn again when the zoom changes.
  useEffect(() => {
    const m = map.current;
    if (!m || !radarKm || pLat == null || pLng == null) return;
    let mark: L.Marker | null = null;
    const draw = () => {
      mark?.remove();
      const px = Math.min(1600, radarSize(radarKm, pLat, m.getZoom()));
      mark = L.marker([pLat, pLng], { icon: L.divIcon({ className: 'mbx-radar-box', html: radarHtml(), iconSize: [px, px], iconAnchor: [px / 2, px / 2] }), interactive: false, keyboard: false, zIndexOffset: -2000 }).addTo(m);
    };
    m.on('zoomend', draw);
    m.invalidateSize({ pan: false });
    m.fitBounds(L.latLng(pLat, pLng).toBounds(radarKm * 2000), { padding: [8, 8], animate: false });
    draw();
    return () => { m.off('zoomend', draw); mark?.remove(); };
  }, [radarKm, pLat, pLng]);
  useEffect(() => {
    const m = map.current;
    if (!m || !etaMin || pLat == null || pLng == null) return;
    const mark = L.marker([pLat, pLng], { icon: L.divIcon({ className: '', html: `<span class="mbx-eta">${Math.round(etaMin)} min</span>`, iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(m);
    return () => { mark.remove(); };
  }, [etaMin, pLat, pLng]);

  // Bus line and its stops. Numbers and lines are ours; names go in as text only.
  const taps = useRef({ onStop, onPick });
  taps.current = { onStop, onPick };
  const path = stops?.map((s) => `${s.lat},${s.lng},${s.name}`).join('|');
  const fitted = useRef(false);
  useEffect(() => {
    const m = map.current;
    if (!m || !stops) return;
    const g = L.layerGroup().addTo(m);
    const pts = stops.map((s): L.LatLngTuple => [s.lat, s.lng]);
    L.polyline(pts, { color: '#ffffff', weight: 8, opacity: 0.9, lineJoin: 'round' }).addTo(g);
    L.polyline(pts, { color: '#1D4ED8', weight: 4, opacity: 0.9, lineJoin: 'round' }).addTo(g);
    stops.forEach((s, i) => {
      L.marker([s.lat, s.lng], { icon: stopIcon(i + 1, i === chosenStop), title: s.name, alt: s.name, zIndexOffset: i === chosenStop ? 500 : 0 })
        .on('click', () => taps.current.onStop?.(i)).addTo(g);
    });
    // The view follows the line, not every tap or move of a stop.
    if (!fitted.current && pts.length > 0) {
      fitted.current = true;
      if (pts.length === 1) m.setView(pts[0], 11); else m.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 15 });
    }
    return () => { g.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, chosenStop]);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const pick = (e: L.LeafletMouseEvent) => taps.current.onPick?.({ lat: e.latlng.lat, lng: e.latlng.lng });
    m.on('click', pick);
    return () => { m.off('click', pick); };
  }, []);

  // Vehicles around: placed. The driver of the trip: see below.
  const others = vehicles.filter((v) => !v.assigned);
  const key = others.map((v) => `${v.lat},${v.lng},${v.heading},${v.kind},${v.full ? 1 : 0}`).join('|');
  useEffect(() => {
    const g = layers.current?.vehicles;
    if (!g) return;
    g.clearLayers();
    for (const v of others) {
      L.marker([v.lat, v.lng], { icon: vehicleIcon(v, radarKm && pLat != null && pLng != null ? { lat: pLat, lng: pLng } : null), keyboard: false, zIndexOffset: v.kind === 'bus' ? 1000 : 0, interactive: false }).addTo(g);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, radarKm, pLat, pLng]);

  // The driver of the trip drives along the street, from one position to the next.
  const mine = vehicles.find((v) => v.assigned);
  const car = useRef<{ mark: L.Marker; now: Spot; kind: string } | null>(null);
  const lines = useRef<{ back: L.Polyline; done: L.Polyline; left: L.Polyline } | null>(null);
  const [moved, setMoved] = useState(false);
  const follow = useRef(true);
  follow.current = !moved;
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const stop = () => setMoved(true);
    m.on('dragstart', stop);
    return () => { m.off('dragstart', stop); };
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m || !road) return;
    const all = road.pts.map((p): L.LatLngTuple => [p.lat, p.lng]);
    const round = { lineCap: 'round', lineJoin: 'round', interactive: false } as const;
    lines.current = {
      back: L.polyline(all, { ...round, color: '#ffffff', weight: 10, opacity: 0.95 }).addTo(m),
      done: L.polyline(all, { ...round, color: '#A8B3C2', weight: 5, opacity: 0.9 }).addTo(m),
      left: L.polyline(all, { ...round, color: '#047857', weight: 6, opacity: 1 }).addTo(m),
    };
    const credit = 'Routes: <a href="https://routing.openstreetmap.de/about.html">FOSSGIS</a>';
    m.attributionControl.addAttribution(credit);
    if (car.current) car.current.now = spot(car.current.now, road);
    return () => { const l = lines.current; lines.current = null; l?.back.remove(); l?.done.remove(); l?.left.remove(); if (map.current) m.attributionControl.removeAttribution(credit); };
  }, [road]);
  const spotKey = mine ? `${mine.lat},${mine.lng},${mine.kind}` : '';
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!mine) { car.current?.mark.remove(); car.current = null; return; }
    const to = spot(mine, road);
    if (!car.current || car.current.kind !== mine.kind) {
      car.current?.mark.remove();
      car.current = { kind: mine.kind, now: to, mark: L.marker([to.lat, to.lng], { icon: vehicleIcon({ ...mine, heading: to.heading }, null), keyboard: false, zIndexOffset: 1500, interactive: false }).addTo(m) };
    }
    const c = car.current, step = glide(c.now, to, road);
    const show = (s: Spot, line: boolean) => {
      c.now = s; c.mark.setLatLng([s.lat, s.lng]);
      const turned = c.mark.getElement()?.querySelector<HTMLElement>('[data-turn]');
      if (turned) turned.style.transform = `rotate(${Math.round(s.heading)}deg)`;
      if (line && road && s.d !== null) lines.current?.left.setLatLngs(ahead(road, s.d).map((p): L.LatLngTuple => [p.lat, p.lng]));
    };
    // The view keeps the vehicle and what is left to drive, unless the person moved the map.
    if (follow.current) {
      const left = road && to.d !== null ? ahead(road, to.d) : [to, ...(pLat != null && pLng != null ? [{ lat: pLat, lng: pLng }] : []), ...(pLat == null && dLat != null && dLng != null ? [{ lat: dLat, lng: dLng }] : [])];
      m.invalidateSize({ pan: false });
      m.fitBounds(L.latLngBounds([c.now, ...left].map((p): L.LatLngTuple => [p.lat, p.lng])), { paddingTopLeft: [44, 64], paddingBottomRight: [44, 44], maxZoom: 17 });
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { show(step(1), true); return; }
    // Positions come every five seconds: the move lasts as long, so the vehicle never stops in between.
    const began = performance.now();
    let frame = 0, drawn = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - began) / 5000), line = t === 1 || now - drawn > 160;
      if (line) drawn = now;
      show(step(t), line);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotKey, road, pLat, pLng, dLat, dLng, moved]);

  return (
    <>
      <div ref={el} className={`mbx-map h-full w-full ${className}`} role={stops ? 'region' : 'img'} aria-label={stops ? 'Map of the bus line' : 'Map of your trip'} />
      {mine && moved && <button type="button" onClick={() => setMoved(false)} className="absolute bottom-3 left-3 z-[500] flex min-h-[44px] items-center gap-2 rounded-full bg-white px-4 text-[13px] font-semibold text-[#047857] shadow-[0_3px_12px_rgba(15,23,42,0.22)]"><LocateFixed size={16} /> <span>Follow the driver</span></button>}
    </>
  );
}
