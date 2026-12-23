// Admin › Payouts & training: pay driver withdrawals, keep insurers' claims
// contacts, and add videos to training modules.
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Plus, Save, Send, ShieldCheck, Video, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatXaf, formatRelative } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, StatCard } from '@/components/ui';

interface Payout { id: string; driver_id: string; amount: number; operator: 'mtn' | 'orange'; phone: string; status: string; reference: string | null; admin_note: string | null; created_at: string; processed_at: string | null }
interface Insurer { id?: string; name: string; country_code: string; aliases: string[]; claims_phone: string | null; claims_email: string | null; website: string | null; verified_at: string | null; is_active: boolean }
interface ModuleRow { id: string; slug: string; title: string; video_url: string | null; is_active: boolean; duration_min: number; sort: number }

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857]';

export function AdminDriverServices() {
  const [tab, setTab] = useState<'payouts' | 'insurers' | 'training'>('payouts');
  return (
    <>
      <PageHeader title="Payouts & training" subtitle="Send drivers' withdrawals to mobile money, keep insurers' claims contacts up to date, and add videos to training." />
      <div className="mb-5 flex w-fit rounded-xl border border-[#E2E8F0] bg-white p-1 text-sm font-semibold">
        {([['payouts', 'Payouts'], ['insurers', 'Insurers'], ['training', 'Training']] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`rounded-lg px-4 py-1.5 ${tab === k ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{l}</button>)}
      </div>
      {tab === 'payouts' ? <Payouts /> : tab === 'insurers' ? <Insurers /> : <Training />}
    </>
  );
}

function Payouts() {
  const [rows, setRows] = useState<Payout[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('driver_payouts').select('*').order('created_at', { ascending: false }).limit(100);
    const list = (data as Payout[]) ?? [];
    setRows(list);
    const ids = [...new Set(list.map((p) => p.driver_id))];
    if (ids.length) { const { data: p } = await supabase.from('profiles').select('id, full_name').in('id', ids); setNames(Object.fromEntries(((p ?? []) as { id: string; full_name: string }[]).map((x) => [x.id, x.full_name]))); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <Spinner />;
  const open = rows.filter((p) => p.status === 'requested');
  const process = async (p: Payout, paid: boolean) => {
    setBusy(p.id); setMsg('');
    const { error } = await supabase.rpc('admin_process_payout', { p_id: p.id, p_paid: paid, p_reference: refs[p.id] ?? null, p_note: paid ? null : 'Rejected by an admin' });
    setBusy(null);
    if (error) { setMsg(error.message.includes('REFERENCE') ? 'Enter the mobile money transaction reference first.' : 'Could not update the payout.'); return; }
    load();
  };
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="To pay" tone="amber" icon={<Send size={17} />} value={open.length} sub={formatXaf(open.reduce((s, p) => s + p.amount, 0))} />
        <StatCard label="Paid, last 100" tone="emerald" icon={<CheckCircle2 size={17} />} value={formatXaf(rows.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0))} />
        <StatCard label="Rejected or cancelled" tone="slate" icon={<XCircle size={17} />} value={rows.filter((p) => p.status === 'rejected' || p.status === 'cancelled').length} />
      </div>
      {msg && <p className="rounded-xl bg-[#FEF2F2] px-4 py-2 text-sm font-semibold text-[#B91C1C]">{msg}</p>}
      <Card className="p-0">
        <p className="border-b border-[#F1F5F9] px-5 py-3 text-sm font-semibold">Withdrawals waiting</p>
        {open.length === 0 ? <div className="p-6"><EmptyState icon={<Send size={20} />} title="Nothing to pay" subtitle="Driver withdrawals appear here." /></div> : (
          <ul className="divide-y divide-[#F1F5F9]">
            {open.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{names[p.driver_id] ?? 'Driver'} · {formatXaf(p.amount)}</p><p className="text-[11px] text-[#64748B]">{p.operator === 'mtn' ? 'MTN MoMo' : 'Orange Money'} {p.phone} · {formatRelative(p.created_at)}</p></div>
                <input value={refs[p.id] ?? ''} onChange={(e) => setRefs({ ...refs, [p.id]: e.target.value })} placeholder="Transaction reference" className="w-48 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#047857]" />
                <button onClick={() => process(p, true)} disabled={busy === p.id} className="rounded-xl bg-[#047857] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy === p.id ? <Loader2 size={13} className="animate-spin" /> : 'Mark paid'}</button>
                <button onClick={() => process(p, false)} disabled={busy === p.id} className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">Reject (refund)</button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="p-0">
        <p className="border-b border-[#F1F5F9] px-5 py-3 text-sm font-semibold">History</p>
        <ul className="max-h-96 divide-y divide-[#F1F5F9] overflow-y-auto">
          {rows.filter((p) => p.status !== 'requested').map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs"><span>{names[p.driver_id] ?? 'Driver'} · {formatXaf(p.amount)} · {p.operator.toUpperCase()} {p.phone}</span><span className="text-[#64748B]">{p.status}{p.reference ? ` · ${p.reference}` : ''} · {p.processed_at ? formatRelative(p.processed_at) : ''}</span></li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Insurers() {
  const [rows, setRows] = useState<Insurer[] | null>(null);
  const [draft, setDraft] = useState<Insurer | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.from('insurers').select('*').order('name'); setRows((data as Insurer[]) ?? []); }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <Spinner />;
  const save = async () => {
    if (!draft || draft.name.trim().length < 2) return;
    const payload = { ...draft, name: draft.name.trim(), claims_phone: draft.claims_phone || null, claims_email: draft.claims_email || null, website: draft.website || null };
    const { error } = draft.id ? await supabase.from('insurers').update(payload).eq('id', draft.id) : await supabase.from('insurers').insert(payload);
    if (error) { setMsg(error.message.includes('claims_email') ? 'Check the email address.' : 'Could not save.'); return; }
    setDraft(null); setMsg(''); load();
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Card className="p-0">
        <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-3"><p className="text-sm font-semibold">Insurers</p><button onClick={() => setDraft({ name: '', country_code: 'CM', aliases: [], claims_phone: '', claims_email: '', website: '', verified_at: null, is_active: true })} className="flex items-center gap-1 rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-xs font-semibold text-white"><Plus size={13} /> Add</button></div>
        {rows.length === 0 ? <div className="p-6"><EmptyState icon={<ShieldCheck size={20} />} title="No insurers yet" subtitle="Add each insurer's claims phone and email so drivers can send accident reports in one tap." /></div> : (
          <ul className="divide-y divide-[#F1F5F9]">
            {rows.map((r) => (
              <li key={r.id}><button onClick={() => setDraft(r)} className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left hover:bg-[#F8FAFC]">
                <span><span className="block text-sm font-semibold">{r.name}</span><span className="text-[11px] text-[#64748B]">{[r.claims_phone, r.claims_email].filter(Boolean).join(' · ') || 'No claims contact'}</span></span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${r.verified_at ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF3C7] text-[#B45309]'}`}>{r.verified_at ? 'Confirmed' : 'To confirm'}</span>
              </button></li>
            ))}
          </ul>
        )}
      </Card>
      {draft && (
        <Card className="space-y-3 p-5">
          <p className="text-sm font-semibold">{draft.id ? 'Edit insurer' : 'New insurer'}</p>
          <input className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Name as drivers write it" />
          <input className={field} value={draft.aliases.join(', ')} onChange={(e) => setDraft({ ...draft, aliases: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} placeholder="Other spellings (comma-separated)" />
          <input className={field} value={draft.claims_phone ?? ''} onChange={(e) => setDraft({ ...draft, claims_phone: e.target.value })} placeholder="Claims phone (receives SMS)" />
          <input className={field} value={draft.claims_email ?? ''} onChange={(e) => setDraft({ ...draft, claims_email: e.target.value })} placeholder="Claims email" />
          <input className={field} value={draft.website ?? ''} onChange={(e) => setDraft({ ...draft, website: e.target.value })} placeholder="Website" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(draft.verified_at)} onChange={(e) => setDraft({ ...draft, verified_at: e.target.checked ? new Date().toISOString() : null })} className="accent-[#047857]" /> Contacts confirmed with the insurer</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.is_active} onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })} className="accent-[#047857]" /> Active</label>
          {msg && <p className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
          <div className="flex gap-2"><button onClick={save} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white"><Save size={14} /> Save</button><button onClick={() => setDraft(null)} className="rounded-xl px-3 text-sm font-semibold text-[#64748B]">Cancel</button></div>
          <p className="text-[11px] text-[#64748B]">Only enter contacts confirmed with the insurer: drivers' accident reports are sent there.</p>
        </Card>
      )}
    </div>
  );
}

function Training() {
  const [rows, setRows] = useState<ModuleRow[] | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const load = useCallback(async () => {
    const [{ data }, { data: p }] = await Promise.all([
      supabase.from('training_modules').select('id, slug, title, video_url, is_active, duration_min, sort').order('sort'),
      supabase.from('training_progress').select('module_id, certified_at').not('certified_at', 'is', null).limit(5000),
    ]);
    setRows((data as ModuleRow[]) ?? []);
    setCounts(((p ?? []) as { module_id: string }[]).reduce<Record<string, number>>((a, x) => ({ ...a, [x.module_id]: (a[x.module_id] ?? 0) + 1 }), {}));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <Spinner />;
  const save = async (m: ModuleRow, patch: Partial<ModuleRow>) => {
    const { error } = await supabase.from('training_modules').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', m.id);
    if (!error) { setSaved(m.id); window.setTimeout(() => setSaved(null), 2000); load(); }
  };
  return (
    <Card className="p-0">
      <p className="border-b border-[#F1F5F9] px-5 py-3 text-sm font-semibold">Training modules</p>
      <ul className="divide-y divide-[#F1F5F9]">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${m.video_url ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#94A3B8]'}`}><Video size={16} /></span>
            <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{m.title}</p><p className="text-[11px] text-[#64748B]">{counts[m.id] ?? 0} driver{counts[m.id] === 1 ? '' : 's'} certified · {m.duration_min} min</p></div>
            <input value={edit[m.id] ?? m.video_url ?? ''} onChange={(e) => setEdit({ ...edit, [m.id]: e.target.value })} placeholder="https://www.youtube.com/watch?v=… or .mp4" className="w-72 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs outline-none focus:border-[#047857]" />
            <button onClick={() => save(m, { video_url: (edit[m.id] ?? m.video_url ?? '').trim() || null })} className="rounded-xl bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white">{saved === m.id ? 'Saved' : 'Save video'}</button>
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={m.is_active} onChange={(e) => save(m, { is_active: e.target.checked })} className="accent-[#047857]" /> Active</label>
          </li>
        ))}
      </ul>
      <p className="border-t border-[#F1F5F9] px-5 py-3 text-[11px] text-[#64748B]">Videos must be https links (YouTube, Vimeo or an .mp4). Use videos MboaExpress has the right to show: your own, or official road-safety material whose licence allows it.</p>
    </Card>
  );
}
