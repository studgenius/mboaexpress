// MboaExpress logo: the letter M drawn as a road. A yellow car drives it, the
// road turns green behind it and a red dot marks the destination: the
// colours of the Cameroonian flag.
//   mode "loop"   repeats (start screen, loaders)
//   mode "once"   plays once and stays on the final frame (headers)
//   mode "static" final frame only
// People who ask their device for reduced motion always get "static".
import { useEffect, useId, useState } from 'react';

const ROAD = 'M16 92 V26 Q16 12 28 20 L60 50 L92 20 Q104 12 104 26 V92';
const RED = '#CE1126';
const YELLOW = '#FACC15';
const GREEN = '#047857';

type Mode = 'loop' | 'once' | 'static';
type Tone = 'dark' | 'light';

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
  });
  useEffect(() => {
    let mq: MediaQueryList;
    try { mq = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch { return; }
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

export function LogoMark({ size = 40, mode = 'loop', tone = 'dark', title = 'MboaExpress' }: { size?: number; mode?: Mode; tone?: Tone; title?: string }) {
  const reduced = usePrefersReducedMotion();
  const m: Mode = reduced ? 'static' : mode;
  const pathId = `mbx-road-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const road = tone === 'dark' ? '#334155' : '#0F172A';
  const car = tone === 'dark' ? YELLOW : GREEN;
  const carRing = tone === 'dark' ? '#0F172A' : '#FFFFFF';
  const loop = m === 'loop';
  const rep = loop ? 'indefinite' : '1';
  const fill = loop ? 'remove' : 'freeze';
  const dur = '4s';

  return (
    <svg viewBox="0 0 120 104" width={size} height={Math.round(size * 104 / 120)} {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}>
      <path d={ROAD} fill="none" stroke={road} strokeWidth={16} strokeLinecap="round" strokeLinejoin="round" />
      {/* Green trail behind the car */}
      <path d={ROAD} fill="none" stroke={GREEN} strokeWidth={16} strokeLinecap="round" strokeLinejoin="round"
        pathLength={100} strokeDasharray="100 100" strokeDashoffset={m === 'static' ? 0 : 100}>
        {m !== 'static' && <animate attributeName="stroke-dashoffset" values={loop ? '100;0;0' : '100;0'} keyTimes={loop ? '0;0.7;1' : '0;1'} dur={loop ? dur : '2.8s'} repeatCount={rep} fill={fill} />}
        {loop && <animate attributeName="opacity" values="1;1;0" keyTimes="0;0.86;1" dur={dur} repeatCount="indefinite" />}
      </path>
      <path id={pathId} d={ROAD} fill="none" stroke={YELLOW} strokeWidth={tone === 'dark' ? 1.6 : 2} strokeDasharray="4 5" strokeLinecap="round" />
      {/* Arrival ring */}
      {loop && (
        <circle cx={104} cy={92} r={8} fill="none" stroke={YELLOW} strokeWidth={2.5} opacity={0}>
          <animate attributeName="r" values="8;8;20" keyTimes="0;0.7;1" dur={dur} repeatCount="indefinite" />
          <animate attributeName="opacity" values="0;0.9;0" keyTimes="0;0.7;1" dur={dur} repeatCount="indefinite" />
        </circle>
      )}
      {/* Red destination dot */}
      <circle cx={104} cy={92} r={m === 'static' ? 11 : 0} fill={RED}>
        {loop && <animate attributeName="r" values="0;0;14;11;11;0" keyTimes="0;0.68;0.75;0.8;0.94;1" dur={dur} repeatCount="indefinite" />}
        {m === 'once' && <animate attributeName="r" values="0;0;14;11" keyTimes="0;0.97;0.99;1" dur="2.9s" fill="freeze" />}
      </circle>
      {/* The car */}
      {m === 'static' ? (
        <circle cx={104} cy={92} r={7.5} fill={car} stroke={carRing} strokeWidth={3} />
      ) : (
        <circle r={7.5} fill={car} stroke={carRing} strokeWidth={3}>
          <animateMotion dur={loop ? dur : '2.8s'} repeatCount={rep} fill={fill} calcMode="linear"
            keyPoints={loop ? '0;1;1' : '0;1'} keyTimes={loop ? '0;0.7;1' : '0;1'}>
            <mpath href={`#${pathId}`} />
          </animateMotion>
        </circle>
      )}
    </svg>
  );
}

/** Mark plus the MboaExpress wordmark. */
export function Logo({ size = 36, mode = 'once', tone = 'dark', textClassName = 'text-[21px]' }: { size?: number; mode?: Mode; tone?: Tone; textClassName?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark size={size} mode={mode} tone={tone} title="" />
      <span className={`font-display font-bold tracking-tight ${textClassName} ${tone === 'dark' ? 'text-white' : 'text-[#0F172A]'}`}>
        Mboa<span className={`font-medium ${tone === 'dark' ? 'text-[#34D399]' : 'text-[#047857]'}`}>Express</span>
      </span>
    </span>
  );
}
