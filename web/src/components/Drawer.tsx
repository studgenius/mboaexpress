// A panel that slides in from the right (bottom sheet on phones).
import { useEffect } from 'react';
import { X } from 'lucide-react';

export function Drawer({ open, onClose, title, subtitle, children, footer, wide = false }: {
  open: boolean; onClose: () => void; title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[1100] flex justify-end bg-[#0F172A]/40 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className={`mt-auto flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:mt-0 sm:h-full sm:max-h-none sm:rounded-none sm:rounded-l-3xl ${wide ? 'sm:max-w-xl' : 'sm:max-w-md'} animate-[slidein_.22s_ease-out]`}>
        <div className="flex items-start justify-between gap-3 border-b border-[#F1F5F9] px-6 py-5">
          <div className="min-w-0"><h2 className="truncate font-display text-lg font-semibold">{title}</h2>{subtitle && <p className="mt-0.5 text-xs text-[#64748B]">{subtitle}</p>}</div>
          <button onClick={onClose} className="rounded-full bg-[#F1F5F9] p-2 text-[#475569] hover:bg-[#E2E8F0]" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="border-t border-[#F1F5F9] px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

export function DetailRow({ label, value, strong = false }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <span className="text-[#64748B]">{label}</span>
      <span className={`text-right ${strong ? 'font-display text-base font-bold text-[#0F172A]' : 'font-medium text-[#0F172A]'}`}>{value}</span>
    </div>
  );
}
