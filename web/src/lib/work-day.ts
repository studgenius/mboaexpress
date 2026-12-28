// The meetings of a work day, kept on this phone only: nothing is sent to our servers.
// From them the app works out when to leave, and prepares each trip.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { tripTime } from '@/lib/abroad';
import { dayPlan, type Meeting } from '@/lib/day-plan';
import { estimateTrip, geocodeAddress, type LatLng } from '@/lib/geo';

export type { Meeting, Step } from '@/lib/day-plan';
const KEY = 'mbx:work-day';
const read = (user: string): Meeting[] => { try { const x = JSON.parse(localStorage.getItem(`${KEY}:${user}`) ?? '[]') as Meeting[]; return Array.isArray(x) ? x : []; } catch { return []; } };

export function useWorkDay(user: string | undefined, start: string | null, country: string) {
  const [list, setList] = useState<Meeting[]>([]);
  const [spots, setSpots] = useState<Record<string, LatLng | null>>({});
  // A meeting stays two hours after its time, then leaves the list by itself.
  useEffect(() => { if (user) setList(read(user).filter((m) => (tripTime(m.at)?.getTime() ?? 0) > Date.now() - 2 * 3600_000)); }, [user]);
  const keep = useCallback((next: Meeting[]) => { setList(next); try { if (user) localStorage.setItem(`${KEY}:${user}`, JSON.stringify(next)); } catch { /* storage full */ } }, [user]);
  const names = useMemo(() => Array.from(new Set([...(start && list.length ? [start] : []), ...list.map((m) => m.place)])), [list, start]);
  useEffect(() => {
    let live = true;
    for (const n of names) if (!(n in spots)) void geocodeAddress(n, country).catch(() => null).then((p) => { if (live) setSpots((s) => ({ ...s, [n]: p })); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, country]);
  const steps = useMemo(() => dayPlan(list, start, (a, b) => { const p = spots[a], q = spots[b]; return p && q ? estimateTrip(p, q).durationMin : null; }), [list, start, spots]);
  return { steps, add: (m: Omit<Meeting, 'id'>) => keep([...list, { ...m, id: crypto.randomUUID?.() ?? String(Date.now()) }].slice(-12)), remove: (id: string) => keep(list.filter((m) => m.id !== id)) };
}
