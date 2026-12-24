// Help & support: the public offices that deal with each account type's
// affairs, and the MboaExpress legal team. Offices are listed by name, role
// and official website only: we do not publish phone numbers we have not
// confirmed (our team gives the right contact in the chat).
import { useEffect, useState } from 'react';
import { Building2, ExternalLink, Scale, Save, Mail, Phone, MapPin, Clock } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { CONTACT_EMAIL } from '@/lib/contact';
import { Card, SectionHeader } from '@/components/ui';
import type { UserRole } from '@/lib/types';

interface Office { name: string; role: string; web?: string; only?: string[] }

const DATA_AUTHORITY: Office = {
  name: 'Autorité de protection des données à caractère personnel (APDP)',
  role: 'Independent public authority created by Law No. 2024/017 (in force since 23 June 2026): complaints about the use of personal data, authorisations and data breaches.',
};

const BUSINESS_OFFICES: Office[] = [
  { name: 'Direction Générale des Impôts (DGI), Ministry of Finance', role: 'Taxpayer number (NIU), tax declarations and payments, certificates. Online services, NIU registration included.', web: 'https://www.impots.cm' },
  { name: 'Greffe du tribunal (RCCM) and CFCE', role: 'Trade and personal property credit register (RCCM): registering the business, changes and certified copies. The Centre de Formalités de Création d’Entreprises (CFCE) handles start-up formalities.' },
  { name: 'Chambre de Commerce, d’Industrie, des Mines et de l’Artisanat (CCIMA)', role: 'Represents businesses before the public authorities; information, training and business mediation. Head office: Bonanjo, Douala.', web: 'https://www.ccima.cm' },
  { name: 'Ministère du Commerce (MINCOMMERCE), regional delegation', role: 'Trade rules, price display, consumer protection and fraud control.' },
  { name: 'Your commune (Communauté urbaine de Douala and arrondissement councils)', role: 'Local operating permits, signs and hygiene inspections of premises; for a bar, ask here and at the préfecture about the drinks licence.' },
  { name: 'Ministère de la Santé Publique (MINSANTE), regional delegation', role: 'Food hygiene and public health rules for food businesses; supervises pharmacies.', only: ['restaurant', 'bakery', 'pharmacy', 'supermarket', 'grocery'] },
  { name: 'Ordre National des Pharmaciens du Cameroun (ONPC)', role: 'Regulates the pharmacy profession with MINSANTE: registration of pharmacists, ethics, rules on dispensing medicines. Head office in Yaoundé (Briquetterie), office in Douala Akwa.', web: 'https://ordrepharmacien.cm', only: ['pharmacy'] },
  { name: 'Caisse Nationale de Prévoyance Sociale (CNPS)', role: 'Registering and declaring employees for social security.' },
  DATA_AUTHORITY,
];

const PASSENGER_OFFICES: Office[] = [
  { name: 'Ministère du Commerce (MINCOMMERCE)', role: 'Consumer protection: a dispute with a shop about a product, a price or a refund that MboaExpress could not settle.' },
  { name: 'Ministère des Transports (MINT), regional delegation of the Littoral', role: 'Public transport rules and driver authorisations.' },
  DATA_AUTHORITY,
];

const OWNER_OFFICES: Office[] = [
  { name: 'Ministère des Transports (MINT), regional delegation of the Littoral', role: 'Rules for carrying passengers, vehicle documents and authorisations.' },
  { name: 'Your insurer', role: 'Report any accident as soon as possible (policies usually set 5 working days), with the police report if there is one.' },
  DATA_AUTHORITY,
];

const EVERYONE = ['customer', 'driver', 'owner', 'partner'], ROAD = ['customer', 'driver', 'owner'], WORK = ['driver', 'partner'];
const COUNTRY_OFFICES: Record<string, (Office & { for: string[] })[]> = {
  GD: [
    { name: 'Grenada Transport Commission', role: 'Rules for buses and taxis, routes and fares.', for: ROAD },
    { name: 'Royal Grenada Police Force, Traffic Department', role: 'Driving licences, vehicle inspections and police certificates of character.', web: 'https://rgpf.gd', for: ROAD },
    { name: 'Inland Revenue Division, Ministry of Finance', role: 'Tax number, vehicle licences and tax returns.', for: WORK },
    { name: 'Corporate Affairs and Intellectual Property Office (CAIPO)', role: 'Registering a business or a company.', for: ['partner'] },
    { name: 'Consumer Affairs Department, Ministry of Trade', role: 'A dispute about a product, a price or a refund that MboaExpress could not settle.', for: ['customer', 'partner'] },
    { name: 'Information Commission', role: 'Created by the Data Protection Act, 2023, for complaints about personal data. Check first that it is working.', for: EVERYONE },
  ],
  CI: [
    { name: 'Ministère des Transports (DGTTC)', role: 'Transport authorisations and cards, and the approval of ride platforms.', web: 'https://transports.gouv.ci', for: ROAD },
    { name: 'Direction Générale des Impôts (DGI)', role: 'Taxpayer number and tax returns.', web: 'https://www.dgi.gouv.ci', for: WORK },
    { name: 'CEPICI', role: 'Registering a business or a company.', web: 'https://www.cepici.gouv.ci', for: ['partner'] },
    { name: 'Ministère du Commerce', role: 'Consumer protection: a dispute that MboaExpress could not settle.', for: ['customer', 'partner'] },
    { name: 'ARTCI', role: 'Complaints about the use of your personal data.', web: 'https://www.artci.ci', for: EVERYONE },
  ],
  BF: [
    { name: 'Direction Générale des Transports Terrestres et Maritimes (DGTTM)', role: 'Driving licences, vehicle registration and transport authorisation cards.', web: 'https://dgttm.bf', for: ROAD },
    { name: 'Direction Générale des Impôts (DGI)', role: 'Taxpayer number and tax returns.', for: WORK },
    { name: 'Maison de l’Entreprise (CEFORE)', role: 'Registering a business or a company.', for: ['partner'] },
    { name: 'Ministère du Commerce', role: 'Consumer protection: a dispute that MboaExpress could not settle.', for: ['customer', 'partner'] },
    { name: 'ARCOD', role: 'New authority for personal data, created in 2026. Until it is installed, write to the CIL.', for: EVERYONE },
  ],
  BB: [
    { name: 'Transport Authority', role: 'Permits for taxis, minibuses and route taxis, and complaints about public transport.', web: 'https://www.ta.gov.bb', for: ROAD },
    { name: 'Barbados Licensing Authority', role: 'Driver’s licences, public service vehicle badges and vehicle inspections.', web: 'https://bla.gov.bb', for: ROAD },
    { name: 'Barbados Revenue Authority', role: 'Tax number, tax returns and vehicle registration.', web: 'https://bra.gov.bb', for: WORK },
    { name: 'Corporate Affairs and Intellectual Property Office (CAIPO)', role: 'Registering a business or a company.', for: ['partner'] },
    { name: 'Fair Trading Commission', role: 'Consumer protection: a dispute that MboaExpress could not settle.', web: 'https://www.ftc.gov.bb', for: ['customer', 'partner'] },
    { name: 'Data Protection Commissioner', role: 'Complaints about the use of your personal data.', web: 'https://www.gov.bb/Departments/data-protection-commissioner', for: EVERYONE },
  ],
};

export function officesFor(role: UserRole | undefined, category?: string | null, country = 'CM'): { title: string; subtitle: string; list: Office[] } | null {
  if (country !== 'CM') {
    const list = COUNTRY_OFFICES[country]?.filter((o) => o.for.includes(role ?? 'customer'));
    return list?.length ? { title: 'Public offices', subtitle: 'Who to contact for official matters', list } : null;
  }
  if (role === 'partner') return { title: 'Public offices for your business', subtitle: 'Who to contact for registration, tax, hygiene and rules for your activity', list: BUSINESS_OFFICES.filter((o) => !o.only || !category || o.only.includes(category)) };
  if (role === 'owner') return { title: 'Public offices', subtitle: 'For carrying passengers and your vehicle', list: OWNER_OFFICES };
  if (role === 'customer') return { title: 'Public offices', subtitle: 'If a problem could not be settled with MboaExpress', list: PASSENGER_OFFICES };
  if (role === 'driver') return { title: 'Data protection', subtitle: 'About the use of your personal data', list: [DATA_AUTHORITY] };
  return null;
}

export function OfficesCard({ role, category, country, wide = false }: { role: UserRole | undefined; category?: string | null; country?: string; wide?: boolean }) {
  const o = officesFor(role, category, country);
  if (!o) return null;
  return (
    <Card>
      <SectionHeader title={o.title} subtitle={o.subtitle} />
      <div className={`divide-y divide-[#F1F5F9] border-t border-[#F1F5F9] ${wide && o.list.length > 2 ? 'lg:grid lg:grid-cols-2 lg:divide-y-0 lg:py-2' : ''}`}>
        {o.list.map((x) => (
          <div key={x.name} className="flex gap-3 px-5 py-3.5 sm:px-6">
            <Building2 size={16} className="mt-0.5 shrink-0 text-[#047857]" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0F172A]">{x.name}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">{x.role}</p>
              {x.web && <a href={x.web} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#047857] hover:underline">{x.web.replace(/^https?:\/\/(www\.)?/, '')} <ExternalLink size={11} /></a>}
            </div>
          </div>
        ))}
      </div>
      <p className="border-t border-[#F1F5F9] px-5 py-3 text-[11px] text-[#94A3B8] sm:px-6">We do not list phone numbers we have not confirmed. Our team can give you the right contact in the chat.</p>
    </Card>
  );
}

type Legal = { team_name: string; email: string; phone: string; address: string; hours: string; dpo_name: string; dpo_email: string };
const EMPTY: Legal = { team_name: '', email: '', phone: '', address: '', hours: '', dpo_name: '', dpo_email: '' };

function useLegal() {
  const [l, setL] = useState<Legal | null>(null);
  useEffect(() => { supabase.rpc('legal_contacts').then(({ data }) => setL({ ...EMPTY, ...((data as Partial<Legal>) ?? {}) })); }, []);
  return [l, setL] as const;
}

/** The MboaExpress legal team, for every account type. */
export function LegalTeamCard() {
  const [l] = useLegal();
  if (!l) return null;
  const set = Boolean(l.team_name || l.email || l.phone);
  const line = (icon: React.ReactNode, v: React.ReactNode) => <p className="flex items-start gap-2 text-xs text-[#334155]">{icon}<span className="min-w-0">{v}</span></p>;
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4338CA]"><Scale size={18} /></span>
        <div><p className="text-sm font-semibold">MboaExpress legal team</p><p className="text-xs text-[#64748B]">Contracts, disputes, formal notices and personal data requests</p></div>
      </div>
      {set ? (
        <div className="space-y-1.5">
          {l.team_name && line(<Building2 size={13} className="mt-0.5 shrink-0 text-[#94A3B8]" />, <b>{l.team_name}</b>)}
          {l.email && line(<Mail size={13} className="mt-0.5 shrink-0 text-[#94A3B8]" />, <a href={`mailto:${l.email}`} className="font-semibold text-[#047857] hover:underline">{l.email}</a>)}
          {l.phone && line(<Phone size={13} className="mt-0.5 shrink-0 text-[#94A3B8]" />, <a href={`tel:${l.phone.replace(/\s/g, '')}`} className="font-semibold text-[#047857] hover:underline">{l.phone}</a>)}
          {l.address && line(<MapPin size={13} className="mt-0.5 shrink-0 text-[#94A3B8]" />, l.address)}
          {l.hours && line(<Clock size={13} className="mt-0.5 shrink-0 text-[#94A3B8]" />, l.hours)}
        </div>
      ) : (
        <div className="space-y-2.5">
          {line(<Mail size={13} className="mt-0.5 shrink-0 text-[#94A3B8]" />, <a translate="no" href={`mailto:${CONTACT_EMAIL}`} className="break-all font-semibold text-[#047857] hover:underline">{CONTACT_EMAIL}</a>)}
          <p className="rounded-xl bg-[#F8FAFC] px-3 py-2.5 text-xs text-[#475569]">Our legal team is being set up. Until then, write to this address or in the chat on this page. Never send a password or a PIN.</p>
        </div>
      )}
      {(l.dpo_name || l.dpo_email) && (
        <div className="mt-3 border-t border-[#F1F5F9] pt-3">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#64748B]">Data protection officer</p>
          <p className="mt-1 text-xs text-[#334155]">{l.dpo_name}{l.dpo_email && <> · <a href={`mailto:${l.dpo_email}`} className="font-semibold text-[#047857] hover:underline">{l.dpo_email}</a></>}</p>
          <p className="mt-1 text-[11px] text-[#94A3B8]">Access, correction, deletion of your data. You can also use Settings › Privacy.</p>
        </div>
      )}
    </Card>
  );
}

/** Admins fill in the legal team's contacts (Settings). */
export function LegalSettingsCard() {
  const [l, setL] = useLegal();
  const [msg, setMsg] = useState('');
  if (!l) return null;
  const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none focus:border-[#047857] focus:bg-white';
  const lab = 'mb-1 block text-[11px] font-semibold uppercase tracking-wide text-[#64748B]';
  const f = (k: keyof Legal, label: string, ph = '') => <label key={k} className="block"><span className={lab}>{label}</span><input value={l[k]} placeholder={ph} onChange={(e) => setL({ ...l, [k]: e.target.value })} className={field} /></label>;
  const save = async () => {
    setMsg('');
    const { data, error } = await supabase.rpc('admin_legal_settings', { p: l });
    if (error) setMsg(error.message.replace(/^[A-Z_]+: ?/, '')); else { setL({ ...EMPTY, ...(data as Legal) }); setMsg('Saved. Every account sees it in Help & support.'); }
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Legal team" subtitle="Shown to every account in Help & support. Leave empty until the team is in place." />
      <div className="grid gap-3 sm:grid-cols-2">
        {f('team_name', 'Team or law firm', 'Cabinet …')}
        {f('email', 'Email', 'juridique@…')}
        {f('phone', 'Phone', '+237 6…')}
        {f('hours', 'Opening hours', 'Mon–Fri 8:00–17:00')}
        <div className="sm:col-span-2">{f('address', 'Address', 'Street, district, Douala')}</div>
        {f('dpo_name', 'Data protection officer')}
        {f('dpo_email', 'Their email', 'dpo@…')}
      </div>
      <button onClick={save} className="mt-4 flex items-center gap-2 rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#065F46]"><Save size={15} /> Save</button>
      {msg && <p className="mt-2 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}
