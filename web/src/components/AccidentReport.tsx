// Road accident: emergency numbers first, then a report pre-filled with the
// driver's insurance and vehicle, and a link to send to the insurer and the
// police (SMS, email, WhatsApp or shown on screen). The shared page needs no
// account and expires after 30 days.
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CarFront, Check, CheckCircle2, Copy, FileText, Loader2, Mail, MapPin, MessageCircle, Phone, Printer, Send, ShieldAlert, ShieldCheck, Siren, UserRound, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useCountry } from '@/lib/country-config';
import { contactsFor } from '@/lib/emergency-contacts';
import { PageHeader, Card } from '@/components/ui';
import { copyText } from '@/lib/clipboard';

interface Ctx {
  driver: { name: string | null; phone: string | null; licence: string | null };
  vehicle: { plate: string | null; make: string | null; model: string | null; color: string | null; type: string | null };
  insurance: { provider: string | null; policy: string | null; expiry: string | null; claims_phone: string | null; claims_email: string | null; verified: boolean };
  has_insurance: boolean;
  active_ride: { id: string; pickup: string; destination: string } | null;
}
interface Created { id: string; token: string; expires_at: string }
interface Past { id: string; occurred_at: string; location_text: string | null; injuries: string; share_token: string; share_expires_at: string; shares: { to: string; channel: string; at: string }[] }

const link = (token: string) => `${window.location.origin}/?accident=${encodeURIComponent(token)}`;
const INJ = { none: 'No one hurt', minor: 'Minor injuries', serious: 'Serious injuries', unknown: 'Not sure' } as const;

export function DriverAccident({ onNavigate }: { onNavigate: (view: string) => void }) {
  const { country } = useCountry();
  const emergency = contactsFor(country.code, country.emergency, country.name);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [past, setPast] = useState<Past[]>([]);
  const [error, setError] = useState('');
  const [f, setF] = useState({ location_text: '', lat: null as number | null, lng: null as number | null, injuries: 'none' as keyof typeof INJ, passenger_on_board: false, police_called: false, police_reference: '', other: { name: '', phone: '', plate: '', insurer: '', policy: '' }, description: '' });
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [checks, setChecks] = useState<boolean[]>([false, false, false, false]);

  const load = useCallback(async () => {
    const [{ data, error: e }, { data: p }] = await Promise.all([
      supabase.rpc('driver_accident_context'),
      supabase.from('accident_reports').select('id, occurred_at, location_text, injuries, share_token, share_expires_at, shares').order('created_at', { ascending: false }).limit(5),
    ]);
    if (e) { setError(e.message.includes('NOT_ALLOWED') ? 'Accident reports are for drivers.' : 'Could not load your details. Run “MboaExpress: Update”.'); return; }
    const c = data as Ctx;
    setCtx(c);
    setPast((p as Past[]) ?? []);
    if (c.active_ride) setF((x) => ({ ...x, passenger_on_board: true }));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    navigator.geolocation?.getCurrentPosition((pos) => setF((x) => ({ ...x, lat: pos.coords.latitude, lng: pos.coords.longitude })), () => undefined, { enableHighAccuracy: true, timeout: 10000 });
  }, []);

  const create = async () => {
    setBusy(true); setError('');
    const { data, error: e } = await supabase.rpc('create_accident_report', { p: { ...f, ride_id: ctx?.active_ride?.id ?? null, other_party: f.other } });
    setBusy(false);
    if (e || !data) { setError('Could not create the report. Try again, or call your insurer directly.'); return; }
    setCreated(data as Created);
    load();
  };

  const steps = ['Hazard lights on, warning triangle out, vest on', 'Checked whether anyone is hurt (call 118 if so)', 'Photos of the positions, damage and plates', 'Names, phones, plates and insurers exchanged'];

  return (
    <>
      <PageHeader tone="rose" title="Road accident" subtitle="Stay calm. Protect people first, then use this page to record the accident and send it to your insurer and the police." />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {emergency.contacts.filter((c) => ['police', 'gendarmerie', 'fire', 'medical'].includes(c.kind)).slice(0, 3).map((c) => (
          <a key={c.id} href={`tel:${c.dial}`} className="flex items-center gap-3 rounded-2xl bg-gradient-to-br from-[#B91C1C] to-[#DC2626] p-4 text-white shadow-[0_12px_30px_-16px_rgba(185,28,28,0.8)] transition hover:brightness-105">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/20"><Phone size={20} /></span>
            <span><span className="block text-xs text-[#FECACA]">{c.label}</span><span className="block font-display text-2xl font-bold">{c.number}</span></span>
          </a>
        ))}
      </div>

      {error && <p role="alert" className="mb-4 rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}

      {created ? (
        <SharePanel created={created} ctx={ctx} onDone={() => { setCreated(null); onNavigate('psafety'); }} />
      ) : ctx && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="space-y-5">
            <Card className="space-y-4 p-5">
              <p className="text-sm font-semibold">The accident</p>
              <label className="block"><span className="mb-1 block text-xs font-semibold text-[#334155]">Where</span>
                <input value={f.location_text} onChange={(e) => setF({ ...f, location_text: e.target.value.slice(0, 300) })} placeholder="Junction, road, landmark" className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
                <span className="mt-1 flex items-center gap-1 text-[11px] text-[#64748B]"><MapPin size={12} /> {f.lat != null ? `GPS position saved (${f.lat.toFixed(4)}, ${f.lng?.toFixed(4)})` : 'Allow location access to add your GPS position'}</span>
              </label>
              <div><span className="mb-1 block text-xs font-semibold text-[#334155]">Injuries</span>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{(Object.keys(INJ) as (keyof typeof INJ)[]).map((k) => <button key={k} onClick={() => setF({ ...f, injuries: k })} className={`rounded-xl border-2 px-2 py-2.5 text-xs font-semibold ${f.injuries === k ? (k === 'serious' ? 'border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C]' : 'border-[#047857] bg-[#ECFDF5]') : 'border-[#E2E8F0]'}`}>{INJ[k]}</button>)}</div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] p-3 text-sm"><input type="checkbox" checked={f.passenger_on_board} onChange={(e) => setF({ ...f, passenger_on_board: e.target.checked })} className="accent-[#047857]" /> Passenger on board{ctx.active_ride ? ' (current trip)' : ''}</label>
                <label className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] p-3 text-sm"><input type="checkbox" checked={f.police_called} onChange={(e) => setF({ ...f, police_called: e.target.checked })} className="accent-[#047857]" /> Police / gendarmerie called</label>
              </div>
              {f.police_called && <input value={f.police_reference} onChange={(e) => setF({ ...f, police_reference: e.target.value.slice(0, 100) })} placeholder="Police report number or station (if you have it)" className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />}
              <div>
                <p className="mb-1 text-xs font-semibold text-[#334155]">Other vehicle or person <span className="font-normal text-[#94A3B8]">(if any)</span></p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([['name', 'Name'], ['phone', 'Phone'], ['plate', 'Number plate'], ['insurer', 'Their insurer'], ['policy', 'Their policy number']] as const).map(([k, l]) => (
                    <input key={k} value={f.other[k]} onChange={(e) => setF({ ...f, other: { ...f.other, [k]: e.target.value.slice(0, 100) } })} placeholder={l} className="rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
                  ))}
                </div>
              </div>
              <label className="block"><span className="mb-1 block text-xs font-semibold text-[#334155]">What happened</span>
                <textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value.slice(0, 2000) })} rows={4} placeholder="Direction you were going, what the other vehicle did, damage you can see." className="w-full rounded-xl border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#047857]" />
              </label>
              <button onClick={create} disabled={busy || f.description.trim().length < 10} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#B91C1C] py-3.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />} Create the accident report</button>
            </Card>
          </div>

          <div className="order-first space-y-5 xl:order-none">
            <Card className="p-5">
              <p className="mb-3 text-sm font-semibold">First, make it safe</p>
              <ul className="space-y-2">
                {steps.map((s, i) => (
                  <li key={s}><label className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition ${checks[i] ? 'border-[#A7F3D0] bg-[#F0FDF4]' : 'border-[#E2E8F0]'}`}>
                    <input type="checkbox" checked={checks[i]} onChange={() => setChecks((c) => c.map((x, j) => (j === i ? !x : x)))} className="h-4 w-4 accent-[#047857]" />{s}
                  </label></li>
                ))}
              </ul>
            </Card>
            <Card className="overflow-hidden">
              <div className="bg-gradient-to-r from-[#EFF6FF] to-[#F0FDFA] px-5 py-4"><p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={16} className="text-[#047857]" /> Added to your report automatically</p></div>
              <div className="space-y-3 p-5 text-sm">
                <Row icon={<UserRound size={15} />} label="Driver" value={`${ctx.driver.name ?? '—'}${ctx.driver.licence ? ` · licence ${ctx.driver.licence}` : ''}`} />
                <Row icon={<CarFront size={15} />} label="Vehicle" value={[ctx.vehicle.plate, ctx.vehicle.make, ctx.vehicle.model, ctx.vehicle.color].filter(Boolean).join(' · ') || '—'} />
                <Row icon={<ShieldCheck size={15} />} label="Insurance" value={ctx.has_insurance ? `${ctx.insurance.provider ?? 'Insurer not named'}${ctx.insurance.policy ? ` · policy ${ctx.insurance.policy}` : ''}${ctx.insurance.expiry ? ` · until ${new Date(ctx.insurance.expiry).toLocaleDateString()}` : ''}` : 'Not on file'} />
                {ctx.has_insurance && <Row icon={<Send size={15} />} label="Insurer claims contact" value={ctx.insurance.claims_phone || ctx.insurance.claims_email ? [ctx.insurance.claims_phone, ctx.insurance.claims_email].filter(Boolean).join(' · ') : 'Not recorded yet: you will send the link yourself'} />}
                {ctx.insurance.expiry && new Date(ctx.insurance.expiry) < new Date() && <p className="flex items-start gap-2 rounded-xl bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> Your insurance on file has expired. Tell your insurer anyway, and update it in My vehicle.</p>}
                {!ctx.has_insurance && <button onClick={() => onNavigate('application')} className="w-full rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Add my insurance in My vehicle</button>}
              </div>
            </Card>
            {past.length > 0 && (
              <Card className="p-5">
                <p className="mb-2 text-sm font-semibold">Your accident reports</p>
                <ul className="divide-y divide-[#F1F5F9]">
                  {past.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                      <span className="min-w-0"><span className="block font-semibold text-[#0F172A]">{new Date(p.occurred_at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{p.location_text ? ` · ${p.location_text}` : ''}</span><span className="text-[#64748B]">{INJ[p.injuries as keyof typeof INJ]} · sent {p.shares.length}×</span></span>
                      {new Date(p.share_expires_at) > new Date() ? <a href={link(p.share_token)} target="_blank" rel="noreferrer" className="shrink-0 font-semibold text-[#047857] hover:underline">Open</a> : <span className="shrink-0 text-[#94A3B8]">Link expired</span>}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="flex items-start gap-3"><span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#334155]">{icon}</span><div className="min-w-0"><p className="text-[11px] text-[#64748B]">{label}</p><p className="text-sm font-semibold text-[#0F172A]">{value}</p></div></div>;
}

function SharePanel({ created, ctx, onDone }: { created: Created; ctx: Ctx | null; onDone: () => void }) {
  const url = link(created.token);
  const [sending, setSending] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [copied, setCopied] = useState(false);
  const claims = ctx?.insurance.claims_phone || ctx?.insurance.claims_email;

  const send = async (target: 'insurer' | 'phone' | 'email') => {
    setSending(target);
    const { data, error } = await supabase.functions.invoke('accident-share', { body: { report_id: created.id, target, phone, email } });
    setSending(null);
    let text = '';
    if (error) { try { const c = (error as { context?: Response }).context; text = c ? (await c.json()).error : ''; } catch { /* keep */ } }
    const ok = Boolean((data as { ok?: boolean } | null)?.ok);
    setResults((r) => ({ ...r, [target]: { ok, text: ok ? 'Sent.' : text || 'Not sent: start the functions and set up SMS/email, or share the link another way.' } }));
  };
  const record = (to: string, channel: string) => supabase.rpc('record_accident_share', { p_id: created.id, p_to: to, p_channel: channel });
  const message = `Déclaration d'accident MboaExpress / Accident report: ${url}`;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="p-6">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DCFCE7] text-[#15803D]"><CheckCircle2 size={24} /></span>
        <p className="mt-3 font-display text-xl font-semibold">Report created</p>
        <p className="mt-1 text-sm text-[#475569]">The safety team has it. Now send it to your insurer and, if they came, the police. The link works without an account for 30 days.</p>
        <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#F8FAFC] p-2 pl-3">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#334155]">{url}</span>
          <button onClick={() => { void copyText(url); setCopied(true); record('copied', 'link'); window.setTimeout(() => setCopied(false), 2000); }} className="flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold ring-1 ring-[#E2E8F0]">{copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy'}</button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" onClick={() => record('whatsapp', 'whatsapp')} className="flex items-center justify-center gap-2 rounded-xl bg-[#25D366] py-2.5 text-sm font-semibold text-white"><MessageCircle size={15} /> WhatsApp</a>
          <a href={url} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] py-2.5 text-sm font-semibold text-[#334155]"><FileText size={15} /> Show to the officer</a>
        </div>
        <button onClick={onDone} className="mt-5 w-full rounded-xl border border-[#E2E8F0] py-2.5 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]">Done</button>
      </Card>
      <Card className="space-y-4 p-6">
        <div className="rounded-2xl border border-[#E2E8F0] p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={16} className="text-[#047857]" /> Your insurer{ctx?.insurance.provider ? `: ${ctx.insurance.provider}` : ''}</p>
          <p className="mt-1 text-xs text-[#64748B]">{claims ? `Sends the report to ${[ctx?.insurance.claims_phone, ctx?.insurance.claims_email].filter(Boolean).join(' and ')}.` : 'We do not have your insurer’s claims contact yet: use the fields below or WhatsApp.'}</p>
          <button onClick={() => send('insurer')} disabled={!claims || sending !== null} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white disabled:opacity-40">{sending === 'insurer' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Send to my insurer</button>
          {results.insurer && <Result {...results.insurer} />}
        </div>
        <div className="rounded-2xl border border-[#E2E8F0] p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert size={16} className="text-[#1D4ED8]" /> Police station, other driver, anyone</p>
          <div className="mt-3 flex gap-2"><input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s]/g, ''))} placeholder="Phone number" inputMode="tel" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#047857]" /><button onClick={() => send('phone')} disabled={phone.replace(/\D/g, '').length < 8 || sending !== null} className="flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 text-xs font-semibold text-white disabled:opacity-40">{sending === 'phone' ? <Loader2 size={13} className="animate-spin" /> : <Phone size={13} />} SMS</button></div>
          {results.phone && <Result {...results.phone} />}
          <div className="mt-2 flex gap-2"><input value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="Email address" type="email" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#047857]" /><button onClick={() => send('email')} disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || sending !== null} className="flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 text-xs font-semibold text-white disabled:opacity-40">{sending === 'email' ? <Loader2 size={13} className="animate-spin" /> : <Mail size={13} />} Email</button></div>
          {results.email && <Result {...results.email} />}
        </div>
        <p className="text-[11px] leading-relaxed text-[#64748B]">Tell your insurer within the time your policy sets (often a few working days), even if the other driver is at fault. Keep the police report number.</p>
      </Card>
    </div>
  );
}

function Result({ ok, text }: { ok: boolean; text: string }) {
  return <p className={`mt-2 flex items-start gap-1.5 text-xs font-semibold ${ok ? 'text-[#047857]' : 'text-[#B45309]'}`}>{ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0" /> : <AlertTriangle size={13} className="mt-0.5 shrink-0" />}{text}</p>;
}

// --- The shared page (opened from the link, no sign-in) ----------------------
interface PublicReport {
  reference: string; occurred_at: string; lat: number | null; lng: number | null; location_text: string | null; injuries: keyof typeof INJ;
  passenger_on_board: boolean; police_called: boolean; police_reference: string | null; other_party: Record<string, string>; description: string | null;
  driver: Ctx['driver']; vehicle: Ctx['vehicle']; insurance: Omit<Ctx['insurance'], 'verified'>; expires_at: string;
}

export function AccidentPublic({ token }: { token: string }) {
  const [r, setR] = useState<PublicReport | null | undefined>(undefined);
  useEffect(() => { supabase.rpc('accident_report_public', { p_token: token }).then(({ data }) => setR((data as PublicReport | null) ?? null)); }, [token]);
  if (r === undefined) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="animate-spin text-[#94A3B8]" /></div>;
  if (r === null) return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-6 text-center">
      <div><XCircle size={36} className="mx-auto text-[#94A3B8]" /><p className="mt-3 font-display text-xl font-semibold">This report is not available</p><p className="mt-1 text-sm text-[#64748B]">The link is wrong, or it has expired (links last 30 days).</p></div>
    </div>
  );
  const kv = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 border-b border-[#F1F5F9] py-2 text-sm"><span className="text-[#64748B]">{k}</span><span className="text-right font-semibold text-[#0F172A]">{v || '—'}</span></div>;
  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8 print:bg-white">
      <div className="mx-auto max-w-2xl rounded-3xl bg-white p-6 shadow-sm ring-1 ring-[#E2E8F0] sm:p-8 print:shadow-none print:ring-0">
        <div className="flex items-start justify-between gap-4 border-b-4 border-[#B91C1C] pb-4">
          <div><p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#B91C1C]"><Siren size={14} /> Déclaration d'accident · Accident report</p><h1 className="mt-1 font-display text-2xl font-bold">Ref. {r.reference}</h1><p className="text-sm text-[#64748B]">{new Date(r.occurred_at).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' })}</p></div>
          <button onClick={() => window.print()} className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold print:hidden"><Printer size={14} /> Print</button>
        </div>
        <h2 className="mt-5 text-xs font-bold uppercase tracking-wider text-[#047857]">Lieu · Place</h2>
        {kv('Adresse / Address', r.location_text)}
        {r.lat != null && r.lng != null && kv('GPS', <a className="text-[#047857] underline" href={`https://maps.google.com/?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">{r.lat.toFixed(5)}, {r.lng.toFixed(5)}</a>)}
        {kv('Blessés / Injuries', INJ[r.injuries] ?? r.injuries)}
        {kv('Passager à bord / Passenger on board', r.passenger_on_board ? 'Oui / Yes' : 'Non / No')}
        {kv('Police', r.police_called ? `Appelée / Called${r.police_reference ? ` · ${r.police_reference}` : ''}` : 'Non / No')}
        <h2 className="mt-5 text-xs font-bold uppercase tracking-wider text-[#047857]">Conducteur MboaExpress · Driver</h2>
        {kv('Nom / Name', r.driver.name)}{kv('Téléphone / Phone', r.driver.phone ? <a href={`tel:${r.driver.phone}`} className="text-[#047857] underline">{r.driver.phone}</a> : null)}{kv('Permis / Licence', r.driver.licence)}
        {kv('Véhicule / Vehicle', [r.vehicle.plate, r.vehicle.make, r.vehicle.model, r.vehicle.color].filter(Boolean).join(' · '))}
        {kv('Assureur / Insurer', r.insurance.provider)}{kv('Police n° / Policy no.', r.insurance.policy)}{kv("Validité / Valid until", r.insurance.expiry ? new Date(r.insurance.expiry).toLocaleDateString('fr-FR') : null)}
        <h2 className="mt-5 text-xs font-bold uppercase tracking-wider text-[#047857]">Autre partie · Other party</h2>
        {Object.keys(r.other_party).length === 0 ? <p className="py-2 text-sm text-[#64748B]">Aucune / None recorded</p> : <>{kv('Nom / Name', r.other_party.name)}{kv('Téléphone / Phone', r.other_party.phone)}{kv('Plaque / Plate', r.other_party.plate)}{kv('Assureur / Insurer', r.other_party.insurer)}{kv('Police n° / Policy', r.other_party.policy)}</>}
        <h2 className="mt-5 text-xs font-bold uppercase tracking-wider text-[#047857]">Circonstances · What happened</h2>
        <p className="whitespace-pre-line py-2 text-sm text-[#334155]">{r.description || '—'}</p>
        <p className="mt-6 text-[11px] text-[#94A3B8]">Déclaration faite par le conducteur via MboaExpress ; elle ne remplace pas le constat amiable ni le procès-verbal de police. · Statement made by the driver through MboaExpress; it does not replace the joint accident report or the police report. Lien valable jusqu'au / Link valid until {new Date(r.expires_at).toLocaleDateString('fr-FR')}.</p>
      </div>
    </div>
  );
}
