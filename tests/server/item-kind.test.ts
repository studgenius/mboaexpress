import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemKind } from '../../web/src/lib/item-kind';
test('each item gets the drawing of its kind', () => {
  const want: [string, string | null][] = [['Ndolé + plantain', 'ndole'], ['Poulet DG', 'chicken'], ['Poisson braisé + bâton de manioc', 'fish'], ['Eru + water fufu', 'eru'], ['Baguette', 'baguette'], ['Pain complet', 'loaf'], ['Pain au chocolat', 'painchoc'], ['Croissant', 'croissant'], ['Gâteau au chocolat', 'cake'], ['Jus de bissap', 'bissap'], ['Jus de gingembre', 'ginger'], ["Jus d'orange", 'juice'], ['Eau minérale', 'water'], ['Riz sauté', 'rice'], ['Riz parfumé 5 kg', 'bag'], ['Huile de palme', 'oil'], ['Savon', 'soap'], ['Soya', 'skewer'], ['Œufs (alvéole)', 'eggs'], ['Zorglub', null]];
  for (const [n, k] of want) assert.equal(itemKind(n), k, n);
  assert.equal(itemKind('Maison', 'Gâteaux'), 'cake');
});
