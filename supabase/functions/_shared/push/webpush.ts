// Web Push without a library: message encryption (RFC 8291, aes128gcm) and
// the sender's signature (VAPID, RFC 8292), with the platform's WebCrypto.

type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();
const join = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string): Bytes => {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const jwkOf = (pub: Uint8Array, d?: string): JsonWebKey => ({ kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ...(d ? { d } : {}), ext: true });

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Encrypts a message so only that browser can read it. `fixed` is for the RFC test vector. */
export async function encrypt(message: string, p256dh: string, auth: string, fixed?: { salt: string; pub: string; d: string }): Promise<Bytes> {
  const ua = unb64u(p256dh);
  let pub: Bytes, priv: CryptoKey;
  if (fixed) {
    pub = unb64u(fixed.pub);
    priv = await crypto.subtle.importKey('jwk', jwkOf(pub, fixed.d), EC, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey(EC, true, ['deriveBits']) as CryptoKeyPair;
    pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    priv = pair.privateKey;
  }
  const salt = fixed ? unb64u(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const uaKey = await crypto.subtle.importKey('raw', ua, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, priv, 256));
  const ikm = await hkdf(unb64u(auth), shared, join(enc.encode('WebPush: info\0'), ua, pub), 32);
  const cek = await hkdf(salt, ikm, join(enc.encode('Content-Encoding: aes128gcm\0')), 16);
  const nonce = await hkdf(salt, ikm, join(enc.encode('Content-Encoding: nonce\0')), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(enc.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body); // record size 4096
}

export interface PushKeys { public: string; private: string }

export async function newPushKeys(): Promise<PushKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { public: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))), private: jwk.d! };
}

/** Proves to the push service who is sending (valid 12 hours, for that service only). */
export async function vapidHeader(endpoint: string, keys: PushKeys, subject: string, now = Date.now()): Promise<string> {
  const part = (o: unknown) => b64u(enc.encode(JSON.stringify(o)));
  const data = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const key = await crypto.subtle.importKey('jwk', jwkOf(unb64u(keys.public), keys.private), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(data)));
  return `vapid t=${data}.${b64u(sig)}, k=${keys.public}`;
}

export interface PushRow { id: number; endpoint: string; p256dh: string; auth: string; title: string; body: string; url: string; tag: string | null; ttl: number }

export async function sendPush(row: PushRow, keys: PushKeys, subject: string, doFetch: typeof fetch = fetch): Promise<{ ok: boolean; gone: boolean; error?: string }> {
  const body = await encrypt(JSON.stringify({ title: row.title, body: row.body, url: row.url, tag: row.tag }), row.p256dh, row.auth);
  const res = await doFetch(row.endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: await vapidHeader(row.endpoint, keys, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(row.ttl), Urgency: 'high' },
    body,
  });
  await res.body?.cancel().catch(() => undefined);
  return { ok: res.ok, gone: res.status === 404 || res.status === 410, error: res.ok ? undefined : `HTTP ${res.status}` };
}
