// Book by WhatsApp, SMS, USSD or phone. The real channels run on the server
// (channel-whatsapp, channel-sms, channel-ussd, channel-voice); the numbers
// come from the country's settings (admin › Countries & rollout). The chat
// below runs the same conversation for your own number (channel-try).
import { useEffect, useRef, useState } from 'react';
import { Hash, Loader2, MapPin, MessageCircle, MessageSquareText, Phone, RotateCcw, Route, Send, ShieldCheck, Signal } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { PageHeader, Card } from '@/components/ui';

interface Msg { id: number; from: 'bot' | 'me'; text: string }
let seq = 0;

const digits = (s?: string) => (s ?? '').replace(/\D/g, '');

export function ChannelBooking({ onNavigate }: { onNavigate: (view: string) => void }) {
  const { profile } = useAuth();
  const { country } = useCountry();
  const ch = country.channels ?? {};
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [booked, setBooked] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); }, [msgs, busy]);

  const send = async (text: string, extra: { reset?: boolean; location?: { lat: number; lng: number; name?: string } } = {}) => {
    if (busy) return;
    setError('');
    if (text && !extra.reset) setMsgs((m) => [...m, { id: ++seq, from: 'me', text }]);
    if (extra.location) setMsgs((m) => [...m, { id: ++seq, from: 'me', text: '📍 My location' }]);
    setInput('');
    setBusy(true);
    const { data, error: err } = await supabase.functions.invoke('channel-try', { body: { text, ...extra } });
    setBusy(false);
    const r = data as { text?: string; error?: string } | null;
    if (err || !r?.text) {
      let message = r?.error ?? 'The booking assistant is not answering. Check your connection and try again in a minute.';
      try { const ctx = (err as { context?: Response } | null)?.context; const p = ctx ? await ctx.json() : null; if (p?.error) message = p.error; } catch { /* keep */ }
      setError(message);
      return;
    }
    if (/Booked!|Réservé !/.test(r.text)) setBooked(true);
    setMsgs((m) => [...m, { id: ++seq, from: 'bot', text: r.text! }]);
  };

  const start = () => { setMsgs([]); setBooked(false); send('menu', { reset: true }); };
  useEffect(() => { if (profile?.phone) start(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [profile?.phone]);

  const shareLocation = () => {
    if (!navigator.geolocation) { setError('Location is not available on this device.'); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => send('', { location: { lat: p.coords.latitude, lng: p.coords.longitude } }),
      () => setError('Allow location access to share your position.'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const channels = [
    { key: 'whatsapp', icon: <MessageCircle size={18} />, tint: 'bg-[#DCFCE7] text-[#15803D]', title: 'WhatsApp', value: ch.whatsapp, href: ch.whatsapp ? `https://wa.me/${digits(ch.whatsapp)}?text=${encodeURIComponent('Hi')}` : undefined, how: 'Send "Hi", then your pickup and destination, or share your location.' },
    { key: 'sms', icon: <MessageSquareText size={18} />, tint: 'bg-[#E0F2FE] text-[#0369A1]', title: 'SMS', value: ch.sms, href: ch.sms ? `sms:${ch.sms}?body=${encodeURIComponent('Hi')}` : undefined, how: 'Text "moto from Akwa to Bonamoussadi" or just "Hi".' },
    { key: 'ussd', icon: <Hash size={18} />, tint: 'bg-[#FEF3C7] text-[#B45309]', title: 'USSD', value: ch.ussd, href: ch.ussd ? `tel:${encodeURIComponent(ch.ussd)}` : undefined, how: 'Any phone, no internet. Menu: 1 Book, 2 My trip, 3 Cancel.' },
    { key: 'phone', icon: <Phone size={18} />, tint: 'bg-[#EDE9FE] text-[#6D28D9]', title: 'Phone line', value: ch.phone, href: ch.phone ? `tel:${ch.phone.replace(/\s/g, '')}` : undefined, how: 'Keypad: 1 trip status, 2 book your last trip again, 3 cancel, 0 our team.' },
  ];

  return (
    <>
      <PageHeader title="Book by WhatsApp, SMS, USSD or phone" subtitle="No app or no data? Book with a message, a short code or a call. Same prices, same verified drivers, same trip PIN." />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="flex h-[600px] flex-col overflow-hidden p-0">
          <div className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#25d366]"><MessageCircle size={20} /></div>
            <div className="flex-1">
              <p className="text-sm font-semibold">Try the conversation here</p>
              <p className="text-[11px] text-white/75">Exactly what WhatsApp and SMS users get, for your number {profile?.phone || ''}</p>
            </div>
            <button onClick={start} disabled={busy} className="flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-semibold hover:bg-white/25 disabled:opacity-50"><RotateCcw size={11} /> Restart</button>
          </div>

          <div ref={scroller} className="flex-1 space-y-2.5 overflow-y-auto bg-[#efe7dd] p-4" aria-live="polite">
            {!profile?.phone && <p className="rounded-xl bg-white p-3 text-xs text-[#475569]">Add your phone number in your profile to try booking by message.</p>}
            {msgs.map((m) => (
              <div key={m.id} className={`flex ${m.from === 'me' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[82%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed shadow-sm ${m.from === 'me' ? 'rounded-br-md bg-[#dcf8c6] text-[#0F172A]' : 'rounded-bl-md bg-white text-[#1F2937]'}`}>{m.text}</div>
              </div>
            ))}
            {busy && <div className="flex"><div className="rounded-2xl rounded-bl-md bg-white px-3 py-2.5 shadow-sm"><Loader2 size={14} className="animate-spin text-[#64748B]" /></div></div>}
            {booked && <button onClick={() => onNavigate('journey')} className="mx-auto flex items-center gap-2 rounded-full bg-[#075e54] px-4 py-2 text-xs font-semibold text-white hover:bg-[#065F46]"><Route size={14} /> Follow my ride in the app</button>}
          </div>

          {error && <p role="alert" className="border-t border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
          <div className="border-t border-[#E2E8F0] bg-white px-3 py-2.5">
            <div className="mb-2 flex gap-2 overflow-x-auto no-scrollbar">
              {['1', 'moto from Akwa to Bonamoussadi', '2', 'cancel'].map((s) => (
                <button key={s} onClick={() => send(s)} disabled={busy || !profile?.phone} className="shrink-0 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-[11px] font-medium text-[#334155] hover:border-[#25d366] disabled:opacity-50">{s}</button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button onClick={shareLocation} disabled={busy || !profile?.phone} title="Share my location" aria-label="Share my location" className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E2E8F0] text-[#075e54] hover:bg-[#F0FDF4] disabled:opacity-50"><MapPin size={17} /></button>
              <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && input.trim()) send(input.trim()); }} placeholder="Type a message…" aria-label="Message" disabled={!profile?.phone}
                className="flex-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-sm outline-none focus:border-[#25d366]" />
              <button onClick={() => input.trim() && send(input.trim())} disabled={busy || !input.trim()} aria-label="Send" className="flex h-10 w-10 items-center justify-center rounded-full bg-[#25d366] text-white hover:bg-[#10B981] disabled:opacity-50"><Send size={17} /></button>
            </div>
          </div>
        </Card>

        <div className="space-y-3">
          {channels.map((c) => (
            <Card key={c.key} className="p-4">
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${c.tint}`}>{c.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#0F172A]">{c.title}</p>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${c.value ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#F1F5F9] text-[#64748B]'}`}>{c.value ? 'Available' : 'Coming soon'}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-[#64748B]">{c.how}</p>
                  {c.value && c.href && (
                    <a href={c.href} target={c.key === 'whatsapp' ? '_blank' : undefined} rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 font-display text-sm font-semibold text-white hover:bg-[#1E293B]">{c.icon} {c.value}</a>
                  )}
                </div>
              </div>
            </Card>
          ))}
          <div className="flex items-start gap-2 rounded-xl bg-[#FEF9C3] px-3 py-2.5 text-[11px] text-[#854D0E]"><Signal size={14} className="mt-0.5 shrink-0" /> USSD and the phone line work on basic phones without internet. Trip updates arrive by SMS.</div>
          <div className="flex items-start gap-2 text-[11px] text-[#64748B]"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#047857]" /> Every booking gets a trip PIN: give it to the driver only at pickup. New numbers create an account in the chat and accept the terms first.</div>
        </div>
      </div>
    </>
  );
}
