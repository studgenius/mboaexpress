// The two things people do with a booking, whatever it is: be reminded when to leave, and send it to someone.
import { useState } from 'react';
import { BellPlus, Check, Share2 } from 'lucide-react';
import { addToCalendar, type CalendarTrip } from '@/lib/calendar';
import { shareOrCopy } from '@/lib/clipboard';
import { isNative } from '@/lib/native';
import { showTripTime } from '@/lib/abroad';
import { translate } from '@/i18n';

export interface ToolTrip { id: string; at: string; from: string; to?: string; /** Driver and plate, guide, shop… */ who?: string | null; before?: number; minutes?: number }
const short = (p: string) => p.split(',')[0];
const button = 'flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-[#047857]';

export function TripTools({ trip, className = '' }: { trip: ToolTrip; className?: string }) {
  const [said, setSaid] = useState<'' | 'calendar' | 'copied'>('');
  const way = trip.to ? `${short(trip.from)} → ${short(trip.to)}` : short(trip.from);
  const event: CalendarTrip = { id: trip.id, at: trip.at, title: `MboaExpress: ${way}`, place: trip.from, note: [trip.who, 'mboaexpress.vercel.app'].filter(Boolean).join('\n'), before: trip.before, minutes: trip.minutes };
  const tell = (x: 'calendar' | 'copied') => { setSaid(x); window.setTimeout(() => setSaid(''), 4000); };
  const ahead = new Date(trip.at).getTime() > Date.now() + 15 * 60_000;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-x-4 ${className}`}>
      {ahead && !isNative() ? <button type="button" onClick={() => { addToCalendar(event); tell('calendar'); }} className={button}>{said === 'calendar' ? <Check size={15} /> : <BellPlus size={15} />} <span>{said === 'calendar' ? 'Open it to save it' : 'Remind me to leave'}</span></button> : <span />}
      <button type="button" onClick={async () => { if (await shareOrCopy({ text: [`MboaExpress · ${showTripTime(trip.at)}`, way, trip.who ? translate(trip.who) : ''].filter(Boolean).join('\n') }) === 'copied') tell('copied'); }} className={button}>{said === 'copied' ? <Check size={15} /> : <Share2 size={15} />} <span>{said === 'copied' ? 'Copied' : 'Share'}</span></button>
    </div>
  );
}
