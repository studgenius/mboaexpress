// Signature helpers (Web Crypto only).

const enc = new TextEncoder();

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase().replace(/^sha256=/, '');
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4);
  const bin = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Constant-time check of a hex HMAC-SHA256 over `message`. */
export async function verifyHmacHex(message: string, signatureHex: string | null | undefined, secret: string) {
  if (!signatureHex || !secret) return false;
  const sig = hexToBytes(signatureHex);
  if (!sig) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(secret), sig as BufferSource, enc.encode(message));
}

export async function hmacHex(message: string, secret: string) {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Verifies an HS256 JWT and returns its payload, or null. */
export async function verifyJwtHs256(token: string | null | undefined, secret: string, nowSec = Math.floor(Date.now() / 1000)) {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const sig = base64UrlToBytes(s);
  const headerBytes = base64UrlToBytes(h);
  const payloadBytes = base64UrlToBytes(p);
  if (!sig || !headerBytes || !payloadBytes) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(headerBytes));
    if (header.alg !== 'HS256') return null;
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig as BufferSource, enc.encode(`${h}.${p}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as Record<string, unknown>;
    if (typeof payload.exp === 'number' && payload.exp < nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}
