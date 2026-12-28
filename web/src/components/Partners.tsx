// Partner vendors in the app:
//  - PartnerHub: a business applies, reads and accepts its contract, then
//    runs its shop (orders, products, settings, money).
//  - Shops: customers browse live shops, fill a basket and order; delivery
//    by MboaExpress drivers (the order then follows like an errand).
import { ItemPicture } from '@/components/ItemPicture';
import { Sheet } from '@/components/BookingSheets';
import { ART_OF, ShopLogo } from '@/components/ShopLogo';
import { offerPrice, takeShop, type Shop } from '@/lib/near';
import { MoneyInput } from '@/components/MoneyInput';
import { StartReminder } from '@/components/StartGuide';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Store, Loader2, CheckCircle2, FileSignature, Clock, Plus, Trash2, Save, Camera, Banknote, ShoppingBag, Minus, MapPin, ChevronLeft,
  Croissant, UtensilsCrossed, Wine, Pill, ShoppingBasket, Apple, Search, XCircle, Star, Package,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { StatusSwitch } from '@/components/OnlineSwitch';
import { useAuth } from '@/lib/auth';
import { geocodeAddress } from '@/lib/geo';
import { Card, EmptyState, PageHeader, Price, SectionHeader, StatCard } from '@/components/ui';
import { ServiceTop } from '@/components/ServiceTop';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { fold } from '@/lib/trip-shape';
import { DetailRow } from '@/components/Drawer';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { ErrandDetail } from '@/components/Errands';
import { ACTIVE, STATUS_LABEL, VENDOR_STATUS_LABEL, rpc, xaf, type Errand, type ErrandItem } from '@/lib/errands';
import {
  CATEGORY_LABEL, VENDOR_STATUS_TEXT, contractBlocks, mediaUrl, uploadVendorMedia,
  type Vendor, type VendorCategory, type VendorContract, type VendorLedger, type VendorPayout, type VendorProduct,
} from '@/lib/partners';
import { ContractDocument, ContractDocumentById, DownloadContractButton, useContractDocument } from '@/components/ContractDocument';
import { PROFILE_FIELDS, missingRequired, productFlags, profileBadges, type BusinessProfile } from '@/lib/business-profiles';
import { pollMs } from '@/lib/connectivity';
import { ForwarderParcels } from '@/components/Parcels';
import { HoldNotice, clock, useNow } from '@/components/OrderTracker';

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
const label = 'mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]';
const primary = 'flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50';
const ghost = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50';
export const CATEGORY_ICON: Record<VendorCategory, typeof Store> = { supermarket: ShoppingBasket, bakery: Croissant, restaurant: UtensilsCrossed, bar: Wine, pharmacy: Pill, grocery: Apple, forwarder: Package, other: Store };

export function ContractText({ body }: { body: string }) {
  return (
    <div className="space-y-3 text-sm leading-relaxed text-[#334155]">
      {contractBlocks(body).map((b, i) => {
        const parts = b.parts.map((p, k) => (p.bold ? <strong key={k} className="text-[#0F172A]">{p.text}</strong> : <span key={k}>{p.text}</span>));
        if (b.kind === 'h1') return <h3 key={i} className="font-display text-lg font-bold text-[#0F172A]">{parts}</h3>;
        if (b.kind === 'h2') return <h4 key={i} className="pt-2 text-sm font-bold text-[#0F172A]">{parts}</h4>;
        return <p key={i}>{parts}</p>;
      })}
    </div>
  );
}

/** The questions that fit the kind of business (restaurant, bar, pharmacy…). */
export function BusinessProfileFields({ category, value, onChange }: { category: VendorCategory; value: BusinessProfile; onChange: (v: BusinessProfile) => void }) {
  const set = (k: string, v: BusinessProfile[string]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {PROFILE_FIELDS[category].filter((f) => !f.when || value[f.when]).map((f) => {
        if (f.kind === 'bool') return (
          <label key={f.key} className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm">
            <input type="checkbox" checked={Boolean(value[f.key])} onChange={(e) => set(f.key, e.target.checked)} className="h-4 w-4 accent-[#047857]" />
            <span>{f.label}{f.hint && <span className="block text-[12px] text-[#5B6B82]">{f.hint}</span>}</span>
          </label>
        );
        if (f.kind === 'multi') {
          const chosen = Array.isArray(value[f.key]) ? (value[f.key] as string[]) : [];
          return (
            <div key={f.key} className="sm:col-span-2">
              <span className={label}>{f.label}</span>
              <div className="flex flex-wrap gap-1.5">
                {f.options!.map((o) => {
                  const on = chosen.includes(o);
                  return <button key={o} type="button" aria-pressed={on} onClick={() => set(f.key, on ? chosen.filter((x) => x !== o) : [...chosen, o])} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${on ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{o}</button>;
                })}
              </div>
            </div>
          );
        }
        if (f.kind === 'select') return (
          <label key={f.key}><span className={label}>{f.label}</span>
            <select value={String(value[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} className={field}><option value="">—</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select></label>
        );
        return (
          <label key={f.key} className={f.kind === 'text' && !f.hint?.includes('e.g. Fri') ? 'sm:col-span-2' : ''}><span className={label}>{f.label}{f.required ? ' *' : ''}</span>
            <input type={f.kind === 'number' ? 'number' : 'text'} value={String(value[f.key] ?? '')} placeholder={f.hint} onChange={(e) => set(f.key, f.kind === 'number' ? Number(e.target.value) : e.target.value)} className={field} /></label>
        );
      })}
    </div>
  );
}

/**
 * Someone who chose "Business" on the sign-up screen and then continued with
 * Google or Microsoft arrives as a personal account: switch it once.
 */
export function PendingAccountType() {
  const { profile, refreshProfile } = useAuth();
  useEffect(() => {
    let wanted: string | null = null;
    try { wanted = window.localStorage.getItem('mbx_account_type'); } catch { /* storage blocked */ }
    if (!profile || !wanted || !['driver', 'owner', 'partner'].includes(wanted)) return;
    try { window.localStorage.removeItem('mbx_account_type'); } catch { /* ignore */ }
    if (profile.role === 'customer') supabase.rpc('set_account_type', { p_type: wanted }).then(({ error }) => { if (!error) refreshProfile(); });
  }, [profile?.id]);
  return null;
}

// ---------------------------------------------------------------------------
// Partner hub
// ---------------------------------------------------------------------------
export function PartnerHub({ onNavigate }: { onNavigate?: (v: string) => void }) {
  const { profile } = useAuth();
  const [vendor, setVendor] = useState<Vendor | null | undefined>(undefined);
  const load = async () => {
    if (!profile) return;
    const { data: m } = await supabase.from('vendor_members').select('vendor_id').eq('user_id', profile.id).limit(5);
    const ids = ((m as { vendor_id: string }[]) ?? []).map((x) => x.vendor_id);
    if (!ids.length) { setVendor(null); return; }
    const { data } = await supabase.from('vendors').select('*').in('id', ids).neq('status', 'rejected').order('created_at', { ascending: false }).limit(1);
    setVendor(((data as Vendor[]) ?? [])[0] ?? null);
  };
  useEffect(() => { load(); }, [profile?.id]);

  if (vendor === undefined) return <div className="p-10"><Loader2 className="mx-auto animate-spin text-[#5B6B82]" /></div>;
  if (!vendor) return <>{onNavigate && <StartReminder onNavigate={onNavigate} />}<ApplyForm onDone={load} /></>;
  if (vendor.status === 'active' || vendor.status === 'paused') return <VendorDashboard vendor={vendor} onChange={load} />;
  return <>{onNavigate && <StartReminder onNavigate={onNavigate} />}<ApplicationStatus vendor={vendor} onChange={load} /></>;
}

const CATEGORY_HINT: Record<VendorCategory, string> = {
  restaurant: 'Dishes, menu of the day', bakery: 'Bread, pastries, cakes', bar: 'Drinks, snacks · 18+', supermarket: 'Groceries, fresh, household',
  grocery: 'Food basics, local produce', pharmacy: 'Parapharmacy, OTC medicines', forwarder: 'Parcels from abroad, delivered here', other: 'Florist, butcher, hardware…',
};

function ApplyForm({ onDone }: { onDone: () => void }) {
  const { profile } = useAuth();
  const [f, setF] = useState({ name: '', category: 'restaurant' as VendorCategory, description: '', address: '', phone: profile?.phone ?? '', email: '', contact_name: profile?.full_name ?? '', contact_title: '', rccm: '', niu: '', opening_hours: '', contract_language: 'fr' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [bp, setBp] = useState<BusinessProfile>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const missing = missingRequired(f.category, bp);
  const checks: [string, boolean][] = [
    ['Business name', f.name.trim().length >= 2],
    ['Address', f.address.trim().length >= 3],
    ['Business phone', f.phone.replace(/\D/g, '').length >= 8],
    ['Contact person', f.contact_name.trim().length >= 2],
    ...missing.map((m): [string, boolean] => [m, false]),
  ];
  const ready = checks.every(([, ok]) => ok);
  const submit = async () => {
    setBusy(true); setError('');
    try {
      if (!ready) throw new Error(`Please fill in: ${checks.filter(([, ok]) => !ok).map(([k]) => k).join(', ')}.`);
      const where = await geocodeAddress(f.address);
      const r = await rpc<{ id: string }>('apply_vendor', { p: { ...f, lat: where?.lat ?? null, lng: where?.lng ?? null } });
      await rpc('update_vendor_profile', { p_vendor: r.id, p: { profile: bp } });
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const Icon = CATEGORY_ICON[f.category];
  const badges = profileBadges(f.category, bp);
  const steps: [typeof Store, string, string][] = [
    [Store, 'Tell us about you', 'This page, about 3 minutes'],
    [FileSignature, 'Receive your offer', 'Contract by SMS, usually within 2 working days'],
    [CheckCircle2, 'Sign in the app', 'Approve, ask for changes or decline'],
    [ShoppingBag, 'Open and sell', 'Add products; our couriers deliver'],
  ];
  const section = (n: number, title: string, sub: string, children: React.ReactNode) => (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-xs font-bold text-[#FACC15]">{n}</span>
        <div><h3 className="font-display text-base font-semibold text-[#0F172A]">{title}</h3><p className="text-xs text-[#5B6B82]">{sub}</p></div>
      </div>
      {children}
    </Card>
  );
  return (
    <>
      <PageHeader title={profile?.role === 'partner' ? 'Set up your business' : 'Become a partner'} subtitle="Sell through MboaExpress: our couriers deliver, you are paid to mobile money. Nothing is charged before you accept your contract." />

      {/* How it works: one slim row */}
      <ol className="mb-6 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map(([StepIcon, t, d], i) => (
          <li key={t} className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${i === 0 ? 'border-[#A7F3D0] bg-[#ECFDF5]' : 'border-[#E2E8F0] bg-white'}`}>
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${i === 0 ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}><StepIcon size={17} /></span>
            <span className="min-w-0"><span className="block text-sm font-semibold text-[#0F172A]">{i + 1}. {t}</span><span className="block truncate text-[12px] text-[#5B6B82]">{d}</span></span>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          {section(1, 'Your business', 'What you sell and how customers will find you', (
            <>
              <span className={label}>Kind of business</span>
              <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
                {(Object.keys(CATEGORY_LABEL) as VendorCategory[]).map((c) => {
                  const CIcon = CATEGORY_ICON[c];
                  const on = f.category === c;
                  return (
                    <button key={c} type="button" aria-pressed={on} onClick={() => { setF({ ...f, category: c }); setBp({}); }}
                      className={`rounded-2xl border p-3 text-left transition ${on ? 'border-[#047857] bg-[#ECFDF5] ring-2 ring-[#A7F3D0]' : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'}`}>
                      <CIcon size={20} className={on ? 'text-[#047857]' : 'text-[#5B6B82]'} />
                      <span className="mt-1.5 block text-sm font-semibold text-[#0F172A]">{CATEGORY_LABEL[c]}</span>
                      <span className="block text-[11px] leading-tight text-[#5B6B82]">{CATEGORY_HINT[c]}</span>
                    </button>
                  );
                })}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="sm:col-span-2"><span className={label}>Business name</span><input value={f.name} onChange={set('name')} placeholder="e.g. Boulangerie du Port" className={field} /></label>
                <label className="sm:col-span-2"><span className={label}>What you sell (shown to customers)</span><textarea value={f.description} onChange={set('description')} rows={2} placeholder="A short sentence customers will read" className={field} /></label>
              </div>
            </>
          ))}

          {section(2, 'Where and when', 'Where couriers collect orders, and when you are open', (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><LocationAutocomplete label="Address" value={f.address} onChange={(v) => setF({ ...f, address: v })} placeholder="Street, neighbourhood" /></div>
              <label><span className={label}>Opening hours</span><input value={f.opening_hours} onChange={set('opening_hours')} placeholder="Mon–Sat 8:00–21:00" className={field} /></label>
              <label><span className={label}>Business phone (orders)</span><input value={f.phone} onChange={set('phone')} type="tel" className={field} /></label>
              <label className="sm:col-span-2"><span className={label}>Email (optional)</span><input value={f.email} onChange={set('email')} type="email" className={field} /></label>
            </div>
          ))}

          {section(3, 'Who signs the contract', 'The person authorised to commit the business, and its legal identifiers', (
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={label}>Contact person</span><input value={f.contact_name} onChange={set('contact_name')} className={field} /></label>
              <label><span className={label}>Their title</span><input value={f.contact_title} onChange={set('contact_title')} placeholder="Owner, manager…" className={field} /></label>
              <label><span className={label}>RCCM (trade register)</span><input value={f.rccm} onChange={set('rccm')} placeholder="RC/DLA/…" className={field} /></label>
              <label><span className={label}>NIU (tax number)</span><input value={f.niu} onChange={set('niu')} placeholder="M0…" className={field} /></label>
              <div className="sm:col-span-2">
                <span className={label}>Contract language</span>
                <div className="inline-flex gap-1 rounded-xl bg-[#F1F5F9] p-1 text-sm font-semibold">
                  {([['fr', 'Français'], ['en', 'English']] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setF({ ...f, contract_language: k })} className={`rounded-lg px-4 py-1.5 ${f.contract_language === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>)}
                </div>
              </div>
            </div>
          ))}

          {section(4, `About your ${CATEGORY_LABEL[f.category].toLowerCase()}`, 'Shown to customers as labels and used in your contract. Fields with * are required.', (
            <BusinessProfileFields category={f.category} value={bp} onChange={setBp} />
          ))}
        </div>

        {/* Live preview, checklist and send: stays in view */}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <Card className="overflow-hidden">
            <div className="bg-gradient-to-br from-[#ECFDF5] to-white p-5">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#047857]">How customers will see you</p>
              <div className="mt-3 flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-3 shadow-sm">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Icon size={22} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{f.name.trim() || 'Your business name'}</span>
                  <span className="block truncate text-xs text-[#5B6B82]">{CATEGORY_LABEL[f.category]} · {f.address.split(',')[0] || 'Neighbourhood'}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    <span className="rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-bold text-[#166534]">Open · ~20 min</span>
                    {badges.slice(0, 2).map((b) => <span key={b} className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">{b}</span>)}
                  </span>
                </span>
              </div>
              {f.description.trim() && <p className="mt-2 line-clamp-2 text-xs text-[#475569]">{f.description}</p>}
            </div>
            <div className="border-t border-[#F1F5F9] p-5">
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wide text-[#5B6B82]">Before you send</p>
              <ul className="space-y-1.5">
                {checks.map(([k, ok]) => (
                  <li key={k} className={`flex items-center gap-2 text-sm ${ok ? 'text-[#0F172A]' : 'text-[#5B6B82]'}`}>
                    <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${ok ? 'bg-[#047857] text-white' : 'border border-[#CBD5E1]'}`}>{ok && <CheckCircle2 size={12} />}</span>{k}
                  </li>
                ))}
              </ul>
              {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
              <button onClick={submit} disabled={busy || !ready} className={`${primary} mt-4 w-full`}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Store size={16} />} Send my application</button>
              <p className="mt-2 text-center text-[12px] text-[#5B6B82]">No fee to apply · commission only on delivered orders</p>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function ApplicationStatus({ vendor, onChange }: { vendor: Vendor; onChange: () => void }) {
  const [contractId, setContractId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    supabase.from('vendor_contracts').select('id').eq('vendor_id', vendor.id).eq('status', 'approved').order('version', { ascending: false }).limit(1)
      .then(({ data }) => setContractId(((data as { id: string }[]) ?? [])[0]?.id ?? null));
  }, [vendor.id, vendor.status]);
  return (
    <>
      <PageHeader title={vendor.name} subtitle={`Partner application · ${VENDOR_STATUS_TEXT[vendor.status]}`} />
      {contractId === undefined ? <Loader2 className="mx-auto animate-spin text-[#5B6B82]" /> : !contractId ? (
        <div className="space-y-5">
          <Card className="flex items-center gap-3 p-6 text-sm text-[#475569]"><Clock size={18} className="text-[#047857]" /> {vendor.status === 'contract_draft'
            ? 'Thank you. We are preparing a new version of your offer. You will get an SMS when it is ready to read here.'
            : 'Thank you. We are reviewing your application and preparing your partnership offer. You will get an SMS when it is ready to read here.'}</Card>
          <ProfileEditor vendor={vendor} onChange={onChange} />
        </div>
      ) : <ContractOffer contractId={contractId} vendor={vendor} onChange={onChange} />}
    </>
  );
}

/** The offer: the document on the left, approve or decline on the right. */
function ContractOffer({ contractId, vendor, onChange }: { contractId: string; vendor: Vendor; onChange: () => void }) {
  const { doc, error: loadError } = useContractDocument(contractId);
  const [mode, setMode] = useState<'approve' | 'decline'>('approve');
  const [name, setName] = useState(vendor.contact_name);
  const [title, setTitle] = useState(vendor.contact_title ?? '');
  const [signature, setSignature] = useState('');
  const [agree, setAgree] = useState(false);
  const [kind, setKind] = useState<'changes' | 'refuse'>('changes');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (loadError) return <Card className="p-6 text-sm text-[#B91C1C]">{loadError}</Card>;
  if (!doc) return <Loader2 className="mx-auto animate-spin text-[#5B6B82]" />;
  const expired = Boolean(doc.offer_expires_at && new Date(doc.offer_expires_at).getTime() < Date.now());
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); onChange(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const approve = () => act(() => rpc('accept_vendor_contract', { p_contract: doc.id, p_hash: doc.body_hash, p_name: name, p_title: title, p_signature: signature, p_ip: null, p_user_agent: navigator.userAgent }));
  const decline = () => {
    if (kind === 'refuse' && !window.confirm(`Decline the partnership with MboaExpress? Your application will be closed; you can apply again later.`)) return;
    act(() => rpc('decline_vendor_contract', { p_contract: doc.id, p_reason: reason, p_kind: kind }));
  };
  const tab = (m: 'approve' | 'decline', label: string) => <button onClick={() => setMode(m)} aria-pressed={mode === m} className={`flex-1 rounded-lg py-2 text-sm font-semibold ${mode === m ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{label}</button>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-[#475569]">Read the whole offer before answering. {doc.offer_expires_at && !expired ? `It is valid until ${new Date(doc.offer_expires_at).toLocaleDateString()}.` : ''}</p>
          <DownloadContractButton doc={doc} />
        </div>
        <ContractDocument doc={doc} />
      </div>
      <Card className="p-5 xl:sticky xl:top-4 xl:self-start">
        <SectionHeader title="Your answer" subtitle={`${doc.reference ?? ''} · commission ${doc.terms.commission_pct ?? vendor.commission_pct}% · payouts ${doc.terms.payout_frequency ?? vendor.payout_frequency}`} />
        {expired ? (
          <p className="rounded-xl bg-[#FFFBEB] px-3 py-3 text-sm text-[#92400E]">This offer expired on {new Date(doc.offer_expires_at!).toLocaleDateString()}. Contact MboaExpress from Help & support to receive a new one.</p>
        ) : (
          <>
            <div className="mb-4 flex gap-1 rounded-xl bg-[#F1F5F9] p-1">{tab('approve', 'Approve and sign')}{tab('decline', 'Decline')}</div>
            {mode === 'approve' ? (
              <div className="space-y-3">
                <label className="block"><span className={label}>Full name</span><input value={name} onChange={(e) => setName(e.target.value)} className={field} /></label>
                <label className="block"><span className={label}>Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Owner, manager…" className={field} /></label>
                <label className="block"><span className={label}>Signature (type your name)</span><input value={signature} onChange={(e) => setSignature(e.target.value)} className={`${field} font-serif text-lg italic`} /></label>
                <label className="flex items-start gap-2 text-xs text-[#475569]"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#047857]" /> I have read the whole offer and accept it on behalf of {vendor.name}, whom I am authorised to represent. My electronic signature has the value of a handwritten signature.</label>
                <button disabled={busy || !agree || signature.trim().length < 3 || name.trim().length < 3} onClick={approve} className={`${primary} w-full`}>
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <FileSignature size={16} />} Approve and sign
                </button>
                <p className="text-[12px] text-[#5B6B82]">Your shop opens as soon as you sign. The signed document stays in My business › Shop.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-2">
                  <label className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${kind === 'changes' ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}>
                    <input type="radio" checked={kind === 'changes'} onChange={() => setKind('changes')} className="mt-1 accent-[#047857]" />
                    <span><b>Ask for changes</b><span className="block text-xs text-[#5B6B82]">MboaExpress prepares a new version with your remarks.</span></span>
                  </label>
                  <label className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${kind === 'refuse' ? 'border-[#B91C1C] bg-[#FEF2F2]' : 'border-[#E2E8F0]'}`}>
                    <input type="radio" checked={kind === 'refuse'} onChange={() => setKind('refuse')} className="mt-1 accent-[#B91C1C]" />
                    <span><b>Decline the partnership</b><span className="block text-xs text-[#5B6B82]">Your application is closed. You can apply again later.</span></span>
                  </label>
                </div>
                <label className="block"><span className={label}>{kind === 'changes' ? 'What would you like changed? *' : 'Reason (optional)'}</span>
                  <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} placeholder={kind === 'changes' ? 'e.g. a 12% commission, daily payouts, 30 minutes preparation…' : ''} className={field} /></label>
                <button disabled={busy || (kind === 'changes' && reason.trim().length < 3)} onClick={decline} className={`w-full rounded-xl px-4 py-3 text-sm font-semibold text-white disabled:opacity-50 ${kind === 'refuse' ? 'bg-[#B91C1C] hover:bg-[#991B1B]' : 'bg-[#0F172A] hover:bg-[#1E293B]'}`}>
                  {busy ? <Loader2 size={16} className="mx-auto animate-spin" /> : kind === 'refuse' ? 'Decline the offer' : 'Send my remarks'}
                </button>
              </div>
            )}
          </>
        )}
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vendor dashboard
// ---------------------------------------------------------------------------
function VendorDashboard({ vendor, onChange }: { vendor: Vendor; onChange: () => void }) {
  const forwarder = vendor.category === 'forwarder';
  const [tab, setTab] = useState<'orders' | 'products' | 'shop' | 'money' | 'parcels'>(forwarder ? 'parcels' : 'orders');
  // Tells MboaExpress the shop is reachable. If it stops (power cut, no network),
  // customers can no longer order after 20 minutes and the shop closes after 30.
  useEffect(() => {
    if (vendor.status !== 'active') return;
    const beat = () => { if (document.visibilityState === 'visible' && navigator.onLine) supabase.rpc('vendor_heartbeat', { p_vendor: vendor.id }).then(() => null); };
    beat();
    const t = window.setInterval(beat, 120_000);
    document.addEventListener('visibilitychange', beat);
    window.addEventListener('online', beat);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', beat); window.removeEventListener('online', beat); };
  }, [vendor.id, vendor.status]);
  const flipShop = async (next: boolean) => { await rpc('update_vendor_profile', { p_vendor: vendor.id, p: { is_open: next } }); onChange(); };
  const openSwitch = <StatusSwitch on={vendor.is_open} labels={{ on: 'Shop open', off: 'Shop closed' }} hints={{ on: 'Customers can order', off: 'Slide to open the shop' }} onFlip={flipShop} />;
  return (
    <>
      <PageHeader title={vendor.name} subtitle={forwarder ? `${CATEGORY_LABEL[vendor.category]} · ${vendor.status === 'paused' ? 'Paused by MboaExpress' : 'Diaspora parcels: register arrivals, MboaExpress delivers'}` : `${CATEGORY_LABEL[vendor.category]} · ${vendor.status === 'paused' ? 'Paused by MboaExpress' : vendor.is_open ? 'Open: customers can order' : 'Closed'} · commission ${vendor.commission_pct}%`}
        action={vendor.status === 'active' && !forwarder ? openSwitch : undefined} />
      {!forwarder && vendor.auto_closed_at && !vendor.is_open && vendor.status === 'active' && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#92400E]">
          <span>Your shop was closed automatically at {new Date(vendor.auto_closed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} because we lost contact with this device (power cut or no network). Orders that were waiting were refunded to the customers.</span>
          <span className="w-full sm:w-auto">{openSwitch}</span>
        </div>
      )}
      {!forwarder && <p className="mb-3 text-[12px] text-[#5B6B82]">Keep this page open on a charged phone while the shop is open: if this device stays silent for 30 minutes (power cut, no network), the shop closes on its own so customers are not left waiting.</p>}
      <div role="tablist" className="mb-5 inline-flex flex-wrap gap-1 rounded-2xl bg-[#E2E8F0]/70 p-1">
        {(forwarder
          ? [['parcels', 'Parcels'], ['shop', 'Business'], ['money', 'Money']] as [typeof tab, string][]
          : [['orders', 'Orders'], ['products', 'Products'], ['shop', 'Shop'], ['money', 'Money']] as [typeof tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-xl px-4 py-2 text-sm font-semibold ${tab === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>
        ))}
      </div>
      {tab === 'parcels' && <ForwarderParcels vendor={vendor} />}
      {tab === 'orders' && <VendorOrders vendor={vendor} />}
      {tab === 'products' && <ProductsEditor vendor={vendor} />}
      {tab === 'shop' && <ShopSettings vendor={vendor} onChange={onChange} />}
      {tab === 'money' && <VendorMoney vendor={vendor} onChange={onChange} />}
    </>
  );
}

function VendorOrders({ vendor }: { vendor: Vendor }) {
  const [orders, setOrders] = useState<Errand[]>([]);
  const [items, setItems] = useState<Record<string, ErrandItem[]>>({});
  const [error, setError] = useState('');
  const load = async () => {
    const { data } = await supabase.from('errands').select('*').eq('vendor_id', vendor.id).order('created_at', { ascending: false }).limit(40);
    const list = (data as Errand[]) ?? [];
    setOrders(list);
    const ids = list.filter((o) => ACTIVE.includes(o.status)).map((o) => o.id);
    if (ids.length) {
      const { data: it } = await supabase.from('errand_items').select('*').in('errand_id', ids).order('position');
      const by: Record<string, ErrandItem[]> = {};
      for (const i of (it as ErrandItem[]) ?? []) (by[i.errand_id] ??= []).push(i);
      setItems(by);
    }
  };
  useEffect(() => {
    load();
    const ch = supabase.channel(`vendor-orders-${vendor.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'errands', filter: `vendor_id=eq.${vendor.id}` }, () => load()).subscribe();
    const t = window.setInterval(load, pollMs(20_000));
    return () => { supabase.removeChannel(ch); window.clearInterval(t); };
  }, [vendor.id]);
  const act = async (id: string, action: 'accept' | 'ready' | 'reject' | 'restocked') => {
    setError('');
    const reason = action === 'reject' ? window.prompt('Why can you not prepare it? (the customer is refunded)') : null;
    if (action === 'reject' && reason === null) return;
    try { await rpc('vendor_order_action', { p_errand: id, p_action: action, p_reason: reason }); load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const active = orders.filter((o) => ACTIVE.includes(o.status));
  const toShelve = orders.filter((o) => o.vendor_status === 'returned' && !o.vendor_restocked_at);
  const now = useNow(active.some((o) => o.vendor_status === 'ready'));
  const past = orders.filter((o) => !ACTIVE.includes(o.status)).slice(0, 15);
  return (
    <div className="space-y-5">
      {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-sm font-medium text-[#B91C1C]">{error}</p>}
      {toShelve.map((o) => (
        <div key={o.id} role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#92400E]">
          <span><strong>{o.code} was not collected.</strong> The order is cancelled and the customer refunded. Do not hand it to a courier: put the items back on the shelves.</span>
          <button onClick={() => act(o.id, 'restocked')} className={primary}><CheckCircle2 size={15} /> Items are back</button>
        </div>
      ))}
      {active.length === 0 && <Card className="p-8"><EmptyState icon={<ShoppingBag size={22} />} title="No orders right now" subtitle={vendor.is_open ? 'New orders appear here on their own; keep this page open.' : 'Open the shop so customers can order.'} /></Card>}
      {active.map((o) => (
        <Card key={o.id} className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-semibold">{o.code} · {xaf(o.estimate)}</p>
              <p className="text-xs text-[#5B6B82]">{new Date(o.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · {o.vendor_status ? VENDOR_STATUS_LABEL[o.vendor_status] : ''} · {STATUS_LABEL[o.status]}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {o.vendor_status === 'pending' && <button onClick={() => act(o.id, 'accept')} className={primary}><CheckCircle2 size={15} /> Accept</button>}
              {(o.vendor_status === 'pending' || o.vendor_status === 'accepted') && <button onClick={() => act(o.id, 'ready')} className={o.vendor_status === 'accepted' ? primary : ghost}>Ready for pick-up</button>}
              {(o.vendor_status === 'pending' || o.vendor_status === 'accepted') && !o.picked_up_at && <button onClick={() => act(o.id, 'reject')} className={`${ghost} text-[#B91C1C]`}><XCircle size={14} /> Can't do it</button>}
            </div>
          </div>
          <ul className="mt-3 space-y-1 text-sm">{(items[o.id] ?? []).map((i) => <li key={i.id}>• {i.qty} × {i.name}{i.note ? <span className="text-xs text-[#5B6B82]"> ({i.note})</span> : null}</li>)}</ul>
          {o.note && <p className="mt-2 text-xs text-[#475569]">Note: {o.note}</p>}
          {o.vendor_status === 'ready' && !o.picked_up_at && o.vendor_hold_until && (
            <div className="mt-3"><HoldNotice until={o.vendor_hold_until} now={now}>{(left) => `Keep it until ${clock(o.vendor_hold_until!)} (${left} min left). ${o.driver_id ? 'A courier is coming.' : 'We are looking for a courier.'} After that the order is cancelled and the items go back on the shelves.`}</HoldNotice></div>
          )}
        </Card>
      ))}
      {past.length > 0 && (
        <Card className="p-4">
          <SectionHeader title="Recent orders" />
          <div className="divide-y divide-[#F1F5F9] text-sm">
            {past.map((o) => <div key={o.id} className="flex justify-between py-2"><span>{o.code} · {o.vendor_status === 'returned' ? VENDOR_STATUS_LABEL.returned : STATUS_LABEL[o.status]}</span><span className="font-semibold">{o.vendor_amount != null ? `+${xaf(o.vendor_amount)}` : xaf(o.estimate)}</span></div>)}
          </div>
        </Card>
      )}
    </div>
  );
}

function ProductsEditor({ vendor }: { vendor: Vendor }) {
  const [rows, setRows] = useState<VendorProduct[]>([]);
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const withPhoto = rows.filter((r) => r.photo_path).length;
  const flags = productFlags(vendor.category);
  const load = () => supabase.from('vendor_products').select('*').eq('vendor_id', vendor.id).order('section').order('sort').then(({ data }) => setRows((data as VendorProduct[]) ?? []));
  useEffect(() => { load(); }, [vendor.id]);
  const set = (id: string, patch: Partial<VendorProduct>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const save = async (r: VendorProduct) => {
    const { id, ...rest } = r;
    const body = { ...rest, vendor_id: vendor.id, updated_at: new Date().toISOString() };
    const { error } = id.startsWith('new-') ? await supabase.from('vendor_products').insert(body) : await supabase.from('vendor_products').update(body).eq('id', id);
    setMsg(error ? `Could not save: ${error.message}` : 'Saved.'); load();
  };
  const remove = async (r: VendorProduct) => {
    if (r.id.startsWith('new-')) { setRows(rows.filter((x) => x.id !== r.id)); return; }
    if (!window.confirm(`Remove ${r.name}?`)) return;
    await supabase.from('vendor_products').delete().eq('id', r.id); load();
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Products" subtitle={`Prices as charged, all taxes included. Untick 'Available' when something runs out.${flags.ageRestricted ? ' Tick 18+ for alcohol and tobacco.' : ''}${flags.prescription ? ' Tick Rx for prescription medicines: they are shown but sold at the pharmacy only.' : ''}`} action={<button onClick={() => setRows([{ id: `new-${Date.now()}`, vendor_id: vendor.id, section: rows[0]?.section ?? '', name: '', description: null, price: 0, unit: '', photo_path: null, is_available: true, is_daily_special: false, sort: rows.length + 1, age_restricted: flags.ageDefault, prescription: false }, ...rows])} className={ghost}><Plus size={13} /> Add</button>} />
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        const target = rows.find((r) => r.id === photoFor);
        if (!f || !target) return;
        setMsg(''); setSending(target.id);
        try { const path = await uploadVendorMedia(vendor.id, f, 'product'); const next = { ...target, photo_path: path }; set(target.id, { photo_path: path }); if (!target.id.startsWith('new-')) await save(next); } catch (x) { setMsg(x instanceof Error ? x.message : String(x)); }
        setSending(null);
      }} />
      {rows.length > 0 && <div className="mb-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5">
        <p className="text-sm font-semibold text-[#0F172A]">{withPhoto === rows.length ? 'Every product has its photo' : `${withPhoto} of ${rows.length} products have a photo`}</p>
        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#ECE8DD]"><div className="h-full rounded-full bg-[#047857]" style={{ width: `${(withPhoto / rows.length) * 100}%` }} /></div>
        {withPhoto < rows.length && <p className="mt-2 text-xs text-[#475569]">Tap a picture to take or choose the photo. Daylight, a plain background, the item alone and in the middle. Your own photos only, not from the internet. Until then customers see a drawing.</p>}
      </div>}
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="flex gap-3 rounded-2xl border border-[#ECE8DD] p-2.5">
            <button onClick={() => { setPhotoFor(r.id); fileRef.current?.click(); }} disabled={sending === r.id} className="relative h-[92px] w-[92px] shrink-0 overflow-hidden rounded-xl" aria-label={r.photo_path ? 'Change the photo' : 'Add a photo'}><ItemPicture item={r} category={vendor.category} /><span className={`absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 py-1 text-[11px] font-semibold text-white ${r.photo_path ? 'bg-[#0F172A]/70' : 'bg-[#047857]'}`}>{sending === r.id ? <Loader2 size={12} className="animate-spin" /> : <Camera size={12} />} <span>{r.photo_path ? 'Change' : 'Photo'}</span></span></button>
            <div className="grid min-w-0 flex-1 grid-cols-2 items-center gap-2 sm:grid-cols-[120px_1fr_100px_80px]">
            <input value={r.section} onChange={(e) => set(r.id, { section: e.target.value })} placeholder="Section" className={`${field} col-span-2 sm:col-span-1`} />
            <input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} placeholder="Product" className={`${field} order-first col-span-2 sm:order-none sm:col-span-1`} />
            <MoneyInput value={r.price || ''} onValue={(v) => set(r.id, { price: Number(v) })} placeholder="Price" className={field} aria-label="Price (FCFA)" />
            <input value={r.unit} onChange={(e) => set(r.id, { unit: e.target.value })} placeholder="Unit" className={field} />
            <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="flex items-center gap-1 text-[12px]"><input type="checkbox" checked={r.is_available} onChange={(e) => set(r.id, { is_available: e.target.checked })} className="accent-[#047857]" /> Available</label>
              <label className="flex items-center gap-1 text-[12px]" title="Menu of the day"><input type="checkbox" checked={r.is_daily_special} onChange={(e) => set(r.id, { is_daily_special: e.target.checked })} className="accent-[#B45309]" /> Today</label>
              {flags.ageRestricted && <label className="flex items-center gap-1 text-[12px]" title="Alcohol, tobacco: the customer confirms 18+ and the courier checks ID"><input type="checkbox" checked={Boolean(r.age_restricted)} onChange={(e) => set(r.id, { age_restricted: e.target.checked })} className="accent-[#B91C1C]" /> 18+</label>}
              {flags.prescription && <label className="flex items-center gap-1 text-[12px]" title="Prescription medicine: shown, but sold at the pharmacy only"><input type="checkbox" checked={Boolean(r.prescription)} onChange={(e) => set(r.id, { prescription: e.target.checked })} className="accent-[#0F172A]" /> Rx</label>}
              <button onClick={() => save(r)} disabled={r.name.trim().length < 2 || r.price <= 0} className={ghost} aria-label="Save"><Save size={13} /></button>
              <button onClick={() => remove(r)} className={ghost} aria-label="Remove"><Trash2 size={13} /></button>
            </div>
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="text-sm text-[#5B6B82]">Add your first products: name, price and a photo.</p>}
      </div>
      {msg && <p className="mt-3 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}

function ShopSettings({ vendor, onChange }: { vendor: Vendor; onChange: () => void }) {
  const [f, setF] = useState({ description: vendor.description ?? '', opening_hours: vendor.opening_hours ?? '', phone: vendor.phone, prep_minutes: vendor.prep_minutes, min_order: vendor.min_order });
  const [msg, setMsg] = useState('');
  const [hold, setHold] = useState(vendor.hold_minutes ? String(vendor.hold_minutes) : '');
  const [usualHold, setUsualHold] = useState<number | null>(null);
  useEffect(() => { supabase.rpc('vendor_hold_minutes', { p_vendor: vendor.id }).then(({ data }) => setUsualHold((data as number | null) ?? null)); }, [vendor.id, vendor.hold_minutes]);
  const logoRef = useRef<HTMLInputElement>(null);
  const save = async (extra: Record<string, unknown> = {}) => {
    try { await rpc('update_vendor_profile', { p_vendor: vendor.id, p: { ...f, ...extra } }); if (vendor.category !== 'forwarder') await rpc('set_vendor_hold', { p_vendor: vendor.id, p_minutes: hold.trim() ? Number(hold) : null }); setMsg('Saved.'); onChange(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="p-5">
        <SectionHeader title="Shop details" />
        <div className="mb-4 flex items-center gap-3">
          <button onClick={() => logoRef.current?.click()} className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-[#F1F5F9] text-[#5B6B82]" aria-label="Logo">{vendor.logo_path ? <img src={mediaUrl(vendor.logo_path) ?? ''} alt="" className="h-full w-full object-cover" /> : <Camera size={18} />}</button>
          <span className="text-xs text-[#5B6B82]">Tap to change your logo</span>
          <input ref={logoRef} type="file" accept="image/*" hidden onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) { try { await save({ logo_path: await uploadVendorMedia(vendor.id, file, 'logo') }); } catch (x) { setMsg(x instanceof Error ? x.message : String(x)); } } }} />
        </div>
        <div className="space-y-3">
          <label className="block"><span className={label}>Description</span><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} className={field} /></label>
          <label className="block"><span className={label}>Opening hours</span><input value={f.opening_hours} onChange={(e) => setF({ ...f, opening_hours: e.target.value })} className={field} /></label>
          <label className="block"><span className={label}>Phone for orders</span><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} className={field} /></label>
          <div className="grid grid-cols-2 gap-3">
            <label><span className={label}>Preparation (min)</span><input type="number" min={5} max={180} value={f.prep_minutes} onChange={(e) => setF({ ...f, prep_minutes: Number(e.target.value) })} className={field} /></label>
            <label><span className={label}>Minimum order (FCFA)</span><MoneyInput value={f.min_order} onValue={(v) => setF({ ...f, min_order: Number(v) })} className={field} /></label>
          </div>
          {vendor.category !== 'forwarder' && (
            <label className="block"><span className={label}>Keep a ready order for (min)</span><input type="number" min={15} max={240} value={hold} placeholder={usualHold ? String(usualHold) : ''} onChange={(e) => setHold(e.target.value)} className={field} />
              <span className="mt-1 block text-[12px] text-[#5B6B82]">If no courier collects it in this time, the order is cancelled, the customer is refunded and you put the items back. Leave empty for the usual time.</span></label>
          )}
        </div>
        <button onClick={() => save()} className={`${primary} mt-4`}><Save size={15} /> Save</button>
        {msg && <p className="mt-2 text-sm text-[#475569]">{msg}</p>}
      </Card>
      {!['pharmacy', 'forwarder'].includes(vendor.category) && <OfferEditor vendor={vendor} onChange={onChange} />}
      <div className="lg:col-span-2"><ProfileEditor vendor={vendor} onChange={onChange} /></div>
      <Card className="p-5">
        <SectionHeader title="Agreement" />
        <DetailRow label="Commission on goods" value={`${vendor.commission_pct}%`} />
        <DetailRow label="Payouts" value={vendor.payout_frequency} />
        <DetailRow label="Live since" value={vendor.activated_at ? new Date(vendor.activated_at).toLocaleDateString('fr-FR') : '—'} />
        <AcceptedContract vendorId={vendor.id} />
      </Card>
    </div>
  );
}

/** A discount on the whole shop, shown on the logo on the customers' home page. */
function OfferEditor({ vendor, onChange }: { vendor: Vendor; onChange: () => void }) {
  const iso = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
  const live = Boolean(vendor.offer_pct && vendor.offer_until && vendor.offer_until >= iso(0));
  const [pct, setPct] = useState(vendor.offer_pct ?? 10), [until, setUntil] = useState(live ? vendor.offer_until! : iso(7));
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const save = async (p: number) => { setBusy(true); setMsg(''); try { await rpc('set_vendor_offer', { p_vendor: vendor.id, p_pct: p, p_until: p ? until : null }); setMsg(p ? 'Your offer is on.' : 'Your offer is over.'); onChange(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  return (
    <Card className="p-5">
      <SectionHeader title="Offer" subtitle="A discount on everything you sell here. It hangs from your logo on the home page of customers near you." />
      <div className="flex items-center gap-4"><ShopLogo shop={vendor} size={64} off={pct} />
        <div className="grid flex-1 grid-cols-2 gap-3">
          <label><span className={label}>Discount %</span><input type="number" min={5} max={50} value={pct} onChange={(e) => setPct(Number(e.target.value))} className={field} /></label>
          <label><span className={label}>Last day</span><input type="date" min={iso(0)} max={iso(60)} value={until} onChange={(e) => setUntil(e.target.value)} className={field} /></label>
        </div></div>
      <p className="mt-3 text-xs text-[#5B6B82]">You pay for this discount: our commission is worked out on the reduced price. Alcohol and tobacco stay at their price.</p>
      <div className="mt-3 flex flex-wrap gap-2"><button onClick={() => void save(pct)} disabled={busy} className={primary}>{live ? 'Change the offer' : 'Start the offer'}</button>{live && <button onClick={() => void save(0)} disabled={busy} className={ghost}>Stop the offer</button>}</div>
      {msg && <p role="status" className="mt-2 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}

function ProfileEditor({ vendor, onChange }: { vendor: Vendor; onChange: () => void }) {
  const [bp, setBp] = useState<BusinessProfile>((vendor.profile ?? {}) as BusinessProfile);
  const [msg, setMsg] = useState('');
  useEffect(() => { setBp((vendor.profile ?? {}) as BusinessProfile); }, [vendor.id]);
  const save = async () => {
    setMsg('');
    const missing = missingRequired(vendor.category, bp);
    if (missing.length) { setMsg(`Please fill in: ${missing.join(', ')}.`); return; }
    try { await rpc('update_vendor_profile', { p_vendor: vendor.id, p: { profile: bp } }); setMsg('Saved.'); onChange(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  const badges = profileBadges(vendor.category, bp);
  return (
    <Card className="p-5">
      <SectionHeader title={`Business profile · ${CATEGORY_LABEL[vendor.category]}`} subtitle="What customers see about your business, and what your contract relies on." />
      <BusinessProfileFields category={vendor.category} value={bp} onChange={setBp} />
      {badges.length > 0 && <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px] text-[#5B6B82]">Customers see: {badges.map((b) => <span key={b} className="rounded-full bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#047857]">{b}</span>)}</p>}
      <button onClick={save} className={`${primary} mt-4`}><Save size={15} /> Save the profile</button>
      {msg && <p className="mt-2 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}

function AcceptedContract({ vendorId }: { vendorId: string }) {
  const [c, setC] = useState<VendorContract | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { supabase.from('vendor_contracts').select('*').eq('vendor_id', vendorId).eq('status', 'accepted').maybeSingle().then(({ data }) => setC((data as VendorContract) ?? null)); }, [vendorId]);
  if (!c) return null;
  return (
    <div className="mt-3">
      <p className="text-xs text-[#5B6B82]">{(c as VendorContract & { reference?: string }).reference ?? `Version ${c.version}`} · signed by {c.accept_name} on {c.accepted_at ? new Date(c.accepted_at).toLocaleString('fr-FR') : ''}.</p>
      <button onClick={() => setOpen(!open)} className={`${ghost} mt-2`}><FileSignature size={13} /> {open ? 'Hide' : 'Open'} the signed contract</button>
      {open && <div className="mt-3"><ContractDocumentById id={c.id} /></div>}
    </div>
  );
}

function VendorMoney({ vendor, onChange }: { vendor: Vendor; onChange: () => void }) {
  const [ledger, setLedger] = useState<VendorLedger[]>([]);
  const [payouts, setPayouts] = useState<VendorPayout[]>([]);
  const [amount, setAmount] = useState('');
  const [operator, setOperator] = useState<'mtn' | 'orange'>('mtn');
  const [phone, setPhone] = useState(vendor.phone);
  const [msg, setMsg] = useState('');
  const load = () => {
    supabase.from('vendor_ledger').select('*').eq('vendor_id', vendor.id).order('created_at', { ascending: false }).limit(50).then(({ data }) => setLedger((data as VendorLedger[]) ?? []));
    supabase.from('vendor_payouts').select('*').eq('vendor_id', vendor.id).order('created_at', { ascending: false }).limit(10).then(({ data }) => setPayouts((data as VendorPayout[]) ?? []));
  };
  useEffect(() => { load(); }, [vendor.id]);
  const request = async () => {
    setMsg('');
    try { await rpc('request_vendor_payout', { p_vendor: vendor.id, p_amount: Number(amount), p_operator: operator, p_phone: phone }); setAmount(''); setMsg('Payout requested.'); load(); onChange(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  const month = ledger.filter((l) => l.kind === 'order' && new Date(l.created_at).getMonth() === new Date().getMonth()).reduce((s, l) => s + l.amount, 0);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_1.2fr]">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <StatCard label="Balance" value={xaf(vendor.balance)} tone="emerald" icon={<Banknote size={18} />} />
          <StatCard label="Earned this month" value={xaf(month)} tone="violet" icon={<Star size={18} />} />
        </div>
        <Card className="p-5">
          <SectionHeader title="Withdraw to mobile money" subtitle="Processed by MboaExpress, usually within a working day." />
          <div className="space-y-3">
            <MoneyInput value={amount} onValue={setAmount} placeholder="Amount (FCFA)" className={field} />
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">{(['mtn', 'orange'] as const).map((o) => <button key={o} onClick={() => setOperator(o)} className={`rounded-lg py-2 ${operator === o ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{o === 'mtn' ? 'MTN MoMo' : 'Orange Money'}</button>)}</div>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" className={field} />
          </div>
          <button onClick={request} disabled={!(Number(amount) > 0)} className={`${primary} mt-3 w-full`}>Request payout</button>
          {msg && <p className="mt-2 text-sm text-[#475569]">{msg}</p>}
          {payouts.map((p) => <p key={p.id} className="mt-2 flex justify-between text-xs"><span>{new Date(p.created_at).toLocaleDateString('fr-FR')} · {p.operator.toUpperCase()} ••{p.phone.slice(-4)}</span><span className="font-semibold">{xaf(p.amount)} · {p.status}</span></p>)}
        </Card>
      </div>
      <Card className="p-5">
        <SectionHeader title="Statement" />
        <div className="divide-y divide-[#F1F5F9] text-sm">
          {ledger.map((l) => (
            <div key={l.id} className="flex justify-between gap-3 py-2"><span className="min-w-0"><span className="block truncate">{l.description}</span><span className="text-[12px] text-[#5B6B82]">{new Date(l.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span></span><span className={`shrink-0 font-semibold ${l.direction === 'credit' ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{l.direction === 'credit' ? '+' : '−'}{xaf(l.amount)}</span></div>
          ))}
          {ledger.length === 0 && <p className="py-4 text-[#5B6B82]">Your earnings appear here after each delivered order.</p>}
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shops (customers)
// ---------------------------------------------------------------------------
type ShopPage = 'shops' | 'meals' | 'bakery' | 'groceries' | 'pharmacy' | 'drinks';
interface PageWords { cats: VendorCategory[] | null; art: ArtName; width: number; title: string; text: string; steps: [string, string, string]; search: string; list: string; shops: string; none: string }
const PAGES: Record<ShopPage, PageWords> = {
  meals: { cats: ['restaurant'], art: 'plate', width: 58, title: 'Meals', text: 'Dishes of the restaurants near you, cooked when you order.', steps: ['Choose your dishes', 'The restaurant cooks', 'Receive them with a code'], search: 'A dish or a restaurant', list: 'Dishes', shops: 'Restaurants', none: 'No restaurant yet near you' },
  bakery: { cats: ['bakery'], art: 'bread', width: 52, title: 'Bakery', text: 'Bread, pastries and cakes from the bakeries near you.', steps: ['Choose your bread or cake', 'The bakery prepares it', 'Receive it with a code'], search: 'Bread, cake, croissant…', list: 'Bread and cakes', shops: 'Bakeries', none: 'No bakery yet near you' },
  groceries: { cats: ['supermarket', 'grocery'], art: 'basket', width: 48, title: 'Groceries', text: 'Products with a marked price, from supermarkets and local shops.', steps: ['Fill your basket', 'The shop packs it', 'Receive it with a code'], search: 'Rice, oil, soap…', list: 'Products', shops: 'Shops and supermarkets', none: 'No grocery shop yet near you' },
  pharmacy: { cats: ['pharmacy'], art: 'pharma', width: 42, title: 'Pharmacy', text: 'Care, hygiene and baby products. For a prescription, go to the pharmacy.', steps: ['Choose your products', 'The pharmacy prepares them', 'Receive it with a code'], search: 'Soap, nappies, dressing…', list: 'Products', shops: 'Pharmacies', none: 'No pharmacy yet near you' },
  drinks: { cats: ['bar'], art: 'drinks', width: 40, title: 'Drinks', text: 'Cold drinks and juices. Alcohol is for adults only, checked at the door.', steps: ['Choose your drinks', 'The shop prepares them', 'Show an ID for alcohol'], search: 'Juice, water, beer…', list: 'Drinks', shops: 'Bars and drinks shops', none: 'No drinks shop yet near you' },
  shops: { cats: null, art: 'shops', width: 56, title: 'All shops', text: 'All our partner shops, with those that are open now.', steps: ['Choose a shop', 'Fill your basket', 'Receive it with a code'], search: 'A shop or a product', list: 'Today’s specials', shops: 'Shops near you', none: 'No shops yet' },
};
type Found = VendorProduct & { vendors: Shop };

export function Shops({ page = 'shops', onNavigate }: { page?: ShopPage; onNavigate?: (v: string) => void }) {
  const w = PAGES[page];
  const [vendors, setVendors] = useState<Shop[] | null>(null);
  const [found, setFound] = useState<VendorProduct[]>([]);
  const [cat, setCat] = useState<VendorCategory | 'all'>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ vendor: Shop; add?: string } | null>(null);
  const [wanted] = useState(takeShop);
  const [orderId, setOrderId] = useState<string | null>(null);
  useEffect(() => {
    let shops = supabase.from('shops').select('*').neq('category', 'forwarder');
    if (w.cats) shops = shops.in('category', w.cats);
    void shops.order('featured', { ascending: false }).order('name').then(({ data }) => { const list = (data as Shop[] | null) ?? []; setVendors(list); const v = wanted && list.find((x) => x.id === wanted); if (v) setOpen({ vendor: v }); });
    void supabase.from('vendor_products').select('*').eq('is_available', true).order('is_daily_special', { ascending: false }).order('sort').limit(400).then(({ data }) => setFound((data as VendorProduct[] | null) ?? []));
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = fold(q).split(/\s+/).filter(Boolean), hit = (...t: (string | null | undefined)[]) => words.every((x) => fold(t.filter(Boolean).join(' ')).includes(x));
  const all = vendors ?? [];
  const products: Found[] = found.flatMap((p) => { const v = p.prescription ? undefined : all.find((x) => x.id === p.vendor_id); return v ? [{ ...p, vendors: v }] : []; });
  const cats = (Object.keys(CATEGORY_LABEL) as VendorCategory[]).filter((c) => all.some((v) => v.category === c));
  // A shop is found by its name, and by what it sells.
  const shown = all.filter((v) => (cat === 'all' || v.category === cat) && (hit(v.name, v.description) || (words.length > 0 && products.some((p) => p.vendor_id === v.id && hit(p.name, p.section))))).sort((a, b) => Number(b.is_open) - Number(a.is_open) || Number(b.offer_pct > 0) - Number(a.offer_pct > 0));
  // On the page of all shops: the specials of the day; a search shows everything that matches.
  const goods = products.filter((p) => (cat === 'all' || p.vendors.category === cat) && (w.cats || words.length > 0 || p.is_daily_special) && hit(p.name, p.section, p.vendors.name)).sort((a, b) => Number(b.vendors.is_open) - Number(a.vendors.is_open)).slice(0, 12);
  if (open) return <VendorStore vendor={open.vendor} add={open.add} onBack={() => setOpen(null)} onOrdered={(id) => { setOpen(null); setOrderId(id); }} />;
  return (
    <div className="mx-auto max-w-4xl">
      <ServiceTop art={w.art} width={w.width} title={w.title} text={w.text} steps={w.steps} />
      <label className="mbx-line mb-4 flex min-h-[48px] items-center gap-3 rounded-2xl px-4 focus-within:!shadow-[inset_0_0_0_1.5px_#047857]"><Search size={18} className="shrink-0 text-[#047857]" /><input value={q} onChange={(e) => setQ(e.target.value.slice(0, 40))} aria-label={w.search} placeholder={w.search} className="mbx-bare min-h-[46px] min-w-0 flex-1 bg-transparent text-base outline-none" /></label>
      {!w.cats && cats.length > 1 && <div className="no-scrollbar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">{(['all', ...cats] as const).map((c) => <button key={c} aria-pressed={cat === c} data-set={cat === c} onClick={() => setCat(c)} className="mbx-choice min-h-[44px] shrink-0 rounded-full px-4 text-[13px] font-semibold">{c === 'all' ? 'All' : CATEGORY_LABEL[c]}</button>)}</div>}
      {goods.length > 0 && (
        <section className="mb-5">
          <h2 className="mb-2 px-1 font-display text-[16px] font-semibold text-[#0F172A]">{words.length > 0 && !w.cats ? 'Products' : w.list}</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">{goods.map((p) => (
            <button key={p.id} onClick={() => { const vendor = all.find((v) => v.id === p.vendor_id); if (vendor) setOpen({ vendor, add: p.id }); }} className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#ECE8DD] bg-white text-left">
              <span className={`relative block aspect-[4/3] w-full overflow-hidden ${p.vendors.is_open ? '' : 'opacity-60 grayscale'}`}><ItemPicture item={p} category={p.vendors.category} />
                <span className="absolute left-2 top-2 flex gap-1">{p.is_daily_special && <span className="rounded-full bg-[#7A5F0B] px-2 py-0.5 text-[11px] font-semibold text-white">Today</span>}{p.age_restricted && <span translate="no" className="rounded-full bg-[#FEE2E2] px-1.5 py-0.5 text-[11px] font-bold text-[#991B1B]">18+</span>}</span>
                {p.vendors.is_open && <span aria-hidden className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-[#047857] text-white shadow-[0_0_0_2px_#fff]"><Plus size={16} /></span>}</span>
              <span className="flex min-w-0 flex-1 flex-col px-3 py-2.5"><span className="line-clamp-2 text-[13.5px] font-semibold leading-tight text-[#0F172A]">{p.name}</span>
                <span className="mt-0.5 block truncate text-xs text-[#5B6B82]"><span translate="no">{p.vendors.name}</span>{!p.vendors.is_open && <> · <span className="text-[#B45309]">Closed</span></>}</span>
                <span className="mt-auto pt-1.5"><OfferPrice p={p} pct={p.vendors.offer_pct} left /></span></span>
            </button>))}</div>
        </section>
      )}
      {shown.length > 0 && <h2 className="mb-2 px-1 font-display text-[16px] font-semibold text-[#0F172A]">{w.shops}</h2>}
      {vendors === null ? <Loader2 className="mx-auto my-8 animate-spin text-[#5B6B82]" /> : shown.length === 0 && goods.length === 0 ? <Card className="p-6 text-center"><p className="text-[15px] font-semibold text-[#0F172A]">{words.length ? 'Nothing with this word' : w.none}</p>
        {onNavigate && page !== 'drinks' && page !== 'pharmacy' && <><p className="mt-1 text-[13px] text-[#5B6B82]">A shopper can look for it in town and buy it for you.</p><button onClick={() => onNavigate('market')} className="mbx-line mt-3 min-h-[46px] rounded-2xl px-5 text-[13px] font-semibold text-[#047857]">Ask a shopper</button></>}</Card> : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {shown.map((v) => (
            <button key={v.id} onClick={() => setOpen({ vendor: v })} className={`flex items-center gap-3 rounded-2xl border bg-white p-3.5 text-left ${v.featured ? 'border-[#E9DDB4]' : 'border-[#ECE8DD]'}`}>
              <ShopLogo shop={v} size={56} off={v.offer_pct} closed={!v.is_open} />
              <span className="min-w-0 flex-1">
                <span translate="no" className="block truncate text-sm font-semibold">{v.name}</span>
                <span className="block truncate text-xs text-[#5B6B82]">{!w.cats && <><span>{CATEGORY_LABEL[v.category]}</span> · </>}<span translate="no">{v.address.split(',')[0]}</span></span>
                <span className="mt-1 flex flex-wrap gap-1">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${v.is_open ? 'bg-[#DCFCE7] text-[#166534]' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{v.is_open ? `Open · ~${v.prep_minutes} min` : 'Closed'}</span>
                  {profileBadges(v.category, v.profile as BusinessProfile).slice(0, 2).map((b) => <span key={b} className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">{b}</span>)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {orderId && <ErrandDetail id={orderId} onClose={() => setOrderId(null)} />}
    </div>
  );
}
/** What is paid, and the price of the list crossed out when the shop makes an offer. */
function OfferPrice({ p, pct, left = false }: { left?: boolean; p: Pick<VendorProduct, 'price' | 'age_restricted'>; pct: number }) {
  const now = offerPrice(p.price, pct, p.age_restricted);
  if (now === p.price) return <Price text={xaf(p.price)} />;
  return <span className={left ? 'flex flex-wrap items-baseline gap-x-1.5' : 'shrink-0 text-right'}><Price text={xaf(now)} /><s translate="no" className="block text-[11px] leading-tight text-[#5B6B82] decoration-[#B4532A]">{xaf(p.price)}</s></span>;
}
const NOTE_FOR: Partial<Record<VendorCategory, string>> = { restaurant: 'Note for the kitchen (no onions, little chilli…)', bakery: 'Note for the bakery (name on the cake, well baked…)', pharmacy: 'Note for the pharmacist' };

function VendorStore({ vendor, add: first, onBack, onOrdered }: { vendor: Shop; /** Tapped on the list: already in the basket. */ add?: string; onBack: () => void; onOrdered: (id: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const [products, setProducts] = useState<VendorProduct[]>([]);
  const [cart, setCart] = useState<Record<string, number>>(first && vendor.is_open ? { [first]: 1 } : {});
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState<{ before_offer?: number; offer_pct?: number; estimate: number; delivery_fee: number; total_estimate: number; hold: number; distance_km: number; wallet_balance: number; age_restricted?: boolean; payload: Record<string, unknown> } | null>(null);
  const [look, setLook] = useState<VendorProduct | null>(null);
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { supabase.from('vendor_products').select('*').eq('vendor_id', vendor.id).order('section').order('sort').then(({ data }) => setProducts((data as VendorProduct[]) ?? [])); }, [vendor.id]);
  useEffect(() => { setQuote(null); }, [cart, address]);
  const sections = useMemo(() => {
    const by = new Map<string, VendorProduct[]>();
    for (const p of products) { const k = p.section || 'Products'; by.set(k, [...(by.get(k) ?? []), p]); }
    return [...by.entries()];
  }, [products]);
  const lines = products.filter((p) => (cart[p.id] ?? 0) > 0);
  const pay = (p: VendorProduct) => offerPrice(p.price, vendor.offer_pct, p.age_restricted);
  const subtotal = lines.reduce((s, p) => s + pay(p) * cart[p.id], 0);
  const add = (id: string, d: number) => setCart({ ...cart, [id]: Math.max(0, Math.min(99, (cart[id] ?? 0) + d)) });
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const getQuote = () => run(async () => {
    if (!address.trim()) throw new Error('Add the delivery address.');
    const to = await geocodeAddress(address);
    const payload = { vendor_id: vendor.id, items: lines.map((p) => ({ product_id: p.id, qty: cart[p.id] })), address, lat: to?.lat ?? null, lng: to?.lng ?? null, note: note || null };
    setQuote({ ...(await rpc<{ estimate: number; delivery_fee: number; total_estimate: number; hold: number; distance_km: number; wallet_balance: number; age_restricted?: boolean }>('vendor_order_quote', { p: payload })), payload });
  });
  const place = () => run(async () => {
    if (!quote) return;
    const r = await rpc<{ id: string }>('place_vendor_order_checked', { p: { ...quote.payload, confirm_age: adult } });
    refreshProfile();
    onOrdered(r.id);
  });
  const low = Boolean(quote && quote.wallet_balance < quote.hold);
  return (
    <>
      <button onClick={onBack} className={`${ghost} mb-4`}><ChevronLeft size={14} /> Back to the list</button>
      {look && (
        <Sheet title={look.name} onClose={() => setLook(null)} action={look.is_available && vendor.is_open && !look.prescription ? 'Add to the basket' : undefined} onAction={() => { add(look.id, 1); setLook(null); }}>
          <div className="aspect-[4/3] w-full overflow-hidden rounded-2xl border border-[#ECE8DD]"><ItemPicture item={look} category={vendor.category} eager /></div>
          {!look.photo_path && <p className="mt-2 text-xs text-[#5B6B82]">A drawing, not the real item: the shop has not added its photo yet.</p>}
          <p className="mt-3 flex items-baseline gap-1.5"><OfferPrice p={look} pct={vendor.offer_pct} left />{look.unit && <span className="text-xs text-[#5B6B82]">/ <span>{look.unit}</span></span>}</p>
          {look.description && <p translate="no" className="mt-2 text-[14.5px] leading-relaxed text-[#334155]">{look.description}</p>}
          {look.prescription && <p className="mt-2 text-xs font-semibold text-[#B45309]">With a prescription, at the pharmacy only.</p>}
        </Sheet>
      )}
      <Card className="mb-5 flex items-center gap-4 p-5">
        <ShopLogo shop={vendor} size={64} off={vendor.offer_pct} />
        <div className="min-w-0">
          <h2 className="font-display text-xl font-bold">{vendor.name}</h2>
          <p className="text-xs text-[#5B6B82]">{CATEGORY_LABEL[vendor.category]} · <MapPin size={11} className="inline" /> {vendor.address.split(',').slice(0, 2).join(',')}{vendor.opening_hours ? ` · ${vendor.opening_hours}` : ''}</p>
          {vendor.description && <p className="mt-1 text-sm text-[#475569]">{vendor.description}</p>}
          {profileBadges(vendor.category, vendor.profile as BusinessProfile).length > 0 && <p className="mt-1.5 flex flex-wrap gap-1">{profileBadges(vendor.category, vendor.profile as BusinessProfile).map((b) => <span key={b} className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">{b}</span>)}</p>}
          {vendor.offer_pct > 0 && vendor.offer_until && <p className="mt-1 text-xs font-semibold text-[#B4532A]">{`${vendor.offer_pct}% off until ${new Date(`${vendor.offer_until}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'long' })}`}{products.some((p) => p.age_restricted) && <span> · except alcohol and tobacco</span>}</p>}
          {!vendor.is_open && <p className="mt-1 text-xs font-semibold text-[#B45309]">Closed right now: you can look, but ordering opens when the shop does.</p>}
        </div>
      </Card>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          {sections.map(([section, list]) => (
            <Card key={section} className="p-4">
              <SectionHeader title={section} />
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {list.map((p) => { const can = p.is_available && vendor.is_open && !p.prescription, n = cart[p.id] ?? 0; return (
                  <div key={p.id} className={`flex min-w-0 flex-col overflow-hidden rounded-2xl border ${n > 0 ? 'border-[#047857]' : 'border-[#ECE8DD]'}`}>
                    <button onClick={() => setLook(p)} aria-haspopup="dialog" className="flex min-w-0 flex-1 flex-col text-left">
                      <span className={`relative block aspect-[4/3] w-full overflow-hidden ${p.is_available ? '' : 'opacity-50 grayscale'}`}><ItemPicture item={p} category={vendor.category} />
                        <span className="absolute left-2 top-2 flex gap-1">{p.is_daily_special && <span className="rounded-full bg-[#7A5F0B] px-2 py-0.5 text-[11px] font-semibold text-white">Today</span>}{p.age_restricted && <span translate="no" className="rounded-full bg-[#FEE2E2] px-1.5 py-0.5 text-[11px] font-bold text-[#991B1B]">18+</span>}</span></span>
                      <span className="block w-full px-3 pt-2.5"><span className="line-clamp-2 text-[13.5px] font-semibold leading-tight text-[#0F172A]">{p.name}</span>
                        <span className="mt-1 flex flex-wrap items-baseline gap-x-1"><OfferPrice p={p} pct={vendor.offer_pct} left />{p.unit && <span className="text-xs text-[#5B6B82]">/ <span>{p.unit}</span></span>}</span></span>
                    </button>
                    <div className="flex min-h-[56px] items-center justify-between px-2 pb-2 pt-1.5">
                      {!can ? <span className="px-1 text-xs text-[#B45309]">{p.prescription ? 'At the pharmacy only' : !p.is_available ? 'Not available' : 'Closed'}</span> : n > 0 ? <>
                        <button onClick={() => add(p.id, -1)} className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0]" aria-label={`Less ${p.name}`}><Minus size={15} /></button><span translate="no" className="text-sm font-semibold">{n}</span>
                        <button onClick={() => add(p.id, 1)} className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#047857] text-white" aria-label={`Add ${p.name}`}><Plus size={15} /></button></>
                        : <button onClick={() => add(p.id, 1)} className="mbx-line flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold text-[#047857]" aria-label={`Add ${p.name}`}><Plus size={15} /> <span>Add</span></button>}
                    </div>
                  </div>); })}
              </div>
            </Card>
          ))}
          {products.length === 0 && <Card className="p-6 text-sm text-[#5B6B82]">This shop has not added products yet.</Card>}
        </div>
        <Card className="p-5 lg:sticky lg:top-4 lg:self-start">
          <SectionHeader title="Your basket" subtitle="Paid from your wallet; delivered by an MboaExpress driver with a 4-digit code." />
          {lines.length === 0 ? <p className="text-sm text-[#5B6B82]">Add products to order.</p> : (
            <>
              <div className="mb-3 space-y-1 text-sm">{lines.map((p) => <div key={p.id} className="flex justify-between"><span>{cart[p.id]} × {p.name}</span><span>{xaf(pay(p) * cart[p.id])}</span></div>)}</div>
              <LocationAutocomplete label="Deliver to" value={address} onChange={setAddress} placeholder="Neighbourhood or landmark" />
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={NOTE_FOR[vendor.category] ?? 'Note for the shop'} className={`${field} mt-2`} />
              {!quote ? <button onClick={getQuote} disabled={busy} className={`${primary} mt-3 w-full`}>{busy ? <Loader2 size={16} className="animate-spin" /> : null} See the total ({xaf(subtotal)} + delivery)</button> : (
                <>
                  <div className="mt-3">{(quote.before_offer ?? 0) > quote.estimate && <><DetailRow label="Products" value={xaf(quote.before_offer!)} /><DetailRow label={`Offer of the shop, −${quote.offer_pct}%`} value={`−${xaf(quote.before_offer! - quote.estimate)}`} /></>}{!((quote.before_offer ?? 0) > quote.estimate) && <DetailRow label="Products" value={xaf(quote.estimate)} />}<DetailRow label={`Delivery (${quote.distance_km} km)`} value={xaf(quote.delivery_fee)} /><DetailRow label="Total" value={xaf(quote.total_estimate)} strong /></div>
                  {low && <p className="mt-2 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">Your wallet has {xaf(quote.wallet_balance)}. Top up first in Wallet.</p>}
                  {quote.age_restricted && (
                    <label className="mt-3 flex items-start gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#7F1D1D]">
                      <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#B91C1C]" />
                      This order has 18+ products. I confirm I am 18 or older; the courier will check an ID at the door and will not hand them over otherwise.
                    </label>
                  )}
                  <button onClick={place} disabled={busy || low || (Boolean(quote.age_restricted) && !adult)} className={`${primary} mt-3 w-full`}>{busy ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Order now</button>
                </>
              )}
            </>
          )}
          {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
          <p className="mt-3 text-[12px] text-[#5B6B82]">Wallet balance: {xaf(profile?.wallet_balance ?? 0)}</p>
        </Card>
      </div>
    </>
  );
}
