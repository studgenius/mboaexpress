import { formatMoney, setCurrency } from '@/lib/money';
import { useState, useEffect, createContext, useContext, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';

export interface CountryConfig {
  id: string;
  code: string;
  name: string;
  dial_code: string;
  currency_code: string;
  currency_symbol: string;
  currency_locale: string;
  payment_methods: string[];
  primary_language: string;
  languages: string[];
  flag_emoji: string | null;
  base_fare_car: number;
  base_fare_moto: number;
  base_fare_moto_pro: number;
  base_fare_private_driver: number;
  base_fare_airport: number;
  per_km_car: number;
  per_km_moto: number;
  per_km_private_driver: number;
  per_km_airport: number;
  hourly_rate_moto: number;
  hourly_rate_car: number;
  /** Yellow cab by the hour; 0 = the price of the private car. */
  hourly_rate_taxi?: number;
  /** A driver for the car of the passenger. */
  hourly_rate_driver?: number;
  daily_rate: number;
  commission_rate: number;
  is_active: boolean;
  is_default: boolean;
  /** Booking channels: WhatsApp number, SMS number, USSD code, phone line. */
  channels?: { whatsapp?: string; sms?: string; ussd?: string; phone?: string };
  launch_status?: 'planned' | 'preparing' | 'pilot' | 'live' | 'paused';
  cities?: string[];
  emergency?: { label: string; number: string }[];
}

const DEFAULT_CONFIG: CountryConfig = {
  id: '',
  code: 'CM',
  name: 'Cameroon',
  dial_code: '+237',
  currency_code: 'XAF',
  currency_symbol: 'FCFA',
  currency_locale: 'fr-FR',
  payment_methods: ['MTN MoMo', 'Orange Money', 'Cash'],
  primary_language: 'fr',
  languages: ['fr', 'en'],
  flag_emoji: '🇨🇲',
  base_fare_car: 300,
  base_fare_moto: 150,
  base_fare_moto_pro: 3500,
  base_fare_private_driver: 7000,
  base_fare_airport: 2500,
  per_km_car: 130,
  per_km_moto: 75,
  per_km_private_driver: 500,
  per_km_airport: 400,
  hourly_rate_moto: 2500,
  hourly_rate_car: 7000,
  hourly_rate_taxi: 3500,
  hourly_rate_driver: 2000,
  daily_rate: 50000,
  commission_rate: 10,
  is_active: true,
  is_default: true,
};

interface CountryContextValue {
  country: CountryConfig;
  loading: boolean;
  setCountryCode: (code: string) => void;
  formatCurrency: (value: number) => string;
}

const CountryContext = createContext<CountryContextValue>({
  country: DEFAULT_CONFIG,
  loading: true,
  setCountryCode: () => {},
  formatCurrency: formatMoney,
});

const STORAGE_KEY = 'njanga_country_code';

export function CountryProvider({ children }: { children: ReactNode }) {
  const [country, setCountry] = useState<CountryConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);

  const loadCountry = async (code: string) => {
    const { data } = await supabase
      .from('countries')
      .select('*')
      .eq('code', code)
      .single();
    if (data) {
      setCountry(data as CountryConfig);
    }
    setLoading(false);
  };

  useEffect(() => {
    // The country this database belongs to says the currency and the country shown first.
    void supabase.rpc('home_country').then(({ data }) => {
      const home = data as { code: string; currency: string } | null;
      if (home && setCurrency(home.currency)) { window.location.reload(); return; }
      void loadCountry(localStorage.getItem(STORAGE_KEY) || home?.code || 'CM');
    });
  }, []);

  const setCountryCode = (code: string) => {
    localStorage.setItem(STORAGE_KEY, code);
    loadCountry(code);
  };

  // One database, one currency: see lib/money.ts.
  const formatCurrency = formatMoney;

  return (
    <CountryContext.Provider value={{ country, loading, setCountryCode, formatCurrency }}>
      {children}
    </CountryContext.Provider>
  );
}

export function useCountry() {
  return useContext(CountryContext);
}
