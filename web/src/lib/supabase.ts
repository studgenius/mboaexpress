import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!url || !key) {
  // Show a readable message instead of a blank page.
  const message =
    'MboaExpress is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in web/.env.local, then restart "npm run dev".';
  document.body.innerHTML = `<div style="font-family:sans-serif;max-width:560px;margin:15vh auto;padding:24px;border:1px solid #FECACA;border-radius:12px;background:#FEF2F2;color:#7F1D1D">${message}</div>`;
  throw new Error(message);
}

export const supabase = createClient(url, key);
