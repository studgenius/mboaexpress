import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmationEmail, money, ratingEmail, sendMail, summaryEmail, summaryTotal, summaryUrl, type OutboxRow } from '../../supabase/functions/_shared/summaries/email.ts';

const trip: OutboxRow = {
  id: 1, to: 'kofi@example.org', name: 'Kofi', lang: 'fr', token: 'a'.repeat(64), app_url: null,
  summary: {
    kind: 'trip', ref: 'MBX-2026-000042', status: 'completed', pickup: 'Akwa', destination: 'Bonapriso <b>', fare: 2500,
    created_at: '2026-12-06T09:00:00Z', started_at: '2026-12-06T09:05:00Z', completed_at: '2026-12-06T09:25:00Z',
    driver: 'Dan', vehicle: 'Car', plate: 'LT 123 AB', payment_method: 'Cash', tip: { amount: 500, method: 'wallet', status: 'paid' },
    receipt: { receipt_no: 'MBX-2026-000042', distance_km: 6.2, duration_min: 20, base_fare: 500, distance_amount: 1550, time_amount: 450, minimum_topup: 0, adjustment: 0, fare: 2500 },
  },
};

test('trip summary email in French, escaped, with the link', () => {
  const m = summaryEmail(trip, 'https://mboaexpress.vercel.app/');
  assert.match(m.subject, /^Votre course MboaExpress du .* · 2 500 FCFA \(MBX-2026-000042\)$/);
  assert.match(m.text, /Bonjour Kofi,/);
  assert.match(m.text, /Distance: 6.2 km/);
  assert.match(m.text, /Pourboire: 500 FCFA/);
  assert.ok(m.text.includes(`https://mboaexpress.vercel.app/?summary=${'a'.repeat(64)}`));
  assert.ok(m.html.includes('Bonapriso &lt;b&gt;'));
  assert.ok(!m.html.includes('Bonapriso <b>'));
  assert.ok(!/commission/i.test(m.text));
});

test('errand summary email in English with items and fees', () => {
  const row: OutboxRow = { ...trip, lang: 'en', summary: {
    kind: 'errand', ref: 'E-7K2', status: 'delivered', errand_kind: 'market', market: 'Marché Central', address: 'Bonapriso',
    created_at: '2026-12-06T09:00:00Z', delivered_at: '2026-12-06T11:00:00Z', driver: 'Joël', estimate: 5000, goods_total: 4600,
    delivery_fee: 1000, service_fee: 300, charged: 5900, payment_method: 'wallet',
    items: [
      { name: 'Riz', qty: 2, unit: 'kg', status: 'found', estimate: 1300, price: 1400 },
      { name: 'Tomates', qty: 3, unit: 'tas', status: 'substituted', substitution: 'Tomates cerise', price: 1500 },
      { name: 'Huile', qty: 1, unit: 'L', status: 'unavailable' },
      { name: 'Savon', qty: 1, unit: '', status: 'declined', price: 300 },
    ],
  } };
  const m = summaryEmail(row, 'https://x.test');
  assert.equal(m.subject, 'Your MboaExpress order E-7K2 · delivered · 5,900 FCFA');
  assert.match(m.text, /2 kg × Riz: 1,400 FCFA/);
  assert.match(m.text, /replaced by Tomates cerise/);
  assert.match(m.text, /Huile: unavailable/);
  assert.ok(!m.text.includes('Savon'));
  assert.match(m.text, /Total paid: 5,900 FCFA/);
});

test('totals and helpers', () => {
  assert.equal(summaryTotal({ kind: 'errand', ref: 'x', status: 'delivered', created_at: '', estimate: 3000, delivery_fee: 1000, service_fee: 300 }), 4300);
  assert.equal(money(1234567, 'fr'), '1 234 567 FCFA');
  assert.equal(summaryUrl('https://a.b/', 'tok'), 'https://a.b/?summary=tok');
});

test('sendMail: log mode, missing config, Resend call', async () => {
  const mail = { subject: 's', text: 't', html: 'h' };
  const orig = console.log; console.log = () => {};
  assert.deepEqual(await sendMail((k) => (k === 'MAIL_PROVIDER' ? 'log' : undefined), 'a@b.co', mail), { ok: true, id: 'log' });
  console.log = orig;
  assert.equal((await sendMail(() => undefined, 'a@b.co', mail)).ok, false);
  let sentBody: Record<string, unknown> = {};
  const env = (k: string) => ({ RESEND_API_KEY: 're_x', MAIL_FROM: 'MboaExpress <recus@mboa.cm>' } as Record<string, string>)[k];
  const r = await sendMail(env, 'a@b.co', mail, async (_url, init) => { sentBody = JSON.parse(String(init?.body)); return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 }); });
  assert.deepEqual(r, { ok: true, id: 'em_1' });
  assert.deepEqual(sentBody.to, ['a@b.co']);
});

test('order confirmation email: slot in Douala time, tracking link, escaped, never the delivery code', () => {
  const m = confirmationEmail({ id: 9, type: 'confirmation', to: 'a@example.org', name: 'Awa', lang: 'fr', token: 'b'.repeat(16), app_url: null,
    summary: { ref: 'V-3FA91C', errand_kind: 'vendor', shop: 'Chez <Paul>', slot_from: '2026-12-23T11:30:00Z', slot_to: '2026-12-23T12:00:00Z', total: 3950, cash: false, track: 'b'.repeat(16), items: [{ name: 'Baguette', qty: 10, unit: '' }] } }, 'https://x.test/');
  assert.equal(m.subject, 'Commande V-3FA91C enregistrée');
  assert.match(m.text, /12:30 – 13:00/);
  assert.ok(m.html.includes('https://x.test/?o=' + 'b'.repeat(16)));
  assert.ok(m.html.includes('Chez &lt;Paul&gt;') && !m.html.includes('<Paul>'));
});

test('"Rate later" email: the link, both languages, nothing unescaped', () => {
  const row = { id: 9, type: 'rating' as const, to: 'a@b.cm', name: 'Aline', lang: 'fr' as const, token: 'b'.repeat(64), app_url: null, summary: { kind: 'ride' as const, driver: 'Samuel', what: 'Akwa → <b>Bali', at: '2026-12-27T18:00:00Z' } };
  const m = ratingEmail(row, 'https://mboaexpress.vercel.app/');
  assert.equal(m.subject, 'Votre course avec Samuel : donnez votre avis');
  assert.ok(m.text.includes(`https://mboaexpress.vercel.app/?rate=${'b'.repeat(64)}`) && m.html.includes(`/?rate=${'b'.repeat(64)}`));
  assert.ok(m.html.includes('&lt;b&gt;Bali') && !m.html.includes('<b>Bali'));
  assert.match(ratingEmail({ ...row, lang: 'en', summary: { ...row.summary, kind: 'errand', driver: '' } }, 'https://x.test').subject, /^Your delivery: tell us/);
});
