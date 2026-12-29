import { MoneyInput } from '@/components/MoneyInput';
import { useState, useEffect } from 'react';
import { Wallet, Plus, Smartphone, Banknote, ArrowDownLeft, ArrowUpRight, ShieldCheck, Loader2, X, Check, Phone, ChevronRight, CreditCard, ChevronDown } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { operatorFor, startMobilePayment, waitForPayment } from '@/lib/payments';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { PageHeader, Card, EmptyState, Spinner, Price } from '@/components/ui';
import { Hero } from '@/components/Hero';
import { language, translate } from '@/i18n';
import type { WalletTransaction } from '@/lib/types';
import { useWorkMode } from '@/lib/mode';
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
  steps: string[];
  facts: { label: string; value: string }[];
  topUp: boolean;
}

function describeMethod(name: string): MethodCard {
  const n = name.toLowerCase();
  if (n.includes('mtn')) return {
    name, tagline: 'Mobile Money',
    steps: ['Choose MTN MoMo and enter your number', 'Approve the prompt on your phone with your MoMo PIN', 'Your wallet or ride is credited once MTN confirms'],
    facts: [{ label: 'Confirmation', value: 'Usually under 1 minute' }, { label: 'Fees', value: 'No MboaExpress fee' }], topUp: true,
  };
  if (n.includes('orange')) return {
    name, tagline: 'Orange Money',
    steps: ['Choose Orange Money and enter your number', 'Confirm on your phone (or the Orange page that opens)', 'Credited as soon as Orange confirms'],
    facts: [{ label: 'Confirmation', value: 'Usually under 1 minute' }, { label: 'Fees', value: 'No MboaExpress fee' }], topUp: true,
  };
  if (/card|visa|mastercard/.test(n)) return {
    name, tagline: 'Visa · Mastercard',
    steps: ['Choose Card and the amount', 'You are sent to our payment partner\'s secure page (3-D Secure)', 'Back in the app, your balance updates once the bank confirms'],
    facts: [{ label: 'Security', value: 'We never see or store your card number' }, { label: 'Use', value: 'Wallet top-ups' }], topUp: true,
  };
  if (n.includes('wallet')) return {
    name, tagline: 'Prepaid balance',
    steps: ['Top up with mobile money or a card', 'Pick “Wallet” when you book', 'The fare is taken when you book, and given back in full if the ride is cancelled'],
    facts: [{ label: 'Refunds', value: 'Back to your wallet instantly' }, { label: 'Tips', value: 'Send tips in one tap' }], topUp: true,
  };
  if (n.includes('cash')) return {
    name, tagline: 'Pay the driver',
    steps: ['Pick “Cash” when you book', 'Tell us the note you will pay with so the driver brings change', 'Pay the driver at drop-off; you still get a receipt'],
    facts: [{ label: 'Receipt', value: 'In your trip history' }, { label: 'Tip', value: 'Can be added in cash' }], topUp: false,
  };
  return {
    name, tagline: 'Mobile money',
    steps: ['Choose it when you pay', 'Approve on your phone', 'Credited once the operator confirms'],
    facts: [{ label: 'Availability', value: 'Depends on your country' }], topUp: false,
  };
}

/** A payment method, one line; a tap shows how it works. */
function MethodRow({ card, onTopUp }: { card: MethodCard; onTopUp: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#ECE8DD]"><span className={`h-4 w-4 rounded-full ${methodStyle(card.name).dot}`} /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{card.name}</span><span className="block text-xs text-[#5B6B82]">{card.tagline}</span></span>
        <ChevronDown size={18} className={`shrink-0 text-[#A8861B] transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 pl-[68px]">
          <ol className="list-decimal space-y-1 pl-4 text-[13px] text-[#475569]">{card.steps.map((x) => <li key={x}>{x}</li>)}</ol>
          <dl className="space-y-0.5 text-xs text-[#5B6B82]">{card.facts.map((f) => <div key={f.label}><dt className="inline font-semibold text-[#334155]">{f.label}</dt><dd className="ml-1.5 inline">{f.value}</dd></div>)}</dl>
          {card.topUp && <button onClick={onTopUp} className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#C9A227] px-3.5 text-[13px] font-semibold text-[#0F172A]"><Plus size={15} /> Add money</button>}
        </div>
      )}
    </li>
  );
}

const WHY: [string, string][] = [
  ['No cash, no change', 'You put money in once, then a trip is paid in one tap. Nobody looks for coins.'],
  ['Refunds at once', 'A cancelled trip, or a fee owed to you: the money is back in seconds, not in days.'],
  ['Shopping without surprises', 'For a market basket we hold the estimate here, and you pay only what it really cost.'],
  ['Help from the family', 'A loved one, here or abroad, can put credit in it for your trips and your shopping.'],
];
/** What the wallet is for, in four lines, and what it is not. */
function WalletWhy({ europe }: { europe: boolean }) {
  const [open, setOpen] = useState(false);
  const [work] = useWorkMode();
  return (
    <Card className="p-0">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left"><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">What is the wallet for?</span><span className="block text-xs text-[#5B6B82]">Money set aside for MboaExpress. Optional.</span></span><ChevronDown size={18} className={`shrink-0 text-[#A8861B] transition ${open ? 'rotate-180' : ''}`} /></button>
      {open && <div className="space-y-2.5 border-t border-[#F1EEE5] px-4 py-3.5">
        {WHY.filter((_, i) => i < (europe ? 3 : 4) && (!work || i < 2)).map(([t, d]) => <p key={t} className="text-[13px] leading-snug text-[#475569]"><b className="font-semibold text-[#0F172A]">{t}.</b> <span>{d}</span></p>)}
        <p className="border-t border-[#F1EEE5] pt-2.5 text-xs text-[#5B6B82]">It is not a bank account: the money is used in MboaExpress and is not taken out in cash. You can always pay with cash or Mobile Money instead.</p>
      </div>}
    </Card>
  );
}

const QUICK_AMOUNTS = [1000, 2000, 5000, 10000, 25000];

/** What the server wrote in English: the reason translated, the place or the name as it is. */
function said(text: string) {
  const m = /^(Tip for|Tip from|Gift from|Gift to|Ride paid for|Change from your trip with|Payout to) (.+)$/.exec(text) ?? /^([^:]{3,60}): (.+)$/.exec(text);
  if (!m) return translate(text);
  const why = translate(m[1]);
  return text.startsWith(`${m[1]}:`) ? `${why}${language() === 'fr' ? ' ' : ''}: ${translate(m[2])}` : `${why} ${m[2]}`;
}

export function WalletCenter() {
  const [work] = useWorkMode();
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
  ].map((m) => describeMethod(m)).map((m) => (europe ? { ...m, topUp: false } : m));

  return (
    <>
      <PageHeader title="Wallet & payments" subtitle={europe ? 'See your balance, how you can pay, and every transaction.' : 'Top up your MboaExpress Wallet, manage how you pay, and follow every transaction.'} />

      <GiftToOpen onDone={() => { refreshProfile(); loadTransactions(); }} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          {/* Balance hero */}
          <Hero className="p-5 sm:p-6">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-[#D1FAE5]"><Wallet size={15} strokeWidth={1.8} className="text-[#E9D48A]" /> <span>MboaExpress Wallet</span></p>
            <p className="mt-2 font-display"><Price text={formatCurrency(balance)} light className="text-[28px]" /></p>
            <p className="mt-0.5 text-xs text-[#D1FAE5]">Available balance</p>
            {!europe && <button onClick={() => setTopUpOpen(topUpMethods[0] ?? '')} className="mt-4 flex min-h-[46px] items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-[#065F46] transition hover:bg-[#FDFBF4]"><Plus size={16} /> Add money</button>}
          </Hero>
          <WalletWhy europe={Boolean(europe)} />

        {/* Transactions */}
        <div>
          <h3 className="mb-3 font-display text-[15px] font-semibold text-[#0F172A]">Recent activity</h3>
          <Card className="p-0">
            {loading ? (
              <div className="p-8"><Spinner /></div>
            ) : transactions.length === 0 ? (
              <div className="p-6"><EmptyState icon={<Wallet size={22} />} title="No transactions yet" subtitle="Top up your wallet to see your activity here." /></div>
            ) : (
              <ul className="divide-y divide-[#F1EEE5]">
                {(all ? transactions : transactions.slice(0, 5)).map((t) => {
                  const credit = t.direction === 'credit';
                  return (
                    <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#ECE8DD] ${credit ? 'text-[#047857]' : 'text-[#5B6B82]'}`}>
                        {credit ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-sm font-medium leading-snug text-[#0F172A]">{t.description ? said(t.description) : credit ? 'Top-up' : 'Payment'}</p>
                        <p className="text-[12px] text-[#5B6B82]">{new Date(t.created_at).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                      </div>
                      <Price text={`${credit ? '+' : '−'}${formatCurrency(t.amount)}`} light className={`shrink-0 text-[13px] ${credit ? 'text-[#047857]' : 'text-[#0F172A]'}`} />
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
          {europe ? <EuropeNotice region={europe} /> : !work && <GiftCard onDone={() => { refreshProfile(); loadTransactions(); }} />}
        </div>
      </div>

          {/* Payment methods */}
          <div className="mt-6">
            <div className="mb-3 flex items-baseline justify-between">
              <h3 className="font-display text-[15px] font-semibold text-[#0F172A]">Payment methods</h3>
            </div>
            <Card className="p-0"><ul className="divide-y divide-[#F1EEE5]">
              {methodCards.map((c) => (
                <MethodRow key={c.name} card={c} onTopUp={() => setTopUpOpen(c.topUp && !/wallet/i.test(c.name) ? c.name : topUpMethods[0] ?? '')} />
              ))}
            </ul></Card>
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
        <div className="flex items-center justify-between border-b border-[#F1EEE5] px-5 py-4">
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
                  <button key={a} onClick={() => { setAmount(a); setCustom(''); }} className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${!custom && amount === a ? 'border-[#C9A227] bg-[#FDFBF4] text-[#0F172A]' : 'border-[#E2E8F0] text-[#334155] hover:border-[#CBD5E1]'}`}>{formatCurrency(a)}</button>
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
                    <button key={m} onClick={() => setMethod(m)} className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition ${method === m ? 'border-[#C9A227] bg-[#FDFBF4]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'}`}>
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

            <button onClick={confirm} disabled={!canConfirm || step === 'processing'} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50">
              {step === 'processing' ? <><Loader2 size={16} className="animate-spin" /> {isCard ? 'Opening secure card page…' : `Confirming with ${method}...`}</> : <>Add {effectiveAmount >= 100 ? formatCurrency(effectiveAmount) : 'money'} <ChevronRight size={16} /></>}
            </button>
            <p className="text-center text-[11px] text-[#5B6B82]">{isCard ? 'You will enter your card on our payment partner\'s secure page. MboaExpress never sees your card number.' : `You will approve this payment on your phone via ${method}.`}</p>
          </div>
        )}
      </div>
    </div>
  );
}
