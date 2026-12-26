// The green banner with the cloth, at the top of the main pages.
import type { ReactNode } from 'react';

/** Diamonds and steps, after the woven and dyed cloths of the Grassfields. Ours, drawn here. */
export const Cloth = () => (
  <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-[#E9D48A] opacity-[0.10]">
    <defs><pattern id="mbx-cloth" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M22 3 L41 22 L22 41 L3 22 Z M22 13 L31 22 L22 31 L13 22 Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M0 0 h5 v5 h-5 Z M39 0 h5 v5 h-5 Z M0 39 h5 v5 h-5 Z M39 39 h5 v5 h-5 Z M20 20 h4 v4 h-4 Z" fill="currentColor" /></pattern></defs>
    <rect width="100%" height="100%" fill="url(#mbx-cloth)" />
  </svg>
);

export function Hero({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#065F46] to-[#053B2E] text-white shadow-[0_8px_22px_rgba(4,120,87,0.24)] ${className}`}>
      <Cloth />
      <div className="relative">{children}</div>
    </section>
  );
}
