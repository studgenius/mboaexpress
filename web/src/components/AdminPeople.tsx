// Admin: drivers (status, Deluxe, security watch) and passengers (contact card).
import { VehicleModels } from '@/components/VehicleSpace';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, CarFront, CheckCircle2, Crown, Mail, MessageCircle, Phone, PlayCircle, Search, ShieldAlert, Star, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatRelative } from '@/lib/utils';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { plain, useCase } from '@/components/CaseFile';
import { Drawer, DetailRow } from '@/components/Drawer';
import type { Profile } from '@/lib/types';

const STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: 'Active', cls: 'bg-[#D1FAE5] text-[#065F46]' },
  approved: { label: 'Approved', cls: 'bg-[#D1FAE5] text-[#065F46]' },
  suspended: { label: 'Suspended', cls: 'bg-[#FEE2E2] text-[#991B1B]' },
  restricted: { label: 'Restricted', cls: 'bg-[#FEF3C7] text-[#92400E]' },
  under_review: { label: 'In verification', cls: 'bg-[#FEF3C7] text-[#92400E]' },
};
const statusOf = (s?: string | null) => STATUS[s ?? ''] ?? { label: (s ?? 'pending').replace(/_/g, ' '), cls: 'bg-[#F1F5F9] text-[#475569]' };

interface Risk { id: string; name: string; status: string; risk: number; level: 'low' | 'medium' | 'high' | 'critical'; signals: Record<string, number | string>; action: string }
const SIGNAL_LABELS: Record<string, string> = {
  incidents: 'serious incidents', complaints: 'complaints', pin_lockouts: 'PIN lockouts', driver_cancels: 'cancellations',
  cash_unconfirmed: 'cash fares unconfirmed', low_rating: 'recent rating', certificate_expired: 'certificate expired',
};
const LEVEL: Record<string, string> = { critical: 'bg-[#DC2626] text-white', high: 'bg-[#F97316] text-white', medium: 'bg-[#FACC15] text-[#0F172A]', low: 'bg-[#E2E8F0] text-[#334155]' };

export function AdminDrivers() {
  const [drivers, setDrivers] = useState<Profile[]>([]);
  const [risks, setRisks] = useState<Risk[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'online' | 'held' | 'deluxe'>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Profile | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: r }] = await Promise.all([
      supabase.from('profiles').select('*').eq('role', 'driver').order('created_at', { ascending: false }),
      supabase.rpc('driver_risk_signals'),
    ]);
    setDrivers((data as Profile[]) ?? []);
    setRisks(((r as Risk[]) ?? []).filter((x) => x.level !== 'low'));
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  const held = (d: Profile) => ['suspended', 'restricted'].includes(d.provider_status ?? '');
  const list = drivers
    .filter((d) => filter === 'all' || (filter === 'online' ? d.is_online : filter === 'held' ? held(d) : d.deluxe_approved))
    .filter((d) => !query || `${d.full_name} ${d.vehicle_plate ?? ''} ${d.phone ?? ''}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <>
      <PageHeader title="Drivers" subtitle="Status, security watch, luggage room and Deluxe approval." />
      <VehicleModels />
      {risks.length > 0 && (
        <Card className="mb-5 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-3.5">
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert size={16} className="text-[#DC2626]" /> Security watch</p>
            <span className="text-[12px] text-[#5B6B82]">Signals over 30 days. Automatic holds are applied for repeated critical reports or PIN lockouts.</span>
          </div>
          <div className="divide-y divide-[#F1F5F9]">
            {risks.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-semibold">{r.name}<span className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${LEVEL[r.level]}`}>{r.level}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusOf(r.status).cls}`}>{statusOf(r.status).label}</span></p>
                  <p className="mt-1 flex flex-wrap gap-1.5 text-[12px]">{Object.entries(r.signals).map(([k, v]) => <span key={k} className="rounded-full bg-[#F8FAFC] px-2 py-0.5 text-[#475569] ring-1 ring-[#E2E8F0]">{k === 'low_rating' ? `${SIGNAL_LABELS[k]} ${v}` : k === 'certificate_expired' ? `${SIGNAL_LABELS[k]} ${new Date(String(v)).toLocaleDateString()}` : `${v} ${SIGNAL_LABELS[k] ?? k}`}</span>)}</p>
                  <p className="mt-1 text-[12px] font-semibold text-[#047857]">→ {r.action}</p>
                </div>
                <button onClick={() => setOpen(drivers.find((d) => d.id === r.id) ?? null)} className="shrink-0 rounded-xl bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white">Review</button>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {([['all', `All · ${drivers.length}`], ['online', `Online · ${drivers.filter((d) => d.is_online).length}`], ['held', `Suspended / restricted · ${drivers.filter(held).length}`], ['deluxe', `Deluxe · ${drivers.filter((d) => d.deluxe_approved).length}`]] as const).map(([f, t]) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === f ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}>{t}</button>
          ))}
        </div>
        <label className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, plate or phone" className="w-full rounded-xl border border-[#E2E8F0] bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-[#047857] sm:w-60" /></label>
      </div>

      <Card>
        {list.length === 0 ? <EmptyState icon={<CarFront size={24} />} title="No drivers found" subtitle="Try another filter." /> : (
          <div className="divide-y divide-[#F1F5F9]">
            {list.map((d) => (
              <button key={d.id} onClick={() => setOpen(d)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-[#F8FAFC] sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FACC15] text-sm font-bold text-[#0F172A]">{d.full_name?.charAt(0).toUpperCase() ?? '?'}{d.is_online && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-[#10B981]" />}</div>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-semibold">{d.full_name}{d.deluxe_approved && <Crown size={12} className="text-[#B45309]" />}</p>
                    <p className="truncate text-[12px] text-[#5B6B82]">{d.deluxe_vehicle ?? d.vehicle_type ?? 'No vehicle'} · {d.vehicle_plate ?? 'No plate'} · {d.total_trips ?? 0} trips</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="hidden items-center gap-1 text-xs text-[#5B6B82] sm:flex"><Star size={12} className="text-[#F59E0B]" fill="currentColor" /> {d.rating?.toFixed(1) ?? '5.0'}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusOf(d.provider_status).cls}`}>{statusOf(d.provider_status).label}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>
      <DriverDrawer driver={open} risk={risks.find((r) => r.id === open?.id) ?? null} onClose={() => setOpen(null)} onChanged={() => { load(); }} />
    </>
  );
}

function DriverDrawer({ driver, risk, onClose, onChanged }: { driver: Profile | null; risk: Risk | null; onClose: () => void; onChanged: () => void }) {
  const openCase = useCase();
  const [reason, setReason] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [log, setLog] = useState<{ id: string; action: string; to_status: string | null; notes: string | null; created_at: string }[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [deluxe, setDeluxeState] = useState(false);

  useEffect(() => {
    setReason(''); setMsg(null); setVehicle('');
    setStatus(driver?.provider_status ?? null); setDeluxeState(Boolean(driver?.deluxe_approved));
    if (!driver) return;
    supabase.from('provider_audit_logs').select('id, action, to_status, notes, created_at').eq('provider_id', driver.id).order('created_at', { ascending: false }).limit(6)
      .then(({ data }) => setLog((data as typeof log) ?? []));
  }, [driver]);

  if (!driver) return null;
  const setDriverStatus = async (next: 'active' | 'suspended' | 'restricted') => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_set_driver_status', { p_driver: driver.id, p_status: next, p_reason: reason });
    setBusy(false);
    if (error) { setMsg({ tone: 'error', text: error.message.includes('REASON') ? 'Write the reason (at least 5 characters). It is kept in the audit log.' : 'Could not change the status.' }); return; }
    setStatus(next); setReason('');
    setMsg({ tone: 'ok', text: next === 'active' ? `${driver.full_name} can drive again.` : `${driver.full_name} is ${next} and offline. They cannot take trips.` });
    onChanged();
  };
  const toggleDeluxe = async (approve: boolean) => {
    setBusy(true);
    const { error } = await supabase.rpc('set_deluxe_driver', { p_driver: driver.id, p_approved: approve, p_vehicle: approve ? vehicle.trim() || null : null });
    setBusy(false);
    if (!error) { setDeluxeState(approve); onChanged(); }
    setMsg(error ? { tone: 'error', text: 'Could not update Deluxe.' } : { tone: 'ok', text: approve ? 'Approved for Deluxe.' : 'Removed from Deluxe.' });
  };
  const st = statusOf(status);
  const isHeld = status === 'suspended' || status === 'restricted';

  return (
    <Drawer open onClose={onClose} title={driver.full_name ?? 'Driver'} subtitle={`${driver.vehicle_type ?? 'No vehicle'} · ${driver.vehicle_plate ?? 'no plate'}`}>
      <div className="space-y-5">
        <div className="flex items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${st.cls}`}>{st.label}</span>{driver.is_online && !isHeld && <span className="rounded-full bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#047857]">Online</span>}</div>
        <button onClick={() => { onClose(); openCase('person', driver.id); }} className={`${plain} w-full`}>Open the full file: trips, money, devices</button>
        <div className="divide-y divide-[#F1F5F9]">
          <DetailRow label="Phone" value={driver.phone ? <a href={`tel:${driver.phone}`} className="text-[#047857] underline">{driver.phone}</a> : '—'} />
          <DetailRow label="Rating" value={`${driver.rating?.toFixed(1) ?? '5.0'} ★ · ${driver.total_trips ?? 0} trips`} />
          <DetailRow label="City" value={driver.city ?? '—'} />
          <DetailRow label="Joined" value={driver.created_at ? new Date(driver.created_at).toLocaleDateString() : '—'} />
        </div>
        {risk && (
          <div className="rounded-2xl bg-[#FEF2F2] p-4 ring-1 ring-[#FECACA]">
            <p className="text-xs font-bold uppercase tracking-wider text-[#B91C1C]">Security watch · {risk.level}</p>
            <ul className="mt-1.5 space-y-0.5 text-xs text-[#7F1D1D]">{Object.entries(risk.signals).map(([k, v]) => <li key={k}>• {k === 'low_rating' ? `Recent rating ${v}` : k === 'certificate_expired' ? `Certificate expired ${new Date(String(v)).toLocaleDateString()}` : `${v} ${SIGNAL_LABELS[k] ?? k}`}</li>)}</ul>
            <p className="mt-2 text-xs font-semibold text-[#7F1D1D]">Suggested: {risk.action}</p>
          </div>
        )}
        <div className="rounded-2xl border border-[#E2E8F0] p-4">
          <p className="text-sm font-semibold">Account status</p>
          <p className="mt-0.5 text-[12px] text-[#5B6B82]">Suspended or restricted drivers go offline and cannot take trips. The reason is logged and visible to the security team.</p>
          <textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, 500))} rows={2} placeholder="Reason (required), e.g. Two passengers reported aggressive driving" className="mt-3 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm outline-none focus:border-[#047857]" />
          <div className="mt-2 grid grid-cols-3 gap-2">
            <button onClick={() => setDriverStatus('suspended')} disabled={busy || status === 'suspended'} className="flex items-center justify-center gap-1.5 rounded-xl bg-[#DC2626] py-2.5 text-xs font-semibold text-white disabled:opacity-40"><Ban size={14} /> Suspend</button>
            <button onClick={() => setDriverStatus('restricted')} disabled={busy || status === 'restricted'} className="rounded-xl border border-[#FCD34D] py-2.5 text-xs font-semibold text-[#92400E] disabled:opacity-40">Restrict</button>
            <button onClick={() => setDriverStatus('active')} disabled={busy || status === 'active'} className="flex items-center justify-center gap-1.5 rounded-xl bg-[#047857] py-2.5 text-xs font-semibold text-white disabled:opacity-40"><PlayCircle size={14} /> Reactivate</button>
          </div>
        </div>
        <div className="rounded-2xl border border-[#E2E8F0] p-4">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><Crown size={14} className="text-[#B45309]" /> Deluxe</p>
          {deluxe ? (
            <div className="mt-2 flex items-center justify-between text-xs"><span>{driver.deluxe_vehicle ?? 'Approved'}</span><button onClick={() => toggleDeluxe(false)} disabled={busy} className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 font-semibold text-[#B91C1C]">Remove</button></div>
          ) : (
            <div className="mt-2 flex gap-2"><input value={vehicle} onChange={(e) => setVehicle(e.target.value.slice(0, 80))} placeholder="Vehicle, e.g. Mercedes E-Class (black)" className="flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs outline-none" /><button onClick={() => toggleDeluxe(true)} disabled={busy || !vehicle.trim()} className="rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Approve</button></div>
          )}
        </div>
        {msg && <p role="status" className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold ${msg.tone === 'error' ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{msg.tone === 'error' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}{msg.text}</p>}
        {log.length > 0 && (
          <div>
            <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">History</p>
            <ul className="mt-2 space-y-2">{log.map((l) => <li key={l.id} className="text-xs"><span className="font-semibold capitalize">{l.action.replace(/_/g, ' ')}</span>{l.to_status && <> → {l.to_status}</>}<span className="text-[#5B6B82]"> · {formatRelative(l.created_at)}</span>{l.notes && !/^[0-9a-f-]{36}$/.test(l.notes) && <p className="text-[#5B6B82]">{l.notes}</p>}</li>)}</ul>
          </div>
        )}
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
interface Contact { id: string; name: string; phone: string | null; email: string | null; city: string | null; member_since: string; trips: number; last_trip: { at: string; route: string; status: string } | null; open_complaints: number; active_sos: number; emergency_contacts: number }

export function AdminPassengers() {
  const openCase = useCase();
  const [passengers, setPassengers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [contact, setContact] = useState<Contact | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('profiles').select('*').eq('role', 'customer').order('created_at', { ascending: false }).then(({ data }) => { setPassengers((data as Profile[]) ?? []); setLoading(false); });
  }, []);

  const [error, setError] = useState('');
  const open = async (p: Profile) => {
    setOpening(p.id); setError('');
    const { data, error: err } = await supabase.rpc('admin_passenger_contact', { p_user: p.id });
    setOpening(null);
    if (data) { setContact(data as Contact); return; }
    // Still open the card with what the profile has, and say what is missing.
    setError(err ? 'Some details could not be loaded (email, trips). Run "MboaExpress: Update" if this persists.' : '');
    setContact({ id: p.id, name: p.full_name ?? 'Passenger', phone: p.phone ?? null, email: null, city: p.city ?? null, member_since: p.created_at ?? new Date().toISOString(),
      trips: p.total_trips ?? 0, last_trip: null, open_complaints: 0, active_sos: 0, emergency_contacts: 0 });
  };

  if (loading) return <Spinner />;
  const list = passengers.filter((p) => !query || `${p.full_name} ${p.phone ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  const wa = (phone: string) => `https://wa.me/${phone.replace(/[^\d]/g, '')}`;

  return (
    <>
      <PageHeader title="Passengers" subtitle="Find a passenger and reach them. Opening a contact card is logged." />
      <label className="relative mb-4 block sm:w-72"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or phone" className="w-full rounded-xl border border-[#E2E8F0] bg-white py-2 pl-8 pr-3 text-sm outline-none focus:border-[#047857]" /></label>
      <Card>
        {list.length === 0 ? <EmptyState icon={<Users size={24} />} title="No passengers found" subtitle="Registered passengers appear here." /> : (
          <div className="divide-y divide-[#F1F5F9]">
            {list.map((p) => (
              <button key={p.id} onClick={() => open(p)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-[#F8FAFC] sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ECFDF5] text-sm font-bold text-[#047857]">{p.full_name?.charAt(0).toUpperCase() ?? '?'}</div>
                  <div className="min-w-0"><p className="truncate text-sm font-semibold">{p.full_name}</p><p className="truncate text-[12px] text-[#5B6B82]">{p.city ?? 'City not set'} · joined {p.created_at ? new Date(p.created_at).toLocaleDateString() : '—'}</p></div>
                </div>
                <span className="shrink-0 text-xs font-semibold text-[#047857]">{opening === p.id ? 'Opening…' : 'Contact'}</span>
              </button>
            ))}
          </div>
        )}
      </Card>
      <Drawer open={contact !== null} onClose={() => setContact(null)} title={contact?.name ?? ''} subtitle="Contact details. Use them only for this passenger's trips, safety or support.">
        {contact && (
          <div className="space-y-5">
            {error && <p role="alert" className="rounded-xl bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E]">{error}</p>}
            <div className="grid grid-cols-3 gap-2">
              <a href={contact.phone ? `tel:${contact.phone}` : undefined} aria-disabled={!contact.phone} className={`flex flex-col items-center gap-1.5 rounded-2xl border border-[#E2E8F0] p-3 text-xs font-semibold ${contact.phone ? 'hover:bg-[#F8FAFC]' : 'pointer-events-none opacity-40'}`}><Phone size={18} className="text-[#047857]" /> Call</a>
              <a href={contact.phone ? wa(contact.phone) : undefined} target="_blank" rel="noreferrer" aria-disabled={!contact.phone} className={`flex flex-col items-center gap-1.5 rounded-2xl border border-[#E2E8F0] p-3 text-xs font-semibold ${contact.phone ? 'hover:bg-[#F8FAFC]' : 'pointer-events-none opacity-40'}`}><MessageCircle size={18} className="text-[#15803D]" /> WhatsApp</a>
              <a href={contact.email ? `mailto:${contact.email}` : undefined} aria-disabled={!contact.email} className={`flex flex-col items-center gap-1.5 rounded-2xl border border-[#E2E8F0] p-3 text-xs font-semibold ${contact.email ? 'hover:bg-[#F8FAFC]' : 'pointer-events-none opacity-40'}`}><Mail size={18} className="text-[#0F172A]" /> Email</a>
            </div>
            <button onClick={() => { setContact(null); openCase('person', contact.id); }} className={`${plain} w-full`}>Open the full file: trips, money, devices</button>
            <div className="divide-y divide-[#F1F5F9]">
              <DetailRow label="Phone" value={contact.phone ?? '—'} />
              <DetailRow label="Email" value={contact.email ?? '—'} />
              <DetailRow label="City" value={contact.city ?? '—'} />
              <DetailRow label="Member since" value={new Date(contact.member_since).toLocaleDateString()} />
              <DetailRow label="Completed trips" value={contact.trips} />
              <DetailRow label="Last trip" value={contact.last_trip ? `${contact.last_trip.route} · ${formatRelative(contact.last_trip.at)}` : '—'} />
            </div>
            {(contact.active_sos > 0 || contact.open_complaints > 0) && (
              <div className="space-y-1.5 rounded-2xl bg-[#FFFBEB] p-4 text-xs text-[#854D0E] ring-1 ring-[#FDE68A]">
                {contact.active_sos > 0 && <p className="font-semibold text-[#B91C1C]">● Active SOS alert: call now.</p>}
                {contact.open_complaints > 0 && <p>{contact.open_complaints} complaint{contact.open_complaints > 1 ? 's' : ''} in progress.</p>}
              </div>
            )}
            <p className="text-[12px] text-[#5B6B82]">{contact.emergency_contacts ? `${contact.emergency_contacts} trusted contact(s) in their Ubuntu Circle; they are texted only when the passenger presses SOS.` : 'No Ubuntu Circle contacts.'} Personal data is protected under Law No. 2024/017; this view is logged.</p>
          </div>
        )}
      </Drawer>
    </>
  );
}
