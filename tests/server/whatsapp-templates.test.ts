import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { sendTemplate, templateFor, TEMPLATES } from '../../supabase/functions/_shared/channels/templates.ts';

const fill = (body: string, values: string[]) => body.replace(/\{\{(\d)\}\}/g, (_, n) => values[Number(n) - 1]);
test('each template finds its own message again, with the details in order', () => {
  for (const t of TEMPLATES) {
    const f = templateFor(fill(t.body, t.examples));
    assert.equal(f?.template, t); assert.deepEqual(f?.params, t.examples);
    assert.equal((t.body.match(/\{\{/g) ?? []).length, t.examples.length);
    assert.ok(!/^\{\{|\}\}$/.test(t.body), 'Meta refuses a detail at the start or the end');
  }
});
test('the database still writes these texts', () => {
  const sql = readdirSync('supabase/migrations').sort().map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n').replace(/''/g, "'");
  for (const t of TEMPLATES) for (const part of t.body.split(/\{\{\d\}\}/).map((p) => p.trim()).filter((p) => p.length > 14)) {
    const core = part.replace(/^[().:\s]+|[().:\s]+$/g, '').replace(/\s*\($/, '');
    assert.ok(sql.includes(core), `not in the database: ${core}`);
  }
  const doc = readFileSync('docs/WHATSAPP.md', 'utf8');
  for (const t of TEMPLATES) assert.ok(doc.includes(t.body), `not in the guide: ${t.name} ${t.lang}`);
});
test('a driver without a known vehicle, and messages without a template', () => {
  assert.deepEqual(templateFor('MboaExpress : Eric arrive. Votre code PIN est 4827 : donnez-le au chauffeur au départ.')?.params, ['Eric', 'véhicule dans l’application', '4827']);
  assert.equal(templateFor('MboaExpress : vous êtes arrivé. Prix 1500 FCFA (espèces). Merci !'), null);
});
test('sent only when switched on, in Meta’s format', async () => {
  const calls: { url: string; body: string }[] = [];
  const fake = (async (url: string, init: { body: string }) => { calls.push({ url, body: init.body }); return new Response('{}', { status: 200 }); }) as never;
  const env = (on: string) => (k: string) => ({ WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '9', WHATSAPP_TEMPLATES: on } as Record<string, string>)[k];
  const msg = 'MboaExpress: your driver has arrived at Akwa. PIN 4827.';
  assert.equal(await sendTemplate(env(''), '+237600', msg, fake), null); assert.equal(calls.length, 0);
  assert.deepEqual(await sendTemplate(env('on'), '+237600', msg, fake), { ok: true });
  assert.match(calls[0].url, /\/v25\.0\/9\/messages$/);
  const t = JSON.parse(calls[0].body).template;
  assert.equal(t.name, 'trip_driver_here'); assert.equal(t.language.code, 'en'); assert.deepEqual(t.components[0].parameters.map((p: { text: string }) => p.text), ['Akwa', '4827']);
});
