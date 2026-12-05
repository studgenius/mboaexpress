// POST /functions/v1/authority-dispatch  { case_id, note? }   (an admin's JWT)
// The compliance team approves a case: the dossier is built and sent to the
// transport authority (email when configured), and the step is recorded.

import { database, DbError } from '../_shared/payments/db.ts';
import { buildDossierEmail, sendDossier } from '../_shared/verification/dossier.ts';
import { signedUrl } from '../_shared/verification/storage.ts';

const env = (name: string) => Deno.env.get(name);
const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const { case_id, note } = await request.json().catch(() => ({}));
  if (typeof case_id !== 'string') return json({ error: 'case_id required' }, 400);

  const db = database(env);
  try {
    const c = await db.rpcAsUser('admin_review_verification', { p_case: case_id, p_decision: 'approve', p_note: note ?? null }, userJwt) as
      { authority_name: string | null; dossier: Record<string, unknown>; ai_report: { summary?: string } | null; files: { photo_type: string; storage_path: string }[] };
    const files = await Promise.all((c.files ?? []).map(async (f) => ({ photo_type: f.photo_type, url: await signedUrl(env, f.storage_path, 14 * 24 * 3600) })));
    const email = buildDossierEmail(case_id, c.authority_name ?? 'Transport authority', c.dossier ?? {}, files, c.ai_report?.summary);
    const sent = await sendDossier(env, email);
    await db.rpcService('record_authority_dispatch', { p_case: case_id, p_channel: sent.channel, p_ok: sent.ok, p_detail: sent.detail });
    return json({ sent: sent.ok, channel: sent.channel, detail: sent.detail, reference: email.ref });
  } catch (error) {
    const msg = error instanceof DbError ? error.message : '';
    if (msg.includes('NOT_ALLOWED')) return json({ error: 'Admins only.' }, 403);
    if (msg.includes('WRONG_STEP')) return json({ error: 'This case is not waiting for the compliance team.' }, 409);
    console.error('authority-dispatch failed', error);
    return json({ error: 'Could not prepare the dossier.' }, 500);
  }
});
