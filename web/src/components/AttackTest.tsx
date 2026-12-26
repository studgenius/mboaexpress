// The monthly attack test (Admin › Scans & isolation): what the robot tried,
// what held, what got through. The robot itself is the Edge Function security-robot.
import { useCallback, useEffect, useState } from 'react';
import { Bug, Check, CircleHelp, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatRelative } from '@/lib/utils';
import { language } from '@/i18n';
import { Card, SectionHeader } from '@/components/ui';
import { Sentences } from '@/components/Sentences';

interface AttackCheck { id: string; area: string; title: string; severity: string; ok: boolean | null; detail?: string | null }
interface Test { id: string; status: 'running' | 'completed' | 'failed'; started_at: string; completed_at: string | null; anomalies_found: number; findings: AttackCheck[] | null; severity_summary: { passed?: number; failed?: number; not_tried?: number } | null; ai_summary: string | null; ai_model: string | null }

const AREAS: Record<string, string> = { settings: 'Locks of the database', visitor: 'A visitor without an account', customer: 'A dishonest customer', files: 'Papers and photos', site: 'The website', ai: 'The AI attacker' };

export function AttackTest() {
  const [tests, setTests] = useState<Test[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('security_scans').select('*').eq('scan_type', 'attack_test').order('started_at', { ascending: false }).limit(12);
    setTests((data as Test[]) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const running = tests?.[0]?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, [running, load]);

  const start = async () => {
    setBusy(true); setNotice('');
    const { error } = await supabase.functions.invoke('security-robot', { body: {} });
    if (error) {
      const status = (error as { context?: { status?: number } }).context?.status;
      setNotice(status === 429 ? 'A test ran a few minutes ago. Try again in 10 minutes.' : 'The test could not start. Try again.');
    }
    await load(); setBusy(false);
  };

  if (!tests) return null;
  const last = tests.find((t) => t.status === 'completed');
  const checks = last?.findings ?? [];
  const bad = checks.filter((c) => c.ok === false), open = checks.filter((c) => c.ok === null), held = checks.filter((c) => c.ok);
  const next = last?.completed_at ? new Date(new Date(last.completed_at).getTime() + 30 * 86400000) : null;

  return (
    <Card className="mb-5">
      <SectionHeader title="Attack test" subtitle="Once a month, a robot tries to break in with its own test accounts. It never touches a customer." />
      <div className="px-5 pb-5 pt-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {last ? (
            <div className="flex items-center gap-3">
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${bad.length ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{bad.length ? <ShieldAlert size={20} /> : <ShieldCheck size={20} />}</span>
              <div>
                <p className="text-sm font-semibold">{bad.length ? `Holes found: ${bad.length} in ${checks.length} checks` : open.length ? `Checks that held: ${held.length} of ${checks.length}` : `All ${checks.length} checks held`}</p>
                <p className="text-xs text-[#5B6B82]"><span>{formatRelative(last.started_at)}</span>{next && <> · <span>{`next test around ${next.toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long' })}`}</span></>}</p>
              </div>
            </div>
          ) : <p className="text-sm text-[#475569]">{running ? 'The first test is running.' : 'No test yet. The first one runs tonight, or start it now.'}</p>}
          <button onClick={start} disabled={busy || running} className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-60">
            {busy || running ? <Loader2 size={15} className="animate-spin" /> : <Bug size={15} />} {busy || running ? 'Attacking…' : 'Test now'}
          </button>
        </div>
        {notice && <p role="status" className="mt-3 rounded-lg bg-[#FFFBEB] p-3 text-sm text-[#92400E]">{notice}</p>}
        {tests[0]?.status === 'failed' && <p className="mt-3 rounded-lg bg-[#FFFBEB] p-3 text-sm text-[#92400E]">The last test could not run to the end. It starts again tonight.</p>}

        {[...bad, ...open].length > 0 && (
          <ul className="mt-4 divide-y divide-[#F1F5F9] rounded-xl border border-[#E2E8F0]">
            {[...bad, ...open].map((c) => (
              <li key={c.id} className="flex items-start gap-3 p-3.5">
                {c.ok === false ? <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[#B91C1C]" /> : <CircleHelp size={18} className="mt-0.5 shrink-0 text-[#B45309]" />}
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{c.title}</p>
                  <p className={`text-xs font-semibold ${c.ok === false ? 'text-[#B91C1C]' : 'text-[#B45309]'}`}>{c.ok === false ? (c.area === 'settings' ? 'This lock is open' : 'This attack got through') : 'Could not be tried this time'}</p>
                  {c.ok === false && c.detail && <p className="mt-0.5 break-words text-xs text-[#475569]" translate="no">{c.detail}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {held.length > 0 && (
          <details className="mt-4 rounded-xl border border-[#E2E8F0]">
            <summary className="flex min-h-[44px] cursor-pointer items-center px-4 text-sm font-semibold text-[#047857]">{`See the ${held.length} checks that held`}</summary>
            <div className="space-y-3 px-4 pb-4">
              {Object.entries(AREAS).map(([area, name]) => { const list = held.filter((c) => c.area === area); return list.length === 0 ? null : (
                <div key={area}><p className="text-xs font-semibold text-[#5B6B82]">{name}</p>
                  <ul className="mt-1 space-y-1">{list.map((c) => <li key={c.id} className="flex items-start gap-2 text-sm"><Check size={15} className="mt-0.5 shrink-0 text-[#047857]" /><span>{c.title}</span></li>)}</ul></div>); })}
            </div>
          </details>
        )}
        {last?.ai_summary && last.ai_model !== 'rules' && <p className="mt-4 rounded-lg bg-[#F8FAFC] p-3 text-sm leading-relaxed text-[#475569]"><Sentences text={last.ai_summary} /></p>}
        <p className="mt-4 text-xs leading-relaxed text-[#5B6B82]">{last && last.ai_model === 'rules' ? 'The AI attacker is off: it needs the ANTHROPIC_API_KEY secret in Supabase. The fixed attacks run without it. ' : ''}This robot does not replace a yearly test by an independent expert.</p>
      </div>
    </Card>
  );
}
