// Every amount in the app and the database is a whole number of the smallest
// unit of ONE currency: the one of the country this database belongs to.
// The CFA franc has no cents, so 2500 is 2 500 FCFA; in Barbados 2500 is
// Bds$25.00. Amounts are shown with formatMoney() and typed in <MoneyInput>.
// No app imports: also used by the tests. The database has the same list
// (table currencies).
export interface Currency { code: string; symbol: string; decimals: 0 | 2; first: boolean; locale: string }
const c = (code: string, symbol: string, decimals: 0 | 2, first: boolean, locale: string): Currency => ({ code, symbol, decimals, first, locale });
export const CURRENCIES: Record<string, Currency> = {
  XAF: c('XAF', 'FCFA', 0, false, 'fr-FR'), XOF: c('XOF', 'FCFA', 0, false, 'fr-FR'),
  XCD: c('XCD', 'EC$', 2, true, 'en-US'), BBD: c('BBD', 'Bds$', 2, true, 'en-US'),
  TTD: c('TTD', 'TT$', 2, true, 'en-US'), EUR: c('EUR', '€', 2, false, 'fr-FR'), USD: c('USD', 'US$', 2, true, 'en-US'),
};
const BY_COUNTRY: Record<string, string> = { CM: 'XAF', GA: 'XAF', CG: 'XAF', CI: 'XOF', SN: 'XOF', GD: 'XCD', BB: 'BBD', TT: 'TTD', BF: 'XOF', FR: 'EUR', BE: 'EUR', PT: 'EUR', DE: 'EUR', IT: 'EUR', ES: 'EUR', US: 'USD', GP: 'EUR', MQ: 'EUR' };

const KEY = 'mbx:currency';
let now: Currency = CURRENCIES.XAF;
try {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  now = CURRENCIES[globalThis.localStorage?.getItem(KEY) ?? BY_COUNTRY[env?.VITE_HOME_COUNTRY ?? ''] ?? 'XAF'] ?? CURRENCIES.XAF;
} catch { /* storage unavailable */ }

export const currency = () => now;
export const isCfa = () => now.symbol === 'FCFA';
/** Called once the database has said which country it belongs to. True when the screen must be drawn again. */
export function setCurrency(code: string): boolean {
  const next = CURRENCIES[code];
  if (!next || next.code === now.code) return false;
  now = next;
  try { globalThis.localStorage?.setItem(KEY, code); } catch { return false; }
  return true;
}

const unit = (cur: Currency) => 10 ** cur.decimals;
/** Bus lines belong to a country of their own: their fares carry its currency. */
export const currencyOf = (code?: string) => (code ? CURRENCIES[code] : undefined) ?? now;
/** 2500 → 25 where the currency has cents, 2500 for the CFA franc. */
export const toMajor = (minor: number, cur = now) => minor / unit(cur);
/** "25.50" or "25,50" → 2550; "2 500" → 2500 for the CFA franc. Empty or not a number: null. */
export function parseMoney(text: string, cur = now): number | null {
  const s = text.replace(/[\s\u202f\u00a0]/g, '');
  if (cur.decimals === 0) { const d = s.replace(/\D/g, ''); return d === '' ? null : Number(d); }
  const m = /^(\d*)(?:[.,](\d{0,2})\d*)?$/.exec(s.replace(/[^\d.,]/g, ''));
  if (!m || (m[1] === '' && !m[2])) return null;
  return Number(m[1] || 0) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}
/** The amount alone: "2 500" or "25.00". */
export const formatAmount = (minor: number, cur = now) => toMajor(Math.round(minor || 0), cur)
  .toLocaleString(cur.locale, { minimumFractionDigits: cur.decimals, maximumFractionDigits: cur.decimals }).replace(/\s/g, '\u202f');
/** With the currency: "2 500 FCFA" or "Bds$25.00". */
export function formatMoney(minor: number | null | undefined, cur = now): string {
  const v = Math.round(minor ?? 0), a = formatAmount(Math.abs(v), cur), sign = v < 0 ? '-' : '';
  return cur.first ? `${sign}${cur.symbol}${a}` : `${sign}${a} ${cur.symbol}`;
}
/** Short, for charts: "12k Bds$", from the smallest unit. */
export function formatShort(minor: number): string {
  const v = toMajor(minor), a = Math.abs(v);
  return a >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : a >= 10_000 ? `${Math.round(v / 1000)}k` : Math.round(v).toLocaleString(now.locale);
}
/** For people abroad: euros next to the CFA franc, US dollars next to the currencies tied to it. '' when there is no fixed rate. */
export function abroadAmount(minor: number): string {
  if (isCfa()) return `≈ ${(minor / 655.957).toFixed(2)} €`;
  const perUsd = ({ XCD: 2.7, BBD: 2 } as Record<string, number>)[now.code];
  return perUsd ? `≈ US$${(toMajor(minor) / perUsd).toFixed(2)}` : '';
}

/** Texts are written with FCFA; elsewhere "1 000 FCFA" becomes "EC$10.00" and a lone "FCFA" becomes "EC$". */
export function localiseMoney(text: string): string {
  if (isCfa() || !/FCFA|XAF/.test(text)) return text;
  const n = (s: string) => formatMoney(Number(s.replace(/\D/g, '')));
  return text
    .replace(/(\d[\d\s\u202f\u00a0,]*?)(\s*(?:to|à|-|–)\s*)(\d[\d\s\u202f\u00a0,]*?)\s*(?:FCFA|XAF)\b/g, (_, a: string, mid: string, b: string) => `${n(a)}${mid}${n(b)}`)
    .replace(/(\d[\d\s\u202f\u00a0,]*?)\s*(?:FCFA|XAF)\b/g, (_, a: string) => n(a))
    .replace(/\b(?:FCFA|XAF)\b/g, now.symbol);
}
