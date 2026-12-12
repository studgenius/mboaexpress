// Is the app connected, and how well? navigator.onLine alone can say "online"
// on a Wi-Fi box whose internet is down (power cut at the provider), so the
// server is also checked from time to time.
import { useEffect, useState } from 'react';

type Conn = { effectiveType?: string; saveData?: boolean; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
const conn = (): Conn | undefined => (navigator as unknown as { connection?: Conn }).connection;

export interface Connectivity { online: boolean; slow: boolean; saveData: boolean; since: number }

async function reachable(): Promise<boolean> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  if (!url) return navigator.onLine;
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), 6000);
  try {
    const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;
    const r = await fetch(`${url.replace(/\/$/, '')}/auth/v1/health`, { method: 'GET', cache: 'no-store', signal: ctl.signal, headers: key ? { apikey: key } : {} });
    return r.status < 500;
  } catch { return false; } finally { window.clearTimeout(t); }
}

export function useConnectivity(): Connectivity {
  const read = (): Omit<Connectivity, 'since'> => {
    const c = conn();
    return { online: navigator.onLine, slow: ['slow-2g', '2g'].includes(c?.effectiveType ?? ''), saveData: Boolean(c?.saveData) };
  };
  const [state, setState] = useState<Connectivity>(() => ({ ...read(), since: Date.now() }));
  useEffect(() => {
    let alive = true;
    const update = (online?: boolean) => setState((s) => {
      const next = { ...read(), ...(online === undefined ? {} : { online }) };
      return next.online === s.online && next.slow === s.slow && next.saveData === s.saveData ? s : { ...next, since: next.online === s.online ? s.since : Date.now() };
    });
    const check = async () => { if (!navigator.onLine) { update(false); return; } const ok = await reachable(); if (alive) update(ok); };
    const onOnline = () => { check(); };
    const onOffline = () => update(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    conn()?.addEventListener?.('change', onOnline);
    // Check the server every 2 minutes while the page is visible, every 20 s while offline.
    let timer = 0;
    const loop = async () => {
      if (document.visibilityState === 'visible') await check();
      timer = window.setTimeout(loop, state.online ? 120_000 : 20_000);
    };
    timer = window.setTimeout(loop, 20_000);
    return () => { alive = false; window.clearTimeout(timer); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); conn()?.removeEventListener?.('change', onOnline); };
  }, [state.online]);
  return state;
}

// ---------------------------------------------------------------------------
// Data saver: fewer refreshes and smaller photos. On by choice, or by itself
// on a slow connection, when the phone asks to save data, or on low battery.
// ---------------------------------------------------------------------------
const DS_KEY = 'mbx:data_saver';
type Battery = { level: number; charging: boolean; addEventListener: (t: string, f: () => void) => void; removeEventListener: (t: string, f: () => void) => void };

export function dataSaverChoice(): 'auto' | 'on' | 'off' {
  try { const v = window.localStorage.getItem(DS_KEY); return v === 'on' || v === 'off' ? v : 'auto'; } catch { return 'auto'; }
}
export function setDataSaverChoice(v: 'auto' | 'on' | 'off') {
  try { window.localStorage.setItem(DS_KEY, v); } catch { /* ignore */ }
  window.dispatchEvent(new Event('mbx-data-saver'));
}

let lowBattery = false;
let dataSaverNow = false;
/** Current data-saver state, for code outside React (polling intervals). */
export const isDataSaver = () => dataSaverNow;
/** A polling interval stretched under data saver. */
export const pollMs = (base: number) => (dataSaverNow ? base * 3 : base);

export function useDataSaver(net: Connectivity): { on: boolean; reason: string | null; choice: 'auto' | 'on' | 'off' } {
  const [choice, setChoice] = useState(dataSaverChoice);
  const [battery, setBattery] = useState(lowBattery);
  useEffect(() => {
    const f = () => setChoice(dataSaverChoice());
    window.addEventListener('mbx-data-saver', f);
    let b: Battery | null = null;
    const onB = () => { if (b) { lowBattery = b.level <= 0.2 && !b.charging; setBattery(lowBattery); } };
    (navigator as unknown as { getBattery?: () => Promise<Battery> }).getBattery?.().then((x) => { b = x; onB(); x.addEventListener('levelchange', onB); x.addEventListener('chargingchange', onB); }).catch(() => null);
    return () => { window.removeEventListener('mbx-data-saver', f); if (b) { b.removeEventListener('levelchange', onB); b.removeEventListener('chargingchange', onB); } };
  }, []);
  const reason = choice === 'on' ? 'turned on in Settings' : choice === 'off' ? null
    : net.saveData ? 'your phone asks to save data' : net.slow ? 'weak connection' : battery ? 'battery low' : null;
  const on = choice === 'on' || (choice === 'auto' && reason !== null);
  dataSaverNow = on;
  return { on, reason, choice };
}
