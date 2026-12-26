// Writes voice/lines.json: every sentence Awa says in the tour, in both languages.
// Run from the repository: npx tsx voice/lines.ts
import { writeFileSync } from 'node:fs';
import { TOUR } from '../web/src/lib/tour.ts';
import fr from '../web/src/i18n/fr.ts';
import { clipId, spoken } from '../web/src/lib/awa-voice.ts';
const t = (s: string) => (fr as Record<string, string>)[s] ?? s;
const steps = [...Object.values(TOUR).flat().map((s) => [s.title, s.text]), ['You are ready!', 'You can see this tour again from Help & support.']];
const lines = new Map<string, { id: string; lang: string; text: string }>();
for (const [title, text] of steps) for (const lang of ['fr', 'en']) {
  const words = lang === 'fr' ? spoken(t(title), t(text)) : spoken(title, text);
  lines.set(lang + words, { id: clipId(words), lang, text: words });
}
writeFileSync(new URL('./lines.json', import.meta.url), JSON.stringify([...lines.values()], null, 1) + '\n');
console.log(lines.size, 'sentences');
