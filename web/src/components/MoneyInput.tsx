// A field for an amount. The value outside is always the smallest unit, as a
// string ('' when empty); inside, people type "25.50" or "2500".
import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { currency, parseMoney, toMajor } from '@/lib/money';

const show = (v: string | number) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? '' : currency().decimals ? String(Number(toMajor(Number(v)).toFixed(2))) : String(Math.round(Number(v))));

export function MoneyInput({ value, onValue, ...rest }: { value: string | number; onValue: (minor: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [text, setText] = useState(() => show(value));
  // Changed from outside (a preset, a reset): follow. What is being typed ("25.") stays.
  useEffect(() => { setText((t) => ((parseMoney(t) ?? 0) === Number(value || 0) && (value !== '' || t === '') ? t : show(value))); }, [value]);
  return (
    <input {...rest} inputMode={currency().decimals ? 'decimal' : 'numeric'} autoComplete="off" value={text}
      onChange={(e) => {
        const raw = currency().decimals ? e.target.value.replace(/[^\d.,]/g, '').replace(/^(\d{0,7})\d*([.,]\d{0,2})?.*$/, '$1$2') : e.target.value.replace(/\D/g, '').slice(0, 9);
        const minor = parseMoney(raw);
        setText(raw); onValue(minor === null ? '' : String(minor));
      }} />
  );
}
