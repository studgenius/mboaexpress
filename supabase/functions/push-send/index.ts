// Sends waiting phone notifications (push_outbox). Called by the database only:
// at once for a new order and every minute (public.call_function). The signing
// keys are created on the first run and kept in the database, readable by
// nobody but the server.
import { database } from '../_shared/payments/db.ts';
import { internalCall } from '../_shared/http/internal.ts';
import { newPushKeys, sendPush, type PushKeys, type PushRow } from '../_shared/push/webpush.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (request: Request) => {
  const db = database(env);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await internalCall(request, db))) return json({ error: 'Forbidden' }, 403);
  try {
    let keys = (await db.rpcService('push_keys', {})) as PushKeys | null;
    if (!keys) {
      const made = await newPushKeys();
      keys = (await db.rpcService('push_keys', { p_public: made.public, p_private: made.private })) as PushKeys;
    }
    const rows = ((await db.rpcService('push_take', { p_limit: 100 })) as PushRow[]) ?? [];
    const subject = env('PUSH_CONTACT') || 'https://mboaexpress.vercel.app';
    let sent = 0;
    await Promise.all(rows.map(async (row) => {
      const r = await sendPush(row, keys!, subject).catch((e) => ({ ok: false, gone: false, error: String(e).slice(0, 150) }));
      if (r.ok) sent++;
      await db.rpcService('push_done', { p_id: row.id, p_ok: r.ok, p_gone: r.gone, p_error: r.error ?? null }).catch(() => null);
    }));
    return json({ sent, failed: rows.length - sent });
  } catch (e) {
    console.error('push-send failed', e);
    return json({ error: 'failed' }, 500);
  }
});
