// POST /functions/v1/vehicle-inspect  { case_id }   (the driver's or an admin's JWT)
// Checks the vehicle and document photos of a verification case and records
// the result (record_ai_check). The database decides who may run it.

import { database, DbError } from '../_shared/payments/db.ts';
import { inspect, latestByType, type PhotoFile, type PhotoRef } from '../_shared/verification/inspect.ts';
import { downloadFile, toBase64 } from '../_shared/verification/storage.ts';

const env = (name: string) => Deno.env.get(name);
const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const MAX_BYTES = 4.5 * 1024 * 1024;

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const { case_id } = await request.json().catch(() => ({}));
  if (typeof case_id !== 'string') return json({ error: 'case_id required' }, 400);

  const db = database(env);
  try {
    const ctx = await db.rpcAsUser('verification_ai_context', { p_case: case_id }, userJwt) as
      { photos: PhotoRef[]; required: string[]; dossier: Record<string, unknown> };
    const files: PhotoFile[] = await Promise.all(latestByType(ctx.photos ?? []).map(async (p) => {
      const file = await downloadFile(env, p.storage_path);
      if (!file) return { ...p };
      return { ...p, bytes: file.bytes.length, type: file.type, base64: file.bytes.length <= MAX_BYTES ? toBase64(file.bytes) : undefined };
    }));
    const report = await inspect(env, files, ctx.required ?? [], ctx.dossier ?? {});
    await db.rpcService('record_ai_check', { p_case: case_id, p_report: report });
    return json({ overall: report.overall, summary: report.summary, model: report.model });
  } catch (error) {
    const msg = error instanceof DbError ? error.message : '';
    if (msg.includes('NOT_ALLOWED')) return json({ error: 'Not your verification.' }, 403);
    if (msg.includes('NOT_AT_AI_STEP')) return json({ error: 'This verification is past the photo check.' }, 409);
    console.error('vehicle-inspect failed', error);
    return json({ error: 'The photo check could not run. The compliance team will review your photos.' }, 500);
  }
});
