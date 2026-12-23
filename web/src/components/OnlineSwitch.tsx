// Drivers: one switch to receive requests or rest. The same everywhere.
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

export function OnlineSwitch({ onBlocked, dark = false }: { onBlocked?: () => void; dark?: boolean }) {
  const { profile, refreshProfile } = useAuth();
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [error, setError] = useState(false);
  const online = wanted ?? Boolean(profile?.is_online);
  const flip = async () => {
    if (!profile || wanted !== null) return;
    const next = !online;
    setWanted(next); setError(false);
    const { data, error: failed } = await supabase.from('profiles').update({ is_online: next }).eq('id', profile.id).select('is_online').maybeSingle();
    await refreshProfile();
    setWanted(null);
    if (failed) setError(true);
    // The server refuses when a transport paper is missing or out of date.
    else if (next && data && !data.is_online) onBlocked?.();
  };
  return (
    <button role="switch" aria-checked={online} aria-label={online ? 'Online' : 'Offline'} aria-busy={wanted !== null} onClick={flip}
      className={`flex min-h-[52px] w-full items-center justify-between gap-5 rounded-full border py-2 pl-5 pr-2.5 text-left transition sm:w-auto ${dark ? 'border-white/15 bg-white/10 hover:bg-white/15' : 'border-[#E2E8F0] bg-white/80 hover:bg-white'}`}>
      <span className="flex items-center gap-3">
        <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
          {online && <span className="absolute inset-0 animate-ping rounded-full bg-[#10B981] opacity-60 motion-reduce:hidden" />}
          <span className={`relative h-2.5 w-2.5 rounded-full ${online ? 'bg-[#10B981]' : dark ? 'bg-white/40' : 'bg-[#CBD5E1]'}`} />
        </span>
        <span>
          <span className={`block text-sm font-semibold leading-tight ${dark ? 'text-white' : 'text-[#0F172A]'}`}>{online ? 'Online' : 'Offline'}</span>
          <span className={`block text-[11px] leading-tight ${error ? 'text-[#DC2626]' : dark ? 'text-[#CBD5E1]' : 'text-[#64748B]'}`}>{error ? 'No connection, try again' : online ? 'You receive requests' : 'Slide to receive requests'}</span>
        </span>
      </span>
      <span className={`relative h-8 w-14 shrink-0 rounded-full transition-colors duration-300 ${online ? 'bg-[#047857]' : dark ? 'bg-white/20' : 'bg-[#E2E8F0]'}`} aria-hidden="true">
        <span className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow-md transition-transform duration-300 ${online ? 'translate-x-6' : ''} ${wanted !== null ? 'animate-pulse' : ''}`} />
      </span>
    </button>
  );
}
