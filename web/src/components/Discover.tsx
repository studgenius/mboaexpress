// Places, memory and festivities of the country, written by the team (Content by country).
// A card opens the story; from there, one tap books the way.
import { useState } from 'react';
import { CalendarDays, ChevronRight, ExternalLink, MapPin, Users } from 'lucide-react';
import { Scene } from '@/components/Scenes';
import { Sheet } from '@/components/BookingSheets';
import { countryName, say, serviceOpen, useContent, type ContentItem } from '@/lib/place';
import { season } from '@/lib/season';
import { setBookIntent, setRouteIntent } from '@/components/ServicePicker';

export function Discover({ userId, onNavigate }: { userId?: string; onNavigate: (v: string) => void }) {
  const c = useContent(userId);
  const [open, setOpen] = useState<ContentItem | null>(null);
  const rank = { now: 0, soon: 1 } as const;
  const list = (c?.items ?? []).filter((i) => i.kind === 'place' || i.kind === 'event').map((i, n) => ({ i, n, when: i.kind === 'event' ? season(i.from, i.to) : null }))
    .sort((a, b) => (a.when ? rank[a.when] : 2) - (b.when ? rank[b.when] : 2) || a.n - b.n);
  if (!c || list.length === 0) return null;
  const go = (i: ContentItem) => { setOpen(null); setBookIntent('ride'); setRouteIntent({ destination: i.dest! }); onNavigate('book'); };
  return (
    <section aria-label="Places and festivities" className="mb-5">
      <h2 className="mb-2 flex items-center gap-3 px-1 font-display text-[15px] font-semibold text-[#0F172A]"><span>Places and festivities</span><span translate="no" className="text-[13px] font-medium text-[#5B6B82]">{countryName(c.country)}</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /></h2>
      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:scroll-px-0 sm:px-0">
        {list.map(({ i, when }) => (
          <button key={i.id} onClick={() => setOpen(i)} aria-haspopup="dialog" className="w-[252px] shrink-0 snap-start text-left">
            <span className="relative block h-[126px] overflow-hidden rounded-2xl border border-[#ECE8DD]"><Scene name={i.art} />
              {when && <span className="absolute left-2 top-2 rounded-full bg-[#7A5F0B] px-2 py-0.5 text-[11px] font-semibold text-white">{when === 'now' ? 'At this time of year' : 'Coming soon'}</span>}</span>
            <span translate="no" className="mt-2 block px-0.5 text-[13.5px] font-semibold leading-tight text-[#0F172A]">{say(i.title)}</span>
            {i.line && <span translate="no" className="mt-0.5 block px-0.5 text-xs text-[#5B6B82]">{say(i.line)}</span>}
          </button>
        ))}
      </div>
      {serviceOpen(c, 'visits') && <button onClick={() => onNavigate('visits')} className="mt-3 flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 text-left text-[13.5px] font-semibold text-[#0F172A]"><Users size={18} className="shrink-0 text-[#A8861B]" /><span className="flex-1">Visit with a guide, alone or in a group</span><ChevronRight size={17} className="shrink-0 text-[#A8861B]" /></button>}
      {open && (
        <Sheet title={say(open.title)} onClose={() => setOpen(null)} action={open.dest ? 'Go there' : undefined} onAction={open.dest ? () => go(open) : undefined}>
          <div className="mt-3 h-[168px] overflow-hidden rounded-2xl"><Scene name={open.art} /></div>
          {open.line && <p translate="no" className="mt-3 flex items-center gap-2 text-[13px] font-semibold text-[#7A5F0B]">{open.kind === 'event' ? <CalendarDays size={15} className="shrink-0" /> : <MapPin size={15} className="shrink-0" />}{say(open.line)}</p>}
          <p translate="no" className="mt-2 text-[14.5px] leading-relaxed text-[#334155]">{say(open.body)}</p>
          {open.source && <a href={open.source} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#047857] underline underline-offset-2"><span>Read more at the source</span> <ExternalLink size={13} /></a>}
        </Sheet>
      )}
    </section>
  );
}
