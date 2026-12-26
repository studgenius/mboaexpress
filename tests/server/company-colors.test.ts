import test from 'node:test';
import assert from 'node:assert/strict';
import { companyColors, COMPANY_COLORS, initials } from '../../web/src/lib/company-colors';

test('each company has its own colour, whatever the order of the list', () => {
  const names = ['Travel Lines', 'Touristique Express', 'Buca Voyages', 'Finexs Voyages'];
  const a = companyColors(names), b = companyColors([...names].reverse());
  assert.equal(new Set([...a.values()].map((c) => c.deep)).size, names.length);
  for (const n of names) assert.equal(a.get(n), b.get(n));
  assert.equal(companyColors(Array.from({ length: 12 }, (_, i) => `C${i}`)).size, 12);
  assert.equal(initials('Touristique Express'), 'TE');
});

test('white initials stay readable on every colour', () => {
  const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const c of COMPANY_COLORS) { assert.ok(1.05 / (lum(c.deep) + 0.05) >= 4.5, c.deep); assert.ok((lum(c.pale) + 0.05) / (lum(c.deep) + 0.05) >= 4.5, `${c.deep} on ${c.pale}`); }
});
