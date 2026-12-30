// Mboa Club: what comes back, what it costs, and honestly from when it is worth it.
import { useState } from 'react';
import { Check, ChevronRight, Crown, Loader2, Undo2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useClub, worthFrom, type ClubState } from '@/lib/club';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { language } from '@/i18n';
import { Card, PageHeader, Spinner } from '@/components/ui';

const day = (d: string) => new Date(d).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

/** Worth it or not, from the person's own rides. */
function Honest({ c }: { c: ClubState }) {
  const from = worthFrom(c), { spent, back } = c.would;
  const good = back > c.price;
  return (
    <Card className="p-5">
      <p className="text-sm font-semibold text-[#0F172A]">Is it worth it for you?</p>
      {spent > 0 && <div className="mt-3 grid grid-cols-2 gap-3">
        <div><p className="text-xs text-[#5B6B82]">Your rides, last 30 days</p><p translate="no" className="mt-0.5 whitespace-nowrap font-display text-lg font-semibold text-[#0F172A]">{formatXaf(spent)}</p></div>
        <div><p className="text-xs text-[#5B6B82]">You would have got back</p><p translate="no" className={`mt-0.5 whitespace-nowrap font-display text-lg font-semibold ${good ? 'text-[#047857]' : 'text-[#0F172A]'}`}>{formatXaf(back)}</p></div>
      </div>}
      <p className="mt-3 text-[13px] text-[#334155]">{spent === 0 ? `Mboa Club pays for itself from ${formatXaf(from)} of rides a month. If you ride less, keep your money.`
        : good ? `Yes: more than the ${formatXaf(c.price)} it costs.` : `Not yet: it pays for itself from ${formatXaf(from)} of rides a month.`}</p>
    </Card>
  );
}

export function ClubPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const { club: c, setClub, failed, load } = useClub();
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const head = <PageHeader title="Mboa Club" subtitle="Part of each ride comes back to your wallet." />;
  if (!c) return <>{head}{failed ? <Card className="p-5 text-sm text-[#475569]"><p>Could not load this page. Check your connection.</p><button onClick={() => void load()} className="mt-2 min-h-[44px] font-semibold text-[#047857]">Try again</button></Card> : <Spinner />}</>;
  if (!c.open && !c.plan) return <>{head}<Card className="p-5 text-sm text-[#475569]">Mboa Club is not open here yet.</Card></>;
  const balance = profile?.wallet_balance ?? 0, deluxe = c.plan === 'deluxe', short = Math.max(0, c.price - balance);
  const cap = deluxe ? c.deluxe_cap : c.cap;
  const join = async () => {
    setBusy(true); setMsg(null);
    try { const was = c.plan; setClub(await job<ClubState>('join_club', { p_price: c.price })); await refreshProfile(); setMsg({ ok: true, text: was ? 'One more month added. Thank you!' : 'Welcome to Mboa Club!' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); void load(); }
    setBusy(false);
  };
  const ahead = c.plan === 'club' && c.until ? (new Date(c.until).getTime() - Date.now()) / 86400_000 : 0;
  const button = short > 0
    ? <button onClick={() => onNavigate('wallet')} className="min-h-[52px] w-full rounded-xl bg-[#0F172A] px-3 text-sm font-semibold text-white">{`Top up ${formatXaf(short)} to join`}</button>
    : <button disabled={busy} onClick={() => void join()} className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] px-3 text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={16} className="animate-spin" />}<span>{c.plan ? `Add one month · ${formatXaf(c.price)}` : `Join for one month · ${formatXaf(c.price)}`}</span></button>;
  const rows: [string, string, string][] = [
    ['Moto, taxi, private car', `${c.pct}%`, `${c.deluxe_pct}%`], ['Airport', `${c.airport_pct}%`, `${c.deluxe_airport_pct}%`],
    ['Most in 30 days', formatXaf(c.cap), formatXaf(c.deluxe_cap)], ['Cars with chauffeur', '—', '✓'], ['One month', formatXaf(c.price), formatXaf(c.deluxe_price)],
  ];
  return (
    <>
      {head}
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <section className="rounded-3xl bg-gradient-to-br from-[#065F46] to-[#053B2E] p-6 text-white shadow-card">
          {c.plan ? (<>
            <p className="flex items-center gap-2 text-sm font-semibold text-[#E9D48A]">{deluxe ? <Crown size={17} /> : <Undo2 size={17} />} <span>{deluxe ? 'Included in your Deluxe membership' : 'You are a member'}</span></p>
            <p className="mt-4 text-[13px] text-[#D1FAE5]">Back in your wallet, last 30 days</p>
            <p translate="no" className="mt-0.5 whitespace-nowrap font-display text-4xl font-semibold">{formatXaf(c.back)}</p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden="true"><span className="block h-full rounded-full bg-[#E9D48A]" style={{ width: `${Math.min(100, (c.back / Math.max(1, cap)) * 100)}%` }} /></div>
            <p className="mt-2 text-xs text-[#D1FAE5]">{`Up to ${formatXaf(cap)} in 30 days, ${formatXaf(c.left)} left`}</p>
            {c.until && <p className="mt-4 text-[13px] text-white">{`Until ${day(c.until)}. No automatic renewal.`}</p>}
            {c.waiting && <p className="mt-1 text-xs text-[#D1FAE5]">Your Mboa Club days start again when Deluxe ends.</p>}
          </>) : (<>
            <p translate="no" className="font-display text-5xl font-semibold text-[#E9D48A]">{c.pct}%</p>
            <p className="mt-1 text-lg font-semibold">back on every ride</p>
            <p className="mt-2 text-[13px] text-[#D1FAE5]">You pay the normal price, in cash or in the app. Your share comes to your wallet as soon as the ride is paid.</p>
            <ul className="mt-4 space-y-2 text-[13px]">
              {['Moto, taxi, private car and airport', `Up to ${formatXaf(c.cap)} in 30 days`, 'One month at a time, no automatic renewal'].map((b) => <li key={b} className="flex items-start gap-2.5"><Check size={16} className="mt-0.5 shrink-0 text-[#E9D48A]" /> <span>{b}</span></li>)}
            </ul>
          </>)}
        </section>
        <div className="space-y-4">
          {!c.plan && <Honest c={c} />}
          {!deluxe && c.open && ahead < 35 && <Card className="p-5">
            <p className="mb-3 flex items-baseline justify-between gap-3 text-sm"><span className="text-[#5B6B82]">Wallet balance</span><b translate="no" className="whitespace-nowrap text-[#0F172A]">{formatXaf(balance)}</b></p>{button}
          </Card>}
          <Card className="p-5">
            <table className="w-full text-[13px]"><thead><tr className="text-left"><th className="pb-2 font-normal"><span className="sr-only">Benefit</span></th><th className="pb-2 pr-3 text-right font-semibold text-[#047857]">Mboa Club</th><th className="pb-2 text-right font-semibold text-[#7A5F0B]">Deluxe</th></tr></thead>
              <tbody>{rows.map(([k, a, b]) => <tr key={k} className="border-t border-[#F1EEE5]"><td className="py-2.5 pr-2 text-[#475569]">{k}</td><td translate="no" className="whitespace-nowrap py-2.5 pr-3 text-right font-semibold text-[#0F172A]">{a}</td><td translate="no" className="whitespace-nowrap py-2.5 text-right font-semibold text-[#0F172A]">{b}</td></tr>)}</tbody></table>
            {!deluxe && <button onClick={() => onNavigate('deluxe')} className="mt-2 flex min-h-[44px] w-full items-center justify-between text-[13px] font-semibold text-[#7A5F0B]"><span>See Deluxe</span> <ChevronRight size={16} /></button>}
          </Card>
          <p className="px-1 text-xs text-[#5B6B82]">No credit on a ride already reduced by an offer, a trip to another city, a border trip, a delivery or a trip of your company. Credit is used for rides and orders in the app; it is not paid out in cash. If a ride is refunded, its credit is taken back.</p>
        </div>
      </div>
    </>
  );
}
