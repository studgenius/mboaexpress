// Flight status for drivers on airport trips. Web APIs only (Deno + Node).
//
// FLIGHT_API=aviationstack with AVIATIONSTACK_KEY gives live status
// (AVIATIONSTACK_BASE defaults to https://api.aviationstack.com/v1; the
// free plan may only allow http). Without it, the briefing uses what the
// passenger entered. ANTHROPIC_API_KEY makes Claude write the briefing;
// otherwise fixed rules do. Only flight facts are sent to the AI, never
// the passenger's name, phone or address.

import type { Env, FetchLike } from '../payments/types.ts';

export interface FlightLeg {
  iata: string | null; airport: string | null; scheduled: string | null; estimated: string | null;
  terminal: string | null; gate: string | null; baggage?: string | null; delayMin: number | null;
}
export interface FlightInfo { flight: string; airline: string | null; status: string | null; departure: FlightLeg; arrival: FlightLeg; source: string }

export interface FlightContext {
  flight_number: string; direction: 'pickup' | 'dropoff' | null; airport_iata: string | null; airport_name: string | null;
  flight_time: string | null; international: boolean | null; scheduled_time: string | null; flight_date: string;
}

export interface FlightBriefing { headline: string; advice: string; beThereAt: string | null; model: string }

// Airlines that serve Cameroon, for a readable name without live data.
const AIRLINES: Record<string, string> = {
  QC: 'Camair-Co', AF: 'Air France', SN: 'Brussels Airlines', ET: 'Ethiopian Airlines', KQ: 'Kenya Airways',
  TK: 'Turkish Airlines', AT: 'Royal Air Maroc', KP: 'ASKY', HF: 'Air Côte d’Ivoire', WB: 'RwandAir',
  MS: 'EgyptAir', EK: 'Emirates', P4: 'Air Peace',
};
export const airlineName = (flight: string) => AIRLINES[flight.slice(0, 2)] ?? null;

// Wall-clock helpers. AviationStack times carry the airport's local clock;
// Cameroon is UTC+1 all year. Times are handled as "local clock" values.
const wall = (s: string | null | undefined): Date | null => {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) : null;
};
const doualaWall = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : new Date(t + 3600_000);
};
export const clock = (d: Date | null) => (d ? `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : '?');
const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** AviationStack /flights → FlightInfo (closest match for the airport). */
export function fromAviationstack(body: unknown, flight: string, airportIata: string | null): FlightInfo | null {
  // deno-lint-ignore no-explicit-any
  const rows = ((body as any)?.data ?? []) as any[];
  if (rows.length === 0) return null;
  const row = rows.find((r) => airportIata && (r?.arrival?.iata === airportIata || r?.departure?.iata === airportIata)) ?? rows[0];
  // deno-lint-ignore no-explicit-any
  const leg = (l: any, withBaggage: boolean): FlightLeg => ({
    iata: l?.iata ?? null, airport: l?.airport ?? null, scheduled: l?.scheduled ?? null, estimated: l?.estimated ?? null,
    terminal: l?.terminal ?? null, gate: l?.gate ?? null, delayMin: typeof l?.delay === 'number' ? l.delay : null,
    ...(withBaggage ? { baggage: l?.baggage ?? null } : {}),
  });
  return {
    flight: row?.flight?.iata ?? flight,
    airline: row?.airline?.name ?? airlineName(flight),
    status: row?.flight_status ?? null,
    departure: leg(row?.departure, false),
    arrival: leg(row?.arrival, true),
    source: 'aviationstack',
  };
}

export async function fetchFlight(env: Env, ctx: FlightContext, doFetch: FetchLike = fetch): Promise<FlightInfo | null> {
  if ((env('FLIGHT_API') ?? '').toLowerCase() !== 'aviationstack') return null;
  const key = env('AVIATIONSTACK_KEY');
  if (!key) return null;
  const base = env('AVIATIONSTACK_BASE') || 'https://api.aviationstack.com/v1';
  const url = `${base}/flights?access_key=${encodeURIComponent(key)}&flight_iata=${encodeURIComponent(ctx.flight_number)}`;
  try {
    const res = await doFetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return fromAviationstack(await res.json(), ctx.flight_number, ctx.airport_iata);
  } catch {
    return null;
  }
}

/** Plain-rule briefing; also the fallback when the AI is unavailable. */
export function ruleBriefing(ctx: FlightContext, info: FlightInfo | null): FlightBriefing {
  const intl = ctx.international !== false;
  const status = (info?.status ?? '').toLowerCase();
  const name = `${ctx.flight_number}${info?.airline ?? airlineName(ctx.flight_number) ? ` (${info?.airline ?? airlineName(ctx.flight_number)})` : ''}`;

  if (status === 'cancelled') {
    return { headline: `${name} is cancelled`, advice: 'Call the passenger before driving to the airport.', beThereAt: null, model: 'rules' };
  }
  if (ctx.direction === 'pickup') {
    const leg = info?.arrival;
    const landing = wall(leg?.estimated) ?? wall(leg?.scheduled) ?? doualaWall(ctx.flight_time);
    if (!landing) {
      return { headline: `${name}: no landing time`, advice: 'Ask the passenger when they land, or check the arrivals board.', beThereAt: null, model: 'rules' };
    }
    const out = intl ? 45 : 25;
    const beThere = plus(landing, out);
    const delay = leg?.delayMin && leg.delayMin > 0 ? ` Delayed ${leg.delayMin} min.` : '';
    const where = [leg?.terminal ? `terminal ${leg.terminal}` : null, leg?.baggage ? `baggage belt ${leg.baggage}` : null].filter(Boolean).join(', ');
    const landed = status === 'landed';
    return {
      headline: landed ? `${name} has landed (${clock(landing)})` : `${name} lands at ${clock(landing)}${delay ? ' (delayed)' : ''}`,
      advice: `${delay.trim() ? `${delay.trim()} ` : ''}Passengers on ${intl ? 'international' : 'domestic'} flights usually come out about ${out} min after landing: be at arrivals by ${clock(beThere)}${where ? ` (${where})` : ''}.${info ? '' : ' Live status unavailable: times come from the booking.'}`,
      beThereAt: clock(beThere),
      model: 'rules',
    };
  }
  const leg = info?.departure;
  const departure = wall(leg?.estimated) ?? wall(leg?.scheduled) ?? doualaWall(ctx.flight_time);
  if (!departure) {
    return { headline: `${name}: no departure time`, advice: 'Confirm the departure time with the passenger and leave with a good margin.', beThereAt: null, model: 'rules' };
  }
  const before = intl ? 180 : 90;
  const dropBy = plus(departure, -before);
  const delay = leg?.delayMin && leg.delayMin > 0 ? `Delayed ${leg.delayMin} min. ` : '';
  return {
    headline: `${name} departs at ${clock(departure)}`,
    advice: `${delay}Drop the passenger at departures by ${clock(dropBy)} (${intl ? '3 h' : '1 h 30'} before ${intl ? 'an international' : 'a domestic'} flight)${leg?.terminal ? `, terminal ${leg.terminal}` : ''}.${info ? '' : ' Live status unavailable: times come from the booking.'}`,
    beThereAt: clock(dropBy),
    model: 'rules',
  };
}

const SYSTEM = `You help MboaExpress drivers in Cameroon on airport trips. You get flight facts and a draft briefing.
Write a short pop-up for the driver: what is happening with the flight and exactly when and where to be. Use only the facts given. Times are local airport time (HH:MM).
Answer with JSON only: {"headline": "max 60 characters", "advice": "1-3 short sentences", "beThereAt": "HH:MM or null"}`;

export async function briefing(env: Env, ctx: FlightContext, info: FlightInfo | null, doFetch: FetchLike = fetch): Promise<FlightBriefing> {
  const rules = ruleBriefing(ctx, info);
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return rules;
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  const facts = {
    flight: ctx.flight_number, direction: ctx.direction === 'pickup' ? 'driver picks the passenger up at arrivals' : 'driver drops the passenger at departures',
    airport: ctx.airport_iata, international: ctx.international !== false, status: info?.status ?? 'unknown (no live data)',
    departure: info?.departure ?? null, arrival: info?.arrival ?? null,
    passenger_entered_time: clock(doualaWall(ctx.flight_time)), draft: rules,
  };
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 300, system: SYSTEM, messages: [{ role: 'user', content: JSON.stringify(facts) }] }),
    });
    if (!res.ok) return rules;
    const body = await res.json();
    // deno-lint-ignore no-explicit-any
    const text = (body?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (typeof raw.headline !== 'string' || typeof raw.advice !== 'string') return rules;
    const at = typeof raw.beThereAt === 'string' && /^\d{2}:\d{2}$/.test(raw.beThereAt) ? raw.beThereAt : rules.beThereAt;
    return { headline: raw.headline.slice(0, 80), advice: raw.advice.slice(0, 400), beThereAt: at, model };
  } catch {
    return rules;
  }
}
