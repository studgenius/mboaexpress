// For the team, on every page: someone is asking for help now.
import { useEffect, useState } from 'react';
import { ChevronRight, Siren } from 'lucide-react';
import { supabase } from '@/lib/supabase';

export function SosTeamBar({ onOpen, hidden }: { onOpen: () => void; hidden: boolean }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const ask = () => void supabase.rpc('admin_sos_open').then(({ data, error }) => { if (!error) setN(Number(data) || 0); });
    ask();
    const t = window.setInterval(ask, 15_000);
    return () => window.clearInterval(t);
  }, [hidden]);
  if (n === 0 || hidden) return null;
  return <button onClick={onOpen} role="alert" className="flex min-h-[52px] w-full items-center gap-3 bg-[#B91C1C] px-4 text-left text-sm font-bold text-white"><Siren size={19} className="shrink-0 animate-pulse" /><span className="min-w-0 flex-1">{n === 1 ? '1 SOS alert open: call now' : `${n} SOS alerts open: call now`}</span><ChevronRight size={18} /></button>;
}
