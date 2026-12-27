// The country (and city) the person sees: services, answers, emergency numbers
// and suggestions follow it. Order: what they chose, else where the phone is
// when they already allow its position, else the country of the app. The
// position is compared on the phone with the cities of the team: never sent.
import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import { language, translate } from '@/i18n';
import { isAbroad } from '@/lib/abroad';
import { nearestPlace, type PlaceRow } from '@/lib/place-core';

export type Service = 'ride' | 'moto' | 'coride' | 'intercity' | 'delivery' | 'deluxe' | 'errands' | 'shops' | 'parcels' | 'coaches' | 'buses' | 'wallet' | 'gifts' | 'visits';
export interface Place { code: string; name: string; flag: string | null; open: boolean; emergency: { label: string; number: string }[]; payments: string[]; law: string | null; motos: boolean; moto_people?: number; moto_second_pct?: number; vehicle?: { max_age: number; seats_min: number; seats_max: number; exempt?: string[] } | null; services: Partial<Record<Service, boolean>> }
export interface ContentItem { id: string; kind: 'card' | 'faq' | 'place' | 'event'; title: { en: string; fr: string }; body: { en: string; fr: string }; action: string | null; line?: { en: string; fr: string } | null; art?: string | null; dest?: string | null; from?: string | null; to?: string | null; source?: string | null }
export interface Content { country: Place; countries: { code: string; name: string; flag: string | null }[]; places: PlaceRow[]; items: ContentItem[]; rules?: PublicRule[]; at?: number }
export interface PublicRule { area: string; status: 'in_force' | 'announced'; app: boolean; body: { en: string; fr: string }; source: string; url: string | null }

const KEPT = 'mbx:content', CHOICE = 'mbx:place';
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; } catch { return null; } };
let content: Content | null = read<Content>(KEPT);
const seen = new Set<() => void>();
const tell = () => seen.forEach((f) => f());

async function load(country: string | null, city: string | null): Promise<Content | null> {
  const { data, error } = await supabase.rpc('app_content', { p_country: country, p_city: city, p_abroad: isAbroad() });
  if (error || !data) return null;
  content = { ...(data as Content), at: Date.now() };
  try { localStorage.setItem(KEPT, JSON.stringify(content)); } catch { /* storage full */ }
  tell();
  return content;
}
async function position(): Promise<{ lat: number; lng: number } | null> {
  try {
    // Only when already allowed: no question asked for this.
    if ((await navigator.permissions?.query({ name: 'geolocation' as PermissionName }))?.state !== 'granted') return null;
    return await new Promise((ok) => navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { maximumAge: 1_800_000, timeout: 8000 }));
  } catch { return null; }
}
/** The position when it is already allowed; null otherwise, without a question. */
export const positionKnown = position;
/** The position, asked for: only after a tap on a button that says why. */
export const positionAsked = (): Promise<{ lat: number; lng: number } | null> => new Promise((ok) => {
  if (!navigator.geolocation) { ok(null); return; }
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { maximumAge: 600_000, timeout: 15_000 });
});
let running: Promise<void> | null = null, doneFor = '';
/** Once per person and per opening of the app. */
export function refreshPlace(userId: string): Promise<void> {
  if (doneFor === userId) return running ?? Promise.resolve();
  doneFor = userId;
  running = (async () => {
    const chosen = read<string>(CHOICE);
    const first = await load(chosen, null);
    if (!first) { doneFor = ''; return; }
    const here = await position();
    const near = here && nearestPlace(first.places, here);
    if (near && (!chosen || chosen === near.country)) await load(near.country, near.city);
  })();
  return running;
}
export async function choosePlace(code: string) {
  try { localStorage.setItem(CHOICE, JSON.stringify(code)); } catch { /* storage unavailable */ }
  await load(code, null);
}
export function useContent(userId?: string): Content | null {
  useEffect(() => { if (userId) void refreshPlace(userId); }, [userId]);
  return useSyncExternalStore((f) => { seen.add(f); return () => { seen.delete(f); }; }, () => content);
}
/** Until the server has answered once, nothing is hidden: it refuses by itself. */
export const serviceOpen = (c: Content | null, s: Service | undefined) => !s || (s === 'visits' ? c?.country.services[s] === true : c?.country.services[s] !== false);
/** "Grenade" in French, from the phone's own list. */
export function countryName(c: { code: string; name: string }): string {
  try { return new Intl.DisplayNames([language()], { type: 'region' }).of(c.code) ?? c.name; } catch { return c.name; }
}
export const say = (t: { en: string; fr: string }) => t[language()];

// ---- Details of the country inside the general answers -------------------------
const FR_IN: Record<string, string> = { CM: 'au Cameroun', GA: 'au Gabon', CG: 'au Congo', CI: 'en Côte d’Ivoire', SN: 'au Sénégal', GD: 'à la Grenade', BB: 'à la Barbade', BF: 'au Burkina Faso', FR: 'en France' };
const NOT_MOBILE = /^(cash|esp|bank|card)/i;
export function fillAnswer(text: string, p: Place | undefined, say: (t: string) => string = translate, lang: string = language()): string {
  const out = say(text);
  if (!/\[\w+\]/.test(out)) return out;
  const fr = lang === 'fr', name = p?.name ?? '';
  const police = p?.emergency.find((e) => /police/i.test(e.label))?.number;
  const mobile = (p?.payments ?? []).filter((x) => !NOT_MOBILE.test(x));
  const values: Record<string, string> = {
    in: p ? (fr ? FR_IN[p.code] ?? `(${name})` : `in ${name}`) : fr ? 'dans votre pays' : 'in your country',
    to: p ? (fr ? FR_IN[p.code] ?? `(${name})` : `to ${name}`) : fr ? 'dans votre pays' : 'to your country',
    emergency: p?.emergency.length ? p.emergency.map((e) => `${say(e.label)} ${e.number}`).join(', ') : fr ? 'les secours de votre pays' : 'the emergency services of your country',
    police: police ? `${fr ? 'la police' : 'the police'} (${police})` : fr ? 'la police' : 'the police',
    mobile: mobile.length ? mobile.join(fr ? ' ou ' : ' or ') : fr ? 'le service de paiement proposé dans votre pays' : 'the payment service offered in your country',
    law: p?.law ? (fr ? `La loi sur les données personnelles (${p.law.replace(/^Law /, '').replace(/ on personal data.*$/, '')})` : p.law) : fr ? 'La loi sur les données personnelles' : 'The personal data law',
  };
  return out.replace(/\[(\w+)\]/g, (all, k: string) => values[k] ?? all);
}
/** For texts shown when something goes wrong, without waiting for anything. */
export const emergencyLine = (say?: (t: string) => string, lang?: string): string => fillAnswer('[emergency]', content?.country, say, lang);
/** The number for one kind of help where the person is; "" when not known. */
export function helpNumber(kind: 'police' | 'medical'): string {
  const list = content?.country.emergency ?? [];
  const by = (r: RegExp) => list.find((e) => r.test(e.label))?.number;
  return (kind === 'police' ? by(/police/i) ?? by(/emergenc/i) : by(/ambul|medic|samu/i) ?? by(/fire/i) ?? by(/emergenc/i)) ?? '';
}
/** The country shown now, for screens drawn before anything has loaded. */
export const currentPlace = (): Place | undefined => content?.country;
