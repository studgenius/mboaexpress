import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64u, encrypt, newPushKeys, sendPush, unb64u, vapidHeader } from '../../supabase/functions/_shared/push/webpush.ts';

const UA = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';

test('encryption matches the published example (RFC 8291, appendix A)', async () => {
  const out = await encrypt('When I grow up, I want to be a watermelon', UA, AUTH, {
    salt: 'DGv6ra1nlYgDCS1FRnbzlw', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    pub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the sender signature verifies and names the push service', async () => {
  const keys = await newPushKeys();
  const h = await vapidHeader('https://fcm.googleapis.com/fcm/send/x', keys, 'https://x.test');
  const [, jwt, k] = /^vapid t=(.+), k=(.+)$/.exec(h)!;
  const [a, b, sig] = jwt.split('.');
  assert.equal(JSON.parse(new TextDecoder().decode(unb64u(b))).aud, 'https://fcm.googleapis.com');
  const pub = await crypto.subtle.importKey('raw', unb64u(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64u(sig), new TextEncoder().encode(`${a}.${b}`)));
});

test('a phone that is gone is reported, and the text never leaves in clear', async () => {
  let body: Uint8Array | null = null;
  const r = await sendPush({ id: 1, endpoint: 'https://fcm.googleapis.com/x', p256dh: UA, auth: AUTH, title: 'Livraison', body: 'secret', url: '/', tag: null, ttl: 60 }, await newPushKeys(), 'https://x.test',
    (async (_u: string, init: RequestInit) => { body = init.body as Uint8Array; return new Response(null, { status: 410 }); }) as typeof fetch);
  assert.deepEqual([r.ok, r.gone], [false, true]);
  assert.ok(!new TextDecoder().decode(body!).includes('secret'));
});
