import '@/lib/recovery'; // first: reads the link of a lost password before it is cleaned
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
// Supabase's Connect window names the public key either "anon" or
// "publishable" depending on the project; accept both.
export const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;

if (!url || !SUPABASE_KEY) {
  // Show a readable message instead of a blank page.
  const message =
    'MboaExpress is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (on your computer: in web/.env.local, then restart "npm run dev"; online: in Vercel › Settings › Environment Variables, then Redeploy).';
  document.body.innerHTML = `<div style="font-family:sans-serif;max-width:560px;margin:15vh auto;padding:24px;border:1px solid #FECACA;border-radius:12px;background:#FEF2F2;color:#7F1D1D">${message}</div>`;
  throw new Error(message);
}

export const supabase = createClient(url, SUPABASE_KEY);
