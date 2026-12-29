// The driver's card for the passenger: the plate first, since it is what one checks in the street,
// then the car in its colour. And the choice of the colour, for the driver.
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Card } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import { job } from '@/lib/jobs';
import { supabase } from '@/lib/supabase';
import { COLORS, type CarColor, type VehicleLook } from '@/lib/vehicle-look';

/** Drawn only when the colour is known: a wrong one would mislead. */
export function VehicleArt({ kind, color, width = 132 }: { kind: 'car' | 'moto'; color: CarColor; width?: number }) {
  const { paint, roof } = COLORS[color];
  const wheel = (x: number, y: number, r: number) => <><circle cx={x} cy={y} r={r} fill="#0F172A" /><circle cx={x} cy={y} r={r / 2} fill="#CBD5E1" /></>;
  return kind === 'moto' ? (
    <svg viewBox="-136 -110 280 186" width={width * 0.72} aria-hidden="true" className="shrink-0">
      {wheel(-84, 34, 36)}{wheel(92, 34, 36)}
      <path d="M-112 -6 H-20 L24 -10 L58 -52 L74 -52 L92 26 L60 30 L46 4 L10 34 H-66 Z" fill={paint} stroke="#94A3B8" strokeWidth="2" />
      <rect x="-108" y="-20" width="128" height="20" rx="10" fill="#0F172A" /><path d="M64 -56 L46 -86 L24 -88" fill="none" stroke="#0F172A" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg viewBox="-248 -104 496 188" width={width} aria-hidden="true" className="shrink-0">
      <path d="M-140 -26 C-104 -78 -74 -92 -14 -92 H30 C78 -92 112 -66 146 -24Z" fill={roof} stroke="#94A3B8" strokeWidth="3" />
      <path d="M-112 -28 C-84 -68 -62 -78 -20 -78 H2 V-28Z" fill="#DCE9F2" /><path d="M14 -28 V-78 H30 C66 -78 92 -58 118 -28Z" fill="#DCE9F2" />
      <path d="M-238 10 C-236 -18 -196 -30 -136 -30 H142 C204 -28 240 -10 242 14 V30 Q242 44 226 44 H-222 Q-238 44 -238 30Z" fill={paint} stroke="#94A3B8" strokeWidth="3" />
      <path d="M8 -28 V40 M-104 -28 C-112 0 -104 24 -94 40 M118 -28 C126 -6 122 6 112 10" fill="none" stroke="#0F172A" strokeOpacity=".22" strokeWidth="3" />
      <rect x="-40" y="-16" width="30" height="6" rx="3" fill="#0F172A" fillOpacity=".35" /><rect x="70" y="-16" width="30" height="6" rx="3" fill="#0F172A" fillOpacity=".35" />
      <rect x="214" y="-6" width="26" height="12" rx="6" fill="#FFFBEB" stroke="#94A3B8" strokeWidth="2" /><rect x="-238" y="-6" width="20" height="12" rx="5" fill="#CE1126" />
      {wheel(-140, 42, 38)}{wheel(144, 42, 38)}
    </svg>
  );
}

export function PlateHead({ driverId, name, look, fallbackType }: { driverId: string | null; name: string; look: VehicleLook; fallbackType?: string | null }) {
  const kind = look.kind === 'moto' ? 'moto' : 'car';
  return (
    <div className="text-center">
      <div className="flex items-center justify-center">
        <DriverFace driverId={driverId} name={name} size={76} className="relative z-[1] ring-4 ring-white" />
        {look.color && <span className="-ml-3"><VehicleArt kind={kind} color={look.color} /></span>}
      </div>
      {look.plate && <p className="mt-3"><span className="sr-only">Plate</span> <span translate="no" className="inline-block whitespace-nowrap rounded-xl border border-[#C9A227] bg-[#FDFBF4] px-4 py-1 font-display text-[26px] font-bold leading-tight tracking-wide text-[#0F172A]">{look.plate}</span></p>}
      <p className="mt-2 text-sm font-semibold text-[#0F172A]"><span translate="no">{name}</span></p>
      <p className="mt-0.5 text-[13px] text-[#475569]">{look.model ? <span translate="no">{look.model}</span> : <span>{look.type ?? fallbackType ?? 'Car'}</span>}{look.color && <> · <span>{COLORS[look.color].name}</span></>}</p>
    </div>
  );
}

/** Driver › My vehicle: the colour the passenger looks for. */
export function MyVehicleColor() {
  const [look, setLook] = useState<VehicleLook | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { void supabase.rpc('my_vehicle_look').then(({ data }) => setLook((data as VehicleLook | null) ?? null)); }, []);
  if (!look?.plate || !look.kind) return null;
  const pick = async (c: CarColor) => { setBusy(true); setError(''); try { setLook(await job<VehicleLook>('set_my_vehicle_color', { p_color: c })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0"><h2 className="font-display text-lg font-semibold">Colour of your vehicle</h2><p className="mt-1 text-sm text-[#475569]">{look.checked ? 'Checked with your papers. Contact support if you change it.' : 'Your passenger sees it with your plate, and finds you faster.'}</p></div>
        {look.color && <VehicleArt kind={look.kind} color={look.color} width={96} />}
      </div>
      {!look.checked && <div role="radiogroup" aria-label="Colour of your vehicle" className="mt-3 grid grid-cols-4 gap-x-1 gap-y-2 sm:grid-cols-6">
        {(Object.keys(COLORS) as CarColor[]).map((c) => (
          <button key={c} type="button" role="radio" aria-checked={look.color === c} disabled={busy} onClick={() => void pick(c)} className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl text-xs text-[#334155] disabled:opacity-60">
            <span className={`flex h-9 w-9 items-center justify-center rounded-full border border-[#94A3B8] ${look.color === c ? 'ring-2 ring-[#C9A227] ring-offset-2' : ''}`} style={{ background: COLORS[c].paint }}>{look.color === c && <Check size={16} color={['white', 'silver', 'beige', 'yellow'].includes(c) ? '#0F172A' : '#FFFFFF'} />}</span>
            <span>{COLORS[c].name}</span>
          </button>))}
      </div>}
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
