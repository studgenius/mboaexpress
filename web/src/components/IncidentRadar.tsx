// When did it happen? Every incident on one tape, a lane for each family. A tap opens its file.
import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { translate } from '@/i18n';
import { job } from '@/lib/jobs';
import { SEV, useCase, when } from '@/components/CaseFile';

export interface Blip { id: string; at: string; severity: 'low' | 'medium' | 'high' | 'critical'; lane: string; label: string; text: string; times: number; open: boolean; user: string | null }
const DOT = { critical: '#F0845C', high: '#F0845C', medium: '#E9C46A', low: '#7C948A' };

export function IncidentRadar({ blips, days }: { blips: Blip[]; days: number }) {
  const openCase = useCase(), [span, setSpan] = useState<number>(Math.min(7, days)), [on, setOn] = useState<string | null>(null), now = Date.now(), spans = [1, 7, 30, 90].filter((d) => d <= Math.max(days, 1));
  const list = useMemo(() => blips.filter((b) => new Date(b.at).getTime() > now - span * 86_400_000), [blips, span]); // eslint-disable-line react-hooks/exhaustive-deps
  const lanes = useMemo(() => { const n = new Map<string, number>(); list.forEach((b) => n.set(b.lane, (n.get(b.lane) ?? 0) + 1)); return [...n].sort((a, b) => b[1] - a[1]); }, [list]);
  const x = (at: string) => 1 - (now - new Date(at).getTime()) / (span * 86_400_000), rank = { critical: 0, high: 1, medium: 2, low: 3 };
  const urgent = list.filter((b) => b.open).sort((a, b) => rank[a.severity] - rank[b.severity] || (a.at < b.at ? 1 : -1)).slice(0, 4), seen = list.find((b) => b.id === on) ?? null;
  const ticks = span === 1 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];
  return (
    <section className="obs mb-5 overflow-hidden rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-[17px] font-semibold">When did it happen?</h2><p className="text-[13px] text-[#C7D6CE]">Each dot is an incident. Touch it to open its file.</p></div>
        <div className="obs-glass flex rounded-full p-1">{spans.map((d) => <button key={d} onClick={() => { setSpan(d); setOn(null); }} aria-pressed={span === d} className={`min-h-[36px] rounded-full px-3 text-xs font-semibold ${span === d ? 'bg-white text-[#0B1A15]' : 'text-[#C7D6CE]'}`}>{d === 1 ? '24 h' : `${d} days`}</button>)}</div></div>
      {list.length === 0 ? <p className="flex items-center gap-2 py-8 text-sm text-[#C7D6CE]"><ShieldCheck size={18} className="text-[#34D399]" /> No incident in this period.</p> : <>
        <div className="mt-4 space-y-1.5">{lanes.map(([lane, n]) => <div key={lane}><div className="flex items-baseline justify-between text-xs"><span className="font-semibold text-[#DCE7E1]">{lane}</span><span className="tabular-nums text-[#9FB5AB]">{n}</span></div>
          <div className="relative h-10 border-b border-white/10">{list.filter((b) => b.lane === lane).map((b) => { const size = 9 + Math.min(9, Math.log2(b.times + 1) * 2.5) + (b.severity === 'critical' ? 4 : 0), me = on === b.id; return <button key={b.id} onMouseEnter={() => setOn(b.id)} onFocus={() => setOn(b.id)} onClick={() => openCase('event', b.id)} aria-label={`${translate(b.label)} ${when(b.at)}`} className="absolute top-0 flex h-10 w-6 -translate-x-1/2 items-center justify-center" style={{ left: `calc(10px + (100% - 20px) * ${x(b.at)})`, zIndex: me ? 3 : b.open ? 2 : 1 }}><span className="block rounded-full transition-transform" style={{ width: size, height: size, background: b.open ? DOT[b.severity] : 'transparent', border: `2px solid ${DOT[b.severity]}`, opacity: b.open ? 1 : 0.55, transform: me ? 'scale(1.5)' : undefined, boxShadow: '0 0 0 1.5px #0b1a15' }} /></button>; })}</div></div>)}</div>
        <div className="mt-1.5 flex justify-between text-[11px] tabular-nums text-[#9FB5AB]">{ticks.map((t) => <span key={t}>{t === 1 ? 'Now' : when(new Date(now - (1 - t) * span * 86_400_000).toISOString())}</span>)}</div>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#C7D6CE]"><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#F0845C]" />High or critical</span><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#E9C46A]" />Medium</span><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#7C948A]" />Low</span><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-2 border-[#9FB5AB]" />Closed</span></p>
        {seen && <p className="obs-glass mt-3 hidden rounded-xl px-4 py-2.5 text-[13px] sm:block"><b>{seen.label}</b> <span className="text-[#9FB5AB]">{when(seen.at, true)}</span> <span className="block text-[#DCE7E1]">{seen.text}</span></p>}
        {urgent.length > 0 && <div className="mt-5"><h3 className="text-[13px] font-semibold text-[#E9C46A]">To open first</h3><div className="mt-2 grid gap-2 md:grid-cols-2">{urgent.map((b) => <button key={b.id} onClick={() => openCase('event', b.id)} className="obs-glass flex min-h-[64px] items-center gap-3 rounded-2xl px-4 py-3 text-left"><span className="h-9 w-1 shrink-0 rounded-full" style={{ background: DOT[b.severity] }} /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{b.label}</span><span className="line-clamp-2 block text-[13px] text-[#C7D6CE]">{b.text}</span></span><span className="shrink-0 text-right text-[11px] text-[#9FB5AB]"><b className="block" style={{ color: SEV[b.severity].c }}>{SEV[b.severity].label}</b>{when(b.at)}</span></button>)}</div></div>}
      </>}
    </section>
  );
}

/** Isolation by the app itself: off until the team decides. */
export function AutoIsolate() {
  const [on, setOn] = useState<boolean | null>(null), [bad, setBad] = useState(''), [asked, setAsked] = useState(false);
  if (!asked) { setAsked(true); void job<boolean>('admin_auto_isolate', { p_on: null }).then(setOn, () => setOn(null)); }
  if (on === null) return null;
  const flip = async () => { setBad(''); try { setOn(await job<boolean>('admin_auto_isolate', { p_on: !on })); } catch (e) { setBad((e as Error).message); } };
  return <div className="mb-5 flex items-center gap-4 rounded-2xl border border-[#ECE8DD] bg-white p-4"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">Isolate a suspicious device by itself</p><p className="mt-0.5 text-[13px] text-[#5B6B82]">When a serious alarm rings and the suspicion reaches 80 out of 100, the app signs the device out and tells you. Never during a trip or an SOS.</p>{bad && <p role="alert" className="text-[13px] font-semibold text-[#B91C1C]">{bad}</p>}</div><button role="switch" aria-checked={on} aria-label="Isolate a suspicious device by itself" onClick={() => void flip()} className="flex h-11 w-14 shrink-0 items-center justify-center"><span className={`flex h-7 w-12 items-center rounded-full p-0.5 transition ${on ? 'bg-[#047857]' : 'bg-[#CBD5E1]'}`}><span className={`h-6 w-6 rounded-full bg-white shadow transition ${on ? 'translate-x-5' : ''}`} /></span></button></div>;
}
