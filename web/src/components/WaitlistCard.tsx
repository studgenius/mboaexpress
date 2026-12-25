// Team: how many people wait for the opening. Counts only: the contacts are
// never sent to the app, they are opened in the Supabase dashboard.
import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Megaphone } from 'lucide-react';
import { Card } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { countryName } from '@/lib/place';

interface Counts { total: number; week: number; interests: Record<string, number>; places: Record<string, number>; sources: Record<string, number> }
const INTEREST: Record<string, string> = { travel: 'Getting around', parcel: 'Parcels from abroad', errands: 'Deliveries', drive: 'Drivers and couriers', sell: 'Shops' };
const SOURCE: Record<string, string> = { fb: 'Facebook', ig: 'Instagram', wa: 'WhatsApp', link: 'Direct link' };
const place = (k: string) => (k === 'EU' ? 'Elsewhere in Europe' : k === 'NA' ? 'United States or Canada' : k === 'other' ? 'Another country' : countryName({ code: k, name: k }));
const sorted = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]);

export function WaitlistCard() {
  const [c, setC] = useState<Counts | null>(null);
  const [copied, setCopied] = useState('');
  useEffect(() => { void supabase.rpc('admin_waitlist').then(({ data }) => { if (data) setC(data as Counts); }); }, []);
  if (!c) return null;
  const page = `${window.location.origin}/bientot`;
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(`${page}?s=${s}`); setCopied(s); window.setTimeout(() => setCopied(''), 2000); } catch { /* not allowed */ } };
  const list = (title: string, rows: [string, number][]) => rows.length > 0 && <div><p className="text-xs font-semibold text-[#475569]">{title}</p><ul className="mt-1.5 space-y-1 text-sm">{rows.map(([k, n]) => <li key={k} className="flex justify-between gap-3"><span>{k}</span><b translate="no">{n}</b></li>)}</ul></div>;
  return (
    <Card className="mb-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FEF9C3] text-[#854D0E]"><Megaphone size={20} /></span>
          <div><p className="text-sm font-semibold">Waiting for the opening</p><p className="text-xs text-[#5B6B82]">{`Registered: ${c.total}. Last 7 days: ${c.week}.`}</p></div></div>
        <a href={page} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[#047857]">Open the page <ExternalLink size={14} /></a>
      </div>
      {c.total > 0 && <div className="mt-4 grid gap-5 sm:grid-cols-3">{list('What they want', sorted(c.interests).map(([k, n]) => [INTEREST[k] ?? k, n]))}{list('Where they live', sorted(c.places).map(([k, n]) => [place(k), n]))}{list('Where they come from', sorted(c.sources).map(([k, n]) => [SOURCE[k] ?? k, n]))}</div>}
      <p className="mt-4 text-xs font-semibold text-[#475569]">Copy the link for</p>
      <div className="mt-2 flex flex-wrap gap-2">{(['fb', 'ig', 'wa'] as const).map((s) => <button key={s} onClick={() => copy(s)} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold">{copied === s ? <Check size={15} className="text-[#047857]" /> : <Copy size={15} />} <span translate="no">{SOURCE[s]}</span></button>)}</div>
      <p className="mt-3 text-xs text-[#5B6B82]">For privacy, the contacts are not shown here. Open them in Supabase › Table Editor › waitlist.</p>
    </Card>
  );
}
