// Team: the price of each service in a country, in its own currency. Estimates until
// somebody checks them there; a service cannot open on an estimate.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';

interface Data { home: boolean; currency: string; prices: Record<string, number | string> | null; level: number | null; confirmed_at: string | null; seats_sold: boolean; long_trips: boolean }
const GROUPS: { title: string; note?: (d: Data) => string | null; keys: [string, string][] }[] = [
  { title: 'Shared taxi, one person', note: (d) => (d.seats_sold ? null : 'Not offered here: the law or the market does not allow private cars to sell seats.'), keys: [['seat_day', 'One fare by day'], ['seat_night', 'One fare by night']] },
  { title: 'By the hour', keys: [['hour_taxi', 'Taxi'], ['hour_car', 'Private car with driver'], ['hour_driver', 'Driver for the passenger’s car']] },
  { title: 'Airport', keys: [['airport_extra', 'Supplement on arrival']] },
  { title: 'Another city, car with driver', note: (d) => (d.long_trips ? null : 'Not used here: no road of the island reaches another city.'), keys: [['long_base', 'Base'], ['long_km', 'Per kilometre'], ['long_min', 'Lowest price'], ['car_night', 'Each night']] },
  { title: 'Another city, driver for the passenger’s car', keys: [['driver_day', 'Each day'], ['driver_night', 'Room and meals, each night'], ['driver_back_km', 'Return by bus, per kilometre']] },
];
const ALL = GROUPS.flatMap((g) => g.keys.map(([k]) => k));

export function CountryPrices({ code }: { code: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_trip_prices', { p_country: code }); const x = data as Data | null; setD(x); setV(Object.fromEntries(ALL.map((k) => [k, x?.prices?.[k] == null ? '' : String(Number(x.prices[k]))]))); }, [code]);
  useEffect(() => { void load(); }, [load]);
  if (!d) return null;
  const save = async (confirm: boolean) => {
    setBusy(true); setMsg(null);
    try { await job('admin_set_trip_prices', { p_country: code, p_prices: Object.fromEntries(ALL.map((k) => [k, Number(v[k].replace(',', '.'))])), p_confirm: confirm }); await load(); setMsg({ ok: true, text: confirm ? 'Prices confirmed.' : 'Prices saved.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <p className={`rounded-xl px-3.5 py-3 text-xs font-semibold ${d.home || d.confirmed_at ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FFFBEB] text-[#854D0E]'}`}>
        {d.home ? 'These are the prices asked today in the app.' : d.confirmed_at ? 'Prices confirmed by the team.' : 'Estimates: the price of Cameroon, times the cost of living and the exchange rate. Check them with drivers there, then confirm: a service cannot open before.'}</p>
      {GROUPS.map((g) => (
        <fieldset key={g.title} className="rounded-xl border border-[#ECE8DD] p-3.5">
          <legend className="px-1 text-sm font-semibold text-[#0F172A]">{g.title}</legend>
          {g.note?.(d) && <p className="mb-2 text-xs text-[#B45309]">{g.note(d)}</p>}
          <div className="grid grid-cols-2 items-end gap-3">{g.keys.map(([k, t]) => (
            <label key={k}><span className="mb-1 block text-[12px] font-semibold text-[#475569]">{t}</span><span className="flex items-center rounded-xl border border-[#E2E8F0] bg-white pr-2.5 focus-within:border-[#047857]"><input inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d.,]/g, '') })} className="min-h-[44px] w-full min-w-0 rounded-xl bg-transparent px-3 text-sm outline-none" /><span translate="no" className="text-[11px] text-[#5B6B82]">{d.currency}</span></span></label>
          ))}</div>
        </fieldset>
      ))}
      {msg && <p role="status" className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button disabled={busy} onClick={() => void save(false)} className="min-h-[48px] rounded-xl border border-[#CBD5E1] text-sm font-semibold disabled:opacity-50">Save</button>
        <button disabled={busy} onClick={() => void save(true)} className="min-h-[48px] rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">Save and confirm</button>
      </div>
    </div>
  );
}
