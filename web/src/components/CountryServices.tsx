// Team: which services are open in a country, and the agreement behind each.
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';

interface Row { service: string; status: 'off' | 'preparing' | 'on'; open: boolean; authority: string | null; reference: string | null; agreed_on: string | null; valid_until: string | null; note: string | null }
const NAME: Record<string, string> = { ride: 'Car rides', moto: 'Moto rides', coride: 'Shared taxi and carpools', intercity: 'Airport & intercity', delivery: 'Delivery', deluxe: 'Deluxe', errands: 'Errands', shops: 'Shops', parcels: 'Parcels from abroad', coaches: 'Intercity buses', buses: 'Bus lines', wallet: 'Wallet top-up', gifts: 'Credit to a relative', visits: 'Guided visits' };
const ORDER = Object.keys(NAME);
const field = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'text-[12px] font-semibold text-[#475569]';

export function CountryServices({ code }: { code: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_country_services', { p_country: code }); setRows(((data as Row[] | null) ?? []).sort((a, b) => ORDER.indexOf(a.service) - ORDER.indexOf(b.service))); }, [code]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div>
      <p className="mb-3 text-xs text-[#5B6B82]">A service opens only with the agreement of the authority: its name and the reference are required. It closes by itself after the end date. Trips already booked go on.</p>
      <ul className="space-y-2">{rows.map((r) => (
        <li key={r.service} className="rounded-xl border border-[#E2E8F0]">
          <button onClick={() => setOpen(open === r.service ? null : r.service)} aria-expanded={open === r.service} className="flex min-h-[52px] w-full items-center gap-3 px-3.5 text-left">
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{NAME[r.service] ?? r.service}</span>{r.authority && <span translate="no" className="block truncate text-[12px] text-[#5B6B82]">{r.authority} · {r.reference}</span>}</span>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${r.open ? 'bg-[#ECFDF5] text-[#047857]' : r.status === 'preparing' ? 'bg-[#FFFBEB] text-[#B45309]' : r.status === 'on' ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{r.open ? 'Open' : r.status === 'preparing' ? 'In preparation' : r.status === 'on' ? 'Agreement ended' : 'Not offered'}</span>
            <ChevronDown size={16} className={`shrink-0 text-[#5B6B82] transition ${open === r.service ? 'rotate-180' : ''}`} />
          </button>
          {open === r.service && <Edit code={code} row={r} onSaved={() => { setOpen(null); void load(); }} />}
        </li>
      ))}</ul>
    </div>
  );
}

function Edit({ code, row, onSaved }: { code: string; row: Row; onSaved: () => void }) {
  const [f, setF] = useState(row);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const set = (p: Partial<Row>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('admin_set_country_service', { p_country: code, p_service: row.service, p: f });
    setBusy(false);
    if (!error) { onSaved(); return; }
    setMsg(error.message.includes('PRICES_FIRST') ? 'Check the prices of this country first, in the Prices tab.' : error.message.includes('TAXIS_ONLY') ? 'Only licensed taxis may carry passengers here: seat sharing stays closed.' : error.message.includes('DRIVER_PAY') ? 'Your fares leave the driver less than the legal minimum. Raise them first.' : error.message.includes('AGREEMENT_NEEDED') ? 'Write the authority and the reference of the agreement first.' : error.message.includes('AGREEMENT_ENDED') ? 'This agreement has already ended. Check the end date.' : 'Could not save. Try again.');
  };
  return (
    <div className="grid grid-cols-2 gap-3 border-t border-[#F1F5F9] p-3.5">
      <label className="col-span-2"><span className={lab}>Status</span><select className={field} value={f.status} onChange={(e) => set({ status: e.target.value as Row['status'] })}><option value="off">Not offered</option><option value="preparing">In preparation</option><option value="on">Open</option></select></label>
      <label className="col-span-2"><span className={lab}>Authority</span><input className={field} maxLength={160} value={f.authority ?? ''} onChange={(e) => set({ authority: e.target.value })} /></label>
      <label className="col-span-2"><span className={lab}>Reference of the agreement</span><input className={field} maxLength={160} value={f.reference ?? ''} onChange={(e) => set({ reference: e.target.value })} /></label>
      <label><span className={lab}>Signed on</span><input type="date" className={field} value={f.agreed_on ?? ''} onChange={(e) => set({ agreed_on: e.target.value })} /></label>
      <label><span className={lab}>Valid until</span><input type="date" className={field} value={f.valid_until ?? ''} onChange={(e) => set({ valid_until: e.target.value })} /></label>
      <label className="col-span-2"><span className={lab}>Conditions and notes</span><textarea rows={2} className={field} maxLength={500} value={f.note ?? ''} onChange={(e) => set({ note: e.target.value })} /></label>
      {msg && <p role="alert" className="col-span-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
      <button onClick={save} disabled={busy} className="col-span-2 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save the service</button>
    </div>
  );
}
