// The name in the top bar when one page serves several services: "Taxi", "By the hour",
// "Other cities". The page sets it while it is open; the bar reads it.
import { useEffect, useSyncExternalStore } from 'react';

let name = '';
const seen = new Set<() => void>();
const set = (n: string) => { if (n !== name) { name = n; seen.forEach((f) => f()); } };
export const usePageName = () => useSyncExternalStore((f) => { seen.add(f); return () => { seen.delete(f); }; }, () => name);
export function useNamePage(n: string) {
  useEffect(() => { set(n); }, [n]);
  useEffect(() => () => set(''), []);
}
