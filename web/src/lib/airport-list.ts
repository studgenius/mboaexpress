// What to take to the airport: ticked on the phone, forgotten after three days.
import { useState } from 'react';

export const AIRPORT_LIST = ['Passport, and visa or residence card', 'Ticket or booking number', 'Vaccination card (yellow fever)', 'Phone and charger', 'Money and bank card', 'Gifts, and nothing forbidden in the cabin'];
const KEY = 'mbx:airport-list';
const read = (): string[] => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { at: number; on: string[] } | null; return x && Date.now() - x.at < 3 * 86400_000 ? x.on.filter((i) => AIRPORT_LIST.includes(i)) : []; } catch { return []; } };
export function useTicks(): [string[], (item: string) => void] {
  const [on, setOn] = useState(read);
  return [on, (item) => { const next = on.includes(item) ? on.filter((x) => x !== item) : [...on, item]; setOn(next); try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), on: next })); } catch { /* storage unavailable */ } }];
}
