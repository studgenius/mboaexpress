// Which drawing stands for a product while its shop has not added a photo.
// The first rule that fits the name wins, so the precise ones come first.
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe');
export type ItemKind = 'ndole' | 'eru' | 'chicken' | 'fish' | 'skewer' | 'beignets' | 'rice' | 'stew' | 'plantain' | 'baguette' | 'loaf' | 'croissant' | 'painchoc' | 'cake' | 'bissap' | 'ginger' | 'juice' | 'water' | 'soda' | 'beer' | 'wine' | 'milk' | 'oil' | 'bag' | 'soap' | 'eggs' | 'tomato' | 'box' | 'nappies';
const RULES: [ItemKind, RegExp][] = [
  ['painchoc', /pain au chocolat|chocolatine/], ['croissant', /croissant|viennoiserie|pain aux raisins/], ['cake', /gateau|cake|tarte|cupcake|birthday|anniversaire/],
  ['bissap', /bissap|foler|hibiscus|sorrel/], ['ginger', /(jus|juice|boisson).*(gingembre|ginger)|(gingembre|ginger).*(juice|beer)/], ['juice', /\b(jus|juice|smoothie|nectar)\b/],
  ['nappies', /couche|nappies|diaper|pampers/], ['soap', /savon|soap|detergent|lessive|shampoo|shampoing|gel douche/],
  ['oil', /\b(huile|oil)\b/], ['milk', /\b(lait|milk|yaourt|yoghurt|yogurt)\b/], ['eggs', /^(oeufs?|eggs?|alveole)\b/],
  ['ndole', /ndole/], ['eru', /\b(eru|okok|koki|kwem|water ?fufu)\b/],
  ['skewer', /soya|brochette|skewer|suya|grillade|\b(boeuf|beef|porc|pork)\b/], ['chicken', /poulet|chicken|\bdg\b|dinde|turkey/], ['fish', /poisson|fish|\bbar\b|maquereau|mackerel|sole|carpe|crevette|shrimp/],
  ['beignets', /beignet|puff|haricot|beans|accra/], ['bag', /(riz|rice|sucre|sugar|farine|flour|sel|salt|semoule|cereal|mil|mais).*(\d ?kg|\bkg\b|sac|bag|paquet)|(sac|bag|paquet).*(riz|rice|sucre|sugar|farine|flour)|^(sucre|sugar|farine|flour|sel|salt)\b/],
  ['rice', /\b(riz|rice|jollof|thieb\w*|couscous)\b/], ['stew', /soupe|soup|sauce|ragout|stew|bouillon|achu|taro|mbongo|yassa|mafe/], ['plantain', /plantain|banane|banana|manioc|miondo|bobolo|frites|chips/],
  ['baguette', /baguette/], ['loaf', /\b(pain|bread|brioche|toast)\b/],
  ['beer', /biere|beer|\b(33|castel|guinness|mutzig|heineken|isenbeck|kadji)\b/], ['wine', /\b(vin|wine|champagne|whisky|whiskey|rhum|rum|vodka|gin)\b/], ['water', /\b(eau|water)\b/], ['soda', /coca|fanta|sprite|soda|top \w+|malta|pamplemousse/],
  ['tomato', /tomate|tomato|oignon|onion|legume|vegetable|fruit|mangue|avocat|ananas/], ['box', /comprime|tablet|paracetamol|sirop|syrup|pansement|dressing|creme|cream|masque|mask|gel|the\b|tea|cafe|coffee|biscuit/],
];
export function itemKind(name: string, section = ''): ItemKind | null {
  for (const t of [fold(name), fold(section)]) if (t) for (const [k, re] of RULES) if (re.test(t)) return k;
  return null;
}
