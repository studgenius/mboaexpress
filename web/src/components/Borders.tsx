// Travelling to a neighbouring country (proof of concept). MboaExpress cars
// stop at the border: a ride to the post, the passenger crosses with their
// papers, and rides on with a local partner once there is one.
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronRight, CircleHelp, MapPin, OctagonX } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { ServiceArt } from '@/components/ServiceArt';
import { useAuth } from '@/lib/auth';
import { useRelayRoads } from '@/lib/relay';
import { setRouteIntent } from '@/components/ServicePicker';
import type { LatLng } from '@/lib/geo';

export type PostState = 'open' | 'closed' | 'unknown';
export interface Post { id: string; far_country: string; far_name: string; place: string; far_town: string; currency: string; papers: string[]; advisory: string | null; state: PostState; checked_on: string | null; partner: string | null }
export interface BorderPlan { direction: 'out' | 'in' | 'abroad'; far_country: string; far_name: string; posts: Post[] }

export async function borderPlan(a: LatLng, b: LatLng): Promise<BorderPlan | null> {
  const { data } = await supabase.rpc('border_plan', { p_from_lat: a.lat, p_from_lng: a.lng, p_to_lat: b.lat, p_to_lng: b.lng });
  return (data as BorderPlan | null) ?? null;
}

const STATE: Record<PostState, { icon: typeof MapPin; text: string; style: string }> = {
  open: { icon: CheckCircle2, text: 'Confirmed open', style: 'text-[#047857]' },
  unknown: { icon: CircleHelp, text: 'Not confirmed in the last 30 days', style: 'text-[#B45309]' },
  closed: { icon: OctagonX, text: 'Not offered', style: 'text-[#B91C1C]' },
};
export const PostStatus = ({ state, on }: { state: PostState; on?: string | null }) => {
  const s = STATE[state];
  return <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${s.style}`}><s.icon size={14} className="shrink-0" /><span>{s.text}</span>{state === 'open' && on && <span className="font-normal text-[#5B6B82]" translate="no">{new Date(on).toLocaleDateString('fr-FR')}</span>}</span>;
};
const postName = (p: Post) => p.place.split(',').pop()!.trim();

function PostRow({ p, onBook, label }: { p: Post; onBook?: (p: Post) => void; label?: string }) {
  return (
    <li className="p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold" translate="no">{postName(p)} → {p.far_town}</p>
        <PostStatus state={p.state} on={p.checked_on} />
      </div>
      {p.advisory && <p className="mt-2 flex items-start gap-2 text-xs text-[#854D0E]"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>{p.advisory}</span></p>}
      {p.state !== 'closed' && (
        <>
          <p className="mt-3 text-xs font-semibold text-[#475569]">Papers to have with you</p>
          <ul className="mt-1 list-disc pl-5 text-xs text-[#475569]">{p.papers.map((x) => <li key={x}>{x}</li>)}</ul>
          {p.currency !== 'XAF' && <p className="mt-2 text-xs text-[#475569]">The money changes there: <span translate="no">{p.currency}</span></p>}
          <p className="mt-2 text-xs text-[#475569]">{p.partner ? <><span>On the other side, ride on with</span> <span className="font-semibold" translate="no">{p.partner}</span></> : 'We have no partner on the other side yet: you find a local taxi there.'}</p>
        </>
      )}
      {p.state === 'open' && onBook && <button onClick={() => onBook(p)} className="mt-3 min-h-[44px] w-full rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white">{label}</button>}
    </li>
  );
}

/** Instead of prices, when the two places are in different countries. */
export function BorderCard({ plan, onPlace }: { plan: BorderPlan; onPlace: (side: 'pickup' | 'destination', place: string) => void }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
      <div className="bg-[#0F172A] p-4 text-white">
        <p className="text-sm font-semibold">This trip crosses a border</p>
        <p className="mt-1 text-xs text-[#CBD5E1]">{plan.direction === 'abroad' ? 'We do not drive between these two countries yet.' : 'Our drivers stop at the border. You cross with your papers, then ride on from the other side.'}</p>
      </div>
      <ul className="divide-y divide-[#F1F5F9]">{plan.posts.map((p) => <PostRow key={p.id} p={p} label={plan.direction === 'out' ? 'Book the ride to this border post' : 'Book the ride from this border post'} onBook={(x) => onPlace(plan.direction === 'out' ? 'destination' : 'pickup', x.place)} />)}</ul>
      {plan.direction !== 'abroad' && <p className="border-t border-[#F1F5F9] p-4 text-xs text-[#5B6B82]">Rules at the border change. Ask the consulate before you leave.</p>}
    </div>
  );
}

export function BordersPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const { roads } = useRelayRoads(profile?.id);
  const [posts, setPosts] = useState<Post[] | null>(null);
  useEffect(() => { void supabase.rpc('border_posts').then(({ data }) => setPosts((data as Post[]) ?? [])); }, []);
  if (!posts) return <Spinner />;
  const rank = { open: 0, unknown: 1, closed: 2 };
  const countries = [...new Set([...posts].sort((a, b) => rank[a.state] - rank[b.state]).map((p) => p.far_name))];
  const book = (p: Post) => { setRouteIntent({ destination: p.place }); onNavigate('book'); };
  return (
    <>
      <PageHeader title="Neighbouring countries" subtitle="Ride to the border, cross with your papers, ride on from the other side." />
      <div className="mx-auto max-w-2xl space-y-4">
        {roads.length > 0 && (
          <button onClick={() => onNavigate('relay')} className="flex w-full items-center gap-4 rounded-3xl bg-gradient-to-br from-[#065F46] to-[#053B2E] p-4 text-left text-white shadow-[0_8px_22px_rgba(4,120,87,0.24)]">
            <span className="flex h-[60px] w-[68px] shrink-0 items-center justify-center rounded-2xl bg-[#FBF9F2]"><ServiceArt name="border" width={56} /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-[17px] font-semibold leading-snug">All the way, with two drivers</span>
              <span className="mt-0.5 block text-[13px] text-[#D1FAE5]">A driver on each side, one booking, one price.</span>
              <span className="mt-2 flex flex-wrap gap-1.5">{roads.map((r) => <span key={r.id} className="rounded-full bg-white/15 px-2.5 py-1 text-[12px] font-semibold text-[#E9D48A]"><span translate="no">{r.far_town}</span> · <span>{r.far_name}</span>{r.state === 'test' && <span translate="no"> · Test</span>}</span>)}</span>
            </span>
            <ChevronRight size={20} className="shrink-0 text-[#E9D48A]" />
          </button>
        )}
        {roads.length > 0 && <h3 className="px-1 pt-1 font-display text-[15px] font-semibold text-[#0F172A]">Or a ride to the border post only</h3>}
        {countries.map((c) => (
          <Card key={c} className="overflow-hidden">
            <p className="border-b border-[#F1F5F9] px-4 py-3 font-semibold">{c}</p>
            <ul className="divide-y divide-[#F1F5F9]">{posts.filter((p) => p.far_name === c).map((p) => <PostRow key={p.id} p={p} onBook={book} label="Book the ride to this border post" />)}</ul>
          </Card>
        ))}
        <p className="text-xs text-[#5B6B82]">Rules at the border change. Ask the consulate before you leave.</p>
      </div>
    </>
  );
}
