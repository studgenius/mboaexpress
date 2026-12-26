// Awa, the guide and assistant of the app. In a file of its own: she is on every page.
import { useId } from 'react';

/** Our own character: helmet, green riding jacket and reflective bands, like the people who drive and deliver. */
export function Awa({ size = 72, talking = false, still = false }: { size?: number; talking?: boolean; still?: boolean }) {
  const clip = `awa${useId().replace(/\W/g, '')}`;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className="overflow-visible">
      <circle cx="60" cy="60" r="58" fill="#D1FAE5" />
      <clipPath id={clip}><circle cx="60" cy="60" r="58" /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <path d="M0 104 H120 V120 H0 Z" fill="#A7F3D0" />
        <g className={`origin-[60px_110px] ${still ? '' : 'motion-safe:animate-[botfloat_3.2s_ease-in-out_infinite]'}`}>
          <path d="M20 124 C20 98 40 91 60 91 C80 91 100 98 100 124 Z" fill="#047857" />
          <path d="M33 97 L41 124 H49 L41 94 Z M87 97 L79 124 H71 L79 94 Z" fill="#FACC15" />
          <path d="M47 91 Q60 102 73 91 L70 87 H50 Z" fill="#065F46" />
          <path d="M60 97 V124" stroke="#065F46" strokeWidth="2" />
          <rect x="52" y="76" width="16" height="17" rx="7" fill="#7C4A2D" />
          <ellipse cx="60" cy="62" rx="22" ry="24" fill="#8D5636" />
          <path d="M33 60 C28 20 92 20 87 60 C87 52 82 47 77 46 H43 C38 47 33 52 33 60 Z" fill="#FACC15" />
          <path d="M55 30.5 h10 l2 15.5 h-14 Z" fill="#047857" />
          <path d="M39 47 Q60 38 81 47 L80 41 Q60 32 40 41 Z" fill="#0F172A" />
          <path d="M45 42.5 Q56 38.5 62 38.7" stroke="#94A3B8" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <path d="M34.5 58 Q36 78 47 85 M85.5 58 Q84 78 73 85" stroke="#0F172A" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <ellipse cx="51" cy="61" rx="2.9" ry="3.5" fill="#1C1917" /><ellipse cx="69" cy="61" rx="2.9" ry="3.5" fill="#1C1917" />
          <path d="M46.5 54 q4.5 -2.6 8.5 0 M65 54 q4.5 -2.6 8.5 0" stroke="#1C1917" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path d={talking ? 'M52 71 Q60 83 68 71 Z' : 'M52 71 Q60 78 68 71'} fill={talking ? '#ffffff' : 'none'} stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
      <g className="origin-[100px_104px] motion-safe:animate-[awawave_.8s_ease-in-out_3]"><rect x="94" y="72" width="13" height="34" rx="6.5" fill="#047857" /><rect x="94" y="80" width="13" height="5" fill="#FACC15" /><path d="M95.5 66 V54 M99.3 65 V50.5 M103.2 65 V51.5 M106.8 66 V55 M94 69 L88.5 62.5" stroke="#8D5636" strokeWidth="3.6" strokeLinecap="round" /><rect x="93.6" y="62" width="15" height="12.5" rx="5.5" fill="#8D5636" /></g>
    </svg>
  );
}
