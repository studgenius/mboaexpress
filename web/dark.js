// The night colours, worked out from the day ones when the app is built. Each rule that paints
// a light surface, a dark text or a fine line gets a twin for <html class="dark">, right after
// it and with the same weight: the order of the rules, hovers and focus stay as they are.
const SURFACE = { FFFFFF: '151D2E', F8FAFC: '0D1422', F1F5F9: '1D273A', E2E8F0: '2A364D', CBD5E1: '3A4963', FDFBF4: '221E14', FBF9F2: '1B1C22', F6F3EA: '1D1D22', F1EEE5: '26262B', '0F172A': '1F2B42', '1E293B': '2B3954', ECFDF5: '0E2A24', FFFBEB: '2B2210', FEF2F2: '301A1E' };
const TEXT = { '0F172A': 'E9EEF6', '1E293B': 'DDE5F0', 334155: 'CBD5E3', 475569: 'B4C0D1', '5B6B82': '9AA8BD', '64748B': '9AA8BD', '047857': '3FCF9E', '065F46': '6EDCB5', A8861B: 'D9B84A', '7A5F0B': 'E3C878', C9A227: 'D9B84A' };
const LINE = { FFFFFF: '151D2E', E2E8F0: '2A364D', F1F5F9: '222D42', CBD5E1: '42526D', ECE8DD: '2C3345', E6E1D3: '363D50', F1EEE5: '262E40', DCD6C6: '3D4355', E9DDB4: '5C4D20', '0F172A': '94A3B8', '047857': '1FA67E' };

const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const x = Math.max(r, g, b), n = Math.min(r, g, b), l = (x + n) / 2, d = x - n;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1)), h = x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function rgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, k = (h / 60) % 6, x = c * (1 - Math.abs((k % 2) - 1)), m = l - c / 2;
  return [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(k)].map((v) => (v + m) * 255);
}
const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };

/** The night colour, or null when the day one stays. */
export function night(kind, c) {
  const hex = hexOf(c), [h, s, l] = hsl(c), chroma = s * (1 - Math.abs(2 * l - 1));
  const own = (kind === 'surface' ? SURFACE : kind === 'text' ? TEXT : LINE)[hex];
  if (own) return rgbOf(own);
  if (kind === 'text') return l >= 0.62 || lum(c) > 0.42 ? null : chroma < 0.18 ? rgb([h, Math.min(s, 0.25), 0.92 - l * 0.6]) : rgb([h, Math.min(s, 0.78), 0.7]);
  const light = l >= (kind === 'line' ? 0.7 : 0.8) || (l > 0.6 && chroma < 0.2);
  if (!light) return null;
  return rgb([h, Math.min(chroma * 2.4, 0.42), (kind === 'surface' ? 0.115 : 0.2) + (1 - l) * 0.45]);
}
/** A surface that stays bright at night: what is written on it stays dark. */
export const bright = (c) => !night('surface', c) && lum(c) > 0.3;

const kindOf = (prop) => (/^(color|caret-color|-webkit-text-fill-color|text-decoration-color)$/.test(prop) ? 'text'
  : /^(background(-color|-image)?|--tw-gradient-(from|to|via|stops))$/.test(prop) ? 'surface'
    : /^(border|outline|--tw-ring-color|--tw-ring-offset-color|--tw-shadow|box-shadow|--tw-inset)/.test(prop) && !/(width|style|radius|collapse|spacing|offset$)/.test(prop) ? 'line' : null);
const COLOR = /#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z])|rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*((?:var\([^()]*\))|[\d.]+%?)\s*)?\)/gi;
export function colorsOf(value) {
  return [...value.matchAll(COLOR)].map((m) => {
    if (m[1]) { let x = m[1]; if (x.length < 6) x = [...x].map((v) => v + v).join(''); return { c: rgbOf(x), a: x.length === 8 ? parseInt(x.slice(6), 16) / 255 : 1, by: '' }; }
    const by = m[5] ?? ''; return { c: [+m[2], +m[3], +m[4]], a: by && !by.startsWith('var') ? parseFloat(by) / (by.endsWith('%') ? 100 : 1) : 1, by };
  });
}
/** The value for the night, or null when nothing changes. */
export function nightValue(prop, value) {
  const kind = kindOf(prop);
  if (!kind || /url\(|color-mix\(/i.test(value)) return null;
  const list = colorsOf(value); let i = 0, changed = false;
  const out = value.replace(COLOR, (as) => {
    const { c, a, by } = list[i++];
    // Glass (white at 10%), veils and soft shadows stay.
    if (kind !== 'text' && a > 0 && a < 0.5) return as;
    if (kind !== 'text' && a < 0.9 && lum(c) < 0.1) return as;
    const n = night(kind, c);
    if (!n) return as;
    changed = true;
    return `rgb(${n.map(Math.round).join(' ')}${by ? ` / ${by}` : a < 1 ? ` / ${+a.toFixed(3)}` : ''})`;
  });
  return changed ? out : null;
}
export const nightSelector = (s) => (/^:root\b/.test(s) ? s.replace(/^:root/, ':root:where(.dark)') : /^html\b/.test(s) ? s.replace(/^html/, 'html:where(.dark)') : `:where(html.dark) ${s}`);

/** Dark texts on yellow, gold or orange: gathered while the rules are read. */
export class BrightOnes {
  grounds = new Set(); texts = new Map();
  look(selector, prop, value) {
    if (!/^\.[^\s:>+~,]+$/.test(selector.replace(/\\./g, 'x'))) return;
    if (prop === 'background-color' && !value.includes('color-mix')) { const [x] = colorsOf(value); if (x && x.a === 1 && bright(x.c)) this.grounds.add(selector); }
    if (prop === 'color' && nightValue(prop, value)) this.texts.set(selector, value);
  }
  css() {
    if (!this.grounds.size) return '';
    const g = `:is(${[...this.grounds].join(',')})`;
    return `:where(html.dark) :where(${g}){color:#0F172A}` + [...this.texts].map(([t, v]) => `html.dark ${g}${t},html.dark ${g} ${t}{color:${v}}`).join('');
  }
}

export const nightColours = {
  postcssPlugin: 'mbx-night',
  OnceExit(root, { parse }) {
    const ones = new BrightOnes(), twins = [];
    root.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes|font-face/.test(rule.parent.name)) return;
      if (rule.selector.includes('.dark')) return;
      const found = [];
      rule.each((d) => {
        if (d.type !== 'decl') return;
        for (const s of rule.selectors) ones.look(s, d.prop, d.value);
        const v = nightValue(d.prop, d.value); if (v) found.push([d, v]);
      });
      if (found.length) twins.push([rule, found]);
    });
    for (const [rule, found] of twins) {
      const twin = rule.clone({ selectors: rule.selectors.map(nightSelector) });
      twin.removeAll();
      for (const [d, value] of found) twin.append(d.clone({ value }));
      rule.after(twin);
    }
    const extra = ones.css(); if (extra) root.append(parse(extra));
  },
};
