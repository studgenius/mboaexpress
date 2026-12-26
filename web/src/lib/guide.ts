// The guide of the app: Awa or Bato, as the person prefers. Kept on this phone.
import { useSyncExternalStore } from 'react';
export type GuideName = 'awa' | 'bato';
export const GUIDES: GuideName[] = ['awa', 'bato'];
export const NAME: Record<GuideName, string> = { awa: 'Awa', bato: 'Bato' };
const KEY = 'mbx:guide-name';
let now: GuideName | null = null;
const listeners = new Set<() => void>();
export function guideName(): GuideName {
  if (!now) { try { now = localStorage.getItem(KEY) === 'bato' ? 'bato' : 'awa'; } catch { now = 'awa'; } }
  return now;
}
export function chooseGuide(who: GuideName): void {
  now = who;
  try { localStorage.setItem(KEY, who); } catch { /* private mode */ }
  listeners.forEach((f) => f());
}
const watch = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useGuide = (): GuideName => useSyncExternalStore(watch, guideName, () => 'awa');
