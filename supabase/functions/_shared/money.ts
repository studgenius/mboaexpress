// Amounts are whole numbers of the smallest unit of this database's currency
// (see web/src/lib/money.ts): 2500 is 2 500 FCFA in Cameroon, Bds$25.00 in Barbados.
export interface HomeCurrency { code: string; symbol: string; decimals: number; symbol_first: boolean }
let now: HomeCurrency = { code: 'XAF', symbol: 'FCFA', decimals: 0, symbol_first: false };
let known = false;

/** Given by the database; anything incomplete is ignored. */
export function useCurrency(c: unknown) {
  const x = c as HomeCurrency | null | undefined;
  if (x && typeof x.code === 'string' && typeof x.symbol === 'string' && (x.decimals === 0 || x.decimals === 2)) { now = x; known = true; }
}
/** Asked once per running function. */
export async function loadCurrency(db: { rpcService: (fn: string, args: Record<string, unknown>) => Promise<unknown> }) {
  if (known) return;
  useCurrency(((await db.rpcService('home_country', {}).catch(() => null)) as { money?: unknown } | null)?.money);
}
export function moneyText(minor: number | null | undefined, locale = 'fr-FR'): string {
  const n = Math.round(minor ?? 0) / 10 ** now.decimals;
  const a = n.toLocaleString(now.decimals ? 'en-US' : locale, { minimumFractionDigits: now.decimals, maximumFractionDigits: now.decimals }).replace(/[\u202f\u00a0]/g, ' ');
  return now.symbol_first ? `${now.symbol}${a}` : `${a} ${now.symbol}`;
}
