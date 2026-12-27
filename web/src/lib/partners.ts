// Partner vendors and wallet gifts: types, labels and small helpers.
import { supabase } from '@/lib/supabase';
import { imageToBase64 } from '@/lib/errands';
import { isDataSaver } from '@/lib/connectivity';

export type VendorCategory = 'supermarket' | 'bakery' | 'restaurant' | 'bar' | 'pharmacy' | 'grocery' | 'forwarder' | 'other';
export type VendorStatus = 'applied' | 'contract_draft' | 'contract_sent' | 'active' | 'paused' | 'rejected';

export interface Vendor {
  id: string; owner_id: string; name: string; category: VendorCategory; description: string | null; address: string; city: string;
  lat: number | null; lng: number | null; phone: string; email: string | null; contact_name: string; contact_title: string | null;
  rccm: string | null; niu: string | null; opening_hours: string | null; contract_language: 'fr' | 'en'; logo_path: string | null;
  status: VendorStatus; commission_pct: number; payout_frequency: 'daily' | 'weekly' | 'monthly'; prep_minutes: number; hold_minutes?: number | null; min_order: number;
  is_open: boolean; featured: boolean; balance: number; admin_note: string | null; activated_at: string | null; created_at: string;
  profile?: Record<string, string | number | boolean | string[]>;
  offer_pct?: number | null; offer_until?: string | null;
  last_seen_at?: string | null; auto_closed_at?: string | null;
}
export interface VendorProduct {
  id: string; vendor_id: string; section: string; name: string; description: string | null; price: number; unit: string;
  photo_path: string | null; is_available: boolean; is_daily_special: boolean; sort: number;
  age_restricted?: boolean; prescription?: boolean;
}
export interface VendorContract {
  id: string; vendor_id: string; version: number; body: string; body_hash: string; terms: { commission_pct?: number; payout_frequency?: string };
  status: 'draft' | 'approved' | 'accepted' | 'declined' | 'superseded'; drafted_by: 'ai' | 'template' | 'admin';
  approved_at: string | null; accepted_at: string | null; accept_name: string | null; accept_title: string | null; accept_signature: string | null; decline_reason: string | null; created_at: string;
}
export interface VendorPayout { id: string; vendor_id: string; amount: number; operator: 'mtn' | 'orange'; phone: string; status: string; provider_reference: string | null; created_at: string }
export interface VendorLedger { id: number; vendor_id: string; direction: 'credit' | 'debit'; amount: number; kind: string; description: string | null; created_at: string }
export interface WalletGift {
  id: string; sender_id: string; recipient_phone: string; recipient_name: string | null; recipient_id: string | null; amount: number; message: string | null;
  funding: 'wallet' | 'payment'; status: 'awaiting_payment' | 'waiting_signup' | 'delivered' | 'refunded' | 'failed' | 'cancelled'; created_at: string; delivered_at: string | null; expires_at: string | null; claim_code?: string | null;
}

export const CATEGORY_LABEL: Record<VendorCategory, string> = {
  supermarket: 'Supermarket', bakery: 'Bakery', restaurant: 'Restaurant', bar: 'Bar', pharmacy: 'Pharmacy', grocery: 'Grocery', forwarder: 'Freight forwarder', other: 'Other shop',
};
export const VENDOR_STATUS_TEXT: Record<VendorStatus, string> = {
  applied: 'Application received', contract_draft: 'Contract being prepared', contract_sent: 'Contract ready for you', active: 'Live', paused: 'Paused', rejected: 'Not accepted',
};
export const GIFT_STATUS_TEXT: Record<WalletGift['status'], string> = {
  awaiting_payment: 'Waiting for payment', waiting_signup: 'Waiting for them to sign up', delivered: 'Delivered', refunded: 'Returned to you', failed: 'Payment failed', cancelled: 'Cancelled',
};

/** Public URL of a logo or product photo (vendor-media is a public bucket). */
export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return supabase.storage.from('vendor-media').getPublicUrl(path).data.publicUrl;
}

export async function uploadVendorMedia(vendorId: string, file: Blob, label: string): Promise<string> {
  const { base64 } = await imageToBase64(file, isDataSaver() ? 800 : 1200);
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const path = `${vendorId}/${label}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('vendor-media').upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error('The photo could not be uploaded. Try again.');
  return path;
}

/** Turns the contract's Markdown (# title, ## headings, **bold**, paragraphs) into blocks to render. */
export type ContractBlock = { kind: 'h1' | 'h2' | 'p'; parts: { text: string; bold: boolean }[] };
export function contractBlocks(body: string): ContractBlock[] {
  const bold = (line: string) => line.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((t) => (t.startsWith('**') && t.endsWith('**') ? { text: t.slice(2, -2), bold: true } : { text: t, bold: false }));
  return body.split(/\n{2,}/).map((chunk) => chunk.trim()).filter(Boolean).flatMap((chunk): ContractBlock[] => {
    const [first, ...rest] = chunk.split('\n');
    const tail: ContractBlock[] = rest.length ? [{ kind: 'p', parts: bold(rest.join(' ')) }] : [];
    if (first.startsWith('## ')) return [{ kind: 'h2', parts: bold(first.slice(3)) }, ...tail];
    if (first.startsWith('# ')) return [{ kind: 'h1', parts: bold(first.slice(2)) }, ...tail];
    return [{ kind: 'p', parts: bold(chunk.replace(/\n/g, ' ')) }];
  });
}
