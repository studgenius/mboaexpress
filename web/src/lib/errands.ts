// Errands in the app: types, database calls, and the media helpers that turn
// a photo, a voice note or a short video into something the AI can read.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { MapVehicle, VehicleKind } from '@/lib/live-map';
import { listHint, parseListRules } from '@/lib/list-rules';
import { isDataSaver } from '@/lib/connectivity';

export type ErrandKind = 'market' | 'essentials' | 'moving' | 'vendor';
export type ErrandStatus = 'searching' | 'accepted' | 'shopping' | 'awaiting_approval' | 'approved' | 'delivering' | 'delivered' | 'cancelled';
export type ItemStatus = 'pending' | 'found' | 'substituted' | 'unavailable' | 'declined';

export interface Errand {
  id: string; code: string; customer_id: string; kind: ErrandKind; status: ErrandStatus; channel: string;
  for_someone_else: boolean; recipient_name: string; recipient_phone: string;
  address: string; lat: number | null; lng: number | null; address_note: string | null;
  market_name: string | null; market_lat: number | null; market_lng: number | null; note: string | null; scheduled_for: string | null;
  details: { volume_m3?: number; helpers?: number; floors_from?: number; floors_to?: number; inventory?: { name: string; qty: number; volume_m3?: number }[]; ai_summary?: string; age_check?: boolean };
  driver_id: string | null; distance_km: number | null; estimate: number; goods_total: number | null; delivery_fee: number; service_fee: number;
  hold_amount: number; charged_amount: number | null; driver_earning: number | null; commission: number | null;
  payment_method: 'wallet' | 'cash'; payment_status: string; receipt_path: string | null; proof_path: string | null; track_token: string;
  accepted_at: string | null; approved_at: string | null; picked_up_at: string | null; arrived_at?: string | null; delivered_at: string | null; cancelled_at: string | null; cancel_reason: string | null;
  created_at: string; updated_at: string;
  vendor_id?: string | null; vendor_status?: 'pending' | 'accepted' | 'ready' | 'rejected' | 'returned' | null; vendor_amount?: number | null;
  courier_bonus?: number; vendor_hold_until?: string | null; vendor_restocked_at?: string | null; slot_from?: string | null; slot_to?: string | null;
}
export interface ErrandItem {
  id: string; errand_id: string; position: number; name: string; qty: number; unit: string; catalog_id: string | null;
  est_price: number; ref_price: number | null; status: ItemStatus; actual_price: number | null; substitution: string | null; photo_path: string | null; price_flag: boolean; note: string | null;
}
export interface DraftItem { name: string; qty: number; unit: string; note?: string; catalog_id?: string; est_price?: number }
export interface CatalogItem { id: string; kind: 'gas' | 'water' | 'other'; name: string; unit: string; price: number; cycle_days: number; is_active: boolean; sort: number }
export interface Quote {
  kind: ErrandKind; items: (DraftItem & { est_price: number; ref_price: number | null; source: string })[]; estimate: number; distance_km: number;
  delivery_fee: number; service_fee: number; total_estimate: number; hold: number; wallet_balance: number; cash_allowed: boolean; margin_pct: number;
}
export interface MovingEstimate { items: { name: string; qty: number; volume_m3: number }[]; volume_m3: number; helpers: number; summary: string; source: 'ai' | 'rooms' }
export interface HouseholdCycle { user_id: string; kind: 'gas' | 'water' | 'other'; catalog_id: string | null; address: string | null; lat: number | null; lng: number | null; last_delivered_at: string | null; avg_days: number | null; next_due: string | null; remind: boolean }

export const KIND_LABEL: Record<ErrandKind, string> = { market: 'Market basket', essentials: 'Gas & water', moving: 'Moving', vendor: 'Shop order' };
export const VENDOR_STATUS_LABEL: Record<string, string> = { pending: 'Waiting for the shop to accept', accepted: 'The shop is preparing your order', ready: 'Ready for pick-up', rejected: 'The shop could not take the order', returned: 'Not collected: back on the shelves' };
export const STATUS_LABEL: Record<ErrandStatus, string> = {
  searching: 'Looking for a courier', accepted: 'Courier found', shopping: 'Shopping now', awaiting_approval: 'Waiting for your OK',
  approved: 'Approved: buying', delivering: 'On the way to you', delivered: 'Delivered', cancelled: 'Cancelled',
};
export const DRIVER_STATUS_LABEL: Record<ErrandStatus, string> = {
  searching: 'Open', accepted: 'Accepted', shopping: 'Shopping', awaiting_approval: 'Waiting for the customer', approved: 'Approved: pay and go',
  delivering: 'Delivering', delivered: 'Delivered', cancelled: 'Cancelled',
};
export const ACTIVE: ErrandStatus[] = ['searching', 'accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering'];
export const xaf = (n: number | null | undefined) => `${Math.round(n ?? 0).toLocaleString('fr-FR').replace(/ | /g, ' ')} FCFA`;

/** Readable message for a database refusal ("INSUFFICIENT_WALLET_BALANCE: …"). */
export function errandError(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('INSUFFICIENT_WALLET_BALANCE')) return 'Your wallet balance is too low. Top up in Wallet, then try again.';
  if (m.includes('ERRAND_TAKEN')) return 'Another shopper took this errand.';
  if (m.includes('WRONG_CODE')) return 'Wrong code. Ask the person receiving for the 4-digit delivery code.';
  if (m.includes('CODE_LOCKED')) return 'Too many wrong codes. Call support to confirm the delivery.';
  if (m.includes('TOO_LATE')) return 'Too late to change this: the goods are already bought.';
  if (m.includes('PHONE_REQUIRED')) return 'Add your phone number in your profile first.';
  if (m.includes('NOT_ALLOWED') || m.includes('NOT_APPROVED')) return 'Errands are for approved drivers with Errands switched on.';
  const colon = m.indexOf(':');
  if (colon > 0 && /^[A-Z_]+$/.test(m.slice(0, colon))) return m.slice(colon + 1).trim().replace(/^./, (c) => c.toUpperCase());
  return m || 'Something went wrong. Please try again.';
}

export async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(errandError(error.message));
  return data as T;
}

async function assist<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('errand-assist', { body });
  if (error) {
    const context = (error as { context?: unknown }).context;
    // No answer at all: the function is not deployed, or blocked by the
    // browser because APP_ORIGIN does not list this site's address.
    let message = context instanceof Response
      ? `The assistant is unavailable right now (error ${context.status}).`
      : 'The assistant could not be reached. Check that errand-assist is deployed and that APP_ORIGIN includes this site\'s address.';
    try { if (context instanceof Response) { const p = await context.json(); if (p?.error) message = String(p.error); } } catch { /* keep default */ }
    throw new Error(message);
  }
  return data as T;
}

/** The assistant reads the list; if it cannot be reached, the same rules run here. */
export async function parseListText(text: string): Promise<{ items: DraftItem[]; hint: 'market' | 'gas' | 'water'; source: string }> {
  try {
    return await assist<{ items: DraftItem[]; hint: 'market' | 'gas' | 'water'; source: string }>({ action: 'parse', text });
  } catch (e) {
    console.warn('errand-assist unavailable, reading the list here', e);
    return { items: parseListRules(text), hint: listHint(text), source: 'browser' };
  }
}
export const parseListPhoto = async (file: File) => assist<{ items: DraftItem[]; hint: 'market' | 'gas' | 'water'; source: string }>({ action: 'parse', image: await imageToBase64(file, 1600) });
export const transcribeVoice = async (blob: Blob) => assist<{ text: string }>({ action: 'transcribe', audio: { base64: await blobToBase64(blob), mediaType: blob.type || 'audio/webm' } });
export const estimateMoving = async (frames: { base64: string; mediaType: string }[], bedrooms: number, notes: string) => assist<MovingEstimate>({ action: 'moving', frames, bedrooms, notes });

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Shrinks a photo (longest side `max` px, JPEG) so it uploads fast on mobile data. */
export async function imageToBase64(file: Blob, max = 1600): Promise<{ base64: string; mediaType: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return { base64: c.toDataURL('image/jpeg', 0.82).split(',')[1], mediaType: 'image/jpeg' };
  } finally { URL.revokeObjectURL(url); }
}

/** Still images spread through a video (the AI reads images, not video). */
export async function videoFrames(file: File, count = 10, max = 1024): Promise<{ base64: string; mediaType: string }[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = url;
  try {
    await new Promise<void>((resolve, reject) => { video.onloadedmetadata = () => resolve(); video.onerror = () => reject(new Error('This video cannot be read here. Try another file or describe the rooms.')); });
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
    const scale = Math.min(1, max / Math.max(video.videoWidth || max, video.videoHeight || max));
    const c = document.createElement('canvas');
    c.width = Math.round((video.videoWidth || max) * scale); c.height = Math.round((video.videoHeight || max) * scale);
    const ctx = c.getContext('2d')!;
    const frames: { base64: string; mediaType: string }[] = [];
    for (let i = 0; i < count; i++) {
      const t = Math.min(duration - 0.05, (duration * (i + 0.5)) / count);
      await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = Math.max(0, t); });
      ctx.drawImage(video, 0, 0, c.width, c.height);
      frames.push({ base64: c.toDataURL('image/jpeg', 0.72).split(',')[1], mediaType: 'image/jpeg' });
    }
    return frames;
  } finally { URL.revokeObjectURL(url); }
}

/** Records a voice note with the microphone; stop() resolves with the audio. */
export async function startRecording(): Promise<{ stop: () => Promise<Blob>; cancel: () => void }> {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser cannot record voice notes. Type the list or send a photo of it instead.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) ?? '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start();
  const end = () => stream.getTracks().forEach((t) => t.stop());
  const timer = window.setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, 120_000); // 2 minutes at most
  return {
    stop: () => new Promise<Blob>((resolve) => {
      const finish = () => { window.clearTimeout(timer); end(); resolve(new Blob(chunks, { type: (rec.mimeType || 'audio/webm').split(';')[0] })); };
      if (rec.state === 'recording') { rec.onstop = finish; rec.stop(); } else finish();
    }),
    cancel: () => { window.clearTimeout(timer); if (rec.state === 'recording') rec.stop(); end(); },
  };
}

/** Uploads a shopper photo into errand-photos/<errand id>/… and returns its path. */
export async function uploadErrandPhoto(errandId: string, file: Blob, label: string): Promise<string> {
  const { base64 } = await imageToBase64(file, isDataSaver() ? 900 : 1400);
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const path = `${errandId}/${label}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('errand-photos').upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error('The photo could not be uploaded. Check your connection and try again.');
  return path;
}

export function useErrandPhoto(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    let alive = true;
    supabase.storage.from('errand-photos').createSignedUrl(path, 600).then(({ data }) => { if (alive) setUrl(data?.signedUrl ?? null); });
    return () => { alive = false; };
  }, [path]);
  return url;
}

/** The shopper's position on the customer's map (every 6 s). */
export function useErrandDriver(errandId: string | null | undefined, active: boolean): MapVehicle | null {
  const [vehicle, setVehicle] = useState<MapVehicle | null>(null);
  useEffect(() => {
    if (!errandId || !active) { setVehicle(null); return; }
    let alive = true;
    const load = async () => {
      const { data } = await supabase.rpc('errand_driver_location', { p_errand: errandId });
      const row = (data as Array<{ lat: number; lng: number; heading: number | null; kind: VehicleKind }> | null)?.[0];
      if (alive) setVehicle(row ? { lat: row.lat, lng: row.lng, heading: row.heading, kind: row.kind ?? 'moto', assigned: true } : null);
    };
    load();
    const timer = window.setInterval(load, 6_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [errandId, active]);
  return vehicle;
}

/** One errand with its items, kept live. */
export function useErrand(id: string | null) {
  const [errand, setErrand] = useState<Errand | null>(null);
  const [items, setItems] = useState<ErrandItem[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) { setErrand(null); setItems([]); return; }
    let alive = true;
    const load = async () => {
      const [{ data: e }, { data: it }] = await Promise.all([
        supabase.from('errands').select('*').eq('id', id).maybeSingle(),
        supabase.from('errand_items').select('*').eq('errand_id', id).order('position'),
      ]);
      if (!alive) return;
      setErrand((e as Errand) ?? null);
      setItems((it as ErrandItem[]) ?? []);
    };
    load();
    const ch = supabase.channel(`errand-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'errands', filter: `id=eq.${id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'errand_items', filter: `errand_id=eq.${id}` }, load)
      .subscribe();
    const timer = window.setInterval(load, 15_000); // in case realtime is off
    return () => { alive = false; supabase.removeChannel(ch); window.clearInterval(timer); };
  }, [id, tick]);
  return { errand, items, reload: () => setTick((t) => t + 1) };
}
