// Team: the papers asked from drivers in a country, the rule behind each one,
// and who confirmed the list. Nobody can send a file before it is confirmed.
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Loader2, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { say } from '@/lib/place';
import { plainError } from '@/lib/jobs';

interface Paper { paper: string; scope: 'base' | 'transport' | 'optional' | 'business'; position: number; title_en: string; title_fr: string; hint_en: string; hint_fr: string; number_en: string | null; number_fr: string | null; expiry: 'no' | 'maybe' | 'yes'; basis: string }
interface Rules { authority_name: string; authority_city: string; valid_months: number; confirmed_on: string | null; confirmed_by: string | null }
interface Data { ready: boolean; rules: Rules | null; papers: Paper[] }
const SCOPE: Record<Paper['scope'], string> = { base: 'Every driver', transport: 'To carry passengers', optional: 'Optional', business: 'Shops' };
const KINDS: Record<string, string> = { transport_card: 'Transport card of the vehicle', road_tax: 'Road tax', transport_authorization: 'Licence or permit of the vehicle', psv_licence: 'Professional licence of the driver', technical_inspection: 'Vehicle inspection', police_certificate: 'Police certificate', medical_certificate: 'Medical certificate', trade_register: 'Business registration', tax_card: 'Tax registration', business_licence: 'Licence for the activity' };
const field = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'text-[11px] font-semibold text-[#475569]';
const main = 'flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-60';

export function CountryPapers({ code }: { code: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState<Rules>({ authority_name: '', authority_city: '', valid_months: 12, confirmed_on: null, confirmed_by: null });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_driver_papers', { p_country: code }); if (data) { setD(data as Data); if ((data as Data).rules) setF((data as Data).rules!); } }, [code]);
  useEffect(() => { void load(); }, [load]);
  if (code === 'CM') return <p className="rounded-xl bg-[#F8FAFC] p-4 text-sm text-[#475569]">The papers of Cameroon are set in Rules & licences.</p>;
  if (!d) return <Loader2 size={18} className="mx-auto my-8 animate-spin text-[#047857]" />;
  const save = async () => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_save_driver_rules', { p_country: code, p: f });
    setBusy(false);
    setMsg(error ? { ok: false, text: plainError(error.message) } : { ok: true, text: 'Saved.' });
    if (!error) void load();
  };
  const confirmed = Boolean(d.rules?.confirmed_on);
  const free = Object.keys(KINDS).filter((k) => !d.papers.some((p) => p.paper === k));
  return (
    <div className="space-y-4">
      <div className={`rounded-xl border p-3.5 ${confirmed ? 'border-[#A7F3D0] bg-[#ECFDF5]' : 'border-[#FDE68A] bg-[#FFFBEB]'}`}>
        <p className={`text-sm font-semibold ${confirmed ? 'text-[#047857]' : 'text-[#854D0E]'}`}>{confirmed ? 'List confirmed' : 'List to confirm'}</p>
        <p className="mt-0.5 text-xs text-[#475569]">{confirmed ? 'Any change to a paper asks for a new confirmation.' : 'Have the authority or a local lawyer check it. Until then drivers can prepare their papers but not send their file, except in a test project.'}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2"><span className={lab}>Authority that approves drivers</span><input className={field} maxLength={160} value={f.authority_name} onChange={(e) => setF({ ...f, authority_name: e.target.value })} /></label>
        <label><span className={lab}>City</span><input className={field} maxLength={80} value={f.authority_city} onChange={(e) => setF({ ...f, authority_city: e.target.value })} /></label>
        <label><span className={lab}>Approval valid (months)</span><input type="number" min={1} max={60} className={field} value={f.valid_months} onChange={(e) => setF({ ...f, valid_months: Number(e.target.value) })} /></label>
        <label><span className={lab}>List confirmed on</span><input type="date" className={field} value={f.confirmed_on ?? ''} onChange={(e) => setF({ ...f, confirmed_on: e.target.value || null })} /></label>
        <label><span className={lab}>Confirmed by</span><input className={field} maxLength={160} value={f.confirmed_by ?? ''} onChange={(e) => setF({ ...f, confirmed_by: e.target.value || null })} /></label>
        {msg && <p role="status" className={`col-span-2 text-xs font-semibold ${msg.ok ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{msg.text}</p>}
        <button onClick={save} disabled={busy} className={`${main} col-span-2`}>{busy && <Loader2 size={15} className="animate-spin" />} Save</button>
      </div>
      <ul className="space-y-2">{d.papers.map((p) => (
        <li key={p.paper} className="rounded-xl border border-[#E2E8F0]">
          <button onClick={() => setOpen(open === p.paper ? null : p.paper)} aria-expanded={open === p.paper} className="flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2 text-left">
            <span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold">{say({ en: p.title_en, fr: p.title_fr })}</span>{p.basis && <span className="block text-[11px] text-[#64748B]">{p.basis}</span>}</span>
            <span className="shrink-0 rounded-full bg-[#F1F5F9] px-2.5 py-1 text-[11px] font-bold text-[#475569]">{SCOPE[p.scope]}</span>
            <ChevronDown size={16} className={`shrink-0 text-[#94A3B8] transition ${open === p.paper ? 'rotate-180' : ''}`} />
          </button>
          {open === p.paper && <Edit code={code} p={p} onSaved={() => { setOpen(null); void load(); }} />}
        </li>))}
        {d.rules && free.length > 0 && <li className="rounded-xl border border-dashed border-[#CBD5E1]">
          <button onClick={() => setOpen(open === 'new' ? null : 'new')} className="flex min-h-[48px] w-full items-center justify-center gap-2 text-sm font-semibold text-[#047857]"><Plus size={16} /> Add a paper</button>
          {open === 'new' && <Edit code={code} kinds={free} p={{ paper: free[0], scope: 'transport', position: 10, title_en: '', title_fr: '', hint_en: '', hint_fr: '', number_en: 'Number', number_fr: 'Numéro', expiry: 'no', basis: '' }} onSaved={() => { setOpen(null); void load(); }} />}
        </li>}
      </ul>
    </div>
  );
}

function Edit({ code, p, kinds, onSaved }: { code: string; p: Paper; kinds?: string[]; onSaved: () => void }) {
  const [f, setF] = useState(p);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const basic = p.scope === 'base';
  const send = async (body: object) => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('admin_save_paper', { p_country: code, p: body });
    setBusy(false);
    if (error) setMsg(plainError(error.message)); else onSaved();
  };
  const input = (k: 'title_en' | 'title_fr' | 'hint_en' | 'hint_fr' | 'basis', label: string) => <label className="col-span-2 sm:col-span-1"><span className={lab}>{label}</span><input className={field} maxLength={k === 'basis' ? 240 : k.startsWith('title') ? 90 : 160} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <div className="grid grid-cols-2 gap-3 border-t border-[#F1F5F9] p-3.5">
      {kinds && <label className="col-span-2"><span className={lab}>Kind of paper</span><select className={field} value={f.paper} onChange={(e) => setF({ ...f, paper: e.target.value })}>{kinds.map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select></label>}
      {input('title_en', 'Name in English')}{input('title_fr', 'Name in French')}{input('hint_en', 'Help in English')}{input('hint_fr', 'Help in French')}
      {!basic && <label><span className={lab}>Asked from</span><select className={field} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as Paper['scope'] })}>{(['transport', 'optional', 'business'] as const).map((k) => <option key={k} value={k}>{SCOPE[k]}</option>)}</select></label>}
      <label className={basic ? 'col-span-2' : ''}><span className={lab}>End date</span><select className={field} value={f.expiry} onChange={(e) => setF({ ...f, expiry: e.target.value as Paper['expiry'] })}><option value="yes">Required</option><option value="maybe">If written on it</option><option value="no">None</option></select></label>
      <label className="col-span-2"><span className={lab}>Rule behind it (law, article)</span><input className={field} maxLength={240} value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })} /></label>
      {msg && <p role="alert" className="col-span-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
      {!kinds && !basic && <button onClick={() => send({ paper: p.paper })} disabled={busy} className="min-h-[48px] rounded-xl border border-[#FECACA] text-sm font-semibold text-[#B91C1C]">Take off the list</button>}
      <button onClick={() => send(f)} disabled={busy} className={`${main} ${kinds || basic ? 'col-span-2' : ''}`}>Save the paper</button>
    </div>
  );
}
