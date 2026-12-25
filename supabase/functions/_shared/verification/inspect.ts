// Checks of a driver's vehicle photos and document photos.
// With ANTHROPIC_API_KEY, Claude looks at each image (view, damage,
// cleanliness, plate, document readability). Without it, rules check that
// every required photo is there and big enough, and a person inspects the rest.
// Either way the result only helps the compliance team: it never approves.

import type { Env, FetchLike } from '../payments/types.ts';
import { inLanguage } from '../assist/language.ts';

export interface PhotoRef { id: string; photo_type: string; storage_path: string }
export interface PhotoFile extends PhotoRef { bytes?: number; type?: string; base64?: string }
export interface PhotoVerdict { id: string; photo_type: string; verdict: 'pass' | 'needs_review'; notes: string }
export interface InspectionReport { overall: 'pass' | 'needs_review'; summary: string; model: string; photos: PhotoVerdict[]; missing: string[] }

export const PHOTO_LABELS: Record<string, string> = {
  inside: 'interior (dashboard and seats)',
  outside_front: 'front of the vehicle',
  outside_back: 'rear of the vehicle with the number plate',
  outside_side: 'full side of the vehicle',
  license_document: "driver's licence",
  insurance_document: 'insurance certificate',
};

const MIN_BYTES = 40 * 1024; // smaller images are usually too blurry to check

/** Latest photo of each type. */
export function latestByType(photos: PhotoRef[]): PhotoRef[] {
  const seen = new Set<string>();
  return photos.filter((p) => (seen.has(p.photo_type) ? false : (seen.add(p.photo_type), true)));
}

export function rulesInspection(files: PhotoFile[], required: string[]): InspectionReport {
  const present = new Set(files.map((f) => f.photo_type));
  const missing = required.filter((r) => !present.has(r));
  const photos: PhotoVerdict[] = files.map((f) => {
    const issues: string[] = [];
    if (f.bytes == null) issues.push('file could not be opened');
    else if (f.bytes < MIN_BYTES) issues.push('image looks too small to read clearly; please retake it in good light');
    if (f.type && !/^image\/|application\/pdf/.test(f.type)) issues.push('not an image or PDF');
    return {
      id: f.id, photo_type: f.photo_type, verdict: 'needs_review',
      notes: issues.length ? `Rules check: ${issues.join('; ')}.` : 'Received. Condition to be checked by the compliance team (AI review not configured).',
    };
  });
  const problems = photos.filter((p) => p.notes.startsWith('Rules check')).length;
  const summary = [
    missing.length ? `Missing: ${missing.map((m) => PHOTO_LABELS[m] ?? m).join(', ')}.` : 'All required photos received.',
    problems ? `${problems} file${problems > 1 ? 's' : ''} may need to be retaken.` : '',
    'AI review is not configured, so a person will inspect the vehicle condition.',
  ].filter(Boolean).join(' ');
  return { overall: 'needs_review', summary, model: 'rules', photos, missing };
}

export const SYSTEM_PROMPT = `You help the compliance team of MboaExpress, a ride-hailing service in Cameroon, check a driver's vehicle photos and document photos before they are sent to the transport authority.
For each image, judge only what you can see. Do not guess identities. Reply with JSON only:
{"photos":[{"index":0,"view_matches":true,"usable":true,"damage":"none|minor|major","cleanliness":"good|fair|poor","plate_text":null,"document_readable":null,"issues":["short plain sentence"]}],"summary":"two short plain sentences for the team"}
- view_matches: the image shows the expected view or document.
- usable: sharp, well lit, not cropped.
- plate_text: the number plate if readable on vehicle photos, else null.
- document_readable: for licence/insurance images, whether name, number and expiry are readable; else null.
- issues: what a person should look at (damage, tyres, broken lights, dirty interior, unreadable text). Empty if none.`;

export function buildInspectionMessages(files: PhotoFile[], dossier: Record<string, unknown>) {
  const content: unknown[] = [];
  files.forEach((f, index) => {
    content.push({ type: 'text', text: `Image ${index}: expected ${PHOTO_LABELS[f.photo_type] ?? f.photo_type}.` });
    if (f.type === 'application/pdf') content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.base64 } });
    else content.push({ type: 'image', source: { type: 'base64', media_type: f.type, data: f.base64 } });
  });
  const vehicle = (dossier?.vehicle ?? {}) as Record<string, unknown>;
  content.push({ type: 'text', text: `Declared vehicle: ${[vehicle.type, vehicle.make, vehicle.model, vehicle.color].filter(Boolean).join(' ') || 'unknown'}, plate ${vehicle.plate ?? 'unknown'}.` });
  return [{ role: 'user', content }];
}

/** Reads Claude's JSON; any photo with an issue, a mismatch or major damage needs a person. */
export function parseInspection(text: string, files: PhotoFile[], required: string[], model: string): InspectionReport | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let raw: { photos?: Array<Record<string, unknown>>; summary?: unknown };
  try { raw = JSON.parse(match[0]); } catch { return null; }
  if (!Array.isArray(raw.photos)) return null;
  const photos: PhotoVerdict[] = files.map((f, index) => {
    const r = raw.photos!.find((p) => Number(p.index) === index) ?? {};
    const issues = Array.isArray(r.issues) ? (r.issues as unknown[]).map(String).filter(Boolean).slice(0, 4) : [];
    const ok = r.view_matches === true && r.usable === true && r.damage !== 'major' && r.cleanliness !== 'poor'
      && r.document_readable !== false && issues.length === 0;
    const facts = [
      r.damage && r.damage !== 'none' ? `damage: ${r.damage}` : '',
      r.cleanliness && r.cleanliness !== 'good' ? `cleanliness: ${r.cleanliness}` : '',
      typeof r.plate_text === 'string' && r.plate_text ? `plate read: ${r.plate_text}` : '',
      r.view_matches === false ? 'does not show the expected view' : '',
      r.usable === false ? 'not clear enough' : '',
      r.document_readable === false ? 'text not readable' : '',
    ].filter(Boolean);
    return { id: f.id, photo_type: f.photo_type, verdict: ok ? 'pass' : 'needs_review', notes: `AI: ${[...facts, ...issues].join('; ') || 'looks good'}.`.slice(0, 500) };
  });
  const present = new Set(files.map((f) => f.photo_type));
  const missing = required.filter((r) => !present.has(r));
  const overall = missing.length === 0 && photos.every((p) => p.verdict === 'pass') ? 'pass' : 'needs_review';
  const summary = (typeof raw.summary === 'string' ? raw.summary : '').slice(0, 400)
    + (missing.length ? ` Missing: ${missing.map((m) => PHOTO_LABELS[m] ?? m).join(', ')}.` : '');
  return { overall, summary: summary.trim() || (overall === 'pass' ? 'All photos look good.' : 'Some photos need a person to look.'), model, photos, missing };
}

export async function inspect(env: Env, files: PhotoFile[], required: string[], dossier: Record<string, unknown>, doFetch: FetchLike = fetch, lang?: unknown): Promise<InspectionReport> {
  const key = env('ANTHROPIC_API_KEY');
  const readable = files.filter((f) => f.base64 && f.type && /^image\/(jpeg|png|webp|gif)$|^application\/pdf$/.test(f.type));
  if (!key || readable.length === 0) return rulesInspection(files, required);
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 1500, system: inLanguage(SYSTEM_PROMPT, lang), messages: buildInspectionMessages(readable, dossier) }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const body = await res.json();
    const text = (body?.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('\n');
    const report = parseInspection(text, readable, required, model);
    if (!report) throw new Error('unreadable AI answer');
    // Files the AI could not open still need a person.
    for (const f of files) if (!readable.includes(f)) report.photos.push({ id: f.id, photo_type: f.photo_type, verdict: 'needs_review', notes: 'Could not be checked automatically.' });
    if (report.photos.some((p) => p.verdict !== 'pass')) report.overall = 'needs_review';
    return report;
  } catch (error) {
    console.error('vehicle inspection AI failed', error);
    return rulesInspection(files, required);
  }
}
