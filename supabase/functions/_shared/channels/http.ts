// Small helpers shared by the channel Edge Functions.
import type { Env } from '../payments/types.ts';

export const env: Env = (name) => Deno.env.get(name);

/** Africa's Talking does not sign its callbacks: the URL carries a secret (?key=...). */
export function keyOk(url: URL): boolean {
  const secret = env('CHANNEL_WEBHOOK_SECRET');
  return Boolean(secret) && url.searchParams.get('key') === secret;
}

export async function formBody(request: Request): Promise<Record<string, string>> {
  const text = await request.text();
  return Object.fromEntries(new URLSearchParams(text));
}

export const text = (body: string, status = 200, type = 'text/plain') => new Response(body, { status, headers: { 'Content-Type': `${type}; charset=utf-8` } });
