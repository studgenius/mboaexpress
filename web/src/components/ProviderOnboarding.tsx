import { currentPlace, helpNumber } from '@/lib/place';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Banknote, Bike, Briefcase, Building2, CarFront, Check, CheckCircle2, ChevronRight, Download, FileCheck2, IdCard, LockKeyhole, MapPin, MessageSquareWarning, Package, Phone, Plane, Plus, Route, Shield, ShieldAlert, ShieldCheck, Siren, Upload, Users, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { language } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { useVerification, printDossier, printCertificate, openOriginal, PHOTO_LABELS } from '@/lib/verification';
import { VerificationTracker } from '@/components/VerificationTracker';
import { SafetyCenter } from '@/components/SharedViews';
import { MISSING_TEXT } from '@/components/DriverRegistration';
import { missingItem, paperText, useStart } from '@/components/StartGuide';
import { planFor, SERVICE_LABEL } from '@/lib/service-plan';
import { TrainingSection } from '@/components/DriverTraining';
import type { ComplianceStatus, ProviderApplication, ProviderDocument, ProviderQualityScore, ProviderVehicle, SafetyTraining, ServiceType } from '@/lib/types';

type ProviderServiceChoice = { id: ServiceType; label: string; description: string; icon: React.ReactNode; tint: string };

const providerServices: ProviderServiceChoice[] = [
  { id: 'moto', label: 'Moto', description: 'Fast motorcycle rides', icon: <Bike size={22} />, tint: 'bg-[#FFFBEB] text-[#B45309]' },
  { id: 'standard', label: 'Standard Car', description: 'Private point-to-point rides', icon: <CarFront size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]' },
  { id: 'coride', label: 'Co-Ride', description: 'Shared rides with compatible passengers', icon: <Users size={22} />, tint: 'bg-[#FACC15]/40 text-[#854D0E]' },
  { id: 'private_driver_city', label: 'Private Driver', description: 'Drive a customer vehicle or provide one', icon: <Briefcase size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]' },
  { id: 'airport', label: 'Airport / Intercity', description: 'Scheduled and long-distance trips', icon: <Plane size={22} />, tint: 'bg-[#F1F5F9] text-[#0F172A]' },
  { id: 'delivery', label: 'Delivery', description: 'Deliver packages by moto or car', icon: <Package size={22} />, tint: 'bg-[#D1FAE5] text-[#065F46]' },
];

const steps = [
  { label: 'Services', icon: <Route size={16} /> },
  { label: 'Identity', icon: <IdCard size={16} /> },
  { label: 'Credentials', icon: <FileCheck2 size={16} /> },
  { label: 'Vehicle', icon: <CarFront size={16} /> },
  { label: 'Insurance', icon: <ShieldCheck size={16} /> },
  { label: 'Safety', icon: <Shield size={16} /> },
  { label: 'Review', icon: <CheckCircle2 size={16} /> },
];

export default function ProviderOnboarding({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const { vcase, steps: vSteps, locked, reload: reloadCase } = useVerification();
  const [step, setStep] = useState(0);
  const [selectedServices, setSelectedServices] = useState<ServiceType[]>([]);
  const [application, setApplication] = useState<ProviderApplication | null>(null);
  const [vehicle, setVehicle] = useState<ProviderVehicle | null>(null);
  const [documents, setDocuments] = useState<ProviderDocument[]>([]);
  const [training, setTraining] = useState<SafetyTraining | null>(null);
  const [vehicleReady, setVehicleReady] = useState<{ app: boolean; photos: number; files: { photo_type: string; storage_path: string; review_status: string; ai_notes: string }[] }>({ app: false, photos: 0, files: [] });
  const [status, setStatus] = useState('');
  const [hubMsg, setHubMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const { start } = useStart();
  const [identity, setIdentity] = useState({ fullName: profile?.full_name ?? '', dob: '', address: '', nationality: (profile?.country_code ?? 'CM') === 'CM' ? 'Cameroonian' : '', idType: 'National ID', idNumber: '' });
  const [credentials, setCredentials] = useState({ licenceNumber: '', category: profile?.country_code === 'GD' ? 'C' : 'B', expiry: '', transportNumber: '', capacityNumber: '' });
  const [vehicleForm, setVehicleForm] = useState({ type: 'Car', make: '', model: '', year: '', color: '', registration: '', vin: '', seats: '4', energy: '' });
  const [insurance, setInsurance] = useState({ provider: '', policyNumber: '', expiry: '', authorizationNumber: '' });
  const [safetyConfirmed, setSafetyConfirmed] = useState(false);

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      const [applicationResult, vehicleResult, documentsResult, trainingResult, driverAppResult] = await Promise.all([
        supabase.from('provider_applications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('provider_vehicles').select('*').eq('provider_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('provider_documents').select('*').eq('provider_id', user.id).order('created_at', { ascending: false }),
        supabase.from('safety_trainings').select('*').eq('provider_id', user.id).eq('training_type', 'road_safety').maybeSingle(),
        supabase.from('driver_applications').select('id').eq('driver_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (applicationResult.data) {
        const record = applicationResult.data as ProviderApplication;
        setApplication(record);
        setSelectedServices(record.selected_services as ServiceType[]);
        setIdentity((v) => ({ fullName: record.legal_name ?? v.fullName, dob: record.date_of_birth ?? '', address: record.address ?? '', nationality: record.nationality ?? v.nationality, idType: record.id_type ?? v.idType, idNumber: record.id_number ?? '' }));
        setCredentials((v) => ({ licenceNumber: record.licence_number ?? '', category: record.licence_category ?? v.category, expiry: record.licence_expiry ?? '', transportNumber: record.transport_authorization ?? '', capacityNumber: record.capacity_certificate ?? '' }));
        // Resume where the driver stopped.
        const stage = record.lifecycle_stage;
        setStep(stage === 'registered' ? 0 : stage === 'application' ? 1 : stage === 'documents_submitted' ? 2
          : stage === 'verification' ? (vehicleResult.data ? 4 : 3) : stage === 'safety_check' ? 5 : 6);
      }
      if (vehicleResult.data) {
        const record = vehicleResult.data as ProviderVehicle;
        setVehicle(record);
        setVehicleForm({ type: record.vehicle_type, make: record.make, model: record.model, year: String(record.year ?? ''), color: record.color ?? '', registration: record.registration_number, vin: record.vin ?? '', seats: String(record.seat_count), energy: record.energy ?? '' });
      }
      if (documentsResult.data) setDocuments(documentsResult.data as ProviderDocument[]);
      if (trainingResult.data) setTraining(trainingResult.data as SafetyTraining);
      if (driverAppResult.data) {
        const { data: ph } = await supabase.from('driver_vehicle_photos').select('photo_type, storage_path, review_status, ai_notes, created_at').eq('application_id', (driverAppResult.data as { id: string }).id).order('created_at', { ascending: false });
        const seen = new Set<string>();
        const files = ((ph ?? []) as { photo_type: string; storage_path: string; review_status: string; ai_notes: string }[]).filter((p) => (seen.has(p.photo_type) ? false : (seen.add(p.photo_type), true)));
        setVehicleReady({ app: true, photos: files.length, files });
      }
    };
    load();
  }, [user, vcase?.id]);

  const complianceStatus = (application?.compliance_status ?? profile?.provider_status ?? 'pending') as ComplianceStatus;
  const statusLabel = complianceStatus.replace(/_/g, ' ');
  const abroad = Boolean(start?.country && start.country.code !== 'CM');
  const requiredDocuments = useMemo(() => {
    if (abroad) return start!.documents.filter((d) => !d.optional).map((d) => paperText(d).title);
    const list = ['identity_document', 'driving_licence', 'insurance', 'transport_authorization', 'blue_card', 'technical_inspection', 'capacity_certificate'];
    if (selectedServices.includes('moto')) list.push('motorcycle_registration', 'helmet_compliance');
    if (!planFor(selectedServices).vehicleOptions.includes('Moto') || selectedServices.some((s) => ['standard', 'coride', 'airport'].includes(s))) list.push('vehicle_registration');
    return [...new Set(list)];
  }, [selectedServices, abroad, start]);
  const identityDone = Boolean(application?.licence_number && application?.id_number);
  const wizardDone = identityDone && Boolean(training?.completed);

  const updateApplication = async (patch: Record<string, unknown>, nextStage?: string) => {
    if (!user) return false;
    const payload = { ...patch, ...(nextStage ? { lifecycle_stage: nextStage } : {}) };
    const result = application
      ? await supabase.from('provider_applications').update(payload).eq('id', application.id).select().maybeSingle()
      : await supabase.from('provider_applications').insert({ user_id: user.id, ...payload }).select().maybeSingle();
    if (result.error || !result.data) { setStatus(result.error?.message.includes('LOCKED') ? 'Your details are locked during verification.' : 'We could not save this step. Please try again.'); return false; }
    setApplication(result.data as ProviderApplication);
    return true;
  };

  const submitForVerification = async () => {
    setBusy(true); setHubMsg('');
    const { data, error } = await supabase.rpc('submit_verification');
    const r = data as { ok: boolean; case_id?: string; missing?: string[] } | null;
    if (error || !r) { setBusy(false); setHubMsg('Could not submit. Please try again.'); return; }
    if (!r.ok) {
      const labels = (r.missing ?? []).map((m) => m.startsWith('photo:') ? `photo: ${PHOTO_LABELS[m.slice(6)] ?? m.slice(6)}` : m === 'identity_and_licence' ? 'identity & licence (form below)' : m === 'vehicle_details' ? 'vehicle details (My vehicle)' : m === 'safety_confirmations' ? 'safety confirmations (My vehicle)' : missingItem(m, start, MISSING_TEXT));
      setBusy(false); setHubMsg(`Still needed: ${labels.join(', ')}.`); return;
    }
    setHubMsg('Submitted. Checking your photos…');
    if (r.case_id) await supabase.functions.invoke('vehicle-inspect', { body: { case_id: r.case_id, lang: language() } }).catch(() => null);
    await Promise.all([reloadCase(), refreshProfile()]);
    setBusy(false); setHubMsg('');
  };

  const rerunCheck = async () => {
    if (!vcase) return;
    setBusy(true); setHubMsg('');
    const { error } = await supabase.functions.invoke('vehicle-inspect', { body: { case_id: vcase.id, lang: language() } });
    await reloadCase();
    setBusy(false);
    setHubMsg(error ? 'The photo check could not run. The compliance team will review your photos.' : 'Photo check finished.');
  };

  const saveStep = async () => {
    if (!user) return;
    setBusy(true); setStatus('');
    if (step === 0) {
      if (selectedServices.length === 0) { setStatus('Select at least one service.'); setBusy(false); return; }
      const plan = planFor(selectedServices);
      if (plan.conflicts.length) { setStatus(plan.conflicts[0].message); setBusy(false); return; }
      // The vehicle form follows the services (e.g. Moto only -> a moto).
      if (!plan.vehicleOptions.includes(vehicleForm.type)) setVehicleForm((v) => ({ ...v, type: plan.vehicleOptions[0], seats: plan.vehicleOptions[0] === 'Moto' ? '1' : v.seats }));
      const ok = await updateApplication({ selected_services: selectedServices, lifecycle_stage: 'application', compliance_status: 'documents_required' });
      if (ok) setStep(1);
    } else if (step === 1) {
      if (!identity.fullName || !identity.dob || !identity.address || !identity.idNumber) { setStatus('Complete your identity details first.'); setBusy(false); return; }
      const ok = await updateApplication({ lifecycle_stage: 'documents_submitted', legal_name: identity.fullName, date_of_birth: identity.dob, address: identity.address, nationality: identity.nationality, id_type: identity.idType, id_number: identity.idNumber });
      if (ok) setStep(2);
    } else if (step === 2) {
      if (!credentials.licenceNumber || !credentials.expiry) { setStatus('Add a valid driving licence number and expiry date.'); setBusy(false); return; }
      const ok = await updateApplication({ lifecycle_stage: 'verification', licence_number: credentials.licenceNumber, licence_category: credentials.category, licence_expiry: credentials.expiry, transport_authorization: credentials.transportNumber || null, capacity_certificate: credentials.capacityNumber || null });
      if (ok) setStep(3);
    } else if (step === 3) {
      if (!vehicleForm.make || !vehicleForm.model || !vehicleForm.registration) { setStatus('Add the vehicle details required for your service.'); setBusy(false); return; }
      const vplan = planFor(selectedServices);
      if (!vplan.vehicleOptions.includes(vehicleForm.type)) { setStatus(`Your services need a ${vplan.vehicleOptions.join(' or ').toLowerCase()}.`); setBusy(false); return; }
      if (vehicleForm.type !== 'Moto' && (Number(vehicleForm.seats) || 0) < vplan.minSeats) { setStatus(`Your services need at least ${vplan.minSeats} passenger seats.`); setBusy(false); return; }
      const result = vehicle
        ? await supabase.from('provider_vehicles').update({ vehicle_type: vehicleForm.type, make: vehicleForm.make, model: vehicleForm.model, year: Number(vehicleForm.year) || null, color: vehicleForm.color || null, registration_number: vehicleForm.registration, vin: vehicleForm.vin || null, seat_count: Number(vehicleForm.seats) || 1, ...(vehicleForm.energy ? { energy: vehicleForm.energy } : {}) }).eq('id', vehicle.id).select().maybeSingle()
        : await supabase.from('provider_vehicles').insert({ provider_id: user.id, vehicle_type: vehicleForm.type, make: vehicleForm.make, model: vehicleForm.model, year: Number(vehicleForm.year) || null, color: vehicleForm.color || null, registration_number: vehicleForm.registration, vin: vehicleForm.vin || null, seat_count: Number(vehicleForm.seats) || 1, ...(vehicleForm.energy ? { energy: vehicleForm.energy } : {}) }).select().maybeSingle();
      if (result.error || !result.data) setStatus('We could not save the vehicle.');
      else { setVehicle(result.data as ProviderVehicle); await updateApplication({ lifecycle_stage: 'verification' }); setStep(4); }
    } else if (step === 4) {
      if (!insurance.provider || !insurance.policyNumber || !insurance.expiry) { setStatus('Add valid insurance details.'); setBusy(false); return; }
      const rows = [
        { provider_id: user.id, vehicle_id: vehicle?.id ?? null, document_type: 'insurance', document_number: insurance.policyNumber, expiry_date: insurance.expiry, verification_status: 'pending' },
        { provider_id: user.id, vehicle_id: vehicle?.id ?? null, document_type: 'transport_authorization', document_number: insurance.authorizationNumber || null, verification_status: 'pending' },
      ];
      const result = await supabase.from('provider_documents').insert(rows).select();
      if (result.error) setStatus('We could not save your insurance details.');
      else { setDocuments((result.data as ProviderDocument[]) ?? []); await updateApplication({ lifecycle_stage: 'safety_check' }); setStep(5); }
    } else if (step === 5) {
      if (!safetyConfirmed) { setStatus('Confirm the safety requirements before continuing.'); setBusy(false); return; }
      const result = await supabase.from('safety_trainings').upsert({ provider_id: user.id, training_type: 'road_safety', completed: true, score: 100, completed_at: new Date().toISOString() }, { onConflict: 'provider_id,training_type' }).select().maybeSingle();
      if (result.error) setStatus('We could not save the safety training.');
      else {
        setTraining(result.data as SafetyTraining);
        await updateApplication({ lifecycle_stage: 'admin_approval', safety_training_completed: true, submitted_at: new Date().toISOString(), compliance_status: 'under_review' });
        await supabase.from('profiles').update({ provider_status: 'under_review' }).eq('id', user.id);
        await refreshProfile(); setStep(6); setShowForm(false);
        setBusy(false);
        await submitForVerification();
        return;
      }
    } else {
      setShowForm(false);
    }
    setBusy(false);
  };

  const toggleService = (service: ServiceType) => setSelectedServices((current) => current.includes(service) ? current.filter((item) => item !== service) : [...current, service]);

  if (!user) return <Spinner />;
  const formOpen = !locked && (showForm || !wizardDone);
  const isCustomer = profile?.role === 'customer';
  // The licence and insurance copies are already in "Photo & papers".
  const shots = vehicleReady.files.filter((f) => !f.photo_type.endsWith('_document')).length;
  const vehicleDone = vehicleReady.app && shots >= 4;
  const fileDone = Boolean(start && ['sent', 'approved'].includes(start.photo.status) && start.documents.every((d) => d.optional || d.status === 'sent' || d.status === 'approved'));
  const readyToSubmit = wizardDone && vehicleDone && fileDone;
  const openForm = () => {
    setShowForm(true);
    setStep((s) => (s >= 6 ? 1 : s));
    window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  return (
    <>
      <PageHeader title={isCustomer ? 'Become a driver' : 'Verification'} subtitle={isCustomer ? 'Drive with MboaExpress: get verified once, then earn on your own schedule.' : "From your documents to the authority's approval, every step in one place."} />
      {isCustomer && !vcase && (
        <div className="mx-auto mb-5 grid max-w-5xl gap-4 rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#123326] to-[#047857] p-6 text-white shadow-card md:grid-cols-[1.3fr_1fr]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#A7F3D0]">What you need</p>
            <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              {[...(abroad ? requiredDocuments : ['National ID or passport', 'Valid driving licence', 'Vehicle registration (carte grise)', 'Current insurance']), 'Your photo and four photos of the vehicle', 'About 15 minutes'].map((t) => <li key={t} className="flex items-start gap-2"><Check size={15} className="mt-0.5 shrink-0 text-[#FACC15]" />{t}</li>)}
            </ul>
          </div>
          <div className="rounded-2xl bg-white/10 p-4 text-xs leading-relaxed text-[#E2E8F0] ring-1 ring-white/15">
            <p className="font-semibold text-white">How it works</p>
            <p className="mt-1">After you submit, an AI assistant checks your photos, our compliance team reviews your file, and it is sent to the transport authority. When the authority approves, <strong className="text-white">your account becomes a driver account</strong> and you can go online.</p>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-5xl space-y-5">
        {vcase && (vcase.status === 'in_progress' || vcase.status === 'approved' || vcase.status === 'rejected') ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.4fr_1fr]">
            <Card className="p-6"><VerificationTracker vcase={vcase} steps={vSteps} /></Card>
            <div className="space-y-4">
              <Card className="p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Authority</p>
                <p className="mt-1 text-sm font-semibold">{vcase.authority_name ?? 'Transport authority'}</p>
                <p className="mt-0.5 text-xs text-[#5B6B82]">{vcase.authority_reference ? `Reference ${vcase.authority_reference}` : vcase.current_step === 'authority_review' ? 'Dossier received. Decisions usually take a few working days.' : 'Your dossier is sent automatically once the compliance team approves it.'}</p>
                {vcase.status === 'approved' && <p className="mt-3 rounded-xl bg-[#F0FDF4] p-3 text-xs font-semibold text-[#065F46]">Certificate {vcase.certificate_number} · valid until {vcase.valid_until ? new Date(vcase.valid_until).toLocaleDateString() : '—'}</p>}
              </Card>
              <Card className="p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Your documents</p>
                <div className="mt-3 grid gap-2">
                  <button onClick={() => printDossier(vcase, vSteps, vehicleReady.files)} className="flex items-center justify-between rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-xs font-semibold hover:bg-[#F8FAFC]"><span className="flex items-center gap-2"><FileCheck2 size={15} className="text-[#047857]" /> Verification dossier (PDF)</span><Download size={14} /></button>
                  {vcase.status === 'approved' && <button onClick={() => printCertificate(vcase)} className="flex items-center justify-between rounded-xl bg-[#0F172A] px-3 py-2.5 text-xs font-semibold text-white"><span className="flex items-center gap-2"><ShieldCheck size={15} className="text-[#FACC15]" /> Approval certificate (PDF)</span><Download size={14} /></button>}
                  {vehicleReady.files.map((f) => (
                    <button key={f.photo_type} onClick={() => openOriginal(f.storage_path)} className="flex items-center justify-between rounded-xl px-3 py-2 text-xs text-[#334155] hover:bg-[#F8FAFC]"><span>{PHOTO_LABELS[f.photo_type] ?? f.photo_type}</span><span className="flex items-center gap-1 text-[#047857]"><Download size={12} /> Original</span></button>
                  ))}
                </div>
                <p className="mt-3 text-[12px] text-[#5B6B82]">“PDF” opens a printable page: choose Save as PDF.</p>
              </Card>
              {vcase.status === 'in_progress' && vcase.current_step === 'ai_check' && (
                <button onClick={rerunCheck} disabled={busy} className="w-full rounded-xl border border-[#E2E8F0] bg-white py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-60">{busy ? 'Checking…' : 'Run the photo check again'}</button>
              )}
              {vcase.status === 'rejected' && <button onClick={submitForVerification} disabled={busy} className="w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-60">Submit a new application</button>}
              {hubMsg && <p role="status" className="text-xs font-semibold text-[#047857]">{hubMsg}</p>}
            </div>
          </div>
        ) : (
          <Card className="p-6">
            {vcase?.status === 'changes_requested' && (
              <div className="mb-5 flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4"><AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#B45309]" /><div><p className="text-sm font-semibold text-[#B45309]">Changes requested</p><p className="mt-0.5 text-xs text-[#92400E]">{vSteps.find((st) => st.status === 'failed')?.note ?? 'Update your details and submit again.'}</p></div></div>
            )}
            <h2 className="font-display text-xl font-semibold">Get verified in 4 steps</h2>
            <p className="mt-1 text-sm text-[#5B6B82]">Then an AI check, the MboaExpress review and the authority's approval follow automatically. You can follow each step here.</p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {[
                { n: 1, title: 'Photo & papers', done: fileDone, sub: fileDone ? 'Received · tap to review' : 'Your photo and your papers', go: () => onNavigate?.('start'), disabled: false },
                { n: 2, title: 'Identity, licence & safety', done: wizardDone, sub: wizardDone ? 'Saved · tap to edit' : `Form below · step ${Math.min(step + 1, 6)} of 6`, go: openForm, disabled: false },
                { n: 3, title: 'Vehicle & photos', done: vehicleDone, sub: vehicleReady.app ? `${shots} of 4 photos · tap to ${vehicleDone ? 'review' : 'continue'}` : 'Opens My vehicle', go: () => onNavigate?.('application'), disabled: false },
                { n: 4, title: 'Submit for verification', done: false, sub: readyToSubmit ? 'Sends everything for checks' : 'Finish steps 1 to 3 first', go: submitForVerification, disabled: !readyToSubmit },
              ].map((c) => (
                <button key={c.n} onClick={c.go} disabled={busy || c.disabled} aria-disabled={busy || c.disabled} className={`flex items-center gap-3 rounded-2xl border-2 p-4 text-left transition disabled:cursor-not-allowed ${c.done ? 'border-[#10B981] bg-[#ECFDF5] hover:bg-[#D1FAE5]' : c.n === 4 ? (c.disabled ? 'border-[#E2E8F0] bg-[#F8FAFC] text-[#5B6B82]' : 'border-[#0F172A] bg-[#0F172A] text-white hover:bg-[#1E293B]') : 'border-[#E2E8F0] hover:border-[#047857] hover:bg-[#F8FAFC]'}`}>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${c.done ? 'bg-[#047857] text-white' : c.n === 4 && !c.disabled ? 'bg-[#FACC15] text-[#0F172A]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{c.done ? <Check size={16} /> : c.n}</span>
                  <span><span className="block text-sm font-semibold">{c.title}</span><span className={`block text-[12px] ${c.n === 4 && !c.disabled ? 'text-[#CBD5E1]' : 'text-[#5B6B82]'}`}>{busy && c.n === 4 ? 'Submitting…' : c.sub}</span></span>
                </button>
              ))}
            </div>
            {hubMsg && <p role="status" className="mt-4 rounded-xl bg-[#FFFBEB] px-4 py-3 text-sm font-semibold text-[#B45309]">{hubMsg}</p>}
          </Card>
        )}

        {formOpen && (
          <div ref={formRef} className="scroll-mt-4 space-y-5">
            <div className="flex items-center justify-between gap-2 overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white p-3">
              {steps.map((item, index) => <div key={item.label} className={`flex min-w-fit items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ${step === index ? 'bg-[#0F172A] text-white' : index < step ? 'bg-[#D1FAE5] text-[#065F46]' : 'text-[#5B6B82]'}`}><span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20">{index < step ? <Check size={14} /> : item.icon}</span>{item.label}</div>)}
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-[#D1FAE5] bg-[#ECFDF5] p-4"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#047857] text-white"><LockKeyhole size={17} /></div><div className="min-w-0"><p className="text-sm font-semibold text-[#047857]">Compliance status: {statusLabel}</p><p className="mt-1 text-xs leading-relaxed text-[#475569]">Registration does not grant driving access. You can take rides once the transport authority has approved your dossier.</p></div></div>
            <Card className="p-6 sm:p-8">
              {step === 0 && <ServiceStep motos={start?.country?.motos !== false} local={!abroad} selected={selectedServices} onToggle={toggleService} onReplace={setSelectedServices} />}
              {step === 1 && <IdentityStep value={identity} onChange={(value) => setIdentity(value as typeof identity)} />}
              {step === 2 && <CredentialsStep value={credentials} onChange={(value) => setCredentials(value as typeof credentials)} services={selectedServices} />}
              {step === 3 && <VehicleStep value={vehicleForm} onChange={(value) => setVehicleForm(value as typeof vehicleForm)} services={selectedServices} />}
              {step === 4 && <InsuranceStep value={insurance} onChange={(value) => setInsurance(value as typeof insurance)} documents={documents} requiredDocuments={requiredDocuments} />}
              {step === 5 && <SafetyStep confirmed={safetyConfirmed} onConfirm={setSafetyConfirmed} services={selectedServices} training={training} />}
              {step === 6 && <ReviewStep application={application} services={selectedServices} documents={documents} vehicle={vehicle} training={training} />}
              {status && <div className="mt-5 flex items-start gap-2 rounded-xl bg-[#FFFBEB] px-4 py-3 text-sm font-semibold text-[#B45309]"><AlertTriangle size={17} className="mt-0.5 shrink-0" />{status}</div>}
              <div className="mt-7 flex items-center justify-between gap-3 border-t border-[#F1F5F9] pt-5"><button onClick={() => setStep((current) => Math.max(0, current - 1))} disabled={step === 0 || busy} className="rounded-xl border border-[#E2E8F0] px-4 py-3 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:invisible">Back</button><button onClick={saveStep} disabled={busy} className="flex items-center gap-2 rounded-xl bg-[#0F172A] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60">{busy ? 'Saving...' : step === 6 ? 'Close' : step === 5 ? (vehicleDone ? 'Save and submit' : 'Save (then add your vehicle)') : 'Continue'} {!busy && step < 6 && <Check size={16} />}</button></div>
            </Card>
          </div>
        )}
        {!formOpen && !locked && wizardDone && (
          <button onClick={() => { setShowForm(true); setStep(1); }} className="text-xs font-semibold text-[#047857] hover:underline">Edit identity & licence details</button>
        )}
      </div>
    </>
  );
}

function ServiceStep({ selected, onToggle, onReplace, motos, local }: { motos: boolean; local: boolean; selected: ServiceType[]; onToggle: (service: ServiceType) => void; onReplace: (services: ServiceType[]) => void }) {
  const plan = planFor(selected);
  return (
    <div>
      <SectionIntro icon={<Route size={21} />} title="What service do you want to provide?" subtitle="Choose one service, or several that work with the same vehicle. We adapt the next steps to your choice." />
      <div className="mb-4 flex rounded-xl bg-[#F1F5F9] p-1 text-[12px] font-semibold text-[#5B6B82]" aria-live="polite">
        <span className={`flex-1 rounded-lg px-3 py-1.5 text-center ${plan.mode === 'single' ? 'bg-white text-[#0F172A] shadow-sm' : ''}`}>One service</span>
        <span className={`flex-1 rounded-lg px-3 py-1.5 text-center ${plan.mode === 'multiple' ? 'bg-white text-[#0F172A] shadow-sm' : ''}`}>Several services</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {providerServices.filter((s) => motos || s.id !== 'moto').map((service) => {
          const on = selected.includes(service.id);
          const clash = !on && planFor([...selected, service.id]).conflicts.length > 0;
          return (
            <button key={service.id} onClick={() => onToggle(service.id)} aria-pressed={on} className={`relative flex items-start gap-3 rounded-2xl border-2 p-4 text-left transition ${on ? 'border-[#047857] bg-[#ECFDF5] shadow-[0_0_0_2px_rgba(13,129,121,.08)]' : clash ? 'border-dashed border-[#E2E8F0] opacity-60 hover:opacity-100' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'}`}>
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${service.tint}`}>{service.icon}</div>
              <div><p className="text-sm font-semibold">{service.label}</p><p className="mt-1 text-xs leading-relaxed text-[#5B6B82]">{service.description}</p>{clash && <p className="mt-1 text-[11px] font-semibold text-[#B45309]">Needs a different vehicle</p>}</div>
              {on && <CheckCircle2 size={17} className="ml-auto shrink-0 text-[#047857]" />}
            </button>
          );
        })}
      </div>
      {plan.conflicts.map((c) => (
        <div key={c.message} role="alert" className="mt-4 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
          <p className="flex items-start gap-2 text-sm font-semibold text-[#92400E]"><AlertTriangle size={16} className="mt-0.5 shrink-0" /> {c.message}</p>
          <div className="mt-3 flex flex-wrap gap-2 pl-6">
            <button onClick={() => onReplace(c.keep)} className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white">{c.keepLabel}</button>
            {c.alt && <button onClick={() => onReplace(c.alt!)} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] ring-1 ring-[#E2E8F0]">{c.altLabel}</button>}
          </div>
        </div>
      ))}
      {selected.length > 0 && plan.conflicts.length === 0 && (
        <div className="mt-4 rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <p className="text-sm font-semibold text-[#0F172A]">{plan.summary}</p>
          <ul className="mt-2 space-y-1">{plan.notes.map((n) => <li key={n} className="flex gap-2 text-xs text-[#475569]"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#047857]" />{n}</li>)}</ul>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {local && plan.requirements.map((r) => (
              <div key={r.service} className="rounded-xl bg-[#F8FAFC] p-3">
                <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">{SERVICE_LABEL[r.service]} needs</p>
                <ul className="mt-1.5 space-y-0.5">{r.items.map((i) => <li key={i} className="flex gap-1.5 text-[12px] text-[#334155]"><Check size={12} className="mt-0.5 shrink-0 text-[#047857]" />{i}</li>)}</ul>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[12px] text-[#5B6B82]">Vehicle in the next steps: <strong className="text-[#0F172A]">{plan.vehicleOptions.join(' or ')}</strong>{plan.minSeats > 1 ? `, ${plan.minSeats}+ seats` : ''}.</p>
        </div>
      )}
    </div>
  );
}

function IdentityStep({ value, onChange }: { value: Record<string, string>; onChange: (value: Record<string, string>) => void }) {
  return <div><SectionIntro icon={<IdCard size={21} />} title="Personal identity" subtitle="We collect only what is needed to verify who can safely provide transport services." /><div className="grid gap-4 sm:grid-cols-2"><Input label="Full legal name" value={value.fullName} onChange={(fullName) => onChange({ ...value, fullName })} placeholder="As shown on your ID" /><Input label="Date of birth" type="date" value={value.dob} onChange={(dob) => onChange({ ...value, dob })} /><Input label="Residential address" value={value.address} onChange={(address) => onChange({ ...value, address })} placeholder="City and neighborhood" /><Input label="Nationality" value={value.nationality} onChange={(nationality) => onChange({ ...value, nationality })} /><Input label="ID document type" value={value.idType} onChange={(idType) => onChange({ ...value, idType })} placeholder="National ID / Passport" /><Input label="ID number" value={value.idNumber} onChange={(idNumber) => onChange({ ...value, idNumber })} placeholder="Document number" /></div><Notice>Identity documents are protected and reviewed for provider eligibility. They are not treated as ordinary profile information.</Notice></div>;
}

function CredentialsStep({ value, onChange, services }: { value: Record<string, string>; onChange: (value: Record<string, string>) => void; services: ServiceType[] }) {
  return <div><SectionIntro icon={<FileCheck2 size={21} />} title="Driver credentials" subtitle="Your licence and professional transport credentials must remain valid." /><div className="grid gap-4 sm:grid-cols-2"><Input label="Driving licence number" value={value.licenceNumber} onChange={(licenceNumber) => onChange({ ...value, licenceNumber })} /><Input label="Licence category" value={value.category} onChange={(category) => onChange({ ...value, category })} /><Input label="Licence expiry" type="date" value={value.expiry} onChange={(expiry) => onChange({ ...value, expiry })} /><Input label="Transport licence / authorization" value={value.transportNumber} onChange={(transportNumber) => onChange({ ...value, transportNumber })} placeholder="If applicable" />{(services.includes('private_driver_city') || services.includes('airport')) && <Input label="Certificate of capacity" value={value.capacityNumber} onChange={(capacityNumber) => onChange({ ...value, capacityNumber })} placeholder="If applicable" />}</div><Notice>Requirements differ by service and city. Missing or expired credentials can restrict access to specific bookings.</Notice></div>;
}

function VehicleStep({ value, onChange, services }: { value: Record<string, string>; onChange: (value: Record<string, string>) => void; services: ServiceType[] }) {
  const plan = planFor(services);
  const options = plan.vehicleOptions;
  return <div><SectionIntro icon={<CarFront size={21} />} title="Add your vehicle" subtitle={`For ${services.map((s) => SERVICE_LABEL[s]).join(', ') || 'your services'}: ${options.join(' or ')}${plan.minSeats > 1 ? `, at least ${plan.minSeats} passenger seats` : ''}.`} /><div className="grid gap-4 sm:grid-cols-2"><Select label="Vehicle type" value={value.type} options={options} onChange={(type) => onChange({ ...value, type })} /><Input label="Make" value={value.make} onChange={(make) => onChange({ ...value, make })} placeholder="Toyota, Honda..." /><Input label="Model" value={value.model} onChange={(model) => onChange({ ...value, model })} />{currentPlace()?.vehicle?.exempt && <label className="block"><span className="mb-1.5 block text-sm font-semibold">Engine</span><select value={value.energy} onChange={(e) => onChange({ ...value, energy: e.target.value })} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-base sm:text-sm"><option value="">Choose</option>{[['petrol', 'Petrol'], ['diesel', 'Diesel'], ['hybrid', 'Hybrid'], ['electric', 'Electric'], ['gas', 'Gas']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}<Input label="Year" value={value.year} onChange={(year) => onChange({ ...value, year })} placeholder="2022" /><Input label="Color" value={value.color} onChange={(color) => onChange({ ...value, color })} /><Input label="Registration number" value={value.registration} onChange={(registration) => onChange({ ...value, registration })} placeholder="CE-123-AA" /><Input label="VIN / chassis number" value={value.vin} onChange={(vin) => onChange({ ...value, vin })} /><Input label="Passenger seats" value={value.seats} onChange={(seats) => onChange({ ...value, seats })} /></div><div className="mt-5 grid gap-3 sm:grid-cols-3"><Requirement label="Registration / carte grise" /><Requirement label={value.type === 'Moto' ? 'Motorcycle registration' : 'Vehicle photos'} /><Requirement label="Technical inspection" /></div></div>;
}

function InsuranceStep({ value, onChange, documents, requiredDocuments }: { value: Record<string, string>; onChange: (value: Record<string, string>) => void; documents: ProviderDocument[]; requiredDocuments: string[] }) {
  return <div><SectionIntro icon={<ShieldCheck size={21} />} title="Insurance & transport authorization" subtitle="Motor vehicles must carry valid third-party liability coverage and applicable transport approvals." /><div className="grid gap-4 sm:grid-cols-2"><Input label="Insurance provider" value={value.provider} onChange={(provider) => onChange({ ...value, provider })} placeholder="Insurance company" /><Input label="Policy number" value={value.policyNumber} onChange={(policyNumber) => onChange({ ...value, policyNumber })} /><Input label="Insurance expiry" type="date" value={value.expiry} onChange={(expiry) => onChange({ ...value, expiry })} /><Input label="Transport authorization number" value={value.authorizationNumber} onChange={(authorizationNumber) => onChange({ ...value, authorizationNumber })} placeholder="Licence / blue card / permit" /></div><div className="mt-5 rounded-2xl bg-[#F8FAFC] p-4"><p className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Required evidence</p><div className="mt-3 grid gap-2 sm:grid-cols-2">{requiredDocuments.map((document) => <div key={document} className="flex items-center gap-2 text-sm text-[#334155]"><Upload size={15} className="text-[#047857]" />{document.replace(/_/g, ' ')}</div>)}</div><p className="mt-3 text-[12px] text-[#5B6B82]">Saved files are kept in protected storage and each document receives its own verification and expiry status.</p></div>{documents.length > 0 && <p className="mt-4 text-xs font-semibold text-[#047857]">{documents.length} document record{documents.length === 1 ? '' : 's'} saved and awaiting review.</p>}</div>;
}

function SafetyStep({ confirmed, onConfirm, services, training }: { confirmed: boolean; onConfirm: (value: boolean) => void; services: ServiceType[]; training: SafetyTraining | null }) {
  const checks = ['I will follow the road-safety rules of my country and never drive while impaired.', 'I will keep my vehicle, licence, insurance, and authorizations valid.', 'I understand that SOS, incident reports, complaints, and serious safety events can restrict access.', ...(services.includes('moto') ? ['I will provide a compliant passenger helmet and maintain motorcycle safety equipment.'] : []), ...(services.includes('private_driver_city') ? ['I understand customer-vehicle and driver-only responsibilities.'] : [])];
  return <div><SectionIntro icon={<Shield size={21} />} title="Safety & training" subtitle="Complete the safety check before your application moves to administrator review." /><div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-5"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={21} /></div><div><p className="text-sm font-semibold">Road safety training</p><p className="text-xs text-[#5B6B82]">{training?.completed ? 'Completed and recorded' : 'Required before approval'}</p></div></div><div className="mt-5 space-y-3">{checks.map((check) => <label key={check} className="flex items-start gap-3 text-sm text-[#334155]"><input type="checkbox" checked={confirmed} onChange={(event) => onConfirm(event.target.checked)} className="mt-0.5 h-5 w-5 accent-[#047857]" /><span>{check}</span></label>)}</div></div><Notice>Safety is checked before activation and monitored during every trip through tracking, emergency support, incident handling, and post-trip quality signals.</Notice></div>;
}

function ReviewStep({ application, services, documents, vehicle, training }: { application: ProviderApplication | null; services: ServiceType[]; documents: ProviderDocument[]; vehicle: ProviderVehicle | null; training: SafetyTraining | null }) {
  const checks = [{ label: 'Services selected', passed: services.length > 0 }, { label: 'Identity submitted', passed: application?.lifecycle_stage !== 'registered' }, { label: 'Vehicle recorded', passed: !!vehicle }, { label: 'Insurance record', passed: documents.some((item) => item.document_type === 'insurance') }, { label: 'Safety training', passed: !!training?.completed }];
  return <div><SectionIntro icon={<CheckCircle2 size={21} />} title="Application review" subtitle="Your application is now queued for verification. An administrator must approve it before you can go online." /><div className="grid gap-3 sm:grid-cols-2">{checks.map((check) => <div key={check.label} className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] p-4"><div className={`flex h-8 w-8 items-center justify-center rounded-full ${check.passed ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#FFFBEB] text-[#B45309]'}`}>{check.passed ? <Check size={16} /> : <AlertTriangle size={16} />}</div><span className="text-sm font-semibold">{check.label}</span></div>)}</div><div className="mt-5 rounded-2xl bg-[#0F172A] p-5 text-white"><p className="text-sm font-semibold">Current status: {application?.compliance_status?.replace(/_/g, ' ') ?? 'pending'}</p><p className="mt-1 text-xs leading-relaxed text-[#CBD5E1]">Do not accept rides until the status changes to active. The platform will automatically restrict expired or suspended providers.</p></div></div>;
}

// Driver safety: the shared Safety center (SOS, Ubuntu Circle) with driver
// content, an accident shortcut, and a step-by-step incident report.
type IncidentKind = { id: string; label: string; hint: string; category: string; risk: 'medium' | 'high' | 'critical'; icon: React.ReactNode; tint: string; prompt: string };
const DRIVER_INCIDENTS: IncidentKind[] = [
  { id: 'aggression', label: 'Aggression or threats', hint: 'A passenger insulted, threatened or hit you', category: 'harassment', risk: 'high', icon: <ShieldAlert size={18} />, tint: 'bg-[#FFF1F2] text-[#BE123C]', prompt: 'What was said or done, and is the person still near you?' },
  { id: 'robbery', label: 'Robbery or attack', hint: 'Theft, weapon, forced stop', category: 'suspicious_activity', risk: 'critical', icon: <Siren size={18} />, tint: 'bg-[#FEF2F2] text-[#B91C1C]', prompt: 'What was taken, how many people, which direction they went.' },
  { id: 'unpaid', label: 'Fare not paid', hint: 'The passenger left without paying', category: 'payment_dispute', risk: 'medium', icon: <Banknote size={18} />, tint: 'bg-[#FFFBEB] text-[#B45309]', prompt: 'Amount owed and what the passenger said.' },
  { id: 'damage', label: 'Vehicle damaged', hint: 'By a passenger: seat, door, window…', category: 'other', risk: 'medium', icon: <CarFront size={18} />, tint: 'bg-[#F1F5F9] text-[#0F172A]', prompt: 'What is damaged and how it happened. Keep photos for the team.' },
  { id: 'found', label: 'Item left in my car', hint: 'Phone, bag, documents…', category: 'lost_property', risk: 'medium', icon: <Package size={18} />, tint: 'bg-[#F0FDF4] text-[#15803D]', prompt: 'What the item is and where it is now (keep it safe).' },
  { id: 'unsafe', label: 'Unsafe situation', hint: 'Road, police check, protest, flooding', category: 'other', risk: 'high', icon: <AlertTriangle size={18} />, tint: 'bg-[#FFFBEB] text-[#B45309]', prompt: 'Where it is and what other drivers should avoid.' },
  { id: 'other', label: 'Something else', hint: 'Anything the safety team should know', category: 'other', risk: 'medium', icon: <MessageSquareWarning size={18} />, tint: 'bg-[#F8FAFC] text-[#334155]', prompt: 'Tell us what happened.' },
];
const INJURY = [{ id: 'none', label: 'No one hurt' }, { id: 'minor', label: 'Minor injuries' }, { id: 'serious', label: 'Serious injuries' }] as const;

export function ProviderSafetyCenter({ onNavigate }: { onNavigate: (view: string) => void }) {
  const { user } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [kind, setKind] = useState<IncidentKind | null>(null);
  const [when, setWhen] = useState<'now' | 'earlier'>('now');
  const [at, setAt] = useState('');
  const [where, setWhere] = useState('');
  const [rideId, setRideId] = useState('');
  const [injury, setInjury] = useState<'none' | 'minor' | 'serious'>('none');
  const [description, setDescription] = useState('');
  const [trips, setTrips] = useState<{ id: string; pickup: string; destination: string; created_at: string }[]>([]);
  const [reports, setReports] = useState<{ id: string; category: string; description: string; status: string; risk_level: string; created_at: string }[]>([]);
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    if (!user) return;
    supabase.from('ride_requests').select('id, pickup, destination, created_at').eq('driver_id', user.id).order('created_at', { ascending: false }).limit(10).then(({ data }) => setTrips((data as typeof trips) ?? []));
    supabase.from('incident_reports').select('id, category, description, status, risk_level, created_at').eq('reporter_id', user.id).order('created_at', { ascending: false }).limit(6).then(({ data }) => setReports((data as typeof reports) ?? []));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [user]);

  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setWhere(`GPS ${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)}`), () => setError('Allow location access, or type the place.'), { timeout: 8000 });
  const reset = () => { setStep(1); setKind(null); setWhen('now'); setAt(''); setWhere(''); setRideId(''); setInjury('none'); setDescription(''); setError(''); };

  const send = async () => {
    if (!user || !kind) return;
    setBusy(true); setError('');
    const risk = injury === 'serious' ? 'critical' : injury === 'minor' && kind.risk === 'medium' ? 'high' : kind.risk;
    const text = [
      `${kind.label}.`,
      `When: ${when === 'now' ? 'just now' : at ? new Date(at).toLocaleString() : 'earlier'}.`,
      where.trim() && `Where: ${where.trim()}.`,
      `Injuries: ${INJURY.find((i) => i.id === injury)!.label.toLowerCase()}.`,
      description.trim(),
    ].filter(Boolean).join(' ');
    const { data, error: e } = await supabase.from('incident_reports').insert({ reporter_id: user.id, provider_id: user.id, ride_id: rideId || null, category: kind.category, description: text.slice(0, 2000), risk_level: risk }).select('id').single();
    setBusy(false);
    if (e || !data) { setError('Could not send the report. Please try again.'); return; }
    setSent((data as { id: string }).id.slice(0, 8).toUpperCase());
    reset(); load();
  };

  return (
    <>
      <SafetyCenter onNavigate={onNavigate} />

      <button onClick={() => onNavigate('accident')} className="mt-6 flex w-full items-center gap-4 overflow-hidden rounded-3xl bg-gradient-to-r from-[#B91C1C] to-[#DC2626] p-5 text-left text-white shadow-[0_16px_40px_-18px_rgba(185,28,28,0.7)] transition hover:brightness-105">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/20"><Siren size={24} /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-lg font-semibold">Had a road accident?</span>
          <span className="block text-xs text-white">Emergency numbers, then a report with your insurance and vehicle, ready to send to your insurer and the police in one tap.</span>
        </span>
        <ChevronRight size={22} className="shrink-0" />
      </button>

      <Card className="mt-6 overflow-hidden">
        <div id="driver-incident" className="scroll-mt-6" />
        <div className="border-b border-[#F1F5F9] px-6 py-5">
          <SectionIntro icon={<AlertTriangle size={21} />} title="Report an incident" subtitle={`In danger now? Call the emergency services first${helpNumber('police') ? ` (${helpNumber('police')})` : ''}. Then report here so the safety team can act and protect other drivers.`} />
          <ol className="-mt-2 flex items-center gap-2 text-[12px] font-semibold">
            {['What happened', 'Details', 'Check & send'].map((l, i) => (
              <li key={l} className="flex flex-1 items-center gap-2">
                <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${step > i ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{step > i + 1 ? <Check size={12} /> : i + 1}</span>
                <span className={step > i ? 'text-[#0F172A]' : 'text-[#5B6B82]'}>{l}</span>
                {i < 2 && <span className={`h-px flex-1 ${step > i + 1 ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`} />}
              </li>
            ))}
          </ol>
        </div>
        <div className="p-6">
          {sent && (
            <div className="mb-5 flex items-start gap-3 rounded-2xl bg-[#ECFDF5] p-4 ring-1 ring-[#A7F3D0]">
              <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-[#047857]" />
              <div className="flex-1 text-sm"><p className="font-semibold text-[#065F46]">Report {sent} sent to the safety team</p><p className="mt-0.5 text-xs text-[#047857]">Serious reports are handled first. The team will contact you on your phone.</p></div>
              <button onClick={() => setSent(null)} aria-label="Close"><X size={16} className="text-[#047857]" /></button>
            </div>
          )}

          {step === 1 && (
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
              {DRIVER_INCIDENTS.map((k) => (
                <button key={k.id} onClick={() => { setKind(k); setStep(2); }} className="flex items-start gap-3 rounded-2xl border border-[#E2E8F0] p-4 text-left transition hover:-translate-y-0.5 hover:border-[#CBD5E1] hover:shadow-md">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${k.tint}`}>{k.icon}</span>
                  <span><span className="block text-sm font-semibold text-[#0F172A]">{k.label}</span><span className="mt-0.5 block text-[12px] text-[#5B6B82]">{k.hint}</span></span>
                </button>
              ))}
            </div>
          )}

          {step === 2 && kind && (
            <div className="space-y-4">
              <p className="flex items-center gap-2 text-sm font-semibold"><span className={`flex h-8 w-8 items-center justify-center rounded-lg ${kind.tint}`}>{kind.icon}</span>{kind.label}</p>
              <div className="grid gap-3 lg:grid-cols-2">
                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-[#334155]">When?</span>
                  <div className="flex gap-2">
                    {(['now', 'earlier'] as const).map((w) => <button key={w} onClick={() => setWhen(w)} className={`flex-1 rounded-xl border-2 py-2.5 text-sm font-semibold ${when === w ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}>{w === 'now' ? 'Just now' : 'Earlier'}</button>)}
                  </div>
                  {when === 'earlier' && <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} max={new Date().toISOString().slice(0, 16)} className="mt-2 w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />}
                </div>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-[#334155]">Where?</span>
                  <div className="flex gap-2"><input value={where} onChange={(e) => setWhere(e.target.value.slice(0, 200))} placeholder="Neighbourhood, junction, landmark" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" /><button type="button" onClick={locate} className="flex items-center gap-1 rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold text-[#047857]"><MapPin size={14} /> Here</button></div>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-[#334155]">Which trip? <span className="font-normal text-[#5B6B82]">(optional)</span></span>
                  <select value={rideId} onChange={(e) => setRideId(e.target.value)} className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]">
                    <option value="">Not about a specific trip</option>
                    {trips.map((t) => <option key={t.id} value={t.id}>{t.pickup.split(',')[0]} → {t.destination.split(',')[0]} · {new Date(t.created_at).toLocaleDateString()}</option>)}
                  </select>
                </label>
                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-[#334155]">Was anyone hurt?</span>
                  <div className="flex gap-2">{INJURY.map((i) => <button key={i.id} onClick={() => setInjury(i.id)} className={`flex-1 rounded-xl border-2 px-2 py-2.5 text-xs font-semibold ${injury === i.id ? (i.id === 'serious' ? 'border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C]' : 'border-[#047857] bg-[#ECFDF5]') : 'border-[#E2E8F0]'}`}>{i.label}</button>)}</div>
                  {injury === 'serious' && helpNumber('medical') && <a href={`tel:${helpNumber('medical')}`} className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#DC2626] py-2.5 text-sm font-semibold text-white"><Phone size={14} /> {`Call ${helpNumber('medical')} now for medical help`}</a>}
                </div>
              </div>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-[#334155]">What happened</span>
                <textarea value={description} onChange={(e) => setDescription(e.target.value.slice(0, 1500))} rows={4} placeholder={kind.prompt} className="w-full rounded-xl border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#047857]" />
                <span className="mt-1 block text-[11px] text-[#5B6B82]">{description.length}/1500 · Never include card numbers or PINs.</span>
              </label>
              {kind.id === 'found' && <p className="rounded-xl bg-[#F0FDF4] p-3 text-xs text-[#065F46]">Thank you. Keep the item safe; the team will put you in touch with the passenger. Do not post it online.</p>}
              <div className="flex justify-between gap-2">
                <button onClick={() => setStep(1)} className="rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold text-[#334155]">Back</button>
                <button onClick={() => setStep(3)} disabled={description.trim().length < 10} className="rounded-xl bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Continue</button>
              </div>
            </div>
          )}

          {step === 3 && kind && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#F8FAFC] p-4 text-sm">
                <div className="grid gap-2 sm:grid-cols-2">
                  <p><span className="text-[#5B6B82]">Type</span><br /><b>{kind.label}</b></p>
                  <p><span className="text-[#5B6B82]">When</span><br /><b>{when === 'now' ? 'Just now' : at ? new Date(at).toLocaleString() : 'Earlier'}</b></p>
                  <p><span className="text-[#5B6B82]">Where</span><br /><b>{where || '—'}</b></p>
                  <p><span className="text-[#5B6B82]">Injuries</span><br /><b>{INJURY.find((i) => i.id === injury)!.label}</b></p>
                </div>
                <p className="mt-3 border-t border-[#E2E8F0] pt-3 text-[#334155]">{description}</p>
              </div>
              <p className="text-[12px] text-[#5B6B82]">Sent to the MboaExpress safety team only. If someone broke the law, also report it to the police.</p>
              {error && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{error}</p>}
              <div className="flex justify-between gap-2">
                <button onClick={() => setStep(2)} className="rounded-xl border border-[#E2E8F0] px-4 py-2.5 text-sm font-semibold text-[#334155]">Edit</button>
                <button onClick={send} disabled={busy} className="flex items-center gap-2 rounded-xl bg-[#B45309] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{busy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />} Send report</button>
              </div>
            </div>
          )}

          {reports.length > 0 && (
            <div className="mt-6 border-t border-[#F1F5F9] pt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Your reports</p>
              <div className="mt-2 divide-y divide-[#F1F5F9]">
                {reports.map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                    <span className="flex min-w-0 items-start gap-2"><span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${r.risk_level === 'critical' ? 'bg-[#DC2626]' : r.risk_level === 'high' ? 'bg-[#F97316]' : 'bg-[#F59E0B]'}`} /><span className="text-[#334155]">{r.description.slice(0, 140)}<span className="block text-[11px] text-[#5B6B82]">{new Date(r.created_at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span></span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${r.status === 'resolved' || r.status === 'closed' ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{r.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}

interface QualityPart { key: string; label: string; points: number; max: number; detail: string }
interface Quality { score: number; tier: string; parts: QualityPart[]; tips: string[] }

const TIER_INFO: Record<string, { label: string; cls: string; text: string }> = {
  trusted: { label: 'Trusted', cls: 'bg-[#0F172A] text-[#FACC15]', text: 'Priority for airport and scheduled trips.' },
  active: { label: 'Active', cls: 'bg-[#D1FAE5] text-[#065F46]', text: 'In good standing. 85+ makes you Trusted.' },
  verified: { label: 'Verified', cls: 'bg-[#F1F5F9] text-[#0F172A]', text: 'Working towards Active (70+).' },
  restricted: { label: 'At risk', cls: 'bg-[#FEE2E2] text-[#991B1B]', text: 'Below 50: the team may review your access.' },
};

export function ProviderQuality() {
  const [q, setQ] = useState<Quality | null>(null);
  const loadQuality = () => { supabase.rpc('driver_quality').then(({ data }) => setQ(data as Quality)); };
  useEffect(loadQuality, []);
  if (!q) return <Spinner />;
  const tier = TIER_INFO[q.tier] ?? TIER_INFO.verified;
  const ring = `conic-gradient(#047857 ${q.score * 3.6}deg, #E2E8F0 0deg)`;
  return (
    <>
      <PageHeader title="Quality score" subtitle="Calculated live from your trips, ratings, documents, training and safety. Here is exactly how, and how to raise it." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Card className="flex flex-col items-center p-6 text-center">
          <div className="relative flex h-36 w-36 items-center justify-center rounded-full" style={{ background: ring }}>
            <div className="flex h-28 w-28 flex-col items-center justify-center rounded-full bg-white"><span className="font-display text-4xl font-bold">{q.score}</span><span className="text-[12px] text-[#5B6B82]">out of 100</span></div>
          </div>
          <span className={`mt-4 rounded-full px-3 py-1 text-xs font-bold ${tier.cls}`}>{tier.label}</span>
          <p className="mt-2 text-xs text-[#5B6B82]">{tier.text}</p>
        </Card>
        <Card className="p-6">
          <p className="text-sm font-semibold">What makes your score</p>
          <div className="mt-4 space-y-4">
            {q.parts.map((p) => (
              <div key={p.key}>
                <div className="flex items-baseline justify-between text-sm"><span className="font-semibold">{p.label}</span><span className="font-display font-bold">{Math.round(p.points)}<span className="text-xs font-normal text-[#5B6B82]"> / {p.max}</span></span></div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#F1F5F9]"><div className="h-full rounded-full bg-gradient-to-r from-[#047857] to-[#10B981]" style={{ width: `${Math.min(100, (p.points / p.max) * 100)}%` }} /></div>
                <p className="mt-1 text-[12px] text-[#5B6B82]">{p.detail}</p>
              </div>
            ))}
          </div>
        </Card>
        <Card className="p-6 lg:col-span-2">
          <p className="text-sm font-semibold">How to raise it</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">{q.tips.map((t) => <li key={t} className="flex items-start gap-2 rounded-xl bg-[#F8FAFC] p-3 text-xs text-[#334155]"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#047857]" />{t}</li>)}</ul>
          <p className="mt-4 text-[12px] text-[#5B6B82]">Your score uses your last 50 reviews, the last 30 days of trips and the last 90 days of incidents, so it recovers as you drive well.</p>
        </Card>
        <TrainingSection onChanged={loadQuality} />
      </div>
    </>
  );
}

function SectionIntro({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) { return <div className="mb-6 flex items-start gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]">{icon}</div><div><h2 className="font-display text-xl font-semibold">{title}</h2><p className="mt-1 text-sm text-[#5B6B82]">{subtitle}</p></div></div>; }
function Input({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string }) { return <label className="block"><span className="mb-1.5 block text-sm font-semibold">{label}</span><input type={type} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-sm outline-none transition focus:border-[#047857]" /></label>; }
function Select({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) { return <label className="block"><span className="mb-1.5 block text-sm font-semibold">{label}</span><select value={value} onChange={(event) => onChange(event.target.value)} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-sm outline-none focus:border-[#047857]">{options.map((option) => <option key={option}>{option}</option>)}</select></label>; }
function Requirement({ label }: { label: string }) { return <div className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] p-3 text-xs font-semibold text-[#334155]"><FileCheck2 size={15} className="text-[#047857]" />{label}<span className="ml-auto text-[11px] text-[#B45309]">Required</span></div>; }
function Notice({ children }: { children: React.ReactNode }) { return <div className="mt-5 flex items-start gap-2 rounded-xl bg-[#F8FAFC] p-3 text-[12px] leading-relaxed text-[#475569]"><LockKeyhole size={15} className="mt-0.5 shrink-0 text-[#047857]" />{children}</div>; }
