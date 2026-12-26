// Driver training: short lessons (video when the team has added one), a quiz
// graded on the server, and a certificate that raises the quality score.
import { useCallback, useEffect, useState } from 'react';
import { Award, BookOpen, CheckCircle2, Clock, Download, GraduationCap, Loader2, PlayCircle, RotateCcw, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Card } from '@/components/ui';
import { Drawer } from '@/components/Drawer';

export interface Module {
  id: string; slug: string; title: string; summary: string; video_url: string | null; duration_min: number; lesson: string[];
  audience: 'all' | 'moto' | 'car'; pass_mark: number; questions: { q: string; options: string[] }[];
  attempts: number; best_score: number; certified_at: string | null; certificate_no: string | null;
}

/** YouTube / Vimeo links play inside the page; other https links open as video. */
export function embedUrl(url: string): { kind: 'iframe' | 'video'; src: string } {
  const yt = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
  if (yt) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${yt[1]}?rel=0` };
  const vm = url.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (vm) return { kind: 'iframe', src: `https://player.vimeo.com/video/${vm[1]}` };
  return { kind: 'video', src: url };
}

function printCertificate(m: Module, name: string) {
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
  const date = new Date(m.certified_at ?? Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Certificate ${esc(m.certificate_no ?? '')}</title><style>
  body{font-family:Georgia,serif;margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#F8FAFC}
  .c{width:760px;padding:56px;border:10px solid #047857;outline:2px solid #FACC15;outline-offset:-22px;background:#fff;text-align:center;color:#0F172A}
  h1{font-size:34px;margin:8px 0 4px;letter-spacing:.02em}.k{font-family:Arial,sans-serif;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:#047857}
  .n{font-size:30px;margin:28px 0 6px;font-style:italic}.t{font-size:20px;margin:8px 0 26px}.f{font-family:Arial,sans-serif;font-size:12px;color:#64748B;margin-top:30px}
  @media print{body{background:#fff}}</style></head><body><div class="c"><div class="k">MboaExpress driver training</div><h1>Certificate of completion</h1>
  <p class="f" style="margin-top:6px">This certifies that</p><div class="n">${esc(name)}</div><p>has completed and passed</p><div class="t"><b>${esc(m.title)}</b></div>
  <p>on ${esc(date)}</p><div class="f">Certificate no. ${esc(m.certificate_no ?? '')} · Score ${m.best_score}% · Verify with MboaExpress support</div></div>
  <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
  w.document.close();
}

export function TrainingSection({ onChanged }: { onChanged?: () => void }) {
  const { profile } = useAuth();
  const [mods, setMods] = useState<Module[] | null>(null);
  const [open, setOpen] = useState<Module | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('training_catalog');
    setMods(error ? [] : (data as Module[]) ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!mods) return null;
  const vehicle = (profile?.vehicle_type ?? '').toLowerCase().includes('moto') ? 'moto' : 'car';
  const shown = mods.filter((m) => m.audience === 'all' || m.audience === vehicle);
  const done = shown.filter((m) => m.certified_at).length;

  return (
    <Card className="overflow-hidden lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#ECFDF5] via-[#F0FDFA] to-[#FFFBEB] px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#047857] text-white"><GraduationCap size={22} /></span>
          <div><p className="font-display text-lg font-semibold">Training & certificates</p><p className="text-xs text-[#475569]">Each certificate adds a point to your score (up to 5). About 5 minutes each.</p></div>
        </div>
        <div className="text-right"><p className="font-display text-2xl font-bold text-[#047857]">{done}/{shown.length}</p><p className="text-[12px] text-[#5B6B82]">certified</p></div>
      </div>
      <div className="grid gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((m) => (
          <button key={m.id} onClick={() => setOpen(m)} className={`group flex flex-col rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md ${m.certified_at ? 'border-[#A7F3D0] bg-[#F0FDF4]' : 'border-[#E2E8F0] bg-white'}`}>
            <div className="flex items-start justify-between gap-2">
              <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${m.certified_at ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{m.certified_at ? <Award size={17} /> : m.video_url ? <PlayCircle size={17} /> : <BookOpen size={17} />}</span>
              <span className="flex items-center gap-1 text-[11px] font-semibold text-[#5B6B82]"><Clock size={11} /> {m.duration_min} min</span>
            </div>
            <p className="mt-3 text-sm font-semibold text-[#0F172A]">{m.title}</p>
            <p className="mt-1 flex-1 text-[12px] leading-relaxed text-[#5B6B82]">{m.summary}</p>
            <p className={`mt-3 text-[12px] font-semibold ${m.certified_at ? 'text-[#047857]' : m.attempts ? 'text-[#B45309]' : 'text-[#475569]'}`}>
              {m.certified_at ? `Certified · ${m.certificate_no}` : m.attempts ? `Best score ${m.best_score}% · try again` : m.video_url ? 'Watch and take the quiz' : 'Read and take the quiz'}
            </p>
          </button>
        ))}
      </div>
      {open && <ModuleDrawer module={open} name={profile?.full_name ?? 'Driver'} onClose={() => setOpen(null)} onPassed={() => { load(); onChanged?.(); }} />}
    </Card>
  );
}

function ModuleDrawer({ module: m, name, onClose, onPassed }: { module: Module; name: string; onClose: () => void; onPassed: () => void }) {
  const [step, setStep] = useState<'learn' | 'quiz' | 'result'>(m.certified_at ? 'result' : 'learn');
  const [answers, setAnswers] = useState<(number | null)[]>(m.questions.map(() => null));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ score: number; passed: boolean; wrong: number[] } | null>(m.certified_at ? { score: m.best_score, passed: true, wrong: [] } : null);
  const [error, setError] = useState('');
  const [mod, setMod] = useState(m);

  const submit = async () => {
    setBusy(true); setError('');
    const { data, error: e } = await supabase.rpc('submit_training_quiz', { p_module: m.id, p_answers: answers });
    setBusy(false);
    if (e) { setError(e.message.includes('TOMORROW') ? 'Five tries today: come back tomorrow.' : 'Could not check your answers.'); return; }
    const r = data as { score: number; passed: boolean; wrong: number[] };
    setResult(r); setStep('result');
    if (r.passed) {
      const { data: cat } = await supabase.rpc('training_catalog');
      const fresh = ((cat as Module[]) ?? []).find((x) => x.id === m.id);
      if (fresh) setMod(fresh);
      onPassed();
    }
  };
  const video = mod.video_url ? embedUrl(mod.video_url) : null;

  return (
    <Drawer open onClose={onClose} wide title={mod.title} subtitle={`${mod.duration_min} min · pass mark ${mod.pass_mark}%`}
      footer={step === 'learn' ? <button onClick={() => setStep('quiz')} className="w-full rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white">I'm ready: take the quiz ({mod.questions.length} questions)</button>
        : step === 'quiz' ? <button onClick={submit} disabled={busy || answers.some((a) => a === null)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={15} className="animate-spin" />} Check my answers</button>
          : result?.passed ? <button onClick={() => printCertificate(mod, name)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white"><Download size={15} /> Download certificate</button>
            : <button onClick={() => { setAnswers(m.questions.map(() => null)); setStep('learn'); }} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white"><RotateCcw size={15} /> Review the lesson and try again</button>}>
      {step === 'learn' && (
        <div className="space-y-4">
          {video ? (
            <div className="overflow-hidden rounded-2xl bg-black">
              {video.kind === 'iframe'
                ? <iframe src={video.src} title={mod.title} className="aspect-video w-full" allow="accelerometer; encrypted-media; picture-in-picture" allowFullScreen loading="lazy" />
                : <video src={video.src} controls className="aspect-video w-full" />}
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-2xl bg-[#F8FAFC] p-4 text-xs text-[#5B6B82]"><PlayCircle size={20} className="shrink-0 text-[#5B6B82]" /> The video for this lesson is being prepared. Read the key points below: the quiz is based on them.</div>
          )}
          <p className="text-sm text-[#475569]">{mod.summary}</p>
          <ol className="space-y-2">
            {mod.lesson.map((point, i) => (
              <li key={i} className="flex gap-3 rounded-xl border border-[#F1F5F9] p-3 text-sm text-[#0F172A]"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ECFDF5] text-[12px] font-bold text-[#047857]">{i + 1}</span>{point}</li>
            ))}
          </ol>
        </div>
      )}
      {step === 'quiz' && (
        <div className="space-y-5">
          {mod.questions.map((q, i) => (
            <fieldset key={i}>
              <legend className="mb-2 text-sm font-semibold text-[#0F172A]">{i + 1}. {q.q}</legend>
              <div className="space-y-1.5">
                {q.options.map((o, j) => (
                  <label key={j} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition ${answers[i] === j ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'}`}>
                    <input type="radio" name={`q${i}`} checked={answers[i] === j} onChange={() => setAnswers((a) => a.map((x, k) => (k === i ? j : x)))} className="accent-[#047857]" />{o}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {error && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{error}</p>}
        </div>
      )}
      {step === 'result' && result && (
        <div className="space-y-4 text-center">
          <span className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${result.passed ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF2F2] text-[#DC2626]'}`}>{result.passed ? <Award size={30} /> : <XCircle size={30} />}</span>
          <p className="font-display text-2xl font-bold">{result.passed ? 'Certified!' : `${result.score}%: not yet`}</p>
          <p className="text-sm text-[#475569]">{result.passed ? `Well done. Certificate ${mod.certificate_no ?? ''} is saved and your quality score has gone up.` : `You need ${mod.pass_mark}%. Questions to review: ${result.wrong.map((w) => w + 1).join(', ')}.`}</p>
          {result.passed && <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[#047857]"><CheckCircle2 size={14} /> +1 point in Documents & training</p>}
        </div>
      )}
    </Drawer>
  );
}
