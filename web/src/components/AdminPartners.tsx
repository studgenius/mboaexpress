// Admin: partner vendors. Review applications, have the assistant draft the
// contract, edit and approve it (the vendor then accepts it in the app and goes
// live), manage live shops and pay vendors out.
import { MoneyInput } from '@/components/MoneyInput';
import { PersonPapers } from '@/components/AdminPeopleFiles';
import { useEffect, useState } from 'react';
import { Loader2, Sparkles, Save, Send, Store, Banknote, Star, CheckCircle2, XCircle, Building2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card, EmptyState, PageHeader, SectionHeader, StatCard } from '@/components/ui';
import { AdminBusinesses } from '@/components/AdminBusinesses';
import { Drawer, DetailRow } from '@/components/Drawer';
import { ContractText } from '@/components/Partners';
import { ContractDocumentById } from '@/components/ContractDocument';
import { rpc, xaf } from '@/lib/errands';
import { PROFILE_FIELDS, missingRequired, type BusinessProfile } from '@/lib/business-profiles';
import { CATEGORY_LABEL, VENDOR_STATUS_TEXT, type Vendor, type VendorContract, type VendorPayout, type VendorStatus } from '@/lib/partners';

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
const label = 'mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]';
const primary = 'flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50';
const ghost = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50';
const STATUS_TONE: Record<VendorStatus, string> = {
  applied: 'bg-[#F1F5F9] text-[#0F172A]', contract_draft: 'bg-[#ECFDF5] text-[#047857]', contract_sent: 'bg-[#FFFBEB] text-[#B45309]',
  active: 'bg-[#DCFCE7] text-[#166534]', paused: 'bg-[#F1F5F9] text-[#475569]', rejected: 'bg-[#FEF2F2] text-[#B91C1C]',
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AdminPartners() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [payouts, setPayouts] = useState<(VendorPayout & { vendors?: { name: string } })[]>([]);
  const [filter, setFilter] = useState<'todo' | 'active' | 'all'>('todo');
  const [open, setOpen] = useState<Vendor | null>(null);
  const load = async () => {
    const { data } = await supabase.from('vendors').select('*').order('created_at', { ascending: false }).limit(300);
    const list = (data as Vendor[]) ?? [];
    setVendors(list);
    setOpen((cur) => (cur ? list.find((v) => v.id === cur.id) ?? null : null));
    const { data: p } = await supabase.from('vendor_payouts').select('*, vendors(name)').eq('status', 'requested').order('created_at');
    setPayouts((p as (VendorPayout & { vendors?: { name: string } })[]) ?? []);
  };
  useEffect(() => { load(); }, []);
  const todo = vendors.filter((v) => ['applied', 'contract_draft', 'contract_sent'].includes(v.status));
  const shown = filter === 'todo' ? todo : filter === 'active' ? vendors.filter((v) => v.status === 'active' || v.status === 'paused') : vendors;
  return (
    <>
      <PageHeader title="Partners" subtitle="Shops, restaurants and bars selling through MboaExpress: applications, contracts, live shops and payouts." />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="To review" value={todo.length} tone="amber" icon={<Store size={18} />} />
        <StatCard label="Live shops" value={vendors.filter((v) => v.status === 'active').length} tone="emerald" icon={<CheckCircle2 size={18} />} />
        <StatCard label="Owed to partners" value={xaf(vendors.reduce((s, v) => s + v.balance, 0))} tone="violet" icon={<Banknote size={18} />} />
        <StatCard label="Payouts to send" value={payouts.length} tone="rose" icon={<Send size={18} />} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[1.6fr_1fr]">
        <Card className="p-5">
          <SectionHeader title="Businesses" action={
            <div className="inline-flex gap-1 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
              {([['todo', 'To review'], ['active', 'Live'], ['all', 'All']] as const).map(([k, l]) => <button key={k} onClick={() => setFilter(k)} className={`rounded-lg px-3 py-1.5 ${filter === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>)}
            </div>} />
          {shown.length === 0 ? <EmptyState icon={<Store size={22} />} title="Nothing here" subtitle="Businesses apply from 'Become a partner' in their account." /> : (
            <div className="divide-y divide-[#F1F5F9]">
              {shown.map((v) => (
                <button key={v.id} onClick={() => setOpen(v)} className="flex w-full items-center justify-between gap-3 py-3 text-left hover:bg-[#F8FAFC]">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{v.name}{v.featured && <Star size={12} className="ml-1 inline text-[#F59E0B]" />}</span>
                    <span className="block truncate text-xs text-[#5B6B82]">{CATEGORY_LABEL[v.category]} · {v.address.split(',')[0]} · {v.contact_name} · {new Date(v.created_at).toLocaleDateString('fr-FR')}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${STATUS_TONE[v.status]}`}>{VENDOR_STATUS_TEXT[v.status]}</span>
                </button>
              ))}
            </div>
          )}
        </Card>
        <div className="space-y-5">
          <AdminBusinesses />
          <PayoutQueue payouts={payouts} onChange={load} />
          <CompanySettings />
        </div>
      </div>
      {open && <VendorDrawer vendor={open} onClose={() => setOpen(null)} onChange={load} />}
    </>
  );
}

function VendorDrawer({ vendor, onClose, onChange }: { vendor: Vendor; onClose: () => void; onChange: () => void }) {
  const [contracts, setContracts] = useState<VendorContract[]>([]);
  const [instructions, setInstructions] = useState('');
  const [draft, setDraft] = useState('');
  const [preview, setPreview] = useState(true);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [commission, setCommission] = useState(String(vendor.commission_pct));
  const [frequency, setFrequency] = useState(vendor.payout_frequency);
  const [note, setNote] = useState(vendor.admin_note ?? '');
  const load = async () => {
    const { data } = await supabase.from('vendor_contracts').select('*').eq('vendor_id', vendor.id).order('version', { ascending: false });
    const list = (data as VendorContract[]) ?? [];
    setContracts(list);
    const d = list.find((c) => c.status === 'draft');
    setDraft(d?.body ?? '');
  };
  useEffect(() => { load(); setCommission(String(vendor.commission_pct)); setFrequency(vendor.payout_frequency); setNote(vendor.admin_note ?? ''); }, [vendor.id]);
  const current = contracts.find((c) => c.status === 'draft') ?? contracts[0];
  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key); setMsg('');
    try { await fn(); if (done) setMsg(done); await load(); onChange(); } catch (e) { setMsg(errText(e)); } finally { setBusy(''); }
  };
  const draftWithAI = () => run('draft', async () => {
    const { data, error } = await supabase.functions.invoke('vendor-contract', { body: { vendor_id: vendor.id, instructions: instructions.trim() || undefined } });
    if (error) {
      let detail = error.message;
      try { const body = await (error as { context?: Response }).context?.json(); if (body?.error) detail = body.error; } catch { /* keep message */ }
      throw new Error(detail);
    }
    if ((data as { drafted_by?: string })?.drafted_by === 'template') setMsg('The assistant was unavailable, so the standard template was used. Review it below.');
    setPreview(true);
  });
  const setVendor = (p: Record<string, unknown>, done: string) => run('vendor', () => rpc('admin_set_vendor', { p_vendor: vendor.id, p }), done);
  const live = vendor.status === 'active' || vendor.status === 'paused';
  return (
    <Drawer open onClose={onClose} title={vendor.name} subtitle={`${CATEGORY_LABEL[vendor.category]} · ${VENDOR_STATUS_TEXT[vendor.status]}`} wide>
      <div className="space-y-5">
        <Card className="p-4">
          <SectionHeader title="Business" />
          <DetailRow label="Address" value={`${vendor.address}, ${vendor.city}`} />
          <DetailRow label="Phone" value={vendor.phone} />
          {vendor.email && <DetailRow label="Email" value={vendor.email} />}
          <DetailRow label="Contact" value={`${vendor.contact_name}${vendor.contact_title ? `, ${vendor.contact_title}` : ''}`} />
          <DetailRow label="RCCM / NIU" value={`${vendor.rccm || '—'} / ${vendor.niu || '—'}`} />
          {vendor.opening_hours && <DetailRow label="Hours" value={vendor.opening_hours} />}
          {vendor.description && <p className="mt-2 text-sm text-[#475569]">{vendor.description}</p>}
          {Object.keys(vendor.profile ?? {}).length > 0 && (
            <div className="mt-3 rounded-xl bg-[#F8FAFC] p-3">
              <p className="mb-1 text-[12px] font-bold uppercase tracking-wide text-[#5B6B82]">Business profile</p>
              {PROFILE_FIELDS[vendor.category].filter((f) => vendor.profile?.[f.key] !== undefined && vendor.profile?.[f.key] !== '').map((f) => {
                const v = vendor.profile![f.key];
                return <DetailRow key={f.key} label={f.label} value={Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)} />;
              })}
              {missingRequired(vendor.category, (vendor.profile ?? {}) as BusinessProfile).length > 0 && <p className="mt-1 text-xs font-semibold text-[#B45309]">Missing: {missingRequired(vendor.category, (vendor.profile ?? {}) as BusinessProfile).join(', ')}</p>}
            </div>
          )}
          {live && <DetailRow label="Balance owed" value={xaf(vendor.balance)} strong />}
        </Card>

        {!live && vendor.status !== 'rejected' && (
          <Card className="p-4">
            <SectionHeader title="Contract" subtitle="The assistant writes it from the business details and your settings. You review, edit and approve; the business then accepts it in the app and goes live automatically." />
            <label className="block"><span className={label}>Instructions for the assistant (optional)</span>
              <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} placeholder="e.g. 12% commission for the first 3 months, then 15%; exclusive promotion in Bonapriso" className={field} /></label>
            <button onClick={draftWithAI} disabled={!!busy} className={`${primary} mt-3`}>{busy === 'draft' ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} {current?.status === 'draft' ? 'Redraft with the assistant' : 'Draft with the assistant'}</button>
            {current && (
              <div className="mt-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#5B6B82]">Version {current.version} · {current.status} · written by {current.drafted_by === 'ai' ? 'the assistant' : current.drafted_by}{current.terms.commission_pct != null ? ` · ${current.terms.commission_pct}%` : ''}</p>
                  {current.status === 'draft' && <button onClick={() => setPreview(!preview)} className={ghost}>{preview ? 'Edit text' : 'Preview'}</button>}
                </div>
                {current.status === 'declined' && <p className="mb-2 rounded-xl bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">{(current as VendorContract & { decline_kind?: string }).decline_kind === 'refuse' ? 'The business declined the partnership' : 'The business asked for changes'}{current.decline_reason ? `: “${current.decline_reason}”` : '.'} Redraft to send a new version.</p>}
                {current.status === 'draft' && !preview
                  ? <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={18} className={`${field} font-mono text-xs`} />
                  : current.status === 'draft'
                    ? <div className="max-h-[50vh] overflow-y-auto rounded-xl bg-[#F8FAFC] p-4"><ContractText body={draft} /><p className="mt-4 border-t border-[#E2E8F0] pt-3 text-[12px] text-[#5B6B82]">Once approved, the business sees it as a full document: letterhead, reference, key terms, this text and the signature blocks.</p></div>
                    : <div className="max-h-[60vh] overflow-y-auto"><ContractDocumentById id={current.id} /></div>}
                {current.status === 'draft' && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {draft !== current.body && <button onClick={() => run('save', () => rpc('update_vendor_contract', { p_contract: current.id, p_body: draft }), 'Draft saved.')} disabled={!!busy} className={ghost}><Save size={13} /> Save edits</button>}
                    <button onClick={() => run('approve', async () => { if (draft !== current.body) await rpc('update_vendor_contract', { p_contract: current.id, p_body: draft }); await rpc('approve_vendor_contract', { p_contract: current.id }); }, 'Approved and sent: the business gets an SMS to read and accept it.')} disabled={!!busy || draft.trim().length < 200} className={primary}>
                      {busy === 'approve' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Approve and send to the business
                    </button>
                  </div>
                )}
                {current.status === 'approved' && <p className="mt-2 text-xs text-[#B45309]">Waiting for {vendor.contact_name} to accept it in the app.</p>}
              </div>
            )}
          </Card>
        )}

        {live && contracts.find((c) => c.status === 'accepted') && (() => {
          const c = contracts.find((x) => x.status === 'accepted')!;
          return (
            <Card className="p-4">
              <SectionHeader title="Signed contract" subtitle={`Version ${c.version}, accepted by ${c.accept_name}${c.accept_title ? ` (${c.accept_title})` : ''} on ${c.accepted_at ? new Date(c.accepted_at).toLocaleString('fr-FR') : ''}. Fingerprint ${c.body_hash.slice(0, 12)}…`} />
              <details><summary className="cursor-pointer text-xs font-semibold text-[#047857]">Open the signed document</summary><div className="mt-2 max-h-[60vh] overflow-y-auto"><ContractDocumentById id={c.id} /></div></details>
            </Card>
          );
        })()}

        {vendor.owner_id && <Card className="p-4"><SectionHeader title="Papers of the business" /><PersonPapers userId={vendor.owner_id} /></Card>}

        <Card className="p-4">
          <SectionHeader title="Settings" />
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className={label}>Commission on goods (%)</span><input type="number" min={0} max={50} step={0.5} value={commission} onChange={(e) => setCommission(e.target.value)} className={field} /></label>
            <label><span className={label}>Payouts</span><select value={frequency} onChange={(e) => setFrequency(e.target.value as Vendor['payout_frequency'])} className={field}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
            <label className="sm:col-span-2"><span className={label}>Internal note</span><input value={note} onChange={(e) => setNote(e.target.value)} className={field} /></label>
          </div>
          <p className="mt-2 text-[12px] text-[#5B6B82]">For a business not yet live, the next contract draft uses these figures. For a live business, a change of commission should follow a new signed contract.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={() => setVendor({ commission_pct: Number(commission), payout_frequency: frequency, admin_note: note }, 'Saved.')} disabled={!!busy} className={ghost}><Save size={13} /> Save</button>
            <button onClick={() => setVendor({ featured: !vendor.featured }, vendor.featured ? 'No longer featured.' : 'Featured at the top of Shops.')} disabled={!!busy} className={ghost}><Star size={13} /> {vendor.featured ? 'Unfeature' : 'Feature'}</button>
            {vendor.status === 'active' && <button onClick={() => setVendor({ status: 'paused' }, 'Paused: hidden from customers.')} disabled={!!busy} className={ghost}>Pause</button>}
            {vendor.status === 'paused' && <button onClick={() => setVendor({ status: 'active' }, 'Live again.')} disabled={!!busy} className={ghost}><CheckCircle2 size={13} /> Reactivate</button>}
            {vendor.status !== 'rejected' && vendor.status !== 'active' && <button onClick={() => { if (window.confirm(`Turn down ${vendor.name}?`)) setVendor({ status: 'rejected' }, 'Application turned down.'); }} disabled={!!busy} className={`${ghost} text-[#B91C1C]`}><XCircle size={13} /> Turn down</button>}
          </div>
        </Card>
        {msg && <p className="rounded-xl bg-[#F8FAFC] px-3 py-2 text-sm text-[#334155]">{msg}</p>}
      </div>
    </Drawer>
  );
}

function PayoutQueue({ payouts, onChange }: { payouts: (VendorPayout & { vendors?: { name: string } })[]; onChange: () => void }) {
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const act = async (id: string, paid: boolean) => {
    setMsg('');
    try { await rpc('admin_process_vendor_payout', { p_payout: id, p_paid: paid, p_reference: refs[id] ?? null, p_note: null }); onChange(); } catch (e) { setMsg(errText(e)); }
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Partner payouts" subtitle="Send the money by mobile money, then enter its transaction id." />
      {payouts.length === 0 ? <p className="text-sm text-[#5B6B82]">No payout waiting.</p> : payouts.map((p) => (
        <div key={p.id} className="mb-3 rounded-xl border border-[#F1F5F9] p-3">
          <p className="text-sm font-semibold">{p.vendors?.name ?? 'Partner'} · {xaf(p.amount)}</p>
          <p className="text-xs text-[#5B6B82]">{p.operator === 'mtn' ? 'MTN MoMo' : 'Orange Money'} {p.phone} · {new Date(p.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</p>
          <div className="mt-2 flex gap-2">
            <input value={refs[p.id] ?? ''} onChange={(e) => setRefs({ ...refs, [p.id]: e.target.value })} placeholder="Transaction id" className={field} />
            <button onClick={() => act(p.id, true)} disabled={!(refs[p.id] ?? '').trim()} className={primary}>Paid</button>
            <button onClick={() => act(p.id, false)} className={ghost}>Refuse</button>
          </div>
        </div>
      ))}
      {msg && <p className="text-sm text-[#B91C1C]">{msg}</p>}
    </Card>
  );
}

type VendorSettings = { default_commission_pct: number; payout_frequency: string; min_payout: number; company: Record<string, string> };
function CompanySettings() {
  const [s, setS] = useState<VendorSettings | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { rpc<VendorSettings>('admin_vendor_settings', { p_value: null }).then(setS).catch((e) => setMsg(errText(e))); }, []);
  if (!s) return <Card className="p-5 text-sm text-[#5B6B82]">{msg || 'Loading settings…'}</Card>;
  const co = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, company: { ...s.company, [k]: e.target.value } });
  const save = async () => {
    setMsg('');
    try { setS(await rpc<VendorSettings>('admin_vendor_settings', { p_value: { default_commission_pct: Number(s.default_commission_pct), min_payout: Number(s.min_payout), payout_frequency: s.payout_frequency, company: s.company } })); setMsg('Saved. New contract drafts use these details.'); } catch (e) { setMsg(errText(e)); }
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Contract details" subtitle="Printed on every partner contract. Fill these in before sending real contracts." action={<Building2 size={16} className="text-[#5B6B82]" />} />
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2"><span className={label}>Company name</span><input value={s.company.name ?? ''} onChange={co('name')} className={field} /></label>
        <label><span className={label}>RCCM</span><input value={s.company.rccm ?? ''} onChange={co('rccm')} className={field} /></label>
        <label><span className={label}>NIU</span><input value={s.company.niu ?? ''} onChange={co('niu')} className={field} /></label>
        <label><span className={label}>Signatory</span><input value={s.company.signatory ?? ''} onChange={co('signatory')} className={field} /></label>
        <label><span className={label}>Title</span><input value={s.company.signatory_title ?? ''} onChange={co('signatory_title')} placeholder="Directeur général" className={field} /></label>
        <label><span className={label}>City</span><input value={s.company.city ?? ''} onChange={co('city')} className={field} /></label>
        <label><span className={label}>Default commission %</span><input type="number" min={0} max={50} value={s.default_commission_pct} onChange={(e) => setS({ ...s, default_commission_pct: Number(e.target.value) })} className={field} /></label>
        <label><span className={label}>Minimum payout</span><MoneyInput value={s.min_payout} onValue={(v) => setS({ ...s, min_payout: Number(v) })} className={field} /></label>
        <label><span className={label}>Payouts</span><select value={s.payout_frequency} onChange={(e) => setS({ ...s, payout_frequency: e.target.value })} className={field}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
      </div>
      <button onClick={save} className={`${primary} mt-3`}><Save size={15} /> Save</button>
      {msg && <p className="mt-2 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}
