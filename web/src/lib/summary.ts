// Summary pages (/?summary=<token>) and backup emails of trips and errands.
import { supabase } from '@/lib/supabase';

export type SummaryKind = 'trip' | 'errand';

export interface SummaryItem { name: string; substitution: string | null; qty: number; unit: string | null; status: string; estimate: number | null; price: number | null }
export interface Summary {
  kind: SummaryKind; ref: string; status: string; live: boolean; customer: string; created_at: string; expires_at?: string;
  driver: string | null; vehicle: string | null; payment_method: string | null; payment_status: string | null;
  tip: { amount: number; method: string; status: string } | null; cancel_reason: string | null;
  driver_lat: number | null; driver_lng: number | null; position_at: string | null;
  // trips
  service?: string; vehicle_type?: string; booking_mode?: string | null; pickup?: string; destination?: string;
  pickup_lat?: number | null; pickup_lng?: number | null; destination_lat?: number | null; destination_lng?: number | null;
  scheduled_time?: string | null; arrived_at?: string | null; started_at?: string | null; completed_at?: string | null; plate?: string | null; fare?: number;
  receipt?: { receipt_no: string; issued_at: string; distance_km: number | null; duration_min: number | null; base_fare: number; distance_amount: number; time_amount: number; minimum_topup: number; discount?: number; busy_amount?: number; adjustment: number; fare: number; estimated: boolean } | null;
  // errands
  errand_kind?: string; vendor_status?: string | null; shop?: string | null; market?: string | null; recipient?: string | null;
  address?: string; lat?: number | null; lng?: number | null; scheduled_for?: string | null;
  accepted_at?: string | null; approved_at?: string | null; picked_up_at?: string | null; delivered_at?: string | null; cancelled_at?: string | null;
  details?: { volume_m3?: number; helpers?: number } | null; items?: SummaryItem[];
  estimate?: number; goods_total?: number | null; delivery_fee?: number; service_fee?: number; charged?: number | null;
  events?: { at: string; kind: string }[];
}

export const summaryUrl = (token: string) => `${window.location.origin}/?summary=${encodeURIComponent(token)}`;

export function summaryTotal(s: Summary): number {
  if (s.kind === 'trip') return s.receipt?.fare ?? s.fare ?? 0;
  if (s.charged != null) return s.charged;
  return (s.goods_total ?? s.estimate ?? 0) + (s.delivery_fee ?? 0) + (s.service_fee ?? 0);
}

export async function getSummaryLink(kind: SummaryKind, id: string): Promise<string> {
  const { data, error } = await supabase.rpc('summary_link', { p_kind: kind, p_id: id });
  if (error || !data) throw new Error(error?.message.includes('NOT_ALLOWED') ? 'This is not your trip or order.' : 'Could not make the link. Try again.');
  return summaryUrl(String(data));
}

export async function emailSummary(kind: SummaryKind, id: string): Promise<{ email: string; sent: boolean }> {
  const { data, error } = await supabase.functions.invoke('summary-mailer', { body: { kind, id } });
  if (error) {
    let message = 'Could not send the email right now.';
    try { const body = await (error as { context?: Response }).context?.json(); if (body?.error) message = String(body.error); } catch { /* keep */ }
    throw new Error(message);
  }
  return data as { email: string; sent: boolean };
}
