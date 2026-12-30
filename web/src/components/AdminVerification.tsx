// Compliance team: driver verification cases, step by step.
import { Pipeline } from '@/components/AdminScenes';
import { useCallback, useEffect, useState } from 'react';
import { Bot, ChevronDown, Download, FileCheck2, Landmark, Loader2, Send, ShieldCheck, Unlock } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Sentences } from '@/components/Sentences';
import { language } from '@/i18n';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { VerificationTracker, overallLabel } from '@/components/VerificationTracker';
import { AdminOwnCarDrivers } from '@/components/OwnCar';
import { AdminPeopleFiles, PersonPapers } from '@/components/AdminPeopleFiles';
import { PHOTO_LABELS, STEP_LABELS, printDossier, type VerificationCase, type VerificationStep } from '@/lib/verification';

type Row = VerificationCase & { driver_name: string };
type Filter = 'action' | 'progress' | 'approved' | 'closed';

const needsAction = (c: VerificationCase) => c.status === 'in_progress' && ['platform_review', 'sent_to_authority', 'authority_review'].includes(c.current_step)
  || (c.status === 'approved' && Boolean(c.change_request));

async function fnError(error: unknown, fallback: string) {
  const ctx = (error as { context?: Response }).context;
  try { const b = ctx ? await ctx.json() : null; if (b?.error) return String(b.error); } catch { /* default */ }
  return fallback;
}

export function AdminVerification() {
  const [rows, setRows] = useState<Row[]>([]);
  const [legacy, setLegacy] = useState<{ id: string; full_name: string; vehicle_model: string; license_plate: string; status: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('action');
  const [open, setOpen] = useState<string | null>(null);
  const [step, setStep] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('verification_cases').select('*').order('updated_at', { ascending: false }).limit(200);
    // Say so when the database is behind the app instead of showing an empty page.
    setLoadError(error ? `Could not load verification cases (${error.message}). Run "MboaExpress: Update" so the latest database changes are applied.` : '');
    const cases = (data as VerificationCase[]) ?? [];
    const ids = [...new Set(cases.map((c) => c.driver_id))];
    const { data: people } = ids.length ? await supabase.from('profiles').select('id, full_name').in('id', ids) : { data: [] };
    const names = new Map(((people ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
    setRows(cases.map((c) => ({ ...c, driver_name: names.get(c.driver_id) ?? c.dossier?.driver?.name ?? 'Driver' })));
    const { data: apps } = await supabase.from('driver_applications').select('id, driver_id, full_name, vehicle_model, license_plate, status').order('created_at', { ascending: false }).limit(100);
    const withCase = new Set(cases.map((c) => c.driver_id));
    setLegacy(((apps ?? []) as { id: string; driver_id: string; full_name: string; vehicle_model: string; license_plate: string; status: string }[]).filter((a) => !withCase.has(a.driver_id)));
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  if (loading) return <Spinner />;
  const counts: Record<Filter, number> = {
    action: rows.filter(needsAction).length,
    progress: rows.filter((r) => r.status === 'in_progress' && !needsAction(r)).length,
    approved: rows.filter((r) => r.status === 'approved').length,
    closed: rows.filter((r) => r.status === 'rejected' || r.status === 'changes_requested').length,
  };
  const at = (r: Row, k: string) => (k === 'approved' ? r.status === 'approved' : r.status === 'in_progress' && r.current_step === k);
  const age = (l: Row[]) => (l.length ? Math.max(...l.map((c) => (Date.now() - new Date(c.updated_at).getTime()) / 60_000)) : null);
  const steps = [...Object.entries(STEP_LABELS).map(([key, l]) => { const here = rows.filter((r) => at(r, key)); return { key, title: l.title, n: here.length, oldest: key === 'approved' ? null : age(here), mine: ['platform_review', 'sent_to_authority', 'authority_review'].includes(key) }; })];
  const shown = step ? rows.filter((r) => at(r, step)) : rows.filter((r) => filter === 'action' ? needsAction(r) : filter === 'progress' ? r.status === 'in_progress' && !needsAction(r) : filter === 'approved' ? r.status === 'approved' : r.status === 'rejected' || r.status === 'changes_requested');

  return (
    <>
      <PageHeader title="Driver verification" subtitle="AI check, compliance review, dossier to the transport authority, and its decision." />
      {rows.length > 0 && <Pipeline steps={steps} picked={step} onPick={setStep} />}
      <AdminPeopleFiles />
      <AdminOwnCarDrivers />
      {loadError && <p role="alert" className="mb-4 rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{loadError}</p>}
      <div className="mb-5 flex flex-wrap gap-2">
        {([['action', 'Needs action'], ['progress', 'In progress'], ['approved', 'Approved'], ['closed', 'Changes / rejected']] as const).map(([f, label]) => (
          <button key={f} onClick={() => { setFilter(f); setStep(''); }} className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === f && !step ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}>{label} · {counts[f]}</button>
        ))}
      </div>
      {shown.length === 0 ? (
        <Card><EmptyState icon={<ShieldCheck size={24} />} title="Nothing here" subtitle={rows.length === 0 ? 'Cases appear when drivers submit their verification. On a local copy, "Reset database with sample data" adds two examples (Nadia waiting, Eric approved).' : 'No case in this list. Try another tab.'} /></Card>
      ) : (
        <div className="space-y-3">
          {shown.map((c) => <CaseCard key={c.id} c={c} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} onChanged={load} />)}
        </div>
      )}
      {legacy.length > 0 && (
        <Card className="mt-6 p-5">
          <p className="text-sm font-semibold">Applications not submitted for verification yet</p>
          <p className="mt-0.5 text-xs text-[#5B6B82]">These drivers saved a vehicle but have not completed every step (identity, photos or safety confirmations).</p>
          <div className="mt-3 divide-y divide-[#F1F5F9]">
            {legacy.map((a) => <div key={a.id} className="flex items-center justify-between py-2 text-xs"><span className="font-semibold">{a.full_name}</span><span className="text-[#5B6B82]">{a.vehicle_model} · {a.license_plate}</span></div>)}
          </div>
        </Card>
      )}
    </>
  );
}

function CaseCard({ c, open, onToggle, onChanged }: { c: Row; open: boolean; onToggle: () => void; onChanged: () => void }) {
  const [steps, setSteps] = useState<VerificationStep[]>([]);
  const [photos, setPhotos] = useState<{ id: string; photo_type: string; storage_path: string; review_status: string; ai_notes: string; url?: string }[]>([]);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const o = overallLabel(c);

  useEffect(() => {
    if (!open) return;
    supabase.from('verification_steps').select('*').eq('case_id', c.id).order('position').then(({ data }) => setSteps((data as VerificationStep[]) ?? []));
    if (!c.application_id) return;
    supabase.from('driver_vehicle_photos').select('id, photo_type, storage_path, review_status, ai_notes, created_at').eq('application_id', c.application_id).order('created_at', { ascending: false })
      .then(async ({ data }) => {
        const seen = new Set<string>();
        const list = ((data ?? []) as { id: string; photo_type: string; storage_path: string; review_status: string; ai_notes: string }[]).filter((p) => (seen.has(p.photo_type) ? false : (seen.add(p.photo_type), true)));
        const withUrls = await Promise.all(list.map(async (p) => {
          const { data: s } = await supabase.storage.from('driver-documents').createSignedUrl(p.storage_path, 600);
          return { ...p, url: s?.signedUrl };
        }));
        setPhotos(withUrls);
      });
  }, [open, c.id, c.application_id, c.updated_at]);

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true); setMsg('');
    const result = await fn();
    setBusy(false);
    if (result) setMsg(result);
    onChanged();
  };

  const runAi = () => run(async () => {
    const { data, error } = await supabase.functions.invoke('vehicle-inspect', { body: { case_id: c.id, lang: language() } });
    return error ? await fnError(error, 'The check could not run.') : `Check done: ${(data as { summary?: string })?.summary ?? ''}`;
  });
  const approveAndSend = () => run(async () => {
    const { data, error } = await supabase.functions.invoke('authority-dispatch', { body: { case_id: c.id, note: note || null } });
    if (error) return await fnError(error, 'Could not prepare the dossier.');
    const r = data as { sent: boolean; detail: string };
    setNote('');
    return r.detail;
  });
  const requestChanges = () => run(async () => {
    const { error } = await supabase.rpc('admin_review_verification', { p_case: c.id, p_decision: 'changes', p_note: note });
    if (error) return error.message.includes('NOTE_REQUIRED') ? 'Write what the driver must change.' : 'Could not update.';
    setNote(''); return 'The driver can now update and resubmit.';
  });
  const markSent = () => run(async () => {
    const { error } = await supabase.rpc('admin_mark_dossier_sent', { p_case: c.id, p_note: note || null });
    if (error) return 'Could not update.';
    setNote(''); return 'Marked as delivered to the authority.';
  });
  const decide = (approved: boolean) => run(async () => {
    const { data, error } = await supabase.rpc('record_authority_decision', { p_case: c.id, p_approved: approved, p_reference: reference, p_note: note || null, p_valid_until: validUntil || null });
    if (error) return error.message.includes('REFERENCE_REQUIRED') ? "Enter the authority's reference number." : 'Could not record the decision.';
    setReference(''); setNote('');
    const r = data as { status: string; certificate_number?: string };
    return r.status === 'approved' ? `Approved. Certificate ${r.certificate_number}. The driver can now go online.` : 'Recorded as not approved.';
  });
  const unlock = () => run(async () => {
    const { error } = await supabase.rpc('admin_review_verification', { p_case: c.id, p_decision: 'changes', p_note: `Unlocked for the requested change: ${c.change_request}` });
    return error ? 'Could not unlock.' : 'Unlocked. The driver can update the vehicle and resubmit.';
  });

  const step = c.current_step;
  const sendStep = steps.find((s) => s.step === 'sent_to_authority');
  const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none focus:border-[#047857]';

  return (
    <Card className="overflow-hidden">
      <button onClick={onToggle} className="flex w-full items-center justify-between gap-3 p-5 text-left hover:bg-[#F8FAFC]">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{c.driver_name}</p>
          <p className="mt-0.5 truncate text-[12px] text-[#5B6B82]">{[c.dossier?.vehicle?.type, c.dossier?.vehicle?.model, c.dossier?.vehicle?.plate].filter(Boolean).join(' · ')} · submitted {new Date(c.created_at).toLocaleDateString()}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {c.change_request && <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#0F172A]">Change requested</span>}
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${o.cls}`}>{o.text}</span>
          <ChevronDown size={16} className={`text-[#5B6B82] transition ${open ? 'rotate-180' : ''}`} />
        </div>
      </button>
      {open && (
        <div className="grid gap-5 border-t border-[#F1F5F9] p-5 lg:grid-cols-[1fr_1.2fr]">
          <div><VerificationTracker vcase={c} steps={steps} /></div>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[['Driver', c.dossier?.driver?.name], ['Phone', c.dossier?.driver?.phone], ['ID', [c.dossier?.driver?.id_type, c.dossier?.driver?.id_number].filter(Boolean).join(' ')], ['Licence', [c.dossier?.licence?.number, c.dossier?.licence?.expiry].filter(Boolean).join(' · exp. ')], ['Insurance', c.dossier?.insurance?.provider], ['Authority', c.authority_name]].map(([k, v]) => (
                <div key={k as string} className="rounded-xl bg-[#F8FAFC] p-2.5"><p className="text-[11px] uppercase tracking-wider text-[#5B6B82]">{k}</p><p className="font-semibold text-[#0F172A]">{v || '—'}</p></div>
              ))}
            </div>
            {c.ai_report?.summary && <p className="flex items-start gap-2 rounded-xl bg-[#FFFBEB] p-3 text-xs text-[#854D0E]"><Bot size={15} className="mt-0.5 shrink-0" /> <span><Sentences text={c.ai_report.summary} /></span> <span className="text-[#B45309]">({c.ai_report.model === 'rules' ? 'rules' : 'AI'})</span></p>}
            {c.change_request && <p className="rounded-xl bg-[#F1F5F9] p-3 text-xs text-[#334155]"><strong>Driver asks:</strong> {c.change_request}</p>}
            <div className="grid grid-cols-3 gap-2">
              {photos.map((p) => (
                <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="group overflow-hidden rounded-xl border border-[#E2E8F0]" title={p.ai_notes}>
                  <div className="relative h-20 bg-[#F8FAFC]">
                    {p.url && /\.(jpe?g|png|webp|gif|heic)$/i.test(p.storage_path) ? <img src={p.url} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-[#CBD5E1]"><FileCheck2 size={22} /></div>}
                    <span className={`absolute right-1 top-1 h-2.5 w-2.5 rounded-full ${p.review_status === 'passed' ? 'bg-[#10B981]' : p.review_status === 'needs_review' ? 'bg-[#F59E0B]' : 'bg-[#94A3B8]'}`} />
                  </div>
                  <p className="truncate px-2 py-1 text-[11px] font-semibold text-[#334155]">{PHOTO_LABELS[p.photo_type] ?? p.photo_type}</p>
                </a>
              ))}
            </div>
            <div><p className="mb-2 text-[12px] font-semibold text-[#5B6B82]">Papers sent by the driver</p><PersonPapers userId={c.driver_id} /></div>
            <button onClick={() => printDossier(c, steps, photos)} className="flex items-center gap-1.5 text-xs font-semibold text-[#047857] hover:underline"><Download size={13} /> Download dossier</button>

            {c.status === 'in_progress' && (
              <div className="space-y-2 rounded-2xl border border-[#E2E8F0] p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Next: {STEP_LABELS[step]?.title ?? step}</p>
                {(step === 'ai_check' || step === 'platform_review' || step === 'sent_to_authority' || step === 'authority_review') && (
                  <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} rows={2} placeholder={step === 'authority_review' ? 'Note (optional)' : 'Note for the driver / authority (required to request changes)'} className={field} />
                )}
                {step === 'ai_check' && (
                  <div className="flex flex-wrap gap-2">
                    <button onClick={runAi} disabled={busy} className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold"><Bot size={14} /> Run AI check</button>
                    <button onClick={approveAndSend} disabled={busy} className="flex items-center gap-1.5 rounded-xl bg-[#047857] px-3 py-2 text-xs font-semibold text-white"><Send size={14} /> Approve & send to authority</button>
                    <button onClick={requestChanges} disabled={busy} className="rounded-xl border border-[#FDE68A] px-3 py-2 text-xs font-semibold text-[#B45309]">Request changes</button>
                  </div>
                )}
                {step === 'platform_review' && (
                  <div className="flex flex-wrap gap-2">
                    <button onClick={approveAndSend} disabled={busy} className="flex items-center gap-1.5 rounded-xl bg-[#047857] px-3 py-2 text-xs font-semibold text-white"><Send size={14} /> Approve & send to authority</button>
                    <button onClick={requestChanges} disabled={busy} className="rounded-xl border border-[#FDE68A] px-3 py-2 text-xs font-semibold text-[#B45309]">Request changes</button>
                  </div>
                )}
                {step === 'sent_to_authority' && (
                  <>
                    {sendStep?.note && <p className="text-xs text-[#B45309]">{sendStep.note}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button onClick={approveAndSend} disabled={busy} className="flex items-center gap-1.5 rounded-xl bg-[#047857] px-3 py-2 text-xs font-semibold text-white"><Send size={14} /> Send again</button>
                      <button onClick={markSent} disabled={busy} className="rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold">Mark as delivered by hand</button>
                    </div>
                  </>
                )}
                {step === 'authority_review' && (
                  <>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Authority reference no. *" className={field} />
                      <label className="text-[12px] text-[#5B6B82]">Valid until (default 12 months)<input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={field} /></label>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => decide(true)} disabled={busy || reference.trim().length < 3} className="flex items-center gap-1.5 rounded-xl bg-[#047857] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Landmark size={14} /> Approved by the authority</button>
                      <button onClick={() => decide(false)} disabled={busy || reference.trim().length < 3} className="rounded-xl border border-[#FECACA] px-3 py-2 text-xs font-semibold text-[#B91C1C] disabled:opacity-50">Not approved</button>
                    </div>
                  </>
                )}
              </div>
            )}
            {c.status === 'approved' && c.change_request && (
              <button onClick={unlock} disabled={busy} className="flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white"><Unlock size={14} /> Unlock for this change</button>
            )}
            {busy && <p className="flex items-center gap-2 text-xs text-[#5B6B82]"><Loader2 size={14} className="animate-spin" /> Working…</p>}
            {msg && <p role="status" className="rounded-xl bg-[#F8FAFC] p-3 text-xs font-semibold text-[#334155]">{msg}</p>}
          </div>
        </div>
      )}
    </Card>
  );
}
