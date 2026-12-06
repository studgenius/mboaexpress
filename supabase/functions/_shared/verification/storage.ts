// Private files in the driver-documents bucket, read with the service key.
import type { Env, FetchLike } from '../payments/types.ts';

const base = (env: Env) => (env('SUPABASE_URL') ?? '').replace(/\/$/, '');
const auth = (env: Env) => ({ apikey: env('SUPABASE_SERVICE_ROLE_KEY') ?? '', Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY') ?? ''}` });
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export async function downloadFile(env: Env, path: string, doFetch: FetchLike = fetch): Promise<{ bytes: Uint8Array; type: string } | null> {
  const res = await doFetch(`${base(env)}/storage/v1/object/driver-documents/${encodePath(path)}`, { headers: auth(env) });
  if (!res.ok) return null;
  return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'application/octet-stream' };
}

/** A link that works without signing in, for `seconds` (the authority's copy). */
export async function signedUrl(env: Env, path: string, seconds: number, doFetch: FetchLike = fetch): Promise<string | null> {
  const res = await doFetch(`${base(env)}/storage/v1/object/sign/driver-documents/${encodePath(path)}`, {
    method: 'POST', headers: { ...auth(env), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!res.ok) return null;
  const body = await res.json().catch(() => null);
  const rel = body?.signedURL ?? body?.signedUrl;
  return rel ? `${base(env)}/storage/v1${rel.startsWith('/') ? '' : '/'}${rel}` : null;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
