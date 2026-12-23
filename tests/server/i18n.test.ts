import test from 'node:test';
import assert from 'node:assert/strict';
import fr from '../../web/src/i18n/fr.ts';
import { translate, translateProps, useDictionary } from '../../web/src/i18n/index.ts';

test('every French text uses only values the English one has', () => {
  for (const [en, t] of Object.entries(fr)) {
    const has = new Set(en.match(/\{\d\}/g) ?? []);
    for (const v of t.match(/\{\d\}/g) ?? []) assert.ok(has.has(v), `${en} -> ${t}`);
    assert.ok(t.trim().length > 0, en);
  }
});

test('texts, plurals and spaces; names and messages are left alone', () => {
  assert.equal(translate('Wallet'), 'Wallet'); // English: nothing changes
  useDictionary(fr);
  assert.equal(translate('Wallet'), 'Portefeuille');
  assert.equal(translate(' Accept'), ' Accepter');
  assert.equal(translate('Hello, Rose'), 'Bonjour Rose');
  assert.equal(translate('3 passengers'), '3 passagers');
  assert.equal(translate('1 passenger'), '1 passager');
  for (const s of ['Rose Ngo', 'I am with Paul', 'Akwa', '2 500 FCFA', 'Toyota Corolla']) assert.equal(translate(s), s);
});

test('an option keeps the value it sends, and labels are translated', () => {
  assert.deepEqual(translateProps('option', { children: 'Car' }), { children: 'Voiture', value: 'Car' });
  assert.equal(translateProps('input', { placeholder: 'Full name', value: 'Car' }).value, 'Car');
  assert.equal(translateProps('input', { placeholder: 'Full name' }).placeholder, 'Nom complet');
  assert.equal(translateProps('p', { translate: 'no', children: 'Car' }).children, 'Car');
});
