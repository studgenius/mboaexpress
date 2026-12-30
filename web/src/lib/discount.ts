// The discounts the app gives by itself (see auto_discount on the server, which decides).
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
export type DiscountRule = 'first' | 'back' | 'regular' | 'quiet' | 'birthday';
export interface MyDiscount { rule: DiscountRule; pct: number; max: number }
export const discountText = (r: DiscountRule) => ({ first: 'on your first trip', back: 'Welcome back', regular: 'to thank you for your loyalty', quiet: 'at this quiet hour', birthday: 'for your birthday' }[r]);
export function useMyDiscount(country?: string, userId?: string): MyDiscount | null {
  const [d, setD] = useState<MyDiscount | null>(null);
  useEffect(() => { if (userId) void supabase.rpc('my_discount', { p_country: country ?? null }).then(({ data }) => setD(data as MyDiscount | null)); }, [country, userId]);
  return d;
}
