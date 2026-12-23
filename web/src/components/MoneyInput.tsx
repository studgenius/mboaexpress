// A field for an amount. The value outside is always the smallest unit, as a
// string ('' when empty); inside, people type "25.50" or "2500".
import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { currencyOf, parseMoney, toMajor, type Currency } from '@/lib/money';

const show = (v: string | number, cur: Currency) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? '' : cur.decimals ? String(Number(toMajor(Number(v), cur).toFixed(2))) : String(Math.round(Number(v))));

export function MoneyInput({ value, onValue, code, ...rest }: { value: string | number; onValue: (minor: string) => void; /** another currency than this country's */ code?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const cur = currencyOf(code);
  const [text, setText] = useState(() => show(value, cur));
  // Changed from outside (a preset, a reset): follow. What is being typed ("25.") stays.
  useEffect(() => { setText((t) => ((parseMoney(t, cur) ?? 0) === Number(value || 0) && (value !== '' || t === '') ? t : show(value, cur))); }, [value, cur]);
  return (
    <input {...rest} inputMode={cur.decimals ? 'decimal' : 'numeric'} autoComplete="off" value={text}
      onChange={(e) => {
        const raw = cur.decimals ? e.target.value.replace(/[^\d.,]/g, '').replace(/^(\d{0,7})\d*([.,]\d{0,2})?.*$/, '$1$2') : e.target.value.replace(/\D/g, '').slice(0, 9);
        const minor = parseMoney(raw, cur);
        setText(raw); onValue(minor === null ? '' : String(minor));
      }} />
  );
}
