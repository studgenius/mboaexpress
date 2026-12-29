import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, Bot, CalendarDays, CheckCircle2, Download, FileCheck2, ImagePlus, Loader2, Lock, LockKeyhole, ShieldCheck, Upload, X } from 'lucide-react';
import { MyVehicleColor } from '@/components/VehicleLook';
import { MyVehicleSpace } from '@/components/VehicleSpace';
import { supabase } from '@/lib/supabase';
import { language } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { useVerification, printDossier, printCertificate, openOriginal, PHOTO_LABELS } from '@/lib/verification';
import { overallLabel } from '@/components/VerificationTracker';
import { missingItem, useStart } from '@/components/StartGuide';
import type { DriverApplication, DriverVehiclePhoto, VehicleType } from '@/lib/types';

const allFields = [
  { id: 'inside', label: 'Vehicle interior', hint: 'Dashboard and seats' },
  { id: 'outside_front', label: 'Front exterior', hint: 'Front of the vehicle' },
  { id: 'outside_back', label: 'Rear exterior', hint: 'Rear with the number plate' },
  { id: 'outside_side', label: 'Side exterior', hint: 'Full side profile' },
  { id: 'license_document', label: 'Driver license', hint: 'Clear document photo' },
  { id: 'insurance_document', label: 'Insurance document', hint: 'Current insurance proof' },
] as const;

// Asked in "My file"; still shown here once the file is sent.
const photoFields = allFields.filter((f) => f.id !== 'license_document' && f.id !== 'insurance_document');
type PhotoId = typeof allFields[number]['id'];
type PhotoFile = { file: File; preview: string };

export const MISSING_TEXT: Record<string, string> = {
  vehicle_details: 'vehicle details',
  safety_confirmations: 'the three safety confirmations',
  identity_and_licence: 'your identity and licence details (Verification page)',
  portrait: 'your photo (My file)',
  'vehicle:year': 'the year of your vehicle (My file)',
  'vehicle:too_old': 'a more recent vehicle: this one is too old for the rules of your country',
  'vehicle:seats': 'a vehicle with the number of seats your country accepts',
  country_rules: 'the list of papers of your country, still being confirmed by our team',
  'document:identity_document': 'your ID card or passport (My file)',
  'document:driving_licence': 'your driving licence (My file)',
  'document:vehicle_registration': 'the carte grise (My file)',
  'document:insurance': 'the insurance certificate (My file)',
  'document:transport_authorization': 'the transport licence (My file)',
  'document:blue_card': 'the blue card (My file)',
  'document:technical_inspection': 'the technical inspection (My file)',
  'document:capacity_certificate': 'the capacity certificate (My file)',
};

export default function DriverRegistration({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const { vcase, steps, locked, loading: vLoading, reload } = useVerification();
  const { start } = useStart();
  const [application, setApplication] = useState<DriverApplication | null>(null);
  const [saved, setSaved] = useState<DriverVehiclePhoto[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Partial<Record<PhotoId, PhotoFile>>>({});
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [vehicleType, setVehicleType] = useState<VehicleType>('Car');
  const [vehicleModel, setVehicleModel] = useState('');
  const [licensePlate, setLicensePlate] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [licenseExpiry, setLicenseExpiry] = useState('');
  const [insuranceProvider, setInsuranceProvider] = useState('');
  const [backgroundCheck, setBackgroundCheck] = useState(false);
  const [safetyQuiz, setSafetyQuiz] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string; action?: { label: string; view: string } } | null>(null);
  const [loading, setLoading] = useState(true);
  const [changeReason, setChangeReason] = useState('');

  const loadApp = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase.from('driver_applications').select('*').eq('driver_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (data) {
      const record = data as DriverApplication;
      setApplication(record);
      setFullName(record.full_name); setPhone(record.phone); setVehicleType(record.vehicle_type);
      setVehicleModel(record.vehicle_model); setLicensePlate(record.license_plate); setLicenseNumber(record.license_number);
      setLicenseExpiry(record.license_expiry ?? ''); setInsuranceProvider(record.insurance_provider);
      setBackgroundCheck(record.background_check_consent); setSafetyQuiz(record.safety_quiz_confirmed); setTermsAccepted(record.terms_accepted);
      const { data: ph } = await supabase.from('driver_vehicle_photos').select('*').eq('application_id', record.id).order('created_at', { ascending: false });
      const seen = new Set<string>();
      const latest = ((ph as DriverVehiclePhoto[]) ?? []).filter((p) => (seen.has(p.photo_type) ? false : (seen.add(p.photo_type), true)));
      setSaved(latest);
      const urls: Record<string, string> = {};
      await Promise.all(latest.map(async (p) => {
        if (!/\.(jpe?g|png|webp|gif|heic)$/i.test(p.storage_path)) return;
        const { data: s } = await supabase.storage.from('driver-documents').createSignedUrl(p.storage_path, 600);
        if (s?.signedUrl) urls[p.photo_type] = s.signedUrl;
      }));
      setThumbs(urls);
    }
    setLoading(false);
  }, [user]);
  useEffect(() => { loadApp(); }, [loadApp]);

  const selectPhoto = (id: PhotoId, file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') { setMessage({ tone: 'error', text: 'Please choose an image or PDF document.' }); return; }
    if (file.size > 8 * 1024 * 1024) { setMessage({ tone: 'error', text: 'Each file must be smaller than 8 MB.' }); return; }
    const previous = photos[id];
    if (previous) URL.revokeObjectURL(previous.preview);
    setPhotos((current) => ({ ...current, [id]: { file, preview: URL.createObjectURL(file) } }));
    setMessage(null);
  };

  const submit = async () => {
    if (!user || !fullName || !phone || !vehicleModel || !licensePlate || !licenseNumber || !insuranceProvider || !backgroundCheck || !safetyQuiz || !termsAccepted) {
      setMessage({ tone: 'error', text: 'Complete the required details and the three safety confirmations first.' }); return;
    }
    setBusy(true); setMessage(null);
    const payload = {
      driver_id: user.id, full_name: fullName, phone, vehicle_type: vehicleType, vehicle_model: vehicleModel,
      license_plate: licensePlate, license_number: licenseNumber, license_expiry: licenseExpiry || null,
      insurance_provider: insuranceProvider, background_check_consent: backgroundCheck, safety_quiz_confirmed: safetyQuiz,
      terms_accepted: termsAccepted, status: 'pending_review', ai_photo_status: 'queued', government_verification_status: 'queued',
    };
    const result = application
      ? await supabase.from('driver_applications').update(payload).eq('id', application.id).select().maybeSingle()
      : await supabase.from('driver_applications').insert(payload).select().maybeSingle();
    if (result.error || !result.data) { setBusy(false); setMessage({ tone: 'error', text: 'We could not save your vehicle. Please try again.' }); return; }
    const app = result.data as DriverApplication;
    const uploads = await Promise.all(Object.entries(photos).map(async ([photoType, selected]) => {
      if (!selected) return null;
      const path = `${user.id}/${app.id}/${photoType}-${Date.now()}-${selected.file.name.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
      const upload = await supabase.storage.from('driver-documents').upload(path, selected.file, { upsert: false, contentType: selected.file.type });
      if (upload.error) return upload.error;
      const row = await supabase.from('driver_vehicle_photos').insert({ application_id: app.id, driver_id: user.id, photo_type: photoType, storage_path: path });
      return row.error;
    }));
    if (uploads.some(Boolean)) { setBusy(false); setMessage({ tone: 'error', text: 'Vehicle saved, but one or more files could not be uploaded. Try again.' }); loadApp(); return; }
    await supabase.from('profiles').update({ vehicle_type: vehicleType, vehicle_plate: licensePlate }).eq('id', user.id);
    setPhotos({});

    // Send for verification as soon as everything is there.
    const { data: sub, error: subErr } = await supabase.rpc('submit_verification');
    const r = sub as { ok: boolean; case_id?: string; missing?: string[] } | null;
    if (subErr || !r) { setBusy(false); setMessage({ tone: 'error', text: 'Saved, but the verification could not start. Try again.' }); loadApp(); return; }
    if (!r.ok) {
      const missing = (r.missing ?? []).map((m) => (m.startsWith('photo:') ? PHOTO_LABELS[m.slice(6)] ?? m : missingItem(m, start, MISSING_TEXT)));
      const needsIdentity = (r.missing ?? []).includes('identity_and_licence');
      const needsFile = (r.missing ?? []).some((m) => m === 'portrait' || m.startsWith('document:'));
      setBusy(false);
      setMessage({ tone: 'ok', text: `Vehicle saved. Still needed before verification: ${missing.join(', ')}.`, action: needsFile ? { label: 'Open my file', view: 'start' } : needsIdentity ? { label: 'Complete identity & licence', view: 'onboarding' } : undefined });
      loadApp(); return;
    }
    setMessage({ tone: 'ok', text: 'Submitted for verification. Checking your photos now…' });
    if (r.case_id) await supabase.functions.invoke('vehicle-inspect', { body: { case_id: r.case_id, lang: language() } }).catch(() => null);
    await Promise.all([refreshProfile(), reload(), loadApp()]);
    setBusy(false);
    setMessage({ tone: 'ok', text: 'Submitted. Follow each step on the Verification page.', action: { label: 'Open Verification', view: 'onboarding' } });
  };

  const requestChange = async () => {
    const { error } = await supabase.rpc('request_vehicle_change', { p_reason: changeReason });
    if (error) { setMessage({ tone: 'error', text: 'Describe the change in a few words.' }); return; }
    setChangeReason(''); reload();
    setMessage({ tone: 'ok', text: 'Change request sent. The compliance team will unlock your vehicle details.' });
  };

  if (loading || vLoading) return <Spinner />;

  const teamNote = vcase?.status === 'changes_requested' ? steps.find((s) => s.status === 'failed')?.note : null;

  // ----- Locked: under verification or approved -----
  if (locked && vcase) {
    const o = overallLabel(vcase);
    return (
      <>
        <PageHeader title="My vehicle" subtitle={vcase.status === 'approved' ? 'Approved. Details are locked to match your authority approval.' : 'Locked while your verification is in progress.'} />
        <div className="mx-auto max-w-5xl space-y-5">
          <div className={`flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between ${vcase.status === 'approved' ? 'bg-gradient-to-r from-[#047857] to-[#065F46] text-white' : 'border border-[#FDE68A] bg-[#FFFBEB]'}`}>
            <div className="flex items-start gap-3">
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${vcase.status === 'approved' ? 'bg-[#FACC15] text-[#0F172A]' : 'bg-white text-[#B45309]'}`}>{vcase.status === 'approved' ? <BadgeCheck size={22} /> : <Lock size={20} />}</span>
              <div>
                <p className="text-sm font-semibold">{vcase.status === 'approved' ? `Approved by ${vcase.authority_name ?? 'the transport authority'}` : o.text}</p>
                <p className={`mt-0.5 text-xs ${vcase.status === 'approved' ? 'text-[#D1FAE5]' : 'text-[#92400E]'}`}>
                  {vcase.status === 'approved'
                    ? `Certificate ${vcase.certificate_number} · ref. ${vcase.authority_reference} · valid until ${vcase.valid_until ? new Date(vcase.valid_until).toLocaleDateString() : '—'}`
                    : 'Your details were sent as submitted, so they cannot change during the review.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => printDossier(vcase, steps, saved)} className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold ${vcase.status === 'approved' ? 'bg-white/15 text-white hover:bg-white/25' : 'border border-[#FDE68A] bg-white text-[#0F172A]'}`}><Download size={14} /> Dossier (PDF)</button>
              {vcase.status === 'approved' && <button onClick={() => printCertificate(vcase)} className="flex items-center gap-1.5 rounded-xl bg-[#FACC15] px-3 py-2 text-xs font-semibold text-[#0F172A]"><Download size={14} /> Certificate</button>}
              <button onClick={() => onNavigate?.('onboarding')} className={`rounded-xl px-3 py-2 text-xs font-semibold ${vcase.status === 'approved' ? 'bg-white/15 text-white hover:bg-white/25' : 'border border-[#FDE68A] bg-white text-[#0F172A]'}`}>See all steps</button>
            </div>
          </div>

          <><MyVehicleColor /><MyVehicleSpace /></>
          <Card className="p-6">
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold"><Lock size={16} className="text-[#5B6B82]" /> Vehicle on file</h2>
            <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              {[['Vehicle', `${vehicleType} · ${vehicleModel}`], ['Number plate', licensePlate], ['Driver', fullName], ['Licence', `${licenseNumber}${licenseExpiry ? ` · exp. ${new Date(licenseExpiry).toLocaleDateString()}` : ''}`], ['Insurance', insuranceProvider], ['Phone', phone]].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-[#F8FAFC] p-3"><dt className="text-[11px] font-semibold uppercase tracking-wider text-[#5B6B82]">{k}</dt><dd className="mt-0.5 text-sm font-semibold text-[#0F172A]">{v || '—'}</dd></div>
              ))}
            </dl>
          </Card>

          <Card className="p-6">
            <div className="flex items-start justify-between gap-3">
              <div><h2 className="flex items-center gap-2 font-display text-lg font-semibold"><Bot size={18} className="text-[#047857]" /> Photo & document check</h2>
                <p className="mt-1 text-xs text-[#5B6B82]">{vcase.ai_report?.summary ?? 'Waiting for the check.'}{vcase.ai_report?.model ? ` (${vcase.ai_report.model === 'rules' ? 'rules check' : 'AI assistant'})` : ''}</p></div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {allFields.map((f) => {
                const p = saved.find((x) => x.photo_type === f.id);
                const badge = p?.review_status === 'passed' ? 'bg-[#D1FAE5] text-[#065F46]' : p?.review_status === 'needs_review' ? 'bg-[#FEF3C7] text-[#92400E]' : 'bg-[#F1F5F9] text-[#5B6B82]';
                return (
                  <div key={f.id} className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                    <div className="relative h-28 bg-[#F8FAFC]">
                      {thumbs[f.id] ? <img src={thumbs[f.id]} alt={f.label} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-[#CBD5E1]"><FileCheck2 size={28} /></div>}
                      <span className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge}`}>{p?.review_status === 'passed' ? 'Passed' : p?.review_status === 'needs_review' ? 'To check' : p ? 'Queued' : 'Missing'}</span>
                    </div>
                    <div className="p-3">
                      <p className="text-sm font-semibold">{f.label}</p>
                      <p className="mt-0.5 line-clamp-2 text-[12px] text-[#5B6B82]">{p?.ai_notes ?? 'Not uploaded'}</p>
                      {p && <button onClick={() => openOriginal(p.storage_path)} className="mt-2 flex items-center gap-1 text-[12px] font-semibold text-[#047857] hover:underline"><Download size={12} /> Download</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card className="p-6">
            <h2 className="font-display text-lg font-semibold">Need to change something?</h2>
            <p className="mt-1 text-xs text-[#5B6B82]">New vehicle, new plate, renewed insurance… Tell the compliance team. They unlock your details, you update them, and the new version goes through verification again.</p>
            {vcase.change_request ? (
              <p className="mt-4 rounded-xl bg-[#F8FAFC] p-3 text-xs text-[#334155]"><strong>Requested {vcase.change_requested_at ? new Date(vcase.change_requested_at).toLocaleDateString() : ''}:</strong> {vcase.change_request}. The team will unlock your details.</p>
            ) : (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input value={changeReason} onChange={(e) => setChangeReason(e.target.value.slice(0, 500))} placeholder="e.g. I changed vehicle: Toyota Yaris, plate LT 123 AB" className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-sm outline-none focus:border-[#047857]" />
                <button onClick={requestChange} disabled={changeReason.trim().length < 5} className="rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">Request a change</button>
              </div>
            )}
          </Card>
          {message && <Message message={message} onNavigate={onNavigate} />}
        </div>
      </>
    );
  }

  // ----- Editable -----
  return (
    <>
      <PageHeader title="My vehicle" subtitle="Your vehicle, documents and condition photos. Locked once you submit, so what the authority approves stays the same." />
      <div className="mx-auto max-w-5xl space-y-5">
        {teamNote && (
          <div className="flex items-start gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#B45309]" />
            <div><p className="text-sm font-semibold text-[#B45309]">Changes requested by the compliance team</p><p className="mt-0.5 text-xs text-[#92400E]">{teamNote}</p></div>
          </div>
        )}
        <Card className="p-6 sm:p-8">
          <div className="mb-6 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#D1FAE5] text-[#10B981]"><LockKeyhole size={21} /></div><div><h2 className="font-display text-xl font-semibold">Driver & vehicle</h2><p className="text-xs text-[#5B6B82]">As written on the papers of your vehicle.</p></div></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name *" value={fullName} onChange={setFullName} placeholder="Your name" />
            <Field label="Phone *" value={phone} onChange={setPhone} placeholder="+237..." />
            <SelectField label="Vehicle type" value={vehicleType} onChange={(value) => setVehicleType(value as VehicleType)} options={start?.country?.motos === false ? ['Car', 'Taxi'] : ['Car', 'Taxi', 'Moto']} />
            <Field label="Vehicle model *" value={vehicleModel} onChange={setVehicleModel} placeholder="Toyota Corolla" />
            <Field label="License plate *" value={licensePlate} onChange={setLicensePlate} placeholder="LT 123 AB" />
            <Field label="License number *" value={licenseNumber} onChange={setLicenseNumber} placeholder="CM-2026-..." />
            <Field label="License expiry" type="date" value={licenseExpiry} onChange={setLicenseExpiry} />
            <Field label="Insurance provider *" value={insuranceProvider} onChange={setInsuranceProvider} placeholder="Activa Assurances" />
          </div>
        </Card>

        <Card className="p-6 sm:p-8">
          <div className="mb-5 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={21} /></div><div><h2 className="font-display text-xl font-semibold">Safety conditions</h2><p className="text-xs text-[#5B6B82]">Every driver is reviewed before receiving ride requests.</p></div></div>
          <div className="space-y-3"><CheckRow checked={backgroundCheck} onChange={setBackgroundCheck}>I consent to a background check and confirm a clean record</CheckRow><CheckRow checked={safetyQuiz} onChange={setSafetyQuiz}>I passed the road safety quiz and will follow all traffic rules</CheckRow><CheckRow checked={termsAccepted} onChange={setTermsAccepted}>I accept the driver terms: valid license, insured vehicle, no reckless driving</CheckRow></div>
        </Card>

        <Card className="p-6 sm:p-8">
          <div className="mb-5 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FFFBEB] text-[#B45309]"><ImagePlus size={21} /></div><div><h2 className="font-display text-xl font-semibold">Vehicle condition photos</h2><p className="text-xs text-[#5B6B82]">Clear photos in daylight. An AI assistant checks each one (view, damage, cleanliness, readable plate and documents) and flags anything a person should look at.</p></div></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{photoFields.map((field) => <PhotoPicker key={field.id} field={field} selected={photos[field.id]} existing={saved.find((p) => p.photo_type === field.id)} thumb={thumbs[field.id]} onSelect={(file) => selectPhoto(field.id, file)} onRemove={() => setPhotos((current) => ({ ...current, [field.id]: undefined }))} />)}</div>
          <div className="mt-4 flex items-start gap-2 rounded-xl bg-[#F8FAFC] p-3 text-[12px] text-[#475569]"><FileCheck2 size={15} className="mt-0.5 shrink-0 text-[#047857]" /> After the AI check and the MboaExpress review, your dossier is sent automatically to the transport authority for approval. Approval is never granted from the app alone.</div>
        </Card>

        <button onClick={submit} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-4 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(8,174,122,.2)] transition hover:bg-[#065F46] disabled:opacity-60">{busy ? <><Loader2 size={17} className="animate-spin" /> Saving and checking…</> : <><CheckCircle2 size={17} /> Save and submit for verification</>}</button>
        <><MyVehicleColor /><MyVehicleSpace /></>
        {message && <Message message={message} onNavigate={onNavigate} />}
      </div>
    </>
  );
}

function Message({ message, onNavigate }: { message: { tone: 'ok' | 'error'; text: string; action?: { label: string; view: string } }; onNavigate?: (v: string) => void }) {
  return (
    <div className={`flex flex-col gap-2 rounded-xl px-4 py-3 text-sm font-semibold sm:flex-row sm:items-center sm:justify-between ${message.tone === 'error' ? 'bg-red-50 text-red-600' : 'bg-[#ECFDF5] text-[#047857]'}`} role="status">
      <span>{message.text}</span>
      {message.action && <button onClick={() => onNavigate?.(message.action!.view)} className="shrink-0 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white">{message.action.label}</button>}
    </div>
  );
}

function Field({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-semibold">{label}</span><span className="relative block">{type === 'date' && <CalendarDays size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" />}<input type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className={`w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 pr-3 text-sm outline-none transition focus:border-[#047857] ${type === 'date' ? 'pl-10' : 'pl-3'}`} /></span></label>;
}

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[] }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-semibold">{label}</span><select value={value} onChange={(event) => onChange(event.target.value)} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-sm outline-none focus:border-[#047857]">{options.map((option) => <option key={option}>{option}</option>)}</select></label>;
}

function CheckRow({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: React.ReactNode }) {
  return <label className="flex cursor-pointer items-start gap-3 text-sm text-[#475569]"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-5 w-5 accent-[#10B981]" /><span>{children}</span></label>;
}

function PhotoPicker({ field, selected, existing, thumb, onSelect, onRemove }: { field: typeof allFields[number]; selected?: PhotoFile; existing?: DriverVehiclePhoto; thumb?: string; onSelect: (file: File) => void; onRemove: () => void }) {
  const bg = selected?.file.type.startsWith('image/') ? selected.preview : !selected ? thumb : undefined;
  return <label className="relative flex min-h-[150px] cursor-pointer flex-col justify-end overflow-hidden rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 transition hover:border-[#10B981] hover:bg-[#ECFDF5]">{bg && <img src={bg} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />}<input type="file" accept="image/*,.pdf" onChange={(event) => { const file = event.target.files?.[0]; if (file) onSelect(file); }} className="sr-only" />{selected ? <><button type="button" onClick={(event) => { event.preventDefault(); onRemove(); }} className="absolute right-2 top-2 rounded-full bg-white/90 p-1.5 text-[#334155] shadow-sm"><X size={14} /></button><span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-[#10B981] text-white"><CheckCircle2 size={18} /></span><span className="relative mt-3 text-sm font-semibold">{field.label} added</span><span className="relative mt-1 truncate text-[12px] text-[#475569]">{selected.file.name}</span></> : existing ? <><span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-white text-[#047857] shadow-sm"><CheckCircle2 size={18} /></span><span className="relative mt-3 text-sm font-semibold">{field.label} on file</span><span className="relative mt-1 line-clamp-2 text-[12px] text-[#475569]">{existing.ai_notes} · tap to replace</span></> : <><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-[#047857] shadow-sm"><Upload size={18} /></span><span className="mt-3 text-sm font-semibold">{field.label}</span><span className="mt-1 text-[12px] text-[#5B6B82]">{field.hint}</span></>}</label>;
}
