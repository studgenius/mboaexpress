// Paying from Europe or the United States: what a person there sees instead of top-ups and gifts, and
// the switch of the team (Admin › Countries & rollout).
import { useEffect, useState } from 'react';
import { HeartHandshake, Info, Landmark, Loader2, Smartphone } from 'lucide-react';
import { Card } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';

export function EuropeNotice({ region }: { region: 'EU' | 'US' }) {
  const ways = [
    [HeartHandshake, 'Pay for one ride', 'Your relative opens Book, chooses “Ask a relative to pay” and sends you the link. You pay that ride by card.'],
    [Smartphone, 'Send money to their phone', 'Use the transfer service you already know to send to their MTN MoMo or Orange Money. They then pay in the app themselves.'],
  ] as const;
  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#0F172A]"><Info size={18} /></span>
        <div><h3 className="font-display text-base font-semibold">{region === 'US' ? 'Helping family from the United States' : 'Helping family from Europe'}</h3>
          <p className="mt-1 text-sm text-[#475569]">{region === 'US' ? 'Wallet top-ups and gifts of credit are not open yet for people in the United States. The money already in your wallet can still be used. In the meantime:' : 'Wallet top-ups and gifts of credit are not open yet for people in Europe. The money already in your wallet can still be used. In the meantime:'}</p></div>
      </div>
      <ul className="mt-4 space-y-3">{ways.map(([Icon, title, text]) => (
        <li key={title} className="flex gap-3 rounded-xl bg-[#F8FAFC] p-3.5"><Icon size={20} className="mt-0.5 shrink-0 text-[#047857]" /><span><span className="block text-sm font-semibold">{title}</span><span className="mt-0.5 block text-sm text-[#475569]">{text}</span></span></li>
      ))}</ul>
    </Card>
  );
}

interface Rule { closed: boolean; reference: string | null; changed_at: string | null }
type Regions = { EU: Rule | null; US: Rule | null };
const REGIONS = [
  ['EU', 'Top-ups and gifts from Europe', 'Open for Europe'],
  ['US', 'Top-ups and gifts from the United States', 'Open for the United States'],
] as const;

/** The team's switches, one for each region (Admin › Countries & rollout). */
export function EuropePaymentsCard() {
  const [all, setAll] = useState<Regions | null>(null);
  useEffect(() => { void supabase.rpc('admin_credit_regions').then(({ data }) => { if (data) setAll(data as Regions); }); }, []);
  if (!all) return null;
  return <div className="mb-5 grid gap-4 lg:grid-cols-2">{REGIONS.map((t) => <RegionCard key={t[0]} t={t} r={all[t[0]] ?? { closed: true, reference: null, changed_at: null }} onSaved={setAll} />)}</div>;
}

function RegionCard({ t: [code, title, action], r, onSaved }: { t: (typeof REGIONS)[number]; r: Rule; onSaved: (a: Regions) => void }) {
  const [ask, setAsk] = useState(false);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const save = async (closed: boolean) => {
    setBusy(true); setMsg('');
    const { data, error } = await supabase.rpc('admin_set_credit_region', { p_region: code, p_closed: closed, p_reference: closed ? null : ref });
    setBusy(false);
    if (error) { setMsg(plainError(error.message)); return; }
    onSaved(data as Regions); setAsk(false); setRef('');
  };
  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#0F172A]"><Landmark size={20} /></span>
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{title}</p>
          <p className="mt-0.5 text-sm text-[#475569]">Paying for one ride for a relative always stays possible.</p></div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${r.closed ? 'bg-[#FFFBEB] text-[#B45309]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{r.closed ? 'Top-ups closed' : 'Top-ups open'}</span>
      </div>
      {r.reference && <p className="mt-3 text-sm text-[#475569]"><span>Legal answer</span>: <span translate="no">{r.reference}</span></p>}
      {!r.closed ? <button onClick={() => save(true)} disabled={busy} className="mt-4 min-h-[44px] rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold disabled:opacity-60">Close again</button>
        : !ask ? <button onClick={() => setAsk(true)} className="mt-4 min-h-[44px] rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold">{action}</button> : (
          <div className="mt-4 rounded-xl bg-[#F8FAFC] p-4">
            <label className="block text-sm font-semibold">Who gave the written legal answer, and when?<input value={ref} onChange={(e) => setRef(e.target.value.slice(0, 200))} placeholder="Name of the lawyer or authority, date" className="mt-2 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-sm font-normal outline-none focus:border-[#047857]" /></label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={() => save(false)} disabled={busy || ref.trim().length < 8} className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />} Open top-ups and gifts</button>
              <button onClick={() => setAsk(false)} className="min-h-[44px] px-3 text-sm font-semibold text-[#475569]">Cancel</button>
            </div>
          </div>)}
      {msg && <p role="alert" className="mt-3 text-sm font-semibold text-[#B91C1C]">{msg}</p>}
    </Card>
  );
}
