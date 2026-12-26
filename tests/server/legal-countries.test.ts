import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LEGAL, legalFor, legalText, noticeVersion } from '../../web/src/lib/legal-countries.ts';

const src = readFileSync(new URL('../../web/src/components/Legal.tsx', import.meta.url), 'utf8');
const read = (name: string) => new Function(`return ${src.split(`export const ${name}: Section[] = `)[1].split('\n];')[0]}\n]`)() as { h: string; p: string[] }[];
const docs = { terms: read('TERMS'), privacy: read('PRIVACY') };

test('every change of a country meets a real paragraph', () => {
  for (const { changes } of Object.values(LEGAL)) for (const k of Object.keys(changes)) {
    const [doc, n, i] = k.split(':');
    assert.ok(docs[doc as 'terms'].find((s) => new RegExp(`^${n}\\b`).test(s.h))?.p[Number(i)], k);
  }
});
test('no Cameroonian law, number or city is left in another country, in either language', () => {
  for (const code of ['GD', 'BB', 'CI', 'BF', 'SN', 'GA', 'CG', 'FR']) for (const doc of ['terms', 'privacy'] as const) {
    const all = legalText(doc, docs[doc], code).flatMap((s) => s.p).map((t) => (typeof t === 'string' ? t : `${t.en} ${t.fr}`)).join(' ');
    assert.doesNotMatch(all, code === 'CG' ? /Cameroon|Cameroun|Douala|OHADA|2024\/017|\b113\b|MTN|Orange Money/ : /Cameroon|Cameroun|Douala|OHADA|2024\/017|\b117\b|\b113\b|MTN|Orange Money/, `${code} ${doc}`);
    assert.match(all, { GD: /Grenad/, BB: /Barbad/, CI: /Ivoire/, BF: /Burkina/, SN: /Sénégal/, GA: /Gabon/, CG: /Congo/, FR: /France|GDPR/ }[code]!);
  }
  assert.deepEqual(legalText('terms', docs.terms, 'CM').map((s) => s.p), docs.terms.map((s) => s.p));
});
test('every heading and paragraph has its French text', async () => {
  const fr = (await import('../../web/src/i18n/fr.ts')).default as unknown as Record<string, string> & { default?: Record<string, string> };
  const words = fr.default ?? fr;
  const missing = [...docs.terms, ...docs.privacy].flatMap((s) => [s.h, ...s.p]).filter((t) => !words[t]);
  assert.deepEqual(missing.map((t) => t.slice(0, 60)), []);
});
test('people accept the text of their country', () => {
  assert.equal(noticeVersion('2026-12-6', 'CM'), '2026-12-6'); assert.equal(noticeVersion('2026-12-6', 'GD'), '2026-12-6-GD'); assert.equal(noticeVersion('2026-12-6', 'FR'), '2026-12-6-FR'); assert.equal(noticeVersion('2026-12-6', 'US'), '2026-12-6');
  assert.equal(legalFor(undefined).code, 'CM');
});
