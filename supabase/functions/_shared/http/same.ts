/** Compares two secrets in constant time, so the answer time says nothing about them. */
export function sameSecret(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  const a = new TextEncoder().encode(given), b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i % a.length] ?? 0) ^ b[i];
  return diff === 0;
}
