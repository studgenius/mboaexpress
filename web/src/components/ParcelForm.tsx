// Sending a parcel in the city: what it is, its size, the vehicle that suits it, who
// receives it. The advice is a rule that can be read, the same as on the server.
import { useEffect, useState } from 'react';
import { Box, ChevronRight, KeyRound, Package, Phone, Sparkles, TriangleAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { ROOM, USUAL, advise, parcelOk, whyNot, type Parcel, type ParcelVehicle, type Why } from '@/lib/parcel-fit';
import { ServiceArt } from '@/components/ServiceArt';
import { NumberStepper, Price } from '@/components/ui';

export interface ParcelDraft extends Parcel { to: string; phone: string; note: string }
export const NO_PARCEL: ParcelDraft = { item: '', l: 0, w: 0, h: 0, kg: 0, n: 1, fragile: false, to: '', phone: '', note: '' };
export const phoneOk = (v: string) => { const d = v.replace(/\D/g, ''); return d.length >= 8 && d.length <= 15; };
export const parcelReady = (p: ParcelDraft) => parcelOk(p) && p.to.trim().length > 1 && phoneOk(p.phone);

const WHY: Record<Why, Record<ParcelVehicle, string>> = {
  long: { moto: 'Too long for a moto', car: 'Too long for a car' }, heavy: { moto: 'Too heavy for a moto', car: 'Too heavy for a car' },
  many: { moto: 'Too many pieces for a moto', car: 'Too many pieces for a car' }, room: { moto: 'Takes too much room for a moto', car: 'Takes too much room for a car' },
};
const ADVICE: Record<string, string> = { fits: 'It fits in the box of a moto: the fastest and the cheapest.', fragile: 'Fragile: it travels better in a car, without the shocks of the road.', long: 'It is too long for a moto: a car keeps it flat.', heavy: 'It is too heavy for a moto: a car carries it safely.', many: 'Several pieces: a car keeps them together.', room: 'It takes too much room for a moto: a car has space.' };
const field = 'mt-1 min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-base outline-none focus:border-[#047857] sm:text-sm';
const lab = 'text-[12px] font-semibold text-[#475569]';

export function ParcelForm({ parcel: p, onChange, vehicle, onVehicle, prices, routeReady, formatCurrency, onMoving }: {
  parcel: ParcelDraft; onChange: (p: ParcelDraft) => void; vehicle: ParcelVehicle; onVehicle: (v: ParcelVehicle) => void;
  prices: Partial<Record<ParcelVehicle, { total: number } | { error: string }>>; routeReady: boolean; formatCurrency: (n: number) => string; onMoving: () => void;
}) {
  const set = (x: Partial<ParcelDraft>) => onChange({ ...p, ...x });
  const known = parcelOk(p), advice = known ? advise(p) : null;
  const size = `${p.l}|${p.w}|${p.h}|${p.kg}|${p.n}|${p.fragile}`;
  // The advice moves the choice; after that a tap decides, as long as it fits.
  useEffect(() => { if (advice && advice.pick !== 'truck') onVehicle(advice.pick); /* when the parcel changes */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);
  const cm = (k: 'l' | 'w' | 'h', text: string) => (
    <label className="min-w-0"><span className={lab}>{text}</span><span className="relative block"><input value={p[k] || ''} onChange={(e) => set({ [k]: Math.min(400, Number(e.target.value.replace(/\D/g, '').slice(0, 3))) })} inputMode="numeric" placeholder="0" className={`${field} !pr-9`} /><span className="pointer-events-none absolute bottom-0 right-3 flex h-[48px] items-center text-xs text-[#5B6B82]">cm</span></span></label>
  );
  const [kg, setKg] = useState('');
  useEffect(() => { setKg((v) => (Number(v.replace(',', '.')) === p.kg ? v : p.kg ? String(p.kg).replace('.', ',') : '')); }, [p.kg]);
  return (
    <div className="space-y-4">
      <section>
        <h3 className="text-sm font-semibold text-[#0F172A]">What are you sending?</h3>
        <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          {USUAL.map((u) => <button key={u.item} aria-pressed={p.item === u.item} data-set={p.item === u.item} onClick={() => set({ item: u.item, l: u.l, w: u.w, h: u.h, kg: u.kg, n: 1, fragile: Boolean(u.fragile) })} className="mbx-choice min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold">{u.item}</button>)}
          <button aria-pressed={p.item === 'Something else'} data-set={p.item === 'Something else'} onClick={() => set({ item: 'Something else', l: 0, w: 0, h: 0, kg: 0, n: 1, fragile: false })} className="mbx-choice min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold">Something else</button>
        </div>
      </section>
      {p.item && (
        <section className="rounded-2xl border border-[#ECE8DD] p-3.5">
          <div className="flex items-start gap-2.5"><Box size={18} className="mt-0.5 shrink-0 text-[#A8861B]" /><p className="text-[13px] text-[#475569]"><b className="block text-[#0F172A]">Size of one piece, and total weight</b>{p.item !== 'Something else' && <span className="text-xs">A usual size to start from: correct it if yours is different.</span>}</p></div>
          <div className="mt-2.5 grid grid-cols-3 gap-2.5">{cm('l', 'Length')}{cm('w', 'Width')}{cm('h', 'Height')}</div>
          <div className="mt-2.5 grid grid-cols-3 items-end gap-2.5">
            <label className="min-w-0"><span className={lab}>Weight</span><span className="relative block"><input value={kg} onChange={(e) => { const v = e.target.value.replace(/[^\d.,]/g, '').slice(0, 6); setKg(v); set({ kg: Math.min(1000, Number(v.replace(',', '.')) || 0) }); }} inputMode="decimal" placeholder="0" className={`${field} !pr-8`} /><span className="pointer-events-none absolute bottom-0 right-3 flex h-[48px] items-center text-xs text-[#5B6B82]">kg</span></span></label>
            <button role="switch" aria-checked={p.fragile} onClick={() => set({ fragile: !p.fragile })} className={`col-span-2 flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 text-[13px] font-semibold ${p.fragile ? 'border-[#C9A227] bg-[#FDFBF4]' : 'border-[#E2E8F0] bg-white'}`}><span className="flex items-center gap-1.5"><TriangleAlert size={16} className="text-[#A8861B]" /> <span>Fragile</span></span><span className={`flex h-6 w-11 items-center rounded-full p-0.5 transition ${p.fragile ? 'justify-end bg-[#047857]' : 'bg-[#CBD5E1]'}`}><i className="h-5 w-5 rounded-full bg-white" /></span></button>
          </div>
          <div className="mt-2.5"><NumberStepper inline label="Number of pieces" icon={<Package size={16} />} value={p.n} min={1} max={20} onChange={(n) => set({ n })} /></div>
        </section>
      )}
      {advice && (advice.pick === 'truck' ? (
        <section className="rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Sparkles size={16} className="text-[#A8861B]" /> <span>You need a van or a truck</span></p>
          <p className="mt-1 text-[13px] text-[#475569]">{WHY[advice.because as Why].car}. Our moving service has the vehicle and the helpers, at a fixed price.</p>
          <button onClick={onMoving} className="mbx-line mt-3 flex min-h-[46px] w-full items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold text-[#047857]"><span>See Moving</span> <ChevronRight size={16} /></button>
        </section>
      ) : (
        <section>
          <p className="flex items-start gap-2 text-[13px] text-[#475569]"><Sparkles size={16} className="mt-0.5 shrink-0 text-[#A8861B]" /><span><b className="text-[#0F172A]">{advice.pick === 'moto' ? 'We advise a moto.' : 'We advise a car.'}</b> <span>{ADVICE[advice.because]}</span></span></p>
          <div className="mt-2 space-y-1">
            {(['moto', 'car'] as const).map((v) => {
              const no = whyNot(p, v), q = prices[v], closed = q && 'error' in q ? q.error : null, on = vehicle === v && !no && !closed;
              return (
                <button key={v} onClick={() => onVehicle(v)} aria-pressed={on} disabled={Boolean(no || closed)} className={`flex min-h-[56px] w-full items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left ${on ? 'border-[#C9A227] bg-[#FDFBF4] shadow-[0_4px_14px_rgba(201,162,39,0.14)]' : 'border-transparent hover:bg-[#F8FAFC]'}`}>
                  <span className={`flex w-[38px] shrink-0 justify-center ${no || closed ? 'opacity-50' : ''}`}><ServiceArt name={v === 'moto' ? 'moto' : 'taxi'} width={v === 'moto' ? 25 : 35} /></span>
                  <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-x-2"><span className="text-sm font-semibold text-[#0F172A]">{v === 'moto' ? 'Moto delivery' : 'Car delivery'}</span>{advice.pick === v && <span className="rounded-full border border-[#C9A227] px-1.5 text-[11px] font-semibold text-[#7A5F0B]">Advised</span>}</span>
                    <span className="block text-xs text-[#5B6B82]">{no ? WHY[no][v] : closed ?? `Up to ${ROOM[v].kg} kg`}</span></span>
                  <span className="shrink-0">{!no && q && 'total' in q ? <Price text={formatCurrency(q.total)} /> : null}</span>
                </button>
              );
            })}
          </div>
          {!routeReady && <p className="mt-1 px-1 text-xs text-[#5B6B82]">Enter the two addresses to see the prices.</p>}
        </section>
      ))}
      {advice && advice.pick !== 'truck' && (
        <section>
          <h3 className="text-sm font-semibold text-[#0F172A]">Who receives it?</h3>
          <div className="mt-1 grid grid-cols-2 gap-2.5">
            <label className="min-w-0"><span className={lab}>Name</span><input value={p.to} onChange={(e) => set({ to: e.target.value.slice(0, 60) })} autoComplete="off" className={field} /></label>
            <label className="min-w-0"><span className={lab}>Phone</span><input value={p.phone} onChange={(e) => set({ phone: e.target.value.slice(0, 20) })} type="tel" inputMode="tel" autoComplete="off" placeholder="6XX XX XX XX" className={field} /></label>
            <label className="col-span-2"><span className={lab}>Note for the courier (optional)</span><input value={p.note} onChange={(e) => set({ note: e.target.value.slice(0, 200) })} placeholder="Gate, floor, who to ask for" className={field} /></label>
          </div>
          <p className="mt-2 flex items-start gap-2 text-xs text-[#475569]"><KeyRound size={14} className="mt-px shrink-0 text-[#047857]" /><span>They receive a 4-digit code by SMS when the parcel is on its way. The courier can only finish with this code. Tell them you are sharing their number.</span></p>
          <p className="mt-1.5 text-xs text-[#5B6B82]">Not accepted: weapons, drugs, cash, gas bottles, live animals.</p>
        </section>
      )}
    </div>
  );
}

export interface ParcelInfo extends Parcel { to?: string; phone?: string; code?: string; handed_at: string | null }
export function useParcel(rideId: string | null | undefined, on: boolean, status?: string) {
  const [d, setD] = useState<ParcelInfo | null>(null);
  useEffect(() => { let live = true; setD(null); if (on && rideId) void supabase.rpc('parcel_of', { p_ride: rideId }).then(({ data }) => { if (live) setD(data as ParcelInfo | null); }); return () => { live = false; }; }, [rideId, on, status]);
  return d;
}
/** One line: "Documents · 32 × 24 × 2 cm · 0,5 kg". */
export function ParcelLine({ d }: { d: ParcelInfo }) {
  return <span className="text-[12px] font-medium text-[#475569]">{d.item && <><span>{d.item}</span> · </>}<span translate="no">{d.n > 1 ? `${d.n} × ` : ''}{d.l} × {d.w} × {d.h} cm · {String(d.kg).replace('.', ',')} kg</span>{d.fragile && <> · <b className="text-[#B4532A]">Fragile</b></>}</span>;
}
export function RequestParcel({ rideId }: { rideId: string }) { const d = useParcel(rideId, true); return d ? <p className="mt-1"><ParcelLine d={d} /></p> : null; }

/** On the trip page: for the sender with the code, for the courier with the recipient. */
export function ParcelCard({ rideId, status, sender = false }: { rideId: string; status: string; sender?: boolean }) {
  const d = useParcel(rideId, true, status);
  if (!d) return null;
  return (
    <div className="rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Package size={17} className="text-[#A8861B]" /> <span>The parcel</span></p>
      <p className="mt-1"><ParcelLine d={d} /></p>
      {d.to && <div className="mt-2 flex items-center justify-between gap-3 border-t border-[#ECE8DD] pt-2 text-[13px]"><span className="min-w-0"><span className="block text-xs text-[#5B6B82]">Recipient</span><b translate="no" className="block truncate text-[#0F172A]">{d.to}</b></span><a href={`tel:${(d.phone ?? '').replace(/[^\d+]/g, '')}`} className="mbx-line flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-[#047857]"><Phone size={15} /> <span>Call</span></a></div>}
      {sender && d.code && <div className="mt-2 flex items-center justify-between gap-3 border-t border-[#ECE8DD] pt-2"><span className="text-xs text-[#475569]">Delivery code, for the recipient only. It is also sent to them by SMS.</span><b translate="no" className="shrink-0 font-display text-2xl tracking-[0.15em] text-[#0F172A]">{d.code}</b></div>}
    </div>
  );
}

/** The courier types the code of the recipient: nothing else ends a delivery. */
export function HandOver({ rideId, onDone }: { rideId: string; onDone: () => void }) {
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const finish = async () => {
    setBusy(true); setMsg('');
    const { data, error } = await supabase.rpc('finish_delivery', { p_ride: rideId, p_code: code });
    setBusy(false);
    const r = data as { ok: boolean; reason?: string; left?: number; minutes?: number } | null;
    if (error || !r) { setMsg(navigator.onLine ? 'Could not check the code. Try again.' : 'The code is checked online. Keep the parcel and try again when the network is back.'); return; }
    if (r.ok) { onDone(); return; }
    setCode(''); setMsg(r.reason === 'LOCKED' ? `Too many wrong codes. Try again in ${r.minutes} min.` : 'Wrong code. Ask the recipient to read it again.');
  };
  return (
    <div className="mt-4 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
      <p className="text-sm font-semibold text-[#0F172A]">Hand over the parcel</p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">Give the parcel, then ask the recipient for the 4-digit code received by SMS.</p>
      <div className="mt-3 flex gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="off" placeholder="• • • •" aria-label="Code of the recipient" className="min-h-[52px] min-w-0 flex-1 rounded-xl border border-[#CBD5E1] bg-white text-center font-display text-2xl font-bold tracking-[0.3em] outline-none focus:border-[#047857]" />
        <button onClick={() => void finish()} disabled={busy || code.length !== 4} className="min-h-[52px] rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white">Delivered</button>
      </div>
      {msg && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </div>
  );
}
