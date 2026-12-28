// MboaExpress logo: a white M drawn as a road on a green tile, and a yellow dot,
// the destination. The same drawing is the phone icon, the browser icon and the
// brand symbol.
//   mode "loop"   a yellow car drives the road again and again (start screen, loaders)
//   mode "once"   it drives once and stops as the dot (headers)
//   mode "static" the logo itself
//   bare          no tile, for large pale decorations
// People who ask their device for reduced motion always get "static".
import { useEffect, useId, useState } from 'react';

const ROAD = 'M16 92 V26 Q16 12 28 20 L60 50 L92 20 Q104 12 104 26 V66'; // the M
const ROUTE = `${ROAD} V92`; // to the destination
const GREEN = '#047857';
const YELLOW = '#FACC15';
// The lettering of the brand files, as shapes: the same everywhere, no font to load.
const MBOA = 'M190.8 34.1V79H179.9V52.1L169.9 79H161L150.9 52V79H140V34.1H152.9L165.5 65.2L178 34.1ZM219.1 42.8Q223.5 42.8 227.1 45Q230.7 47.3 232.7 51.4Q234.8 55.6 234.8 61.1Q234.8 66.6 232.7 70.8Q230.7 75 227.1 77.2Q223.5 79.5 219.1 79.5Q215.3 79.5 212.5 78Q209.7 76.5 208.1 74V79H197.1V31.6H208.1V48.3Q209.6 45.8 212.5 44.3Q215.4 42.8 219.1 42.8ZM215.8 52.3Q212.5 52.3 210.3 54.7Q208 57 208 61.1Q208 65.2 210.3 67.6Q212.5 70 215.8 70Q219.1 70 221.4 67.6Q223.7 65.2 223.7 61.1Q223.7 57 221.4 54.6Q219.1 52.3 215.8 52.3ZM236.8 61.1Q236.8 55.6 239.2 51.4Q241.7 47.3 245.9 45Q250.1 42.8 255.4 42.8Q260.6 42.8 264.8 45Q269.1 47.3 271.5 51.4Q273.9 55.6 273.9 61.1Q273.9 66.6 271.5 70.8Q269 75 264.7 77.3Q260.5 79.5 255.2 79.5Q250 79.5 245.8 77.3Q241.6 75 239.2 70.9Q236.8 66.7 236.8 61.1ZM262.8 61.1Q262.8 56.9 260.6 54.6Q258.5 52.2 255.4 52.2Q252.2 52.2 250 54.5Q247.9 56.8 247.9 61.1Q247.9 65.4 250 67.7Q252.1 70 255.2 70Q258.4 70 260.6 67.7Q262.8 65.4 262.8 61.1ZM291.7 42.8Q295.5 42.8 298.3 44.3Q301.2 45.8 302.7 48.3V43.3H313.7V79H302.7V73.9Q301.1 76.4 298.3 78Q295.4 79.5 291.6 79.5Q287.3 79.5 283.7 77.2Q280.1 75 278 70.8Q276 66.6 276 61.1Q276 55.6 278 51.4Q280.1 47.3 283.7 45Q287.3 42.8 291.7 42.8ZM294.9 52.3Q291.6 52.3 289.4 54.6Q287.1 57 287.1 61.1Q287.1 65.2 289.4 67.6Q291.6 70 294.9 70Q298.2 70 300.4 67.6Q302.7 65.2 302.7 61.1Q302.7 57 300.4 54.7Q298.2 52.3 294.9 52.3Z';
const EXPRESS = 'M330.9 42.8V51.9H345.6V60.4H330.9V70.2H347.5V79H320V34.1H347.5V42.8ZM374.1 79 367.3 69.1 361.5 79H349.7L361.5 60.8L349.4 43.3H361.7L368.5 53.1L374.3 43.3H386.1L374.1 61.3L386.4 79ZM411 42.8Q415.4 42.8 419 45Q422.6 47.3 424.7 51.4Q426.8 55.6 426.8 61.1Q426.8 66.6 424.7 70.8Q422.6 75 419 77.2Q415.4 79.5 411 79.5Q407.3 79.5 404.4 78Q401.6 76.4 400 74V96H389.1V43.3H400V48.3Q401.6 45.8 404.4 44.3Q407.2 42.8 411 42.8ZM407.7 52.3Q404.5 52.3 402.2 54.7Q399.9 57 399.9 61.1Q399.9 65.2 402.2 67.6Q404.5 70 407.7 70Q411 70 413.3 67.6Q415.6 65.2 415.6 61.1Q415.6 57 413.3 54.6Q411.1 52.3 407.7 52.3ZM453.1 42.9V54.5H450Q446 54.5 443.9 56.2Q441.9 58 441.9 62.4V79H430.9V43.3H441.9V49.2Q443.8 46.3 446.7 44.6Q449.5 42.9 453.1 42.9ZM490.2 63.8H465.4Q465.7 67.1 467.6 68.9Q469.4 70.6 472.2 70.6Q476.3 70.6 477.9 67.2H489.5Q488.6 70.7 486.3 73.5Q484 76.3 480.4 77.9Q476.9 79.5 472.6 79.5Q467.3 79.5 463.2 77.3Q459.1 75 456.8 70.9Q454.5 66.7 454.5 61.1Q454.5 55.6 456.8 51.4Q459.1 47.3 463.2 45Q467.3 42.8 472.6 42.8Q477.8 42.8 481.8 45Q485.8 47.1 488.1 51.2Q490.4 55.2 490.4 60.6Q490.4 62.1 490.2 63.8ZM479.2 57.7Q479.2 54.9 477.2 53.2Q475.3 51.5 472.4 51.5Q469.7 51.5 467.8 53.1Q465.9 54.7 465.5 57.7ZM492.6 67.3H503.4Q503.6 69.1 505.2 70.3Q506.7 71.4 508.9 71.4Q511 71.4 512.1 70.6Q513.2 69.8 513.2 68.6Q513.2 67 511.6 66.3Q510 65.6 506.4 64.7Q502.6 63.8 500 62.8Q497.5 61.8 495.6 59.6Q493.8 57.5 493.8 53.8Q493.8 50.8 495.5 48.2Q497.2 45.7 500.4 44.2Q503.7 42.8 508.3 42.8Q515 42.8 518.9 46.1Q522.8 49.4 523.3 54.9H513.2Q513 53.1 511.6 52Q510.2 50.9 508 50.9Q506 50.9 505 51.6Q504 52.4 504 53.7Q504 55.2 505.6 56Q507.3 56.7 510.7 57.5Q514.7 58.5 517.2 59.5Q519.7 60.5 521.6 62.7Q523.5 64.9 523.5 68.6Q523.5 71.8 521.8 74.2Q520 76.7 516.7 78.1Q513.4 79.5 509.1 79.5Q504.4 79.5 500.7 77.9Q497.1 76.3 495 73.5Q492.9 70.7 492.6 67.3ZM526.7 67.3H537.5Q537.7 69.1 539.3 70.3Q540.8 71.4 543 71.4Q545.1 71.4 546.2 70.6Q547.3 69.8 547.3 68.6Q547.3 67 545.7 66.3Q544.1 65.6 540.5 64.7Q536.7 63.8 534.1 62.8Q531.6 61.8 529.7 59.6Q527.9 57.5 527.9 53.8Q527.9 50.8 529.6 48.2Q531.3 45.7 534.6 44.2Q537.9 42.8 542.4 42.8Q549.1 42.8 553 46.1Q556.9 49.4 557.4 54.9H547.3Q547.1 53.1 545.7 52Q544.3 50.9 542.1 50.9Q540.2 50.9 539.1 51.6Q538.1 52.4 538.1 53.7Q538.1 55.2 539.7 56Q541.4 56.7 544.8 57.5Q548.8 58.5 551.3 59.5Q553.8 60.5 555.7 62.7Q557.6 64.9 557.6 68.6Q557.6 71.8 555.9 74.2Q554.1 76.7 550.8 78.1Q547.5 79.5 543.2 79.5Q538.5 79.5 534.8 77.9Q531.2 76.3 529.1 73.5Q527 70.7 526.7 67.3Z';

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

export function LogoMark({ size = 40, mode = 'loop', title = 'MboaExpress', bare = false }: { size?: number; mode?: Mode; title?: string; bare?: boolean }) {
  const reduced = usePrefersReducedMotion();
  const m: Mode = reduced ? 'static' : mode;
  const routeId = `mbx-road-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const loop = m === 'loop';
  const line = { fill: 'none', stroke: '#FFFFFF', strokeWidth: 21, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} className="shrink-0" {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}>
      {!bare && <rect width={120} height={120} rx={27} fill={GREEN} />}
      <g transform="translate(15 21) scale(.75)">
        {m !== 'static' && <path d={ROAD} {...line} opacity={0.28} />}
        <path d={ROAD} {...line} pathLength={100} strokeDasharray={m === 'static' ? undefined : '100 200'}>
          {m !== 'static' && <animate attributeName="stroke-dashoffset" values={loop ? '100;0;0' : '100;0'} keyTimes={loop ? '0;0.6;1' : '0;1'} dur={loop ? '3.4s' : '1.9s'} repeatCount={loop ? 'indefinite' : '1'} fill={loop ? 'remove' : 'freeze'} />}
          {loop && <animate attributeName="opacity" values="1;1;0" keyTimes="0;0.9;1" dur="3.4s" repeatCount="indefinite" />}
        </path>
        {m === 'static' ? <circle cx={104} cy={92} r={13} fill={YELLOW} /> : (
          <>
            <path id={routeId} d={ROUTE} fill="none" />
            <circle r={13} fill={YELLOW}>
              <animateMotion dur={loop ? '3.4s' : '2.2s'} repeatCount={loop ? 'indefinite' : '1'} fill={loop ? 'remove' : 'freeze'} calcMode="linear"
                keyPoints={loop ? '0;1;1' : '0;1'} keyTimes={loop ? '0;0.68;1' : '0;1'}>
                <mpath href={`#${routeId}`} />
              </animateMotion>
            </circle>
          </>
        )}
      </g>
    </svg>
  );
}

/** The symbol and the name. `size` is the height of the symbol. */
export function Logo({ size = 36, mode = 'once', tone = 'dark' }: { size?: number; mode?: Mode; tone?: Tone }) {
  const height = Math.round(size * 0.6);
  return (
    <span className="inline-flex shrink-0 items-center gap-2.5" role="img" aria-label="MboaExpress" translate="no">
      <LogoMark size={size} mode={mode} title="" />
      <svg viewBox="138 29 424 66" height={height} width={Math.round(height * 424 / 66)} aria-hidden="true">
        <path d={MBOA} fill={tone === 'dark' ? '#FFFFFF' : 'var(--mbx-ink, #0F172A)'} />
        <path d={EXPRESS} fill={tone === 'dark' ? '#34D399' : `var(--mbx-green, ${GREEN})`} />
      </svg>
    </span>
  );
}
