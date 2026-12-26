// Admin: companies that signed the travel contract. Checked, then countersigned or refused.
import { useCallback, useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { plainError } from '@/lib/jobs';
import { Card, SectionHeader } from '@/components/ui';
import { ActionButton } from '@/components/ActionButton';
import { Drawer, DetailRow } from '@/components/Drawer';
import { BusinessContractText } from '@/components/CompanyPage';
import type { BusinessAccount, BusinessContract } from '@/lib/business';

interface Row { account: BusinessAccount; contract: BusinessContract; members: number }
const STATE: Record<BusinessAccount['status'], string> = { offered: 'Reading the contract', signed: 'To countersign', active: 'Open', declined: 'Refused', closed: 'Closed' };
const field = 'mt-1 min-h-[44px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';

export function AdminBusinesses() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState(''), [title, setTitle] = useState(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_businesses'); setRows((data as Row[]) ?? []); }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setName(profile?.full_name ?? ''); setReason(''); setError(''); }, [open, profile?.full_name]);
  const r = rows.find((x) => x.account.id === open);
  const act = async (key: string, f: string, a: Record<string, unknown>) => {
    setBusy(key); setError('');
    const { data, error: e } = await supabase.rpc(f, a);
    setBusy('');
    if (e) setError(plainError(e.message)); else setRows((data as Row[]) ?? []);
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Company accounts" subtitle="Contracts for work trips." />
      {rows.length === 0 ? <p className="text-sm text-[#5B6B82]">No company yet. They sign up from Company account in the passenger’s menu.</p> : (
        <ul className="divide-y divide-[#F1EEE5]">{rows.map((x) => (
          <li key={x.account.id}><button onClick={() => setOpen(x.account.id)} className="flex min-h-[56px] w-full items-center gap-3 py-2 text-left"><Building2 size={18} className="shrink-0 text-[#A8861B]" /><span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold">{x.account.name}</span><span translate="no" className="block truncate text-xs text-[#5B6B82]">{x.account.city} · {x.contract?.reference}</span></span><span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${x.account.status === 'signed' ? 'bg-[#FFFBEB] text-[#B45309]' : x.account.status === 'active' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{STATE[x.account.status]}</span></button></li>))}</ul>
      )}
      {r && (
        <Drawer open onClose={() => setOpen(null)} title={r.account.name} subtitle={STATE[r.account.status]} wide>
          <div className="space-y-4">
            <Card className="p-4"><DetailRow label="RCCM / NIU" value={`${r.account.rccm || '—'} / ${r.account.niu || '—'}`} /><DetailRow label="Address" value={`${r.account.address || '—'}, ${r.account.city}`} /><DetailRow label="Contact" value={`${r.account.contact_name}, ${r.account.contact_title}`} /><DetailRow label="Phone" value={r.account.phone} /><DetailRow label="Email" value={r.account.email} /><DetailRow label="People" value={`${r.members} / ${r.account.staff}`} /></Card>
            <Card className="p-4"><BusinessContractText c={r.contract} /></Card>
            {r.contract.status === 'signed' && (
              <Card className="p-4">
                <p className="text-xs text-[#5B6B82]">Call the company and check its RCCM before you countersign.</p>
                <div className="mt-2 grid gap-3 sm:grid-cols-2"><label><span className="text-xs font-semibold">Your full name</span><input value={name} onChange={(e) => setName(e.target.value)} className={field} /></label><label><span className="text-xs font-semibold">Your position</span><input value={title} onChange={(e) => setTitle(e.target.value)} className={field} /></label></div>
                <ActionButton onClick={() => void act('yes', 'admin_answer_business', { p_contract: r.contract.id, p_accept: true, p_name: name, p_title: title })} disabled={name.trim().length < 3 || title.trim().length < 2} phase={busy === 'yes' ? 'busy' : 'idle'} className="mt-3 w-full">Countersign and open the account</ActionButton>
                <label className="mt-4 block"><span className="text-xs font-semibold">Or refuse: the reason the company will read</span><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className={field} /></label>
                <ActionButton look="line" onClick={() => void act('no', 'admin_answer_business', { p_contract: r.contract.id, p_accept: false, p_name: name, p_title: title, p_reason: reason })} disabled={reason.trim().length < 5} phase={busy === 'no' ? 'busy' : 'idle'} className="mt-2 w-full">Refuse</ActionButton>
              </Card>
            )}
            {r.account.status === 'active' && <button onClick={() => { if (window.confirm('Close this company account? Its code stops working and its staff leave it.')) void act('close', 'admin_close_business', { p_business: r.account.id }); }} disabled={busy === 'close'} className="min-h-[44px] text-sm font-semibold text-[#B91C1C]">Close the account</button>}
            {error && <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p>}
          </div>
        </Drawer>
      )}
    </Card>
  );
}
