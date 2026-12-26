// One switch for every "receive work or rest" choice: driver online, errands
// on, shop open. Same look and same behaviour everywhere.
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

interface StatusSwitchProps {
  on: boolean; labels: { on: string; off: string }; hints: { on: string; off: string };
  /** Saves the choice; throws when it could not be saved. */
  onFlip: (next: boolean) => Promise<void>;
  dark?: boolean; wide?: boolean;
}

export function StatusSwitch({ on: saved, labels, hints, onFlip, dark = false, wide = false }: StatusSwitchProps) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  const [error, setError] = useState(false);
  const on = wanted ?? saved;
  const flip = async () => {
    if (wanted !== null) return;
    setWanted(!saved); setError(false);
    try { await onFlip(!saved); } catch { setError(true); }
    setWanted(null);
  };
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={on ? labels.on : labels.off} aria-busy={wanted !== null} onClick={flip}
      className={`flex min-h-[52px] w-full items-center justify-between gap-5 rounded-full border py-2 pl-5 pr-2.5 text-left transition ${wide ? '' : 'sm:w-auto'} ${dark ? 'border-white/15 bg-white/10 hover:bg-white/15' : 'border-[#E2E8F0] bg-white/80 hover:bg-white'}`}>
      <span className="flex min-w-0 items-center gap-3">
        <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
          {on && <span className="absolute inset-0 animate-ping rounded-full bg-[#10B981] opacity-60 motion-reduce:hidden" />}
          <span className={`relative h-2.5 w-2.5 rounded-full ${on ? 'bg-[#10B981]' : dark ? 'bg-white/40' : 'bg-[#CBD5E1]'}`} />
        </span>
        <span className="min-w-0">
          <span className={`block text-sm font-semibold leading-tight ${dark ? 'text-white' : 'text-[#0F172A]'}`}>{on ? labels.on : labels.off}</span>
          <span role={error ? 'alert' : undefined} className={`block text-[12px] leading-tight ${error ? (dark ? 'text-[#FCA5A5]' : 'text-[#DC2626]') : dark ? 'text-[#CBD5E1]' : 'text-[#5B6B82]'}`}>{error ? 'No connection, try again' : on ? hints.on : hints.off}</span>
        </span>
      </span>
      <span className={`relative h-8 w-14 shrink-0 rounded-full transition-colors duration-300 ${on ? (dark ? 'bg-[#34D399]' : 'bg-[#047857]') : dark ? 'bg-white/20' : 'bg-[#E2E8F0]'}`} aria-hidden="true">
        <span className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow-md transition-transform duration-300 ${on ? 'translate-x-6' : ''} ${wanted !== null ? 'animate-pulse' : ''}`} />
      </span>
    </button>
  );
}

/** Drivers: online or offline. */
export function OnlineSwitch({ onBlocked, onChanged, dark, wide }: { onBlocked?: () => void; onChanged?: () => void; dark?: boolean; wide?: boolean }) {
  const { profile, refreshProfile } = useAuth();
  const flip = async (next: boolean) => {
    if (!profile) return;
    const { data, error } = await supabase.from('profiles').update({ is_online: next }).eq('id', profile.id).select('is_online').maybeSingle();
    await refreshProfile();
    if (error) throw error;
    // The server refuses when a transport paper is missing or out of date.
    if (next && data && !data.is_online) onBlocked?.(); else onChanged?.();
  };
  return <StatusSwitch on={Boolean(profile?.is_online)} labels={{ on: 'Online', off: 'Offline' }} hints={{ on: 'You receive requests', off: 'Slide to receive requests' }} onFlip={flip} dark={dark} wide={wide} />;
}
