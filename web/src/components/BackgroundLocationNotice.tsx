// Store app only: tells the driver, before Android asks, that the position is
// used while online even with the app closed (Google Play asks for this text).
import { MapPin } from 'lucide-react';
import { isNative } from '@/lib/native';
import { chooseBackgroundLocation, useBackgroundLocationChoice } from '@/lib/live-map';

export function BackgroundLocationNotice({ online }: { online: boolean }) {
  const choice = useBackgroundLocationChoice();
  if (!isNative() || !online || choice) return null;
  return (
    <div role="alertdialog" aria-modal="true" aria-label="Your position while you are online" className="fixed inset-0 z-[1200] flex items-end justify-center bg-[#0F172A]/50 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#047857]"><MapPin size={22} /></span>
        <h2 className="mt-4 font-display text-xl font-semibold text-[#0F172A]">Your position while you are online</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#475569]">MboaExpress collects your location to send you nearby trips and show customers where you are, even when the app is closed or not in use.</p>
        <p className="mt-2 text-sm leading-relaxed text-[#475569]">It stops as soon as you go offline. A notification stays visible while it is on.</p>
        <button onClick={() => chooseBackgroundLocation('yes')} className="mt-5 min-h-[48px] w-full rounded-xl bg-[#047857] text-sm font-semibold text-white">Agree and continue</button>
        <button onClick={() => chooseBackgroundLocation('no')} className="mt-2 min-h-[44px] w-full rounded-xl text-sm font-semibold text-[#475569]">Only while the app is open</button>
      </div>
    </div>
  );
}
