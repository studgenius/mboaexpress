// The app stays open for days on a phone: when a newer one is online, a line offers it.
import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

const main = (html: string) => /<script[^>]+type="module"[^>]+src="([^"]+)"/.exec(html)?.[1] ?? null;
export function NewVersion() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.getAttribute('src');
    if (!mine || /^capacitor:|^file:/.test(location.protocol)) return;
    let last = 0;
    const look = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return;
      last = Date.now();
      try { const r = await fetch('/', { cache: 'no-store' }); const now = r.ok ? main(await r.text()) : null; if (now && now !== mine) setReady(true); } catch { /* no network */ }
    };
    void look();
    const t = window.setInterval(() => void look(), 10 * 60_000);
    document.addEventListener('visibilitychange', look);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', look); };
  }, []);
  if (!ready) return null;
  return (
    <button onClick={() => window.location.reload()} className="mb-4 flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-[#E9DDB4] bg-[#FDFBF4] px-3.5 text-left text-[13px] text-[#475569]">
      <RefreshCw size={15} className="shrink-0 text-[#A8861B]" /><span className="flex-1">A new version of MboaExpress is ready.</span><span className="font-semibold text-[#047857]">Update</span>
    </button>
  );
}
