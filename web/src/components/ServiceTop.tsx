// The top of a service page: its drawing, what it is for in one line, and the three steps.
import type { ReactNode } from 'react';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';

export function ServiceTop({ art, width, title, text, steps, children }: { art: ArtName; width: number; title: string; text: string; steps: [string, string, string]; children?: ReactNode }) {
  return (
    <header className="mb-4 overflow-hidden rounded-3xl border border-[#ECE8DD] bg-gradient-to-b from-white to-[#FBF9F2] p-4 shadow-[0_3px_12px_rgba(15,23,42,0.04)]">
      <div className="flex items-center gap-3.5">
        <span className="flex h-[58px] w-[62px] shrink-0 items-center justify-center"><ServiceArt name={art} width={width} /></span>
        <div className="min-w-0 flex-1"><h1 className="hidden font-display text-xl font-semibold text-[#0F172A] sm:block">{title}</h1><p className="text-[13px] leading-snug text-[#475569]">{text}</p></div>
      </div>
      <ol className="mt-3 grid grid-cols-3 gap-2 border-t border-[#F1EEE5] pt-3">
        {steps.map((s, i) => <li key={s} className="min-w-0 text-[12px] leading-tight text-[#475569]"><span aria-hidden translate="no" className="mb-1 flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[#C9A227] text-[11px] font-semibold text-[#7A5F0B]">{i + 1}</span><span>{s}</span></li>)}
      </ol>
      {children}
    </header>
  );
}
