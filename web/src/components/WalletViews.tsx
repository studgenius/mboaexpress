import { MoneyInput } from '@/components/MoneyInput';
import { useState, useEffect } from 'react';
import { Wallet, Plus, Smartphone, Banknote, ArrowDownLeft, ArrowUpRight, ShieldCheck, Loader2, X, Check, Phone, ChevronRight, CreditCard, RotateCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { operatorFor, startMobilePayment, waitForPayment } from '@/lib/payments';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { PageHeader, Card, EmptyState, Spinner } from '@/components/ui';
import type { WalletTransaction } from '@/lib/types';
import { GiftCard, GiftToOpen } from '@/components/Gifts';
import { EuropeNotice } from '@/components/EuropePayments';
import { useCreditClosed } from '@/lib/europe';

function methodStyle(method: string): { dot: string; icon: React.ReactNode } {
  const m = method.toLowerCase();
  if (/card|visa|mastercard/.test(m)) return { dot: 'bg-[#1E3A8A]', icon: <CreditCard size={16} /> };
  if (m.includes('mtn')) return { dot: 'bg-[#ffcc00]', icon: <Smartphone size={16} /> };
  if (m.includes('orange')) return { dot: 'bg-[#ff7900]', icon: <Smartphone size={16} /> };
  if (m.includes('wave')) return { dot: 'bg-[#1dc4e9]', icon: <Smartphone size={16} /> };
  if (m.includes('airtel')) return { dot: 'bg-[#e40000]', icon: <Smartphone size={16} /> };
  if (m.includes('moov')) return { dot: 'bg-[#0a5cb8]', icon: <Smartphone size={16} /> };
  if (m.includes('free')) return { dot: 'bg-[#c8102e]', icon: <Smartphone size={16} /> };
  if (m.includes('wallet')) return { dot: 'bg-[#047857]', icon: <Wallet size={16} /> };
  if (m.includes('cash')) return { dot: 'bg-[#5a7d5a]', icon: <Banknote size={16} /> };
  return { dot: 'bg-[#94A3B8]', icon: <Smartphone size={16} /> };
}

export const CARD_METHOD = 'Card (Visa / Mastercard)';

interface MethodCard {
  name: string;
  tagline: string;
  gradient: string;
  ink: string;
  chip: string;
  icon: React.ReactNode;
  steps: string[];
  facts: { label: string; value: string }[];
  topUp: boolean;
}

function describeMethod(name: string, phone: string | null | undefined): MethodCard {
  const masked = phone ? `•••• ${phone.replace(/\D/g, '').slice(-4)}` : 'Your number';
  const n = name.toLowerCase();
  if (n.includes('mtn')) return {
    name, tagline: 'Mobile Money', gradient: 'from-[#FFD60A] via-[#FFCC00] to-[#F5B400]', ink: 'text-[#1F2937]', chip: masked, icon: <Smartphone size={18} />,
    steps: ['Choose MTN MoMo and enter your number', 'Approve the prompt on your phone with your MoMo PIN', 'Your wallet or ride is credited once MTN confirms'],
    facts: [{ label: 'Confirmation', value: 'Usually under 1 minute' }, { label: 'Fees', value: 'No MboaExpress fee' }], topUp: true,
  };
  if (n.includes('orange')) return {
    name, tagline: 'Orange Money', gradient: 'from-[#FF8A1F] via-[#FF7900] to-[#E65C00]', ink: 'text-white', chip: masked, icon: <Smartphone size={18} />,
    steps: ['Choose Orange Money and enter your number', 'Confirm on your phone (or the Orange page that opens)', 'Credited as soon as Orange confirms'],
    facts: [{ label: 'Confirmation', value: 'Usually under 1 minute' }, { label: 'Fees', value: 'No MboaExpress fee' }], topUp: true,
  };
  if (/card|visa|mastercard/.test(n)) return {
    name, tagline: 'Visa · Mastercard', gradient: 'from-[#1E3A8A] via-[#1E40AF] to-[#0F172A]', ink: 'text-white', chip: '•••• •••• •••• ••••', icon: <CreditCard size={18} />,
    steps: ['Choose Card and the amount', 'You are sent to our payment partner\'s secure page (3-D Secure)', 'Back in the app, your balance updates once the bank confirms'],
    facts: [{ label: 'Security', value: 'We never see or store your card number' }, { label: 'Use', value: 'Wallet top-ups' }], topUp: true,
  };
  if (n.includes('wallet')) return {
    name, tagline: 'Prepaid balance', gradient: 'from-[#065F46] via-[#047857] to-[#0F172A]', ink: 'text-white', chip: 'Cash-free rides', icon: <Wallet size={18} />,
    steps: ['Top up with mobile money or a card', 'Pick “Wallet” when you book', 'The fare is taken when you book, and given back in full if the ride is cancelled'],
    facts: [{ label: 'Refunds', value: 'Back to your wallet instantly' }, { label: 'Tips', value: 'Send tips in one tap' }], topUp: true,
  };
  if (n.includes('cash')) return {
    name, tagline: 'Pay the driver', gradient: 'from-[#4D7C5A] via-[#5A7D5A] to-[#334E3A]', ink: 'text-white', chip: 'Exact change helps', icon: <Banknote size={18} />,
    steps: ['Pick “Cash” when you book', 'Tell us the note you will pay with so the driver brings change', 'Pay the driver at drop-off; you still get a receipt'],
    facts: [{ label: 'Receipt', value: 'In your trip history' }, { label: 'Tip', value: 'Can be added in cash' }], topUp: false,
  };
  const s = methodStyle(name);
  return {
    name, tagline: 'Mobile money', gradient: 'from-[#475569] via-[#334155] to-[#0F172A]', ink: 'text-white', chip: masked, icon: s.icon,
    steps: ['Choose it when you pay', 'Approve on your phone', 'Credited once the operator confirms'],
    facts: [{ label: 'Availability', value: 'Depends on your country' }], topUp: false,
  };
}

/** A payment method as a card that turns over (front: the method, back: how it works). */
function FlipCard({ card, onTopUp }: { card: MethodCard; onTopUp: () => void }) {
  const [flipped, setFlipped] = useState(false);
  const face = 'absolute inset-0 rounded-2xl [backface-visibility:hidden] [-webkit-backface-visibility:hidden]';
  return (
    <div
      className="group h-48 [perspective:1200px]"
      onMouseEnter={() => setFlipped(true)}
      onMouseLeave={() => setFlipped(false)}
    >
      <div
        role="button"
        tabIndex={0}
        aria-pressed={flipped}
        aria-label={`${card.name}: ${flipped ? 'showing how it works' : 'show how it works'}`}
        onClick={() => setFlipped((f) => !f)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setFlipped((f) => !f); } }}
        className={`relative h-full w-full cursor-pointer rounded-2xl outline-none transition-transform duration-700 ease-out [transform-style:preserve-3d] focus-visible:ring-2 focus-visible:ring-[#047857] focus-visible:ring-offset-2 motion-reduce:transition-none ${flipped ? '[transform:rotateY(180deg)]' : ''}`}
      >
        {/* Front */}
        <div className={`${face} overflow-hidden bg-gradient-to-br ${card.gradient} ${card.ink} p-5 shadow-[0_10px_30px_-12px_rgba(15,23,42,0.45)]`}>
          <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full bg-white/15" />
          <div className="pointer-events-none absolute -bottom-14 -left-6 h-36 w-36 rounded-full bg-black/10" />
          <div className="relative flex items-start justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] opacity-80">{card.tagline}</p>
              <p className="mt-1 text-lg font-bold leading-tight">{card.name}</p>
            </div>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/20 backdrop-blur">{card.icon}</span>
          </div>
          <div className="relative mt-6 h-7 w-10 rounded-md bg-gradient-to-br from-[#FDE68A] to-[#D4A017] opacity-90 shadow-inner" aria-hidden />
          <div className="relative mt-3 flex items-end justify-between">
            <p className="font-mono text-sm tracking-[0.2em] opacity-90">{card.chip}</p>
            <p className="flex items-center gap-1 text-[11px] font-semibold opacity-80"><RotateCw size={11} /> Turn over</p>
          </div>
        </div>
        {/* Back */}
        <div className={`${face} flex flex-col bg-white p-4 ring-1 ring-[#E2E8F0] [transform:rotateY(180deg)]`}>
          <p className="flex items-center gap-2 text-xs font-bold text-[#0F172A]"><span className={`h-2.5 w-2.5 rounded-full bg-gradient-to-br ${card.gradient}`} /> How {card.name} works</p>
          <ol className="mt-2 space-y-1">
            {card.steps.map((st, i) => (
              <li key={i} className="flex gap-2 text-[12px] leading-snug text-[#475569]"><span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[11px] font-bold text-[#0F172A]">{i + 1}</span>{st}</li>
            ))}
          </ol>
          <div className="mt-auto flex items-end justify-between gap-2 pt-2">
            <dl className="min-w-0 space-y-0.5">
              {card.facts.map((f) => <div key={f.label} className="truncate text-[11px] text-[#5B6B82]"><dt className="inline font-semibold text-[#334155]">{f.label}: </dt><dd className="inline">{f.value}</dd></div>)}
            </dl>
            {card.topUp && (
              <button onClick={(e) => { e.stopPropagation(); onTopUp(); }} className="flex shrink-0 items-center gap-1 rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#1E293B]"><Plus size={12} /> Add money</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const QUICK_AMOUNTS = [1000, 2000, 5000, 10000, 25000];

export function WalletCenter() {
  const { profile, refreshProfile } = useAuth();
  const { country, formatCurrency } = useCountry();
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [all, setAll] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState<string | null>(null);

  const balance = profile?.wallet_balance ?? 0;
  const mobileMethods = country.payment_methods.filter((m) => !/cash|wallet/i.test(m));
  // Cards are taken on the provider's hosted checkout (wallet top-ups only).
  const topUpMethods = country.code === 'CM' ? [...mobileMethods, CARD_METHOD] : mobileMethods;

  const loadTransactions = async () => {
    const { data, error } = await supabase
      .from('wallet_transactions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (!error && data) setTransactions(data as WalletTransaction[]);
    setLoading(false);
  };

  useEffect(() => { loadTransactions(); }, []);

  const onTopUpDone = async () => {
    await refreshProfile();
    await loadTransactions();
    setTopUpOpen(null);
  };

  const europe = useCreditClosed();
  const methodCards = [
    ...topUpMethods,
    'MboaExpress Wallet',
    'Cash',
  ].map((m) => describeMethod(m, profile?.phone)).map((m) => (europe ? { ...m, topUp: false } : m));

  return (
    <>
      <PageHeader title="Wallet & payments" subtitle={europe ? 'See your balance, how you can pay, and every transaction.' : 'Top up your MboaExpress Wallet, manage how you pay, and follow every transaction.'} />

      <GiftToOpen onDone={() => { refreshProfile(); loadTransactions(); }} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          {/* Balance hero */}
          <Card className="overflow-hidden p-0">
            <div className="relative bg-[#0F172A] p-6 text-white">
              <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-[#FACC15]/10" />
              <div className="pointer-events-none absolute -bottom-16 -right-4 h-48 w-48 rounded-full bg-[#047857]/25" />
              <div className="relative flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.15em] text-[#CBD5E1]"><Wallet size={14} /> MboaExpress Wallet</div>
              <p className="relative mt-3 font-display text-4xl font-semibold tracking-tight">{formatCurrency(balance)}</p>
              <p className="relative mt-1 text-xs text-[#94A3B8]">Available balance</p>
              {!europe && <button onClick={() => setTopUpOpen(topUpMethods[0] ?? '')} className="relative mt-5 flex items-center gap-2 rounded-xl bg-[#FACC15] px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#EAB308]"><Plus size={16} /> Add money</button>}
            </div>
          </Card>

        {/* Transactions */}
        <div>
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Recent activity</h3>
          <Card className="p-0">
            {loading ? (
              <div className="p-8"><Spinner /></div>
            ) : transactions.length === 0 ? (
              <div className="p-6"><EmptyState icon={<Wallet size={22} />} title="No transactions yet" subtitle="Top up your wallet to see your activity here." /></div>
            ) : (
              <ul className="divide-y divide-[#F1F5F9]">
                {(all ? transactions : transactions.slice(0, 5)).map((t) => {
                  const credit = t.direction === 'credit';
                  return (
                    <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${credit ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF2F2] text-[#DC2626]'}`}>
                        {credit ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[#0F172A]">{t.description ?? (credit ? 'Top-up' : 'Payment')}</p>
                        <p className="text-[12px] text-[#5B6B82]">{new Date(t.created_at).toLocaleDateString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                      </div>
                      <span className={`shrink-0 text-sm font-semibold ${credit ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>{credit ? '+' : '−'}{formatCurrency(t.amount)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {transactions.length > 5 && (
              <button onClick={() => setAll(!all)} className="w-full border-t border-[#F1F5F9] py-3 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC]">{all ? 'Show less' : 'Show all'}</button>
            )}
          </Card>
        </div>

        </div>

        <div>
          {europe ? <EuropeNotice region={europe} /> : <GiftCard onDone={() => { refreshProfile(); loadTransactions(); }} />}
        </div>
      </div>

          {/* Payment methods */}
          <div className="mt-6">
            <div className="mb-3 flex items-baseline justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Payment methods</h3>
              <p className="text-[11px] text-[#5B6B82]">Hover or tap a card to turn it over</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {methodCards.map((c) => (
                <FlipCard key={c.name} card={c} onTopUp={() => setTopUpOpen(c.topUp && !/wallet/i.test(c.name) ? c.name : topUpMethods[0] ?? '')} />
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2 text-[11px] text-[#5B6B82]"><ShieldCheck size={13} className="text-[#047857]" /> Every payment is protected. Your wallet balance can only change through a confirmed transaction.</div>
          </div>

      {topUpOpen !== null && <TopUpDrawer methods={topUpMethods} initial={topUpOpen} onClose={() => setTopUpOpen(null)} onDone={onTopUpDone} formatCurrency={formatCurrency} />}
    </>
  );
}

function TopUpDrawer({ methods, initial, onClose, onDone, formatCurrency }: { methods: string[]; initial: string; onClose: () => void; onDone: () => void; formatCurrency: (v: number) => string }) {
  const { country } = useCountry();
  const [amount, setAmount] = useState<number>(2000);
  const [custom, setCustom] = useState('');
  const [method, setMethod] = useState(methods.includes(initial) ? initial : methods[0] ?? 'MTN MoMo');
  const isCard = /card|visa|mastercard/i.test(method);
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'form' | 'processing' | 'done'>('form');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const effectiveAmount = custom ? parseInt(custom, 10) || 0 : amount;
  const phoneValid = phone.replace(/\D/g, '').length >= 8;
  const canConfirm = effectiveAmount >= 100 && effectiveAmount <= 1000000 && phoneValid && method;

  const confirm = async () => {
    if (!canConfirm) return;
    setError('');
    setStep('processing');
    const operator = operatorFor(method);
    if (!operator) { setError('Choose MTN MoMo, Orange Money or a card.'); setStep('form'); return; }
    let started;
    try {
      started = await startMobilePayment({ purpose: 'wallet_topup', operator, phone, amount: effectiveAmount });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not start your top-up. Please try again.');
      setStep('form');
      return;
    }
    // Hosted payment page (Notch Pay, Orange): the provider sends the user back.
    if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
    if (started.state === 'success') { setPending(false); setStep('done'); window.setTimeout(onDone, 1400); return; }

    // Approve-on-phone (Campay, MTN, CamooPay): wait for the provider's answer.
    setPending(true);
    setStep('done');
    const final = await waitForPayment(started.reference);
    if (final === 'success') { setPending(false); window.setTimeout(onDone, 1400); }
    else if (final === 'failed') { setError('The payment was declined or cancelled on your phone.'); setStep('form'); }
    // still pending: leave the "approve on your phone" message; the webhook will credit it.
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-4">
          <h3 className="font-display text-lg font-semibold text-[#0F172A]">Add money</h3>
          <button onClick={onClose} className="text-[#5B6B82] hover:text-[#0F172A]"><X size={20} /></button>
        </div>

        {step === 'done' ? (
          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#DCFCE7] text-[#15803D]"><Check size={28} strokeWidth={3} /></div>
            {pending ? (
              <>
                <p className="text-base font-semibold text-[#0F172A]">{formatCurrency(effectiveAmount)} top-up requested</p>
                <p className="text-sm text-[#5B6B82]">Approve the payment on your phone. Your balance updates as soon as {method} confirms it.</p>
              </>
            ) : (
              <>
                <p className="text-base font-semibold text-[#0F172A]">{formatCurrency(effectiveAmount)} added</p>
                <p className="text-sm text-[#5B6B82]">Your MboaExpress Wallet has been topped up successfully.</p>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-5 p-5">
            <div>
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Amount</p>
              <div className="flex flex-wrap gap-2">
                {QUICK_AMOUNTS.map((a) => (
                  <button key={a} onClick={() => { setAmount(a); setCustom(''); }} className={`rounded-xl border-2 px-3 py-2 text-sm font-semibold transition ${!custom && amount === a ? 'border-[#047857] bg-[#ECFDF5] text-[#0F172A]' : 'border-[#E2E8F0] text-[#334155] hover:border-[#CBD5E1]'}`}>{formatCurrency(a)}</button>
                ))}
              </div>
              <MoneyInput value={custom} onValue={setCustom} placeholder="Or enter another amount" className="mt-2 w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
            </div>

            <div>
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Pay with</p>
              <div className="space-y-2">
                {methods.map((m) => {
                  const s = methodStyle(m);
                  return (
                    <button key={m} onClick={() => setMethod(m)} className={`flex w-full items-center gap-3 rounded-xl border-2 p-3 text-left transition ${method === m ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'}`}>
                      <span className={`flex h-8 w-8 items-center justify-center rounded-lg text-white ${s.dot}`}>{s.icon}</span>
                      <span className="flex-1 text-sm font-semibold text-[#0F172A]">{m}</span>
                      {method === m && <Check size={16} className="text-[#047857]" strokeWidth={3} />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">{isCard ? 'Phone number (for your receipt)' : 'Mobile money number'}</p>
              <div className="flex items-center gap-2 rounded-xl border border-[#E2E8F0] px-3 focus-within:border-[#047857]">
                <Phone size={15} className="text-[#5B6B82]" />
                <span className="text-sm font-medium text-[#334155]">{country.dial_code}</span>
                <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s]/g, ''))} inputMode="tel" placeholder="6 12 34 56 78" className="flex-1 bg-transparent py-2.5 text-sm outline-none" />
              </div>
            </div>

            {error && <p className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#DC2626]">{error}</p>}

            <button onClick={confirm} disabled={!canConfirm || step === 'processing'} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-50">
              {step === 'processing' ? <><Loader2 size={16} className="animate-spin" /> {isCard ? 'Opening secure card page…' : `Confirming with ${method}...`}</> : <>Add {effectiveAmount >= 100 ? formatCurrency(effectiveAmount) : 'money'} <ChevronRight size={16} /></>}
            </button>
            <p className="text-center text-[11px] text-[#5B6B82]">{isCard ? 'You will enter your card on our payment partner\'s secure page. MboaExpress never sees your card number.' : `You will approve this payment on your phone via ${method}.`}</p>
          </div>
        )}
      </div>
    </div>
  );
}
