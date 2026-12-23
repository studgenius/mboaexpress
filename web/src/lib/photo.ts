// Photos and papers sent by drivers, owners and businesses. Pictures are redrawn
// before sending: smaller on a weak connection, and without the place where
// they were taken (phones write it inside the file).
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';

async function redraw(file: File, size: number, square: boolean): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('This picture cannot be read. Take a new one.')); i.src = url; });
    const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h);
    if (square && side < 200) throw new Error('This picture is too small. Take a new one.');
    const k = Math.min(1, size / (square ? side : Math.max(w, h)));
    const c = document.createElement('canvas');
    c.width = Math.round((square ? side : w) * k); c.height = Math.round((square ? side : h) * k);
    const g = c.getContext('2d');
    if (!g) throw new Error('This picture cannot be read. Take a new one.');
    // A portrait keeps the top of a tall picture, where the face is.
    if (square) g.drawImage(img, (w - side) / 2, (h - side) * 0.3, side, side, 0, 0, c.width, c.height);
    else g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('This picture cannot be read. Take a new one.'))), 'image/jpeg', 0.85));
  } finally { URL.revokeObjectURL(url); }
}

const offline = 'The connection dropped. Please send it again.';

export async function sendPortrait(userId: string, file: File): Promise<void> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a photo.');
  const path = `${userId}/${Date.now()}.jpg`;
  const up = await supabase.storage.from('profile-photos').upload(path, await redraw(file, 640, true), { contentType: 'image/jpeg' });
  if (up.error) throw new Error(offline);
  const { error } = await supabase.rpc('save_my_photo', { p_path: path });
  if (error) throw new Error(plainError(error.message));
}

export async function sendPaper(userId: string, type: string, file: File, number: string, expiry: string): Promise<void> {
  const pdf = file.type === 'application/pdf';
  if (!pdf && !file.type.startsWith('image/')) throw new Error('Choose a photo or a PDF.');
  if (file.size > 12 * 1024 * 1024) throw new Error('This file is larger than 12 MB.');
  const path = `${userId}/papers/${type}-${Date.now()}.${pdf ? 'pdf' : 'jpg'}`;
  const up = await supabase.storage.from('driver-documents').upload(path, pdf ? file : await redraw(file, 1800, false), { contentType: pdf ? 'application/pdf' : 'image/jpeg' });
  if (up.error) throw new Error(offline);
  const { error } = await supabase.rpc('save_my_document', { p_type: type, p_path: path, p_number: number || null, p_expiry: expiry || null });
  if (error) throw new Error(plainError(error.message));
}

const links = new Map<string, { url: string; until: number }>();
export async function photoLink(path: string): Promise<string | null> {
  const hit = links.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data } = await supabase.storage.from('profile-photos').createSignedUrl(path, 3600);
  if (!data?.signedUrl) return null;
  links.set(path, { url: data.signedUrl, until: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

/** The photo of a driver, when this person may see it (the database decides). */
export function useDriverPhoto(driverId: string | null | undefined, version: unknown = 0): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (!driverId) return;
    supabase.rpc('driver_photo', { p_driver: driverId }).then(async ({ data }) => {
      const u = typeof data === 'string' ? await photoLink(data) : null;
      if (live) setUrl(u);
    });
    return () => { live = false; };
  }, [driverId, version]);
  return url;
}
