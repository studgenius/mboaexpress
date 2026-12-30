// French for the whole app without touching each page: every text and label is
// swapped just before it reaches the screen (see jsx-runtime.ts). English is
// the source; src/i18n/fr.ts holds the translations and is downloaded only in
// French. A text without a translation stays in English.
import { isCfa, localiseMoney } from '../lib/money';
export type Lang = 'en' | 'fr';
const KEY = 'mbx:lang';

export function chosenLanguage(): Lang | null {
  try { const v = localStorage.getItem(KEY); return v === 'fr' || v === 'en' ? v : null; } catch { return null; }
}
export const language = (): Lang => chosenLanguage() ?? 'en';

/** What the screen is written in: another tab may have changed the saved choice since. */
export const screenLanguage = (): Lang => (dict ? 'fr' : 'en');

let dict: Map<string, string> | null = null;
let patterns: { re: RegExp; to: string; order: number[]; strict: boolean }[] = [];
const cache = new Map<string, string>();

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Texts with {0}, {1}… become patterns: "{0} min away" also covers "5 min away". */
export function useDictionary(entries: Record<string, string>): void {
  dict = new Map(); patterns = [];
  addEntries(entries);
}

function addEntries(entries: Record<string, string>): void {
  if (!dict) return;
  cache.clear();
  for (const [en, fr] of Object.entries(entries)) {
    if (!/\{\d\}/.test(en)) { dict!.set(en, fr); continue; }
    const order: number[] = [];
    const re = en.split(/(\{\d\})/).map((part, i, all) => {
      const m = /^\{(\d)\}$/.exec(part);
      if (!m) return escape(part);
      order.push(Number(m[1]));
      // Right after a letter it is an optional ending ("bag{1}"), else a value.
      return /[a-z]$/.test(all[i - 1] ?? '') ? '([a-z]{0,3})' : '(.+?)';
    }).join('');
    const letters = en.replace(/\{\d\}/g, '').replace(/[^A-Za-z]/g, '').length;
    patterns.push({ re: new RegExp(`^${re}$`), to: fr, order, strict: letters < 9 && !/^(Hello|Welcome),/.test(en) });
  }
  patterns.sort((a, b) => b.re.source.length - a.re.source.length);
}

/** French typography: "?", "!", ":" and the figures never start a line alone. */
const tight = (s: string) => s.replace(/(\S) (?=[?!:;»%])/g, '$1\u00a0').replace(/« /g, '«\u00a0').replace(/(\d) (?=\d{3}(?!\d)|FCFA|km\b|min\b|h\b)/g, '$1\u00a0');

function lookup(text: string): string | null {
  const hit = dict!.get(text);
  if (hit !== undefined) return hit;
  if (text.length > 700) return null;
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (!m) continue;
    // Short patterns only around numbers, so that names and messages are never altered.
    if (p.strict && !/\d/.test(m.slice(1).join(''))) continue;
    const values: string[] = [];
    p.order.forEach((n, i) => { values[n] = dict!.get(m[i + 1]) ?? m[i + 1].replace(/^(\d+) days$/, '$1 jours'); });
    return p.to.replace(/\{(\d)\}/g, (_, n) => values[Number(n)] ?? '');
  }
  return null;
}

export function translate(text: string): string {
  if (!dict) return localiseMoney(text);
  if (!/[A-Za-z]/.test(text)) return text;
  const known = cache.get(text);
  if (known !== undefined) return known;
  const core = clean(text), found = core ? lookup(core) : null;
  const out = found === null ? localiseMoney(text) : `${/^\s/.test(text) ? ' ' : ''}${tight(localiseMoney(found))}${/\s$/.test(text) ? ' ' : ''}`;
  if (cache.size > 6000) cache.clear();
  cache.set(text, out);
  return out;
}

let french: { dict: Map<string, string>; patterns: typeof patterns } | null = null;
/** A way to say the app's own texts in French or English, whatever the language of the screen. */
export async function speaker(lang: Lang): Promise<(text: string) => string> {
  if (lang === 'en') return (t) => localiseMoney(t);
  if (dict) return translate;
  if (!french) {
    try { useDictionary((await import('./fr')).default); french = { dict: dict!, patterns }; } catch { return translate; } finally { dict = null; patterns = []; cache.clear(); }
  }
  const f = french;
  return (t) => {
    dict = f.dict; patterns = f.patterns;
    try { return localiseMoney(lookup(clean(t)) ?? t); } finally { dict = null; patterns = []; }
  };
}

/** Texts directly under an element or a fragment. */
export function translateChildren(kids: unknown): unknown {
  if (!dict && isCfa()) return kids;
  return typeof kids === 'string' ? translate(kids) : Array.isArray(kids) ? kids.map((k) => (typeof k === 'string' ? translate(k) : k)) : kids;
}

const LABELS = ['placeholder', 'title', 'alt', 'aria-label'] as const;
/** Props of a screen element with its texts translated. */
export function translateProps(tag: string, props: Record<string, unknown>): Record<string, unknown> {
  if ((!dict && isCfa()) || props.translate === 'no' || tag === 'style' || tag === 'script') return props;
  const out = { ...props };
  const kids = props.children;
  // An option without a value sends its text: keep the original one.
  if (tag === 'option' && props.value === undefined && typeof kids === 'string') out.value = kids;
  if (kids !== undefined) out.children = translateChildren(kids);
  for (const l of LABELS) if (typeof props[l] === 'string') out[l] = translate(props[l] as string);
  return out;
}

/** Called once before the first screen. */
export async function prepareLanguage(): Promise<void> {
  const lang = language();
  document.documentElement.lang = lang;
  if (lang !== 'fr') return;
  try { useDictionary((await import('./fr')).default); } catch { return; } // no network yet: English
  // Dates and confirmation boxes follow.
  const french = (l: unknown) => (l === undefined || l === 'en-GB' || l === 'en-US' || (Array.isArray(l) && l.length === 0) ? 'fr-FR' : l) as string;
  for (const f of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const) {
    const original = Date.prototype[f] as (this: Date, l?: string, o?: Intl.DateTimeFormatOptions) => string;
    (Date.prototype as unknown as Record<string, unknown>)[f] = function (this: Date, l?: unknown, o?: Intl.DateTimeFormatOptions) { return original.call(this, french(l), o); };
  }
  for (const f of ['confirm', 'alert'] as const) { const original = window[f].bind(window) as (m?: string) => unknown; (window as unknown as Record<string, unknown>)[f] = (m?: string) => original(translate(String(m ?? ''))); }
  const ask = window.prompt.bind(window);
  window.prompt = (m?: string, d?: string) => ask(translate(String(m ?? '')), d);
}

let adminFrench = false;
/** The admin texts, on top of the others. True when the screen must be drawn again. */
export async function loadAdminFrench(): Promise<boolean> {
  if (!dict || adminFrench) return false;
  try { addEntries((await import('./fr-admin')).default); adminFrench = true; return true; } catch { return false; }
}

/** Saves the choice on this device and restarts in that language. */
export function setLanguage(lang: Lang): void {
  if (lang === screenLanguage() && lang === chosenLanguage()) return;
  try { localStorage.setItem(KEY, lang); } catch { /* storage unavailable */ }
  window.location.reload();
}
