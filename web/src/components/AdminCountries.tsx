// Admin › Countries & rollout: prepare a new African country (checklist,
// settings, booking channels, emergency numbers) and move it from planned to
// pilot to live. Pilot and live countries are the ones users can pick.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Circle, Flag, Globe2, Loader2, MapPin, Pause, Plus, Rocket, Save, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { PageHeader, Card, EmptyState, Spinner } from '@/components/ui';
import { Drawer } from '@/components/Drawer';
import { CountryPrices } from '@/components/CountryPrices';
import { CountryServices } from '@/components/CountryServices';
import { WaitlistCard } from '@/components/WaitlistCard';
import { EuropePaymentsCard } from '@/components/EuropePayments';
import { CountryPapers } from '@/components/CountryPapers';
import { CountryRulesAdmin } from '@/components/CountryRules';

type Status = 'planned' | 'preparing' | 'pilot' | 'live' | 'paused';
interface Readiness {
  code: string; name: string; flag: string | null; status: Status; study?: boolean; cities: string[]; currency: string;
  target_launch: string | null; launched_at: string | null; tasks: number; done: number; required_open: number;
  by_area: Record<string, { done: number; total: number }>; users: number;
  channels: { whatsapp?: string; sms?: string; ussd?: string; phone?: string }; payment_methods: string[];
}
interface Task { id: string; area: string; title: string; required: boolean; done: boolean; note: string | null; done_at: string | null; sort: number }
interface Country {
  code: string; name: string; dial_code: string; currency_code: string; currency_symbol: string; currency_locale: string;
  payment_methods: string[]; primary_language: string; languages: string[]; flag_emoji: string | null; timezone: string;
  cities: string[]; channels: Readiness['channels']; emergency: { label: string; number: string }[];
  regulator: string | null; data_law: string | null; launch_notes: string | null; target_launch: string | null; launch_status: Status; is_default: boolean;
  data_authority: string | null; data_transfer_rule: string | null; data_authority_decision: string | null; data_hosting: string | null; database_ref: string | null; rollout_wave: number | null;
}

const STATUS: Record<Status, { label: string; chip: string; dot: string }> = {
  live: { label: 'Live', chip: 'bg-[#DCFCE7] text-[#15803D]', dot: 'bg-[#16A34A]' },
  pilot: { label: 'Pilot', chip: 'bg-[#DBEAFE] text-[#1D4ED8]', dot: 'bg-[#2563EB]' },
  preparing: { label: 'Preparing', chip: 'bg-[#FEF3C7] text-[#B45309]', dot: 'bg-[#D97706]' },
  planned: { label: 'Planned', chip: 'bg-[#F1F5F9] text-[#475569]', dot: 'bg-[#94A3B8]' },
  paused: { label: 'Paused', chip: 'bg-[#FEE2E2] text-[#B91C1C]', dot: 'bg-[#DC2626]' },
};
const AREAS: Record<string, string> = { legal: 'Legal & licences', payments: 'Payments', safety: 'Safety', operations: 'Operations', technology: 'Channels & technology', marketing: 'Launch & marketing' };
const NEXT: Record<Status, Status[]> = { planned: ['preparing'], preparing: ['pilot', 'planned'], pilot: ['live', 'paused'], live: ['paused'], paused: ['pilot', 'preparing'] };

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1 block text-[12px] font-semibold text-[#475569]';

export function AdminCountries() {
  const [rows, setRows] = useState<Readiness[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('admin_country_readiness');
    if (e) { setError('Could not load countries. Run “MboaExpress: Update”.'); setRows([]); return; }
    setRows((data as Readiness[]) ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => (rows ?? []).filter((r) => !r.study).reduce<Record<string, number>>((a, r) => ({ ...a, [r.status]: (a[r.status] ?? 0) + 1 }), {}), [rows]);

  return (
    <>
      <PageHeader title="Countries & rollout" subtitle="Prepare each new country with a launch checklist, then open it as a pilot and go live. Users only see pilot and live countries."
        action={<button onClick={() => setAdding(true)} className="flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1E293B]"><Plus size={16} /> Add a country</button>} />
      <WaitlistCard />
      <EuropePaymentsCard />
      {rows === null ? <Spinner /> : (
        <div className="space-y-5">
          {error && <p className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">{error}</p>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {(['live', 'pilot', 'preparing', 'planned', 'paused'] as Status[]).map((s) => (
              <Card key={s} className="p-4">
                <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wider text-[#5B6B82]"><span className={`h-2 w-2 rounded-full ${STATUS[s].dot}`} /> {STATUS[s].label}</p>
                <p className="mt-1 font-display text-3xl font-bold text-[#0F172A]">{counts[s] ?? 0}</p>
              </Card>
            ))}
          </div>
          {rows.length === 0 ? <Card><EmptyState icon={<Globe2 size={22} />} title="No countries yet" subtitle="Add the first country to start its launch checklist." /></Card> : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {[...rows].sort((x, y) => Number(Boolean(x.study)) - Number(Boolean(y.study))).map((r) => {
                const pct = r.tasks ? Math.round((r.done / r.tasks) * 100) : r.status === 'live' ? 100 : 0;
                return (
                  <button key={r.code} onClick={() => setOpen(r.code)} className="group rounded-3xl border border-[#E2E8F0] bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#A7F3D0] hover:shadow-md">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F8FAFC] text-2xl">{r.flag ?? <Flag size={20} />}</span>
                        <div><p className="font-display text-base font-semibold text-[#0F172A]">{r.name}</p><p className="text-[12px] text-[#5B6B82]">{r.code} · {r.currency}{r.cities.length ? ` · ${r.cities.join(', ')}` : ''}</p></div>
                      </div>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${r.study ? 'bg-[#EDE9FE] text-[#5B21B6]' : STATUS[r.status].chip}`}>{r.study ? 'Under study' : STATUS[r.status].label}</span>
                    </div>
                    <div className="mt-4">
                      <div className="flex items-baseline justify-between text-[12px]"><span className="font-semibold text-[#334155]">Launch checklist</span><span className="text-[#5B6B82]">{r.tasks ? `${r.done}/${r.tasks}` : 'no tasks'}</span></div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#F1F5F9]"><div className="h-full rounded-full bg-[#047857] transition-all" style={{ width: `${pct}%` }} /></div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {Object.entries(AREAS).filter(([a]) => r.by_area[a]).map(([a, label]) => {
                        const v = r.by_area[a]; const ok = v.done === v.total;
                        return <span key={a} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F8FAFC] text-[#5B6B82]'}`}>{label.split(' ')[0]} {v.done}/{v.total}</span>;
                      })}
                    </div>
                    <p className="mt-3 text-[12px] text-[#5B6B82]">{r.status === 'live' || r.status === 'pilot' ? `${r.users} accounts${r.launched_at ? ` · since ${new Date(r.launched_at).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : ''}` : r.required_open ? `${r.required_open} required task${r.required_open > 1 ? 's' : ''} before the pilot` : 'Ready for a pilot'}{r.target_launch ? ` · target ${new Date(r.target_launch).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {open && <CountryDrawer code={open} onClose={() => setOpen(null)} onChanged={load} />}
      {adding && <AddCountry onClose={() => setAdding(false)} onAdded={(code) => { setAdding(false); load(); setOpen(code); }} />}
    </>
  );
}

function AddCountry({ onClose, onAdded }: { onClose: () => void; onAdded: (code: string) => void }) {
  const [f, setF] = useState({ code: '', name: '', dial_code: '+', currency_code: '', currency_symbol: '', flag_emoji: '', timezone: 'Africa/Lagos' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const save = async () => {
    if (!/^[A-Za-z]{2}$/.test(f.code) || f.name.trim().length < 2 || !/^[A-Za-z]{3}$/.test(f.currency_code)) { setMsg('Enter a 2-letter country code, a name and a 3-letter currency code.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.from('countries').insert({ ...f, code: f.code.toUpperCase(), currency_code: f.currency_code.toUpperCase(), currency_symbol: f.currency_symbol || f.currency_code.toUpperCase(), launch_status: 'planned', is_active: false, flag_emoji: f.flag_emoji || null });
    setBusy(false);
    if (error) { setMsg(error.message.includes('duplicate') ? 'This country already exists.' : 'Could not add the country.'); return; }
    onAdded(f.code.toUpperCase());
  };
  return (
    <Drawer open onClose={onClose} title="Add a country" subtitle="It starts as Planned with the standard launch checklist."
      footer={<button onClick={save} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Add country</button>}>
      <div className="grid grid-cols-2 gap-3">
        <label><span className={lab}>Country code (ISO)</span><input className={field} value={f.code} maxLength={2} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="CI" /></label>
        <label><span className={lab}>Flag</span><input className={field} value={f.flag_emoji} maxLength={8} onChange={(e) => setF({ ...f, flag_emoji: e.target.value })} placeholder="🇨🇮" /></label>
        <label className="col-span-2"><span className={lab}>Name</span><input className={field} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Côte d'Ivoire" /></label>
        <label><span className={lab}>Dialling code</span><input className={field} value={f.dial_code} onChange={(e) => setF({ ...f, dial_code: e.target.value })} placeholder="+225" /></label>
        <label><span className={lab}>Time zone</span><input className={field} value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} placeholder="Africa/Abidjan" /></label>
        <label><span className={lab}>Currency code</span><input className={field} value={f.currency_code} maxLength={3} onChange={(e) => setF({ ...f, currency_code: e.target.value })} placeholder="XOF" /></label>
        <label><span className={lab}>Currency symbol</span><input className={field} value={f.currency_symbol} onChange={(e) => setF({ ...f, currency_symbol: e.target.value })} placeholder="FCFA" /></label>
      </div>
      {msg && <p className="mt-3 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </Drawer>
  );
}

function CountryDrawer({ code, onClose, onChanged }: { code: string; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<'rules' | 'services' | 'prices' | 'papers' | 'checklist' | 'cities' | 'settings' | 'channels' | 'status'>('checklist');
  const [c, setC] = useState<Country | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newTask, setNewTask] = useState({ area: 'operations', title: '' });
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const [{ data: country }, { data: t }] = await Promise.all([
      supabase.from('countries').select('*').eq('code', code).maybeSingle(),
      supabase.from('country_launch_tasks').select('*').eq('country_code', code).order('area').order('sort'),
    ]);
    setC(country as Country | null);
    setTasks((t as Task[]) ?? []);
  }, [code]);
  useEffect(() => { load(); }, [load]);

  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); window.setTimeout(() => setMsg(null), 4000); };

  const toggle = async (t: Task) => {
    setTasks((all) => all.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)));
    const { error } = await supabase.from('country_launch_tasks').update({ done: !t.done }).eq('id', t.id);
    if (error) { flash(false, 'Could not save.'); load(); return; }
    onChanged();
  };
  const addTask = async () => {
    if (newTask.title.trim().length < 3) return;
    const { error } = await supabase.from('country_launch_tasks').insert({ country_code: code, area: newTask.area, title: newTask.title.trim(), sort: 100 });
    if (error) { flash(false, 'Could not add the task.'); return; }
    setNewTask({ ...newTask, title: '' }); load(); onChanged();
  };
  const removeTask = async (id: string) => { await supabase.from('country_launch_tasks').delete().eq('id', id); load(); onChanged(); };

  const saveSettings = async () => {
    if (!c) return;
    setBusy(true);
    const { error } = await supabase.from('countries').update({
      name: c.name, dial_code: c.dial_code, currency_code: c.currency_code, currency_symbol: c.currency_symbol, currency_locale: c.currency_locale,
      payment_methods: c.payment_methods, languages: c.languages, primary_language: c.primary_language, timezone: c.timezone,
      regulator: c.regulator, data_law: c.data_law, launch_notes: c.launch_notes,
      data_authority: c.data_authority || null, data_transfer_rule: c.data_transfer_rule || null, data_authority_decision: c.data_authority_decision || null,
      data_hosting: c.data_hosting || null, database_ref: c.database_ref || null, rollout_wave: c.rollout_wave ?? null, target_launch: c.target_launch || null, flag_emoji: c.flag_emoji,
      channels: c.channels, emergency: c.emergency.filter((e) => e.label.trim() && e.number.trim()),
    }).eq('code', code);
    setBusy(false);
    if (error) { flash(false, 'Could not save the settings.'); return; }
    flash(true, 'Saved.'); onChanged();
  };

  const move = async (to: Status) => {
    setBusy(true);
    const { error } = await supabase.rpc('admin_set_country_status', { p_code: code, p_status: to, p_reason: reason });
    setBusy(false);
    if (error) {
      const m = error.message;
      flash(false, m.includes('CHECKLIST_OPEN') ? `Finish the required checklist first (${m.split(':')[1]?.trim() ?? ''}).` : m.includes('RULES_OPEN') ? 'Written answers are missing: open the Rules tab.' : m.includes('DATA_DECISION') ? 'Record the decision of the data authority and the hosting first (Settings).' : m.includes('OTHER_CURRENCY') ? 'This country uses another currency: open it in its own database.' : m.includes('DEFAULT_COUNTRY') ? 'The default country cannot be paused.' : 'Could not change the status.');
      return;
    }
    setReason(''); flash(true, `Moved to ${STATUS[to].label}.`); load(); onChanged();
  };

  const list = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean);
  const set = (patch: Partial<Country>) => c && setC({ ...c, ...patch });
  const done = tasks.filter((t) => t.done).length;
  const openRequired = tasks.filter((t) => t.required && !t.done).length;

  return (
    <Drawer open onClose={onClose} wide title={c ? `${c.flag_emoji ?? ''} ${c.name}`.trim() : code} subtitle={c ? `${STATUS[c.launch_status].label} · ${done}/${tasks.length} tasks done` : undefined}
      footer={tab === 'settings' || tab === 'channels' ? <button onClick={saveSettings} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-60">{busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save</button> : undefined}>
      {!c ? <Spinner /> : (
        <>
          <div className="mb-4 flex overflow-x-auto rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
            {([['checklist', 'Checklist'], ['rules', 'Rules'], ['services', 'Services'], ['prices', 'Prices'], ['papers', 'Driver papers'], ['cities', 'Cities'], ['settings', 'Settings'], ['channels', 'Channels & safety'], ['status', 'Launch']] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} className={`min-h-[40px] flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 ${tab === k ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>
            ))}
          </div>
          {msg && <p role="status" className={`mb-3 rounded-xl px-3 py-2 text-xs font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}

          {tab === 'rules' && <CountryRulesAdmin code={code} />}
          {tab === 'services' && <CountryServices code={code} />}
          {tab === 'prices' && <CountryPrices code={code} />}
          {tab === 'papers' && <CountryPapers code={code} />}
          {tab === 'checklist' && (
            <div className="space-y-4">
              {Object.entries(AREAS).map(([area, label]) => {
                const items = tasks.filter((t) => t.area === area);
                if (!items.length) return null;
                return (
                  <div key={area}>
                    <p className="mb-1.5 flex items-center justify-between text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]"><span>{label}</span><span>{items.filter((t) => t.done).length}/{items.length}</span></p>
                    <ul className="space-y-1">
                      {items.map((t) => (
                        <li key={t.id} className="group flex items-start gap-2 rounded-xl px-2 py-1.5 hover:bg-[#F8FAFC]">
                          <button onClick={() => toggle(t)} aria-pressed={t.done} aria-label={t.title} className="mt-0.5 shrink-0">{t.done ? <CheckCircle2 size={17} className="text-[#047857]" /> : <Circle size={17} className="text-[#CBD5E1]" />}</button>
                          <span className={`flex-1 text-sm ${t.done ? 'text-[#5B6B82] line-through' : 'text-[#0F172A]'}`}>{t.title}{!t.required && <span className="ml-1 text-[11px] text-[#5B6B82]">(optional)</span>}</span>
                          <button onClick={() => removeTask(t.id)} aria-label="Remove task" className="opacity-0 transition group-hover:opacity-100"><Trash2 size={13} className="text-[#5B6B82] hover:text-[#B91C1C]" /></button>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              <div className="flex gap-2 rounded-2xl border border-dashed border-[#CBD5E1] p-2">
                <select value={newTask.area} onChange={(e) => setNewTask({ ...newTask, area: e.target.value })} className="rounded-lg border border-[#E2E8F0] px-2 text-xs">{Object.entries(AREAS).map(([a, l]) => <option key={a} value={a}>{l}</option>)}</select>
                <input value={newTask.title} onChange={(e) => setNewTask({ ...newTask, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && addTask()} placeholder="Add a task…" className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-sm outline-none" />
                <button onClick={addTask} className="rounded-lg bg-[#0F172A] px-3 text-xs font-semibold text-white">Add</button>
              </div>
            </div>
          )}

          {tab === 'cities' && <CountryCities code={code} open={c.launch_status === 'pilot' || c.launch_status === 'live'} onChanged={onChanged} />}

          {tab === 'settings' && (
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2"><span className={lab}>Name</span><input className={field} value={c.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label><span className={lab}>Flag</span><input className={field} value={c.flag_emoji ?? ''} onChange={(e) => set({ flag_emoji: e.target.value })} /></label>
              <label><span className={lab}>Dialling code</span><input className={field} value={c.dial_code} onChange={(e) => set({ dial_code: e.target.value })} /></label>
              <label><span className={lab}>Currency code</span><input className={field} value={c.currency_code} onChange={(e) => set({ currency_code: e.target.value.toUpperCase().slice(0, 3) })} /></label>
              <label><span className={lab}>Currency symbol</span><input className={field} value={c.currency_symbol} onChange={(e) => set({ currency_symbol: e.target.value })} /></label>
              <label><span className={lab}>Number format (locale)</span><input className={field} value={c.currency_locale} onChange={(e) => set({ currency_locale: e.target.value })} placeholder="fr-FR" /></label>
              <label><span className={lab}>Time zone</span><input className={field} value={c.timezone} onChange={(e) => set({ timezone: e.target.value })} /></label>
              <label className="col-span-2"><span className={lab}>Payment methods (comma-separated, as shown to users)</span><input className={field} value={c.payment_methods.join(', ')} onChange={(e) => set({ payment_methods: list(e.target.value) })} placeholder="Orange Money, MTN MoMo, Wave, Cash" /></label>
              <label><span className={lab}>Languages</span><input className={field} value={c.languages.join(', ')} onChange={(e) => set({ languages: list(e.target.value) })} placeholder="fr, en" /></label>
              <label><span className={lab}>Main language</span><input className={field} value={c.primary_language} onChange={(e) => set({ primary_language: e.target.value })} /></label>
              <label className="col-span-2"><span className={lab}>Transport regulator</span><input className={field} value={c.regulator ?? ''} onChange={(e) => set({ regulator: e.target.value })} placeholder="Ministry of Transport" /></label>
              <label className="col-span-2"><span className={lab}>Personal data law</span><input className={field} value={c.data_law ?? ''} onChange={(e) => set({ data_law: e.target.value })} /></label>
              <label className="col-span-2"><span className={lab}>Data protection authority</span><input className={field} value={c.data_authority ?? ''} onChange={(e) => set({ data_authority: e.target.value })} placeholder="ARTCI, CDP, APDPVP…" /></label>
              <label className="col-span-2"><span className={lab}>Rule for storing data abroad</span><input className={field} value={c.data_transfer_rule ?? ''} onChange={(e) => set({ data_transfer_rule: e.target.value })} placeholder="Prior authorisation needed" /></label>
              <label className="col-span-2"><span className={lab}>Authority's decision (reference, date)</span><input className={field} value={c.data_authority_decision ?? ''} onChange={(e) => set({ data_authority_decision: e.target.value })} placeholder="Authorisation No. …, dated …" /></label>
              <label><span className={lab}>Database hosting</span><input className={field} value={c.data_hosting ?? ''} onChange={(e) => set({ data_hosting: e.target.value })} placeholder="Supabase, Paris (eu-west-3)" /></label>
              <label><span className={lab}>Database (project ref)</span><input className={field} value={c.database_ref ?? ''} onChange={(e) => set({ database_ref: e.target.value.trim() })} placeholder="abcd1234…" /></label>
              <label><span className={lab}>Rollout wave</span><input type="number" min={0} max={20} className={field} value={c.rollout_wave ?? ''} onChange={(e) => set({ rollout_wave: e.target.value === '' ? null : Number(e.target.value) })} /></label>
              <label><span className={lab}>Target launch</span><input type="date" className={field} value={c.target_launch ?? ''} onChange={(e) => set({ target_launch: e.target.value })} /></label>
              <label className="col-span-2"><span className={lab}>Notes</span><textarea className={field} rows={3} value={c.launch_notes ?? ''} onChange={(e) => set({ launch_notes: e.target.value })} /></label>
              <p className="col-span-2 text-[12px] text-[#5B6B82]">Fares and commission per service are set on the Pricing page.</p>
            </div>
          )}

          {tab === 'channels' && (
            <div className="space-y-5">
              <div>
                <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Booking channels shown to users</p>
                <div className="grid grid-cols-2 gap-3">
                  {([['whatsapp', 'WhatsApp number', '+237 6…'], ['sms', 'SMS number or short code', '8xxx'], ['ussd', 'USSD code', '*384*123#'], ['phone', 'Phone line', '+237 6…']] as const).map(([k, l, p]) => (
                    <label key={k}><span className={lab}>{l}</span><input className={field} value={c.channels?.[k] ?? ''} placeholder={p} onChange={(e) => set({ channels: { ...(c.channels ?? {}), [k]: e.target.value.trim() || undefined } })} /></label>
                  ))}
                </div>
                <p className="mt-2 text-[12px] text-[#5B6B82]">Leave empty until the operator has activated it: the app then shows “Coming soon”.</p>
              </div>
              <div>
                <p className="mb-2 flex items-center justify-between text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]"><span>Emergency numbers</span>
                  <button onClick={() => set({ emergency: [...c.emergency, { label: '', number: '' }] })} className="flex items-center gap-1 rounded-lg bg-[#F1F5F9] px-2 py-1 text-[11px] text-[#0F172A]"><Plus size={11} /> Add</button></p>
                <div className="space-y-2">
                  {c.emergency.map((e, i) => (
                    <div key={i} className="flex gap-2">
                      <input className={field} value={e.label} placeholder="Police" onChange={(ev) => set({ emergency: c.emergency.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)) })} />
                      <input className={`${field} w-32`} value={e.number} placeholder="117" onChange={(ev) => set({ emergency: c.emergency.map((x, j) => (j === i ? { ...x, number: ev.target.value } : x)) })} />
                      <button onClick={() => set({ emergency: c.emergency.filter((_, j) => j !== i) })} aria-label="Remove" className="px-1 text-[#5B6B82] hover:text-[#B91C1C]"><Trash2 size={14} /></button>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[12px] text-[#5B6B82]">Only numbers confirmed by an official source. Tick the safety task once checked.</p>
              </div>
            </div>
          )}

          {tab === 'status' && (
            <div className="space-y-4">
              <ol className="flex items-center justify-between rounded-2xl bg-[#F8FAFC] p-3">
                {(['planned', 'preparing', 'pilot', 'live'] as Status[]).map((s, i, arr) => {
                  const reached = arr.indexOf(c.launch_status) >= i || (c.launch_status === 'paused' && i <= 2);
                  return (
                    <li key={s} className="flex flex-1 items-center">
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${reached ? 'bg-[#047857] text-white' : 'bg-white text-[#5B6B82] ring-1 ring-[#E2E8F0]'}`}>{i + 1}</span>
                      <span className={`ml-1.5 text-[12px] font-semibold ${reached ? 'text-[#0F172A]' : 'text-[#5B6B82]'}`}>{STATUS[s].label}</span>
                      {i < arr.length - 1 && <span className={`mx-2 h-px flex-1 ${reached ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`} />}
                    </li>
                  );
                })}
              </ol>
              <p className="text-sm text-[#334155]">Now <strong>{STATUS[c.launch_status].label}</strong>. {openRequired ? `${openRequired} required task${openRequired > 1 ? 's' : ''} left before a pilot.` : 'All required tasks are done.'}</p>
              <label><span className={lab}>Reason (kept in the security log)</span><input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Licence received, pilot in Abidjan" /></label>
              <div className="flex flex-wrap gap-2">
                {NEXT[c.launch_status].map((to) => (
                  <button key={to} onClick={() => move(to)} disabled={busy || ((to === 'pilot' || to === 'live') && openRequired > 0)}
                    className={`flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-40 ${to === 'paused' ? 'bg-[#FEF2F2] text-[#B91C1C]' : to === 'live' || to === 'pilot' ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#0F172A]'}`}>
                    {to === 'paused' ? <Pause size={14} /> : to === 'live' || to === 'pilot' ? <Rocket size={14} /> : <MapPin size={14} />} {to === 'pilot' ? 'Open a pilot' : to === 'live' ? 'Go live' : `Move to ${STATUS[to].label}`}
                  </button>
                ))}
              </div>
              <p className="text-[12px] leading-relaxed text-[#5B6B82]">Pilot and live countries appear in the country picker and use their own currency, payment methods, emergency numbers and booking channels. Pausing hides the country from new users; existing trips continue.</p>
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}

type CityStatus = 'planned' | 'preparing' | 'pilot' | 'open' | 'paused';
interface City { id: string; name: string; region: string | null; latitude: number | null; longitude: number | null; wave: number; status: CityStatus; target_date: string | null; opened_on: string | null; notes: string | null; updated_at: string }
const CITY_STATUS: Record<CityStatus, { label: string; chip: string }> = { planned: STATUS.planned, preparing: STATUS.preparing, pilot: STATUS.pilot, open: { label: 'Open', chip: STATUS.live.chip }, paused: STATUS.paused };

/** The cities of a country: which come first, which are open, and what the team knows about each. */
function CountryCities({ code, open: countryOpen, onChanged }: { code: string; open: boolean; onChanged: () => void }) {
  const [cities, setCities] = useState<City[] | null>(null);
  const [edit, setEdit] = useState<Partial<City> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from('country_cities').select('*').eq('country_code', code).order('wave').order('name');
    if (e) setError('Could not load the cities.');
    setCities((data as City[]) ?? []);
  }, [code]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!edit || (edit.name ?? '').trim().length < 2) { setError('Enter the name of the city.'); return; }
    setBusy(true); setError('');
    const row = {
      name: edit.name!.trim(), region: edit.region?.trim() || null, latitude: edit.latitude ?? null, longitude: edit.longitude ?? null,
      wave: edit.wave ?? 2, status: edit.status ?? 'planned', target_date: edit.target_date || null, notes: edit.notes?.trim() || null,
    };
    const { error: e } = edit.id ? await supabase.from('country_cities').update(row).eq('id', edit.id) : await supabase.from('country_cities').insert({ ...row, country_code: code });
    setBusy(false);
    if (e) {
      setError(e.message.includes('COUNTRY_CLOSED') ? 'Open the country first (Launch), then its cities.' : e.message.includes('CITY_NEEDS_POSITION') ? 'Add the latitude and longitude before opening the city.' : e.message.includes('duplicate') ? 'This city is already in the list.' : 'Could not save the city.');
      return;
    }
    setEdit(null); load(); onChanged();
  };
  const remove = async () => {
    if (!edit?.id) return;
    setBusy(true);
    const { error: e } = await supabase.from('country_cities').delete().eq('id', edit.id);
    setBusy(false);
    if (e) { setError('Could not remove the city.'); return; }
    setEdit(null); load(); onChanged();
  };
  const num = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v));

  if (cities === null) return <Spinner />;
  const form = edit && (
    <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#A7F3D0] bg-[#F8FAFC] p-3">
      <label><span className={lab}>City</span><input className={field} value={edit.name ?? ''} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
      <label><span className={lab}>Region</span><input className={field} value={edit.region ?? ''} maxLength={80} onChange={(e) => setEdit({ ...edit, region: e.target.value })} /></label>
      <label><span className={lab}>Latitude</span><input type="number" step="any" className={field} defaultValue={edit.latitude ?? ''} onChange={(e) => setEdit({ ...edit, latitude: num(e.target.value) })} /></label>
      <label><span className={lab}>Longitude</span><input type="number" step="any" className={field} defaultValue={edit.longitude ?? ''} onChange={(e) => setEdit({ ...edit, longitude: num(e.target.value) })} /></label>
      <label><span className={lab}>Status</span><select className={field} value={edit.status ?? 'planned'} onChange={(e) => setEdit({ ...edit, status: e.target.value as CityStatus })}>
        {(Object.keys(CITY_STATUS) as CityStatus[]).map((k) => <option key={k} value={k} disabled={!countryOpen && (k === 'pilot' || k === 'open')}>{CITY_STATUS[k].label}</option>)}
      </select></label>
      <label><span className={lab}>Wave</span><input type="number" min={1} max={9} className={field} value={edit.wave ?? 2} onChange={(e) => setEdit({ ...edit, wave: Math.min(9, Math.max(1, Number(e.target.value) || 1)) })} /></label>
      <label className="col-span-2"><span className={lab}>Target date</span><input type="date" className={field} value={edit.target_date ?? ''} onChange={(e) => setEdit({ ...edit, target_date: e.target.value })} /></label>
      <label className="col-span-2"><span className={lab}>Notes (team only)</span><textarea rows={3} maxLength={1000} className={field} value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} placeholder="Town hall contact, taxi unions, pickup points, languages spoken…" /></label>
      <div className="col-span-2 flex items-center gap-2">
        <button onClick={save} disabled={busy} className="rounded-xl bg-[#047857] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">Save the city</button>
        <button onClick={() => { setEdit(null); setError(''); }} className="rounded-xl px-3 py-2 text-xs font-semibold text-[#475569]">Cancel</button>
        {edit.id && edit.status !== 'pilot' && edit.status !== 'open' && <button onClick={remove} disabled={busy} className="ml-auto flex items-center gap-1 text-xs font-semibold text-[#B91C1C]"><Trash2 size={13} /> Remove</button>}
      </div>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12px] text-[#5B6B82]">Wave 1 opens first. A city opens only once its country is a pilot or live.</p>
        <button onClick={() => { setError(''); setEdit({ wave: 2, status: 'planned' }); }} className="flex shrink-0 items-center gap-1 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white"><Plus size={12} /> Add a city</button>
      </div>
      {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      {edit && !edit.id && form}
      {cities.length === 0 && !edit && <EmptyState icon={<MapPin size={22} />} title="No cities yet" subtitle="Add the launch city first." />}
      <ul className="space-y-2">
        {cities.map((v) => (
          <li key={v.id}>
            {edit?.id === v.id ? form : (
              <button onClick={() => { setError(''); setEdit(v); }} className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] px-3 py-2.5 text-left hover:border-[#A7F3D0]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-[#0F172A]" translate="no">{v.name}</span>
                  <span className="block truncate text-[12px] text-[#5B6B82]"><span>Wave {v.wave}</span>{v.region ? <span translate="no"> · {v.region}</span> : null}{v.latitude === null ? <span> · position missing</span> : null}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${CITY_STATUS[v.status].chip}`}>{CITY_STATUS[v.status].label}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
