// The bell: short, real items for each account type (no invented events).
// Each item can open the page it is about.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { pollMs } from '@/lib/connectivity';
import { whenText, type Planned } from '@/lib/planned';

export interface BellItem { id: string; title: string; desc: string; view?: string; urgent?: boolean }

const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
const since = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();

/** Trips booked ahead: whose, when, and with which driver. */
async function plannedItems(view: string): Promise<(BellItem & { mine: boolean })[]> {
  const { data } = await supabase.rpc('planned_trips');
  return ((data as Planned[]) ?? []).filter((p) => p.status === 'accepted').slice(0, 3).map((p) => ({ id: `plan-${p.id}-${p.at}`, mine: p.mine, view, urgent: false,
    title: `Trip booked: ${whenText(p.at)}`, desc: p.mine ? `${p.pickup.split(',')[0]} → ${p.destination.split(',')[0]}` : [p.driver?.name, p.driver?.plate].filter(Boolean).join(' · ') }));
}

async function itemsFor(profile: Profile): Promise<BellItem[]> {
  const out: BellItem[] = [];
  const newAccount = profile.created_at && Date.now() - new Date(profile.created_at).getTime() < 7 * 86400_000;
  switch (profile.role) {
    case 'customer': {
      out.push(...await plannedItems('journey'));
      const [rides, errands] = await Promise.all([
        count(supabase.from('ride_requests').select('id', { count: 'exact', head: true }).eq('user_id', profile.id).in('status', ['searching', 'accepted', 'arrived', 'in_progress']).or(`scheduled_time.is.null,scheduled_time.lte.${new Date(Date.now() + 3600_000).toISOString()}`)),
        count(supabase.from('errands').select('id', { count: 'exact', head: true }).eq('customer_id', profile.id).not('status', 'in', '(delivered,cancelled)')),
      ]);
      const parcels = await count(supabase.from('parcel_shipments').select('id', { count: 'exact', head: true }).eq('recipient_user_id', profile.id).in('status', ['received_origin', 'in_transit', 'awaiting_payment', 'ready', 'assigned', 'out_for_delivery']));
      if (parcels) out.push({ id: 'parcels', title: 'A parcel from abroad is coming to you', desc: 'Your code, where it is, and what is due, if anything.', view: 'parcels', urgent: true });
      const asked = await count(supabase.from('ride_pay_requests').select('id', { count: 'exact', head: true }).eq('requester_id', profile.id).eq('status', 'paid').gte('paid_at', since(48)));
      if (asked) out.push({ id: 'ridepaid', title: 'Your ride is paid', desc: 'Call your driver when you are ready.', view: 'home', urgent: true });
      if (rides) out.push({ id: 'ride', title: 'Your ride is under way', desc: 'Follow it, share it or call your driver.', view: 'journey', urgent: true });
      if (errands) out.push({ id: 'errands', title: `${errands} errand${errands > 1 ? 's' : ''} in progress`, desc: 'See the basket, approve prices and follow the courier.', view: 'errands', urgent: true });
      if ((profile.wallet_balance ?? 0) < 1000) out.push({ id: 'wallet', title: 'Wallet almost empty', desc: 'Top up to pay rides, errands and shop orders in one tap.', view: 'wallet' });
      if (newAccount) out.push({ id: 'welcome', title: 'Welcome to MboaExpress', desc: 'Rides, errands and shops near you. Check the plate before you get in.', view: 'safety' });
      break;
    }
    case 'driver': {
      out.push(...(await plannedItems('navigation')).filter((x) => x.mine));
      const verified = ['approved', 'active'].includes(String(profile.provider_status ?? ''));
      if (!verified) out.push({ id: 'verify', title: 'Finish your verification', desc: 'You can take trips once your documents and vehicle are approved.', view: 'start', urgent: true });
      if (verified && profile.is_online) {
        const waiting = await count(supabase.from('ride_requests').select('id', { count: 'exact', head: true }).eq('status', 'searching'));
        if (waiting) out.push({ id: 'requests', title: `${waiting} ride request${waiting > 1 ? 's' : ''} waiting`, desc: 'Open Requests to accept one.', view: 'home', urgent: true });
      }
      if (verified && !profile.is_online) out.push({ id: 'offline', title: 'You are offline', desc: 'Go online on Requests to receive trips.', view: 'home' });
      break;
    }
    case 'owner': {
      const recent = await count(supabase.from('coride_bookings').select('id, corides!inner(owner_id)', { count: 'exact', head: true }).eq('corides.owner_id', profile.id).eq('status', 'confirmed').gte('created_at', since(24)));
      if (recent) out.push({ id: 'bookings', title: `${recent} new booking${recent > 1 ? 's' : ''} today`, desc: 'See who is riding with you.', view: 'bookings', urgent: true });
      if (newAccount) out.push({ id: 'welcome', title: 'Welcome to MboaExpress', desc: 'Create a carpool to share your seats and costs.', view: 'create' });
      break;
    }
    case 'partner': {
      const { data: m } = await supabase.from('vendor_members').select('vendor_id').eq('user_id', profile.id).limit(1);
      const vendorId = (m as { vendor_id: string }[] | null)?.[0]?.vendor_id;
      if (!vendorId) { out.push({ id: 'setup', title: 'Set up your business', desc: 'Tell us about your shop to receive your partnership contract.', view: 'home', urgent: true }); break; }
      const [orders, contract] = await Promise.all([
        count(supabase.from('errands').select('id', { count: 'exact', head: true }).eq('vendor_id', vendorId).eq('vendor_status', 'pending').not('status', 'in', '(delivered,cancelled)')),
        count(supabase.from('vendor_contracts').select('id', { count: 'exact', head: true }).eq('vendor_id', vendorId).eq('status', 'approved')),
      ]);
      if (contract) out.push({ id: 'contract', title: 'Your contract is ready', desc: 'Read it and accept it to open your shop.', view: 'home', urgent: true });
      if (orders) out.push({ id: 'orders', title: `${orders} order${orders > 1 ? 's' : ''} to accept`, desc: 'Customers are waiting for your answer.', view: 'home', urgent: true });
      break;
    }
    case 'admin': {
      const [apps, payouts, declined] = await Promise.all([
        count(supabase.from('vendors').select('id', { count: 'exact', head: true }).eq('status', 'applied')),
        count(supabase.from('vendor_payouts').select('id', { count: 'exact', head: true }).eq('status', 'requested')),
        count(supabase.from('vendors').select('id', { count: 'exact', head: true }).eq('status', 'contract_draft').gte('updated_at', since(24 * 7))),
      ]);
      if (declined) out.push({ id: 'declined', title: `${declined} offer${declined > 1 ? 's' : ''} to redraft`, desc: 'A business asked for changes to its contract.', view: 'apartners', urgent: true });
      if (apps) out.push({ id: 'apps', title: `${apps} partner application${apps > 1 ? 's' : ''}`, desc: 'Draft their contracts in Partners.', view: 'apartners', urgent: true });
      if (payouts) out.push({ id: 'payouts', title: `${payouts} partner payout${payouts > 1 ? 's' : ''} to send`, desc: 'Pay by mobile money, then enter the transaction id.', view: 'apartners', urgent: true });
      break;
    }
  }
  return out;
}

export function useBell(profile: Profile | null, messages = 0) {
  const [others, setItems] = useState<BellItem[]>([]);
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    if (!profile) return;
    let alive = true;
    const load = () => itemsFor(profile).then((x) => { if (alive) setItems(x); }).catch(() => null);
    load();
    const t = window.setInterval(load, pollMs(60_000));
    return () => { alive = false; window.clearInterval(t); };
  }, [profile?.id, profile?.role, profile?.is_online, profile?.provider_status, profile?.wallet_balance]);
  const items: BellItem[] = messages > 0 ? [{ id: `messages-${messages}`, title: `${messages} new message${messages > 1 ? 's' : ''}`, desc: 'Read and answer in Messages.', view: 'messages', urgent: true }, ...others] : others;
  const unread = items.filter((i) => !seen.includes(i.id)).length;
  return { items, unread, markSeen: () => setSeen(items.map((i) => i.id)), seen };
}
