// Personal or for work: chosen on the home page or while booking, kept on this phone.
// For work, every page keeps to business: no family, household or leisure services.
import { useEffect, useState } from 'react';

const KEY = 'mbx:mode', EVENT = 'mbx:mode';
export const workMode = (): boolean => { try { return localStorage.getItem(KEY) === 'work'; } catch { return false; } };
/** The person already chose one of the two on this phone. */
export const modeChosen = (): boolean => { try { return localStorage.getItem(KEY) !== null; } catch { return true; } };
export function setWorkMode(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'work' : 'personal'); } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: on }));
}
export function useWorkMode(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(workMode);
  useEffect(() => {
    const hear = (e: Event) => setOn(Boolean((e as CustomEvent).detail));
    window.addEventListener(EVENT, hear);
    return () => window.removeEventListener(EVENT, hear);
  }, []);
  return [on, setWorkMode];
}
