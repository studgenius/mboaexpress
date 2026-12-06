// Money helpers shared by the app (display) and the API routes (charging).
// Pure functions only: no imports from react-native or server code.

// Currencies Stripe treats as zero-decimal: the "minor unit" is the major unit.
// XAF/XOF (Central/West African CFA franc) are in this set, which matters for
// a Cameroon launch.
const ZERO_DECIMAL = new Set([
  "bif",
  "clp",
  "djf",
  "gnf",
  "jpy",
  "kmf",
  "krw",
  "mga",
  "pyg",
  "rwf",
  "ugx",
  "vnd",
  "vuv",
  "xaf",
  "xof",
  "xpf",
]);

export function minorUnitFactor(currency: string): number {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? 1 : 100;
}

/** 12.5 EUR -> 1250, 3000 XAF -> 3000. Always an integer. */
export function toMinorUnits(major: number, currency: string): number {
  return Math.round(major * minorUnitFactor(currency));
}

/** 1250 EUR -> "12.50", 3000 XAF -> "3000". */
export function toMajorString(minor: number, currency: string): string {
  const factor = minorUnitFactor(currency);
  return factor === 1 ? String(minor) : (minor / factor).toFixed(2);
}

const SYMBOLS: Record<string, string> = { eur: "€", usd: "$", gbp: "£" };

/** "12.50" + "eur" -> "€12.50"; "3000" + "xaf" -> "3000 XAF". */
export function formatMoney(majorAmount: string | number, currency = "eur") {
  const code = currency.toLowerCase();
  const factor = minorUnitFactor(code);
  const value = Number(majorAmount);
  const text = Number.isFinite(value)
    ? value.toFixed(factor === 1 ? 0 : 2)
    : String(majorAmount);
  const symbol = SYMBOLS[code];
  return symbol ? `${symbol}${text}` : `${text} ${code.toUpperCase()}`;
}
