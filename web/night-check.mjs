// After the build: the night twins are there, placed right after their day rule, and what must
// stay (glass, yellow with dark text) stayed.
import { readdirSync, readFileSync } from 'node:fs';
const dir = new URL('./dist/assets/', import.meta.url);
const css = readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => readFileSync(new URL(f, dir), 'utf8')).sort((a, b) => b.length - a.length)[0];
const rule = (sel) => { const out = []; for (let i = css.indexOf(sel); i >= 0; i = css.indexOf(sel, i + 1)) { if (/[{},]/.test(css[i - 1] ?? '}')) out.push([i, css.slice(i, css.indexOf('}', i) + 1)]); } return out; };
const bad = [], esc = (c) => `.${c.replace(/[[\]#/.:()%]/g, '\\$&')}`;
for (const c of ['bg-white', 'bg-[#F8FAFC]', 'text-[#0F172A]', 'text-[#5B6B82]', 'border-[#E2E8F0]', 'from-white', 'bg-white/95', 'hover:bg-[#F8FAFC]']) {
  const day = rule(`${esc(c)}`).filter(([, r]) => /^[^{]*\{/.test(r))[0], twin = rule(`:where(html.dark) ${esc(c)}`)[0];
  console.log(c, '\n  day  ', day?.[1].slice(0, 170), '\n  night', twin?.[1].slice(0, 190));
  if (!twin || !day || twin[0] < day[0]) bad.push(c);
}
for (const c of ['bg-white/15', 'bg-[#FACC15]', 'bg-[#047857]']) if (rule(`:where(html.dark) ${esc(c)}`).length) bad.push(`${c} should stay`);
const on = css.match(/html\.dark :is\([^{]*\{color:[^}]*\}/g) ?? []; console.log(on.length, 'texts on bright grounds;', on[0]?.slice(0, 300)); if (on.length < 5) bad.push('bright grounds');
console.log((css.match(/html\.dark/g) ?? []).length, 'night selectors,', Math.round(css.length / 1024), 'kB');
if (bad.length) { console.log(`::error::Night colours: ${bad.join(', ')}`); process.exit(1); }
