// Home page: the businesses around the person, by logo, with their discount.
import { useEffect, useState } from 'react';
import { ChevronRight, LocateFixed } from 'lucide-react';
import { ShopLogo } from '@/components/ShopLogo';
import { supabase } from '@/lib/supabase';
import { askShop, nearShops, type Shop } from '@/lib/near';
import { positionAsked, positionKnown } from '@/lib/place';

export function NearbyShops({ onNavigate }: { onNavigate: (v: string) => void }) {
  const [list, setList] = useState<Shop[]>([]);
  const [at, setAt] = useState<{ lat: number; lng: number } | null>(null);
  const [ask, setAsk] = useState<'no' | 'can' | 'busy' | 'refused'>('no');
  useEffect(() => {
    let live = true;
    void supabase.from('shops').select('*').limit(300).then(({ data }) => { if (live) setList((data as Shop[] | null) ?? []); });
    void positionKnown().then((p) => { if (!live) return; if (p) setAt(p); else setAsk('can'); });
    return () => { live = false; };
  }, []);
  const { shops, around } = nearShops(list, at);
  if (shops.length === 0) return null;
  const locate = async () => { setAsk('busy'); const p = await positionAsked(); if (p) { setAt(p); setAsk('no'); } else setAsk('refused'); };
  const go = (id?: string) => { if (id) askShop(id); onNavigate('shops'); };
  return (
    <section aria-label="Shops and restaurants" className="mb-4">
      <h2 className="flex items-center gap-3 px-1 font-display text-[15px] font-semibold text-[#0F172A]"><span>{around ? 'Near you' : 'Shops and restaurants'}</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /><button onClick={() => go()} className="-my-1 flex min-h-[44px] items-center gap-0.5 font-sans text-[13px] font-semibold text-[#047857]"><span>See all</span><ChevronRight size={15} /></button></h2>
      <div className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto px-3 pb-1 pt-1.5 sm:mx-0 sm:px-0">
        {shops.slice(0, 14).map(({ shop, km, minutes }) => (
          <button key={shop.id} onClick={() => go(shop.id)} className="flex w-[88px] shrink-0 flex-col items-center px-1 text-center">
            <ShopLogo shop={shop} off={shop.offer_pct} closed={!shop.is_open} />
            <span translate="no" className="mt-2.5 line-clamp-2 text-[12px] font-semibold leading-tight text-[#0F172A]">{shop.name.replace(/ \(exemple\)$/, '')}</span>
            <span className="mt-0.5 text-[11px] text-[#5B6B82]">{shop.is_open ? <><span translate="no">~{minutes} min</span>{km != null && <span translate="no" className="block whitespace-nowrap">{km < 1 ? `${Math.max(100, Math.round(km * 10) * 100)} m` : `${km.toFixed(1)} km`}</span>}</> : 'Closed'}</span>
          </button>
        ))}
      </div>
      {!around && ask !== 'no' && (ask === 'refused' ? <p className="mt-1 px-1 text-xs text-[#5B6B82]">Your position is off for this site. You can allow it in the settings of your phone.</p>
        : <button onClick={() => void locate()} disabled={ask === 'busy'} className="mt-1 flex min-h-[44px] items-center gap-2 px-1 text-[13px] font-semibold text-[#047857]"><LocateFixed size={16} /> <span>{ask === 'busy' ? 'Finding where you are…' : 'Show what is around me'}</span></button>)}
    </section>
  );
}
