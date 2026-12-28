// A day and a time in one box, written in the language of the app. The phone's own picker
// opens on a tap: its field lies over the box, unseen, because iPhones draw it too wide.
import { CalendarClock, ChevronDown } from 'lucide-react';

const said = (v: string) => { const d = new Date(`${v.slice(0, 16)}:00Z`); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }); };

export function DateBox({ label, value, min, onChange, empty = 'Choose the day and the time', className = '' }: { label: string; value: string; min?: string; onChange: (v: string) => void; empty?: string; className?: string }) {
  const text = value ? said(value) : '';
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1 block text-[12px] font-semibold text-[#475569]">{label}</span>
      <span className="mbx-line relative flex min-h-[50px] w-full items-center gap-3 rounded-2xl px-3.5 focus-within:!shadow-[inset_0_0_0_1.5px_#C9A227]">
        <CalendarClock size={18} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
        {text ? <span translate="no" className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[#0F172A]">{text}</span> : <span className="min-w-0 flex-1 truncate text-sm font-normal text-[#5B6B82]">{empty}</span>}
        <ChevronDown size={17} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
        <input type="datetime-local" value={value} min={min} onChange={(e) => onChange(e.target.value)} onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* it opens by itself */ } }} className="absolute inset-0 h-full w-full min-w-0 cursor-pointer opacity-0" />
      </span>
    </label>
  );
}
