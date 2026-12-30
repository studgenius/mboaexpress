// The city in front of the team: who drives, who waits, where people usually ask at this hour. The clock below
// can be turned to see the coming hours; the app then says where a driver is missing.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bus, CarFront, CirclePause, CirclePlay, Flame, Loader2, Maximize2, Minimize2, Route, Store } from 'lucide-react';
import { WEEK } from '@/lib/cube-sets';
import { say } from '@/lib/cube-sets';
import { formatXaf } from '@/lib/utils';
import { supabase } from '@/lib/supabase';
import { translate } from '@/i18n';

interface LiveDriver { id: string; name: string; plate: string | null; kind: 'moto' | 'car' | 'private'; lat: number; lng: number; old: number; state: string; rating: number | null }
interface LiveTrip { id: string; service: string; status: string; from: string; to: string; a: [number, number]; b: [number | null, number | null]; driver: string | null; fare: number; min: number }
export interface Live { at: string; drivers: LiveDriver[]; trips: LiveTrip[]; shops: { name: string; category: string; lat: number; lng: number; open: boolean }[]; buses: { name: string; lat: number; lng: number }[]; sos: number; errands: number; complaints: number; today: { asked: number; done: number; lost: number; fare: number } }
type Heat = [number, number, number, number, number, number, number, string][];
type Layer = 'drivers' | 'trips' | 'heat' | 'shops' | 'buses';

const TILE = (import.meta.env.VITE_MAP_TILE_URL as string | undefined)?.trim() || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const KIND = { moto: '#2FA3B5', car: '#34D399', private: '#9B73F0' }, km = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180)) * 111;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const dot = (c: string, live: boolean, size = 14) => L.divIcon({ className: '', html: `<span class="obs-dot${live ? ' live' : ''}" style="--c:${c};width:${size}px;height:${size}px"></span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });

/** The figures of the moment, every ten seconds while the page is looked at. */
export function useLive() {
  const [live, setLive] = useState<Live | null>(null), [failed, setFailed] = useState(false);
  const load = useCallback(async () => { if (document.visibilityState !== 'visible') return; const { data, error } = await supabase.rpc('admin_live'); if (error || !data) setFailed(true); else { setLive(data as Live); setFailed(false); } }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 10_000); document.addEventListener('visibilitychange', load); return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', load); }; }, [load]);
  return { live, failed };
}

export function ControlMap({ live }: { live: Live | null }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), g = useRef<Record<Layer, L.LayerGroup> | null>(null), framed = useRef(false), marks = useRef(new Map<string, L.Marker>());
  const [on, setOn] = useState<Record<Layer, boolean>>({ drivers: true, trips: true, heat: true, shops: false, buses: true }), [heat, setHeat] = useState<Heat>([]), [full, setFull] = useState(false);
  const now = new Date(), [dow, setDow] = useState(((now.getDay() + 6) % 7) + 1), [hour, setHour] = useState(now.getHours()), [play, setPlay] = useState(false);
  useEffect(() => { void supabase.rpc('admin_heat', { p_days: 60 }).then(({ data }) => setHeat((data as Heat | null) ?? [])); }, []);
  useEffect(() => { if (!play) return; const t = window.setInterval(() => setHour((h) => (h + 1) % 24), 900); return () => window.clearInterval(t); }, [play]);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, scrollWheelZoom: false }).setView([4.05, 9.72], 12);
    L.tileLayer(TILE, { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19 }).addTo(m); L.control.zoom({ position: 'bottomright' }).addTo(m); m.attributionControl.setPrefix(false);
    g.current = { heat: L.layerGroup().addTo(m), trips: L.layerGroup().addTo(m), shops: L.layerGroup().addTo(m), buses: L.layerGroup().addTo(m), drivers: L.layerGroup().addTo(m) }; map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current); const kept = marks.current;
    return () => { ro.disconnect(); m.remove(); map.current = null; g.current = null; framed.current = false; kept.clear(); };
  }, []);

  // Usual requests of this day and this hour, neighbours included: one hour alone would be too thin.
  const cells = useMemo(() => {
    const m = new Map<string, { at: [number, number]; n: number; lost: number; name: string }>();
    for (const [la, ln, d, h, n, lost, , name] of heat) { const far = Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour)); if (far > 1) continue; const w = (d === dow ? 1 : (d > 5) === (dow > 5) ? 0.35 : 0) * (far ? 0.5 : 1); if (!w) continue; const k = `${la}|${ln}`, c = m.get(k) ?? { at: [Number(la), Number(ln)], n: 0, lost: 0, name }; c.n += n * w; c.lost += lost * w; m.set(k, c); }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [heat, dow, hour]);
  const free = useMemo(() => (live?.drivers ?? []).filter((d) => d.state === 'free'), [live]);
  // Where people ask and nobody is near.
  const gaps = useMemo(() => { const max = cells[0]?.n ?? 0, seen = new Set<string>(); return cells.filter((c) => c.n >= max * 0.3 && !free.some((d) => km([d.lat, d.lng], c.at) < 1.5) && !seen.has(c.name) && seen.add(c.name)).slice(0, 3); }, [cells, free]);

  useEffect(() => { const m = map.current, l = g.current; if (!m || !l) return; (Object.keys(on) as Layer[]).forEach((k) => { if (on[k]) l[k].addTo(m); else l[k].remove(); }); }, [on]);
  useEffect(() => {
    const l = g.current?.heat; if (!l) return; l.clearLayers(); const max = cells[0]?.n ?? 1;
    cells.slice(0, 160).forEach((c) => { const k = c.n / max; L.circle(c.at, { radius: 260 + 640 * Math.sqrt(k), stroke: false, fillColor: c.lost / c.n > 0.3 ? '#F0845C' : '#E9C46A', fillOpacity: 0.12 + 0.42 * k }).bindTooltip(`${esc(c.name)} · ${Math.round(c.n)} ${esc(translate('usual requests'))}`).addTo(l); });
  }, [cells]);
  useEffect(() => {
    const l = g.current, m = map.current; if (!l || !m || !live) return;
    // Vehicles glide from one position to the next.
    const alive = new Set(live.drivers.map((d) => d.id)); for (const [id, k] of marks.current) if (!alive.has(id)) { k.remove(); marks.current.delete(id); }
    for (const d of live.drivers) {
      const c = d.state === 'free' ? KIND[d.kind] : '#4B8BF4', icon = dot(d.old > 15 ? '#6B7F76' : c, d.state === 'free' && d.old <= 15), tip = `<b>${esc(d.name)}</b>${d.plate ? ` · ${esc(d.plate)}` : ''}<br>${esc(translate(d.state === 'free' ? 'Free' : d.state === 'errand' ? 'On an errand' : 'On a trip'))}${d.old > 5 ? ` · ${d.old} min` : ''}`, k = marks.current.get(d.id);
      if (k) { k.setLatLng([d.lat, d.lng]).setIcon(icon).setTooltipContent(tip); } else marks.current.set(d.id, L.marker([d.lat, d.lng], { icon, keyboard: false }).bindTooltip(tip).addTo(l.drivers));
    }
    l.trips.clearLayers(); l.shops.clearLayers(); l.buses.clearLayers();
    for (const t of live.trips) {
      const wait = t.status === 'searching', c = wait ? '#F0845C' : '#4B8BF4', tip = `${esc(t.from)} → ${esc(t.to)}<br>${esc(translate(say('service', t.service)))} · ${wait ? `${t.min} min` : formatXaf(t.fare)}`;
      if (t.b[0] !== null && t.b[1] !== null) L.polyline([t.a, [t.b[0], t.b[1]]], { color: c, weight: 2, opacity: 0.7, dashArray: wait ? '2 7' : undefined }).addTo(l.trips); L.marker(t.a, { icon: dot(c, wait, 12), keyboard: false }).bindTooltip(tip).addTo(l.trips);
    }
    live.shops.forEach((s) => L.marker([s.lat, s.lng], { icon: dot(s.open ? '#E9C46A' : '#6B7F76', false, 11), keyboard: false }).bindTooltip(esc(s.name)).addTo(l.shops)); live.buses.forEach((s) => L.marker([s.lat, s.lng], { icon: dot('#9B73F0', true, 13), keyboard: false }).bindTooltip(esc(s.name)).addTo(l.buses));
    const pts = [...live.drivers.map((d) => [d.lat, d.lng] as [number, number]), ...live.trips.map((t) => t.a)]; if (!framed.current && pts.length) { framed.current = true; m.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 13 }); }
  }, [live]);

  const waiting = live?.trips.filter((t) => t.status === 'searching').length ?? 0, count: Record<Layer, number> = { drivers: live?.drivers.length ?? 0, trips: live?.trips.length ?? 0, heat: cells.length, shops: live?.shops.length ?? 0, buses: live?.buses.length ?? 0 };
  const LAYERS: [Layer, string, typeof CarFront][] = [['drivers', 'Drivers', CarFront], ['trips', 'Trips', Route], ['heat', 'Usual demand', Flame], ['shops', 'Shops', Store], ['buses', 'Buses', Bus]];
  return (
    <div className={full ? 'obs fixed inset-0 z-[1070] flex flex-col p-3' : ''}>
      <div className={`relative isolate overflow-hidden rounded-3xl ${full ? 'min-h-0 flex-1' : 'h-[420px] sm:h-[480px]'}`}>
        <div ref={el} className="obs-map h-full w-full" />
        {!live && <div className="absolute inset-0 z-[500] flex items-center justify-center"><Loader2 className="animate-spin text-[#34D399]" /></div>}
        <div className="no-scrollbar absolute left-3 right-16 top-2 z-[500] flex gap-1.5 overflow-x-auto p-1">{LAYERS.map(([k, label, Icon]) => <button key={k} type="button" onClick={() => setOn({ ...on, [k]: !on[k] })} aria-pressed={on[k]} className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold backdrop-blur ${on[k] ? 'bg-[#0B1A15]/85 text-white ring-1 ring-[#34D399]/60' : 'bg-[#0B1A15]/55 text-[#A9BDB3]'}`}><Icon size={14} /><span>{label}</span>{k !== 'heat' && <span translate="no" className="tabular-nums text-[#6EE7B7]">{count[k]}</span>}</button>)}</div>
        <button type="button" onClick={() => setFull(!full)} aria-label={full ? 'Smaller map' : 'Larger map'} className="absolute right-3 top-3 z-[500] flex h-10 w-10 items-center justify-center rounded-full bg-[#0B1A15]/85 text-white">{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
        <div className="absolute bottom-3 left-3 z-[500] rounded-2xl bg-[#0B1A15]/85 px-3 py-2 text-[11px] text-[#C9D8D0] backdrop-blur"><p className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#34D399]" /><span>Car</span><i className="ml-1.5 h-2 w-2 rounded-full bg-[#2FA3B5]" /><span>Moto</span><i className="ml-1.5 h-2 w-2 rounded-full bg-[#4B8BF4]" /><span>On a trip</span></p><p className="mt-1 flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#F0845C]" /><span>{waiting === 1 ? '1 person waits' : `${waiting} people wait`}</span></p></div>
      </div>
      <div className="mt-3 flex items-center gap-3 px-1">
        <button type="button" onClick={() => setPlay(!play)} aria-label={play ? 'Pause' : 'Play the day'} className="flex h-11 w-11 shrink-0 items-center justify-center text-[#E9C46A]">{play ? <CirclePause size={30} strokeWidth={1.6} /> : <CirclePlay size={30} strokeWidth={1.6} />}</button>
        <div className="min-w-0 flex-1"><div className="flex justify-between text-xs"><span className="text-[#A9BDB3]">Usual demand</span><b className="text-white"><span>{WEEK[dow - 1]}</span> <span translate="no">{hour} h</span></b></div><input type="range" min={0} max={23} value={hour} onChange={(e) => { setPlay(false); setHour(Number(e.target.value)); }} aria-label="Hour" className="h-8 w-full accent-[#E9C46A]" /></div>
      </div>
      <div className="flex gap-1 px-1">{WEEK.map((d, i) => <button key={d} type="button" onClick={() => setDow(i + 1)} aria-pressed={dow === i + 1} className={`min-h-[40px] flex-1 rounded-xl text-xs font-semibold ${dow === i + 1 ? 'bg-[#E9C46A] text-[#0B1A15]' : 'bg-white/10 text-white'}`}>{d}</button>)}</div>
      {gaps.length > 0 && !full && <div className="mt-3 grid gap-2 sm:grid-cols-3">{gaps.map((c) => <button key={c.at.join()} type="button" onClick={() => { map.current?.flyTo(c.at, 14, { duration: 0.8 }); el.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }} className="rounded-2xl bg-[#F0845C]/15 p-3.5 text-left ring-1 ring-[#F0845C]/35"><span translate="no" className="block text-sm font-semibold">{c.name}</span><span className="mt-0.5 block text-xs text-[#E8CFC4]">People usually ask here at this hour, and no free driver is within 1.5 km.</span></button>)}</div>}
      {heat.length === 0 && live && <p className="mt-2 px-1 text-xs text-[#8FA79C]">Usual demand appears once a place has three requests.</p>}
    </div>
  );
}
