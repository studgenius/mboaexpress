// The side window of an incident: the exact moment, the tape around it, the device it may come from, the report.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Ban, Car, Check, FileText, Loader2, MapPin, Monitor, Phone, Smartphone, UserX, Wallet, X } from 'lucide-react';
import { language, translate } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { between, gather, lasting, nameOf, offset, place, report, story, suspect, tell, WHY, type CaseData, type Device, type Kind, type Tone } from '@/lib/case';
import { approxArea } from '@/lib/device';
import { job } from '@/lib/jobs';
import { formatMoney } from '@/lib/money';
import { printPage } from '@/lib/print';

export const TONES: Record<Tone, string> = { trip: '#4B8BF4', money: '#C98A12', device: '#9B73F0', alarm: '#E0603F', team: '#19A97B' };
const NAMES: Record<Tone, string> = { alarm: 'Alarms', trip: 'Trips', money: 'Money', device: 'Devices', team: 'Team' };
export const SEV = { critical: { label: 'Critical', c: '#F0845C' }, high: { label: 'High', c: '#F0845C' }, medium: { label: 'Medium', c: '#E9C46A' }, low: { label: 'Low', c: '#8FA79C' } } as const;
const locale = () => (language() === 'fr' ? 'fr-FR' : 'en-GB');
export const when = (d: string, sec = false) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) }).format(new Date(d));
export const field = 'min-h-[46px] w-full min-w-0 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
export const green = 'inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-50';
export const plain = 'inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#0F172A] disabled:opacity-50';
const red = 'inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-4 text-sm font-semibold text-white disabled:opacity-50';
const danger = 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#FECACA] bg-white px-3.5 text-[13px] font-semibold text-[#B91C1C] disabled:opacity-50';

/** The window itself: from the side on a computer, from below on a phone. */
export function SideWindow({ title, head, children, footer, onClose }: { title: string; head: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null, was = document.body.style.overflow; box.current?.focus(); document.body.style.overflow = 'hidden';
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !box.current) return;
      const all = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, textarea, select, summary')], a = document.activeElement;
      if (e.shiftKey && (a === all[0] || a === box.current)) { e.preventDefault(); all[all.length - 1]?.focus(); } else if (!e.shiftKey && a === all[all.length - 1]) { e.preventDefault(); all[0]?.focus(); }
    };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = was; back?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-[1100] flex justify-end bg-[#06120D]/55 backdrop-blur-[2px]" onClick={onClose}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="mt-auto flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-[#FDFBF4] shadow-2xl outline-none animate-[slidein_.22s_ease-out] sm:mt-0 sm:h-full sm:max-h-none sm:max-w-[640px] sm:rounded-none sm:rounded-l-3xl">
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <div className="obs relative px-5 pb-5 pt-5 sm:px-6"><button onClick={onClose} aria-label="Close" className="obs-glass absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full"><X size={18} /></button>{head}</div>
          <div className="space-y-6 px-5 py-5 sm:px-6">{children}</div>
        </div>
        {footer && <div className="border-t border-[#ECE8DD] bg-white px-5 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 sm:px-6">{footer}</div>}
      </div>
    </div>
  );
}
export const Part = ({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) => <section><h3 className="text-[15px] font-semibold text-[#0F172A]">{title}</h3>{note && <p className="mt-0.5 text-xs text-[#5B6B82]">{note}</p>}<div className="mt-2.5">{children}</div></section>;

/** Opens a file from anywhere in a page. */
const Opener = createContext<(k: Kind, id: string) => void>(() => undefined);
export const useCase = () => useContext(Opener);
export function CaseDesk({ children, actions, onChanged }: { children: React.ReactNode; actions?: (c: CaseData, again: () => Promise<void>, close: () => void) => React.ReactNode; onChanged?: () => void }) {
  const [at, setAt] = useState<{ k: Kind; id: string } | null>(null);
  const open = useCallback((k: Kind, id: string) => setAt({ k, id }), []);
  return <Opener.Provider value={open}>{children}{at && <CaseFile key={at.id} kind={at.k} id={at.id} actions={actions} onChanged={onChanged} onClose={() => setAt(null)} />}</Opener.Provider>;
}

/** The tape: the moment in the middle, a finger slides along it. */
function Tape({ c, at, onAt }: { c: CaseData; at: number; onAt: (i: number) => void }) {
  const box = useRef<HTMLDivElement>(null), steps = useMemo(() => gather(c.trail), [c.trail]);
  const past = c.kind === 'person', xs = steps.map((s) => (past ? Math.min(1, Math.max(0, between(c.from, s.at) / Math.max(1, between(c.from, c.to)))) : place(s.at, c.at, c.from, c.to))), lanes: Tone[] = ['alarm', 'trip', 'money', 'device', 'team'];
  const tones = steps.map((s) => tell(s, formatMoney, translate).tone), used = lanes.filter((l) => tones.includes(l));
  const pick = (e: React.PointerEvent) => { const r = box.current?.getBoundingClientRect(); if (!r || !steps.length) return; const x = (e.clientX - r.left) / r.width; let best = 0; xs.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(xs[best] - x)) best = i; }); onAt(best); };
  const row = 24, h = Math.max(1, used.length) * row + 8, s = steps[at], say = s && tell(s, formatMoney, translate);
  return (
    <div className="mt-4">
      <div className="mb-1 flex justify-between text-[11px] text-[#9FB5AB]"><span>{offset(c.from, c.at)}</span>{c.kind !== 'person' && <span className="font-semibold text-[#E9C46A]">The moment</span>}<span>{c.kind === 'person' ? 'Now' : offset(c.to, c.at)}</span></div>
      <div ref={box} role="slider" tabIndex={0} aria-label="Slide along the minutes" aria-valuemin={1} aria-valuemax={Math.max(1, steps.length)} aria-valuenow={at + 1} aria-valuetext={s ? `${when(s.at)} ${translate(say!.what)}` : ''} onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d && steps.length) { e.preventDefault(); onAt(Math.min(steps.length - 1, Math.max(0, at + d))); } }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pick(e); }} onPointerMove={(e) => { if (e.buttons) pick(e); }} className="obs-glass relative cursor-ew-resize touch-pan-y select-none rounded-2xl outline-offset-2" style={{ height: h + 8 }}>
        {!past && <><span className="absolute inset-y-0 left-1/2 w-px bg-[#E9C46A]" /><span className="obs-breathe absolute inset-y-0 left-1/2 w-16 -translate-x-1/2 bg-[radial-gradient(closest-side,rgba(233,196,106,.28),transparent)]" /></>}
        {used.map((l, i) => <span key={l} className="absolute inset-x-3 h-px bg-white/[.07]" style={{ top: 8 + i * row + row / 2 }} />)}
        {s && <span className="absolute inset-y-1 w-[2px] rounded bg-white/80 transition-[left] duration-150" style={{ left: `calc(12px + (100% - 24px) * ${xs[at]})` }} />}
        {steps.map((x, i) => { const size = i === at ? 14 : x.hot ? 10 : 7; return <span key={i} className="absolute rounded-full transition-all" style={{ left: `calc(12px + (100% - 24px) * ${xs[i]})`, top: 8 + used.indexOf(tones[i]) * row + row / 2, width: size, height: size, transform: 'translate(-50%,-50%)', background: TONES[tones[i]], boxShadow: i === at ? '0 0 0 3px #0b1a15, 0 0 0 5px #fff' : '0 0 0 1.5px #0b1a15' }} />; })}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#C7D6CE]">{used.map((l) => <span key={l} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: TONES[l] }} />{NAMES[l]}</span>)}</div>
      {s && say && <div aria-live="polite" className="obs-glass mt-3 rounded-2xl px-4 py-3"><p className="text-[13px] text-[#E9C46A]"><span className="font-semibold tabular-nums">{offset(s.at, c.at) === '0' ? 'At that moment' : offset(s.at, c.at)}</span> <span className="ml-1 text-[#9FB5AB]">{when(s.at, true)}</span></p><p className="mt-0.5 text-[15px] font-semibold">{say.what}{s.n > 1 && <span className="ml-1.5 text-[#9FB5AB]">×{s.n}</span>}</p>{say.more && <p className="text-[13px] text-[#C7D6CE]">{say.more}</p>}</div>}
    </div>
  );
}

function Devices({ c, again }: { c: CaseData; again: () => Promise<void> }) {
  const first = suspect(c.devices), [ask, setAsk] = useState<{ d: Device; all: boolean } | null>(null), [why, setWhy] = useState(''), [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; t: string } | null>(null), [more, setMore] = useState(false);
  const go = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); setSaid(null); try { await fn(); setAsk(null); await again(); setSaid({ ok: true, t: ok }); } catch (e) { setSaid({ ok: false, t: (e as Error).message }); } setBusy(false); };
  const list = more ? c.devices : c.devices.slice(0, 3);
  if (!c.devices.length) return <p className="text-sm text-[#5B6B82]">No device is known for this account.</p>;
  return (
    <div className="space-y-2.5">
      {said && <p role="status" className={`rounded-xl px-3.5 py-2.5 text-[13px] font-semibold ${said.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{said.t}</p>}
      {list.map((d) => { const cut = d.status === 'blocked', main = first?.id === d.id, Icon = d.form === 'computer' ? Monitor : Smartphone, tone = d.doubt >= 60 ? '#B91C1C' : d.doubt >= 35 ? '#B45309' : '#047857'; return (
        <div key={d.id} className={`rounded-2xl border bg-white p-3.5 ${cut ? 'border-dashed border-[#CBD5E1]' : main ? 'border-[#E9B4A0]' : 'border-[#ECE8DD]'}`}>
          <div className="flex items-start gap-3">
            <span className="relative flex h-12 w-12 shrink-0 items-center justify-center"><svg viewBox="0 0 48 48" className="absolute inset-0 -rotate-90" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="none" stroke="#F1EEE5" strokeWidth="3.5" /><circle cx="24" cy="24" r="21" fill="none" stroke={cut ? '#94A3B8' : tone} strokeWidth="3.5" strokeLinecap="round" pathLength={100} strokeDasharray={`${Math.max(1, d.doubt)} 100`} /></svg>{cut ? <Ban size={18} className="text-[#64748B]" /> : <Icon size={18} className="text-[#0F172A]" />}</span>
            <div className="min-w-0 flex-1"><p translate="no" className="truncate text-sm font-semibold text-[#0F172A]">{d.label}</p>
              <p className="text-xs text-[#5B6B82]"><span>{`First seen ${when(d.first)}`}</span> · <span>{`${d.visits} ${d.visits === 1 ? 'visit' : 'visits'}`}</span>{approxArea(d.lat, d.lng) && <> · <span>{approxArea(d.lat, d.lng)!.replace(/^near /, 'Approximate area: ')}</span></>}</p>
              {cut ? <p className="mt-1 text-xs font-semibold text-[#475569]">Isolated{d.reason && <span className="font-normal"> · {d.reason}</span>}</p> : d.why.length > 0 && <p className="mt-1.5 flex flex-wrap gap-1.5">{d.why.map((w) => <span key={w} className="rounded-full bg-[#F6F3EA] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">{WHY[w] ?? w}</span>)}</p>}</div>
            {!cut && <span className="shrink-0 text-right"><b className="block text-base tabular-nums" style={{ color: tone }}>{d.doubt}</b><span className="text-[11px] text-[#5B6B82]">Suspicion</span></span>}
          </div>
          {ask?.d.id === d.id ? <div className="mt-3 rounded-xl bg-[#FEF7F4] p-3"><p className="text-[13px] text-[#7F1D1D]">{cut ? 'It will be able to sign in again.' : ask.all ? `It will be signed out of its ${d.accounts} accounts at once.` : 'It will be signed out at once. The other devices of the account keep working.'}</p>
              <input autoFocus aria-label="Why? (kept in the file)" placeholder="Why? (kept in the file)" value={why} onChange={(e) => setWhy(e.target.value.slice(0, 300))} className={`${field} mt-2`} />
              <div className="mt-2 flex gap-2"><button onClick={() => setAsk(null)} className={`${plain} flex-1`}>Cancel</button><button disabled={busy || why.trim().length < 5} onClick={() => void go(() => (cut ? job('admin_unblock_device', { p_device: d.id, p_reason: why }) : job('admin_block_device', { p_device: d.id, p_scope: ask.all ? 'all_accounts' : 'account', p_reason: why })), cut ? 'Device released.' : 'Device isolated and signed out.')} className={`${cut ? green : red} flex-1`}>{busy && <Loader2 size={15} className="animate-spin" />}{cut ? 'Release' : 'Isolate'}</button></div></div>
            : <div className="mt-3 flex flex-wrap gap-2">{cut ? <button onClick={() => { setWhy(''); setAsk({ d, all: false }); }} className={plain}>Release the device</button> : <><button onClick={() => { setWhy(`${c.ref}: ${translate(nameOf(c.type))}`); setAsk({ d, all: false }); }} className={danger}><Ban size={15} /> Isolate this device</button>{d.accounts > 1 && <button onClick={() => { setWhy(`${c.ref}: ${translate(nameOf(c.type))}`); setAsk({ d, all: true }); }} className={danger}>{`On its ${d.accounts} accounts`}</button>}</>}</div>}
        </div>); })}
      {c.devices.length > 3 && <button onClick={() => setMore(!more)} className="min-h-[44px] text-[13px] font-semibold text-[#047857]">{more ? 'Show less' : `Show the ${c.devices.length} devices`}</button>}
      <p className="text-xs text-[#5B6B82]">The score adds up the signs shown. It is a help, not a proof.</p>
    </div>
  );
}

function Account({ c, again }: { c: CaseData; again: () => Promise<void> }) {
  const [ask, setAsk] = useState(false), [why, setWhy] = useState(''), [bad, setBad] = useState(''), w = c.who;
  if (!w?.id || w.role === 'admin') return null;
  const go = async () => { setBad(''); try { if (w.isolated) await job('release_user', { p_isolation: w.isolation }); else await job('isolate_user', { p_user: w.id, p_reason: why, p_severity: 'high' }); setAsk(false); await again(); } catch (e) { setBad((e as Error).message); } };
  return ask ? <div className="mt-3 rounded-xl bg-[#FEF7F4] p-3"><p className="text-[13px] text-[#7F1D1D]">{w.isolated ? 'The person will be able to use the app again.' : 'No booking, payment, top-up or job until you release the account. SOS keeps working.'}</p>{!w.isolated && <input autoFocus aria-label="Why? (kept in the file)" placeholder="Why? (kept in the file)" value={why} onChange={(e) => setWhy(e.target.value.slice(0, 300))} className={`${field} mt-2`} />}{bad && <p role="alert" className="mt-2 text-[13px] font-semibold text-[#B91C1C]">{bad}</p>}<div className="mt-2 flex gap-2"><button onClick={() => setAsk(false)} className={`${plain} flex-1`}>Cancel</button><button disabled={!w.isolated && why.trim().length < 5} onClick={() => void go()} className={`${w.isolated ? green : red} flex-1`}>{w.isolated ? 'Release' : 'Isolate'}</button></div></div>
    : <button onClick={() => { setWhy(`${c.ref}: ${translate(nameOf(c.type))}`); setAsk(true); }} className={`${w.isolated ? plain : danger} mt-3`}><UserX size={15} /> {w.isolated ? 'Release the account' : 'Isolate the whole account'}</button>;
}

const Person = ({ w }: { w: NonNullable<CaseData['who']> }) => <div className="flex min-h-[60px] items-center gap-3 py-2"><span className="min-w-0 flex-1"><span className="block text-xs text-[#5B6B82]">{w.role === 'driver' ? 'Driver' : w.role === 'admin' ? 'Team' : w.role === 'business' ? 'Business' : 'Passenger'}{w.isolated && <b className="ml-1.5 text-[#B91C1C]">Account isolated</b>}</span><span translate="no" className="block truncate text-sm font-semibold text-[#0F172A]">{[w.name, w.plate].filter(Boolean).join(' · ')}</span>{w.since && <span className="block text-xs text-[#5B6B82]"><span>{`${w.trips ?? 0} trips`}</span>{w.rating ? <span>{` · ${w.rating} / 5`}</span> : null} · <span>{`here since ${new Intl.DateTimeFormat(locale(), { month: 'short', year: 'numeric' }).format(new Date(w.since))}`}</span></span>}</span>{w.phone && <a href={`tel:${w.phone.replace(/ /g, '')}`} aria-label={`Call ${w.name}`} className={plain}><Phone size={15} /><span>Call</span></a>}</div>;

function CaseFile({ kind, id, actions, onChanged, onClose }: { kind: Kind; id: string; actions?: (c: CaseData, again: () => Promise<void>, close: () => void) => React.ReactNode; onChanged?: () => void; onClose: () => void }) {
  const { profile } = useAuth(), [c, setC] = useState<CaseData | null>(null), [bad, setBad] = useState(''), [at, setAt] = useState(0), [all, setAll] = useState(false);
  const load = useCallback(async () => { try { const d = await job<CaseData>('admin_case', { p_kind: kind, p_id: id }); setC(d); return d; } catch (e) { setBad((e as Error).message); return null; } }, [kind, id]);
  useEffect(() => { void load().then((d) => { if (!d) return; const s = gather(d.trail); let best = 0; s.forEach((x, i) => { if (Math.abs(between(d.at, x.at)) < Math.abs(between(d.at, s[best].at))) best = i; }); setAt(best); }); }, [load]);
  const again = useCallback(async () => { await load(); onChanged?.(); }, [load, onChanged]);
  if (!c) return <SideWindow title="Incident file" onClose={onClose} head={<div className="flex h-40 items-center justify-center">{bad ? <p role="alert" className="px-10 text-center text-sm font-semibold">{bad}</p> : <Loader2 className="animate-spin" aria-label="Loading" />}</div>}>{null}</SideWindow>;
  const steps = gather(c.trail), sev = SEV[c.severity] ?? SEV.low, near = steps.map((s, i) => ({ s, i })), cut = 12, from = Math.max(0, Math.min(at - 5, steps.length - cut)), shown = all ? near : near.slice(from, from + cut), done = c.status === 'resolved' || c.status === 'closed';
  const facts: [string, string][] = [];
  if (kind === 'sos') { facts.push(['Taken after', c.taken_at ? lasting(between(c.at, c.taken_at)) : '–'], ['Closed after', c.closed_at ? lasting(between(c.at, c.closed_at)) : '–'], ['Texts sent', String(c.texts ?? 0)]); }
  if (kind === 'event') facts.push(['Times', String(c.times ?? 1)], ['Same alarm, 30 days', String(c.alike ?? 0)], ['Accounts', String(c.alike_people ?? 0)]);
  if (kind === 'complaint') facts.push(['Waiting', lasting(between(c.sent_at ?? c.at, c.closed_at ?? new Date().toISOString()))], ['Other complaints', String(c.alike ?? 0)], ['Trips', String(c.who?.trips ?? 0)]);
  if (kind === 'person') facts.push(['Trips', String(c.who?.trips ?? 0)], ['Complaints', String(c.complaints ?? 0)], ['Alarms, 30 days', String(c.alarms ?? 0)]);
  if (kind === 'driver' && c.stats) facts.push(['Not done', `${c.stats.pct}%`], ['Trips counted', String(c.stats.total)], ['Outside signs', String((c.stats.seen ?? 0) + (c.stats.asked ?? 0))]);
  const print = () => printPage(report(c, { t: translate, when: (d) => when(d, true), money: formatMoney, author: profile?.full_name ?? 'MboaExpress', now: new Date().toISOString() }), c.ref);
  const top = Math.max(1, ...(c.days ?? []).map(([, a, b]) => a + b));
  return (
    <SideWindow title={c.ref} onClose={onClose} footer={<div className="flex gap-2"><button onClick={print} className={`${plain} flex-1`}><FileText size={16} /> Print the report</button><button onClick={onClose} className={`${green} flex-1`}>Done</button></div>}
      head={<><div className="flex flex-wrap items-center gap-2 pr-12 text-xs"><span translate="no" className="font-semibold tracking-wide text-[#C7D6CE]">{c.ref}</span>{kind !== 'person' && <span className="flex items-center gap-1.5 rounded-full px-2 py-0.5 font-semibold" style={{ color: sev.c, boxShadow: `inset 0 0 0 1px ${sev.c}66` }}>{c.severity !== 'low' && <AlertTriangle size={12} />}{sev.label}</span>}{done && <span className="flex items-center gap-1 rounded-full bg-[#19A97B]/25 px-2 py-0.5 font-semibold text-[#6EE7B7]"><Check size={12} /> Closed</span>}</div>
        <h2 className="mt-2 pr-8 font-display text-xl font-semibold leading-snug">{c.title ?? nameOf(c.type)}</h2><p className="mt-1 text-[13px] text-[#C7D6CE]">{kind === 'person' ? 'The last 30 days' : when(c.at, true)}</p>
        <dl className="mt-3 grid grid-cols-3 gap-2">{facts.map(([l, v]) => <div key={l} className="obs-glass rounded-xl px-3 py-2"><dt className="text-[11px] leading-tight text-[#9FB5AB]">{l}</dt><dd className="mt-0.5 text-[15px] font-semibold tabular-nums">{v}</dd></div>)}</dl>
        {steps.length > 0 && <Tape c={c} at={Math.min(at, steps.length - 1)} onAt={setAt} />}</>}>
      <Part title="In short"><p className="space-x-1 text-[15px] leading-relaxed text-[#334155]">{story(c).map((s) => <span key={s}>{s}</span>)}</p>{c.text && <p className="mt-2.5 whitespace-pre-line border-l-[3px] border-[#C9A227] pl-3 text-sm text-[#334155]">{c.text}</p>}{c.advice && !done && <p className="mt-2.5 rounded-xl bg-[#ECFDF5] p-3 text-[13px] text-[#065F46]">{c.advice}</p>}{c.reply && <p className="mt-2.5 rounded-xl bg-white p-3 text-[13px] text-[#334155] ring-1 ring-[#ECE8DD]"><b>Reply sent</b><br />{c.reply}</p>}</Part>
      {actions?.(c, again, onClose)}
      {c.days && <Part title="Last 30 days" note="Green: trips done. Red: trips not done."><div className="flex h-24 items-end gap-[3px]" role="img" aria-label={`${c.days.reduce((n, d) => n + d[1], 0)} trips done, ${c.days.reduce((n, d) => n + d[2], 0)} not done`}>{c.days.map(([d, a, b]) => <span key={d} title={`${d}: ${a} / ${b}`} className="flex h-full flex-1 flex-col justify-end gap-[2px]"><span className="rounded-t bg-[#C2492A]" style={{ height: `${(b / top) * 100}%` }} /><span className="bg-[#19A97B]" style={{ height: `${Math.max(a ? 2 : 1, (a / top) * 100)}%`, opacity: a ? 1 : 0.25 }} /></span>)}</div></Part>}
      <Part title={kind === 'person' ? 'The last events' : 'What happened, minute by minute'}>{steps.length === 0 ? <p className="text-sm text-[#5B6B82]">Nothing else is written for this moment.</p> : <><ol className="relative ml-[7px] border-l border-[#E4DFD0]">{(kind === 'person' ? [...shown].reverse() : shown).map(({ s, i }) => { const x = tell(s, formatMoney, translate), on = i === at; return <li key={i}><button onClick={() => setAt(i)} aria-pressed={on} className={`relative flex min-h-[48px] w-full items-start gap-3 rounded-r-xl py-2 pl-5 pr-2 text-left ${on ? 'bg-[#F6F0DB]' : ''}`}><span className="absolute -left-[6px] top-[15px] h-[11px] w-[11px] rounded-full ring-[3px] ring-[#FDFBF4]" style={{ background: TONES[x.tone] }} /><span className="min-w-0 flex-1"><span className={`block text-sm font-semibold ${x.tone === 'alarm' ? 'text-[#A33A1B]' : 'text-[#0F172A]'}`}>{x.what}{s.n > 1 && <span className="ml-1.5 font-normal text-[#5B6B82]">×{s.n}</span>}</span>{x.more && <span className="block break-words text-[13px] text-[#5B6B82]">{x.more}</span>}</span><span className="shrink-0 text-right text-xs tabular-nums text-[#5B6B82]"><span className="block font-semibold text-[#475569]">{offset(s.at, c.at) === '0' ? <span className="text-[#8A6D0B]">The moment</span> : offset(s.at, c.at)}</span>{when(s.at)}</span></button></li>; })}</ol>{steps.length > cut && <button onClick={() => setAll(!all)} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#047857]">{all ? 'Show less' : `Show the ${steps.length} facts`}</button>}</>}</Part>
      <Part title="People"><div className="divide-y divide-[#F1EEE5] rounded-2xl border border-[#ECE8DD] bg-white px-3.5">{c.who ? <Person w={c.who} /> : <p className="py-3 text-sm text-[#5B6B82]">No account is tied to this incident.</p>}{c.other && <Person w={c.other} />}{c.ride && <div className="flex min-h-[56px] items-center gap-3 py-2 text-sm"><Car size={17} className="shrink-0 text-[#4B8BF4]" /><span className="min-w-0 flex-1"><span translate="no" className="block font-semibold">{c.ride.from} → {c.ride.to}</span></span><span className="flex items-center gap-1.5 text-[13px] text-[#5B6B82]"><Wallet size={14} />{formatMoney(c.ride.fare)}</span></div>}{c.lat != null && c.lng != null && <a href={`https://www.google.com/maps/search/?api=1&query=${c.lat},${c.lng}`} target="_blank" rel="noreferrer" className="flex min-h-[50px] items-center gap-3 text-sm font-semibold"><MapPin size={17} className="text-[#B91C1C]" /> See the position</a>}</div><Account c={c} again={again} /></Part>
      <Part title="Devices of the account" note="Which phone or computer was used, and how suspicious it looks at that moment."><Devices c={c} again={again} /></Part>
    </SideWindow>
  );
}
