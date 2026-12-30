// Team: price and shares of Mboa Club, and what it brings in and gives back.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card } from '@/components/ui';

const KEYS = ['price', 'pct', 'airport_pct', 'cap', 'deluxe_pct', 'deluxe_airport_pct', 'deluxe_cap'] as const;
type Key = (typeof KEYS)[number];
type Club = Record<Key, number> & { enabled: boolean; stats: { members: number; deluxe: number; fees: number; credit: number; commission: number } };
const LABEL: Record<Key, string> = { price: 'Price of a month (FCFA)', pct: 'Back on rides (%)', airport_pct: 'Back on airport (%)', cap: 'Most in 30 days (FCFA)', deluxe_pct: 'Back on rides (%)', deluxe_airport_pct: 'Back on airport (%)', deluxe_cap: 'Most in 30 days (FCFA)' };
const field = 'min-h-[44px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';

export function AdminClub() {
  const [c, setC] = useState<Club | null>(null), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void supabase.rpc('admin_club').then(({ data }) => setC((data as Club | null) ?? null)); }, []);
  if (!c) return null;
  const save = async () => {
    setBusy(true); setMsg(null);
    try { setC(await job<Club>('admin_set_club', { p: { enabled: c.enabled, ...Object.fromEntries(KEYS.map((k) => [k, c[k]])) } })); setMsg({ ok: true, text: 'Saved. The next rides use these figures.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const input = (k: Key) => <label key={k}><span className="mb-1 block text-[12px] font-semibold text-[#475569]">{LABEL[k]}</span><input type="number" min={1} value={c[k]} onChange={(e) => setC({ ...c, [k]: Number(e.target.value) })} className={field} /></label>;
  const s = c.stats;
  return (
    <Card className="mb-6 p-5">
      <p className="text-sm font-semibold">Mboa Club and Deluxe: credit back</p>
      <p className="mt-1 text-xs text-[#5B6B82]">The passenger pays the full fare and a share returns to their wallet. We pay it: the driver’s share, the commission and the tax do not move. With a driver on a pass (reduced commission), the credit can take all our commission on that ride.</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs text-[#5B6B82] sm:grid-cols-4">
        {([['Members', `${s.members} + ${s.deluxe} Deluxe`], ['Memberships, 30 days', formatXaf(s.fees)], ['Credit given, 30 days', formatXaf(s.credit)], ['Our commission on these rides', formatXaf(s.commission)]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd translate="no" className="mt-0.5 text-sm font-semibold text-[#0F172A]">{v}</dd></div>)}
      </dl>
      <label className="mt-3 flex min-h-[44px] items-center gap-2.5 text-sm font-semibold"><input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} className="h-5 w-5 accent-[#047857]" /> <span>Open to passengers</span></label>
      <p className="mb-2 mt-2 text-xs font-semibold text-[#047857]">Mboa Club</p><div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">{(['price', 'pct', 'airport_pct', 'cap'] as Key[]).map(input)}</div>
      <p className="mb-2 mt-4 text-xs font-semibold text-[#7A5F0B]">Deluxe</p><div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">{(['deluxe_pct', 'deluxe_airport_pct', 'deluxe_cap'] as Key[]).map(input)}</div>
      {msg && <p role="status" className={`mt-3 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <button onClick={() => void save()} disabled={busy} className="mt-4 min-h-[44px] rounded-xl bg-[#047857] px-6 text-sm font-semibold text-white disabled:opacity-50">Save</button>
    </Card>
  );
}
