// Parcels from abroad: a page of its own. Family abroad sends through a partner
// freight forwarder, the recipient follows it and gets it with a code. Sending is shown to
// people far from home; the person receiving sees only what is coming (lib/parcel-sides).
import { ChevronRight, CircleHelp, KeyRound, PackageCheck, Plane, Warehouse } from 'lucide-react';
import { Card, PageHeader, SectionHeader } from '@/components/ui';
import { MyParcels, SendParcel } from '@/components/Parcels';
import { useAuth } from '@/lib/auth';
import { useParcelSides } from '@/lib/parcel-sides';

const STEPS = [
  { icon: Warehouse, title: 'Book and drop off', text: 'The sender books here, then takes the parcel to the forwarder’s depot abroad.' },
  { icon: Plane, title: 'The forwarder ships it', text: 'By air or by sea. The forwarder also handles customs in Cameroon.' },
  { icon: PackageCheck, title: 'Pay what is due', text: 'Duties, if any, are shown in the app when the parcel reaches Douala.' },
  { icon: KeyRound, title: 'Receive it with a code', text: 'At the door or at the depot. Give the 4-digit code only once you see the parcel.' },
];

export function ParcelsPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const questions = () => { try { sessionStorage.setItem('mbx:faq', 'parcels'); } catch { /* storage unavailable */ } onNavigate('support'); };
  const { profile } = useAuth();
  const sides = useParcelSides(profile?.id);
  const sending = sides.abroad || sides.sent > 0;
  return (
    <>
      <PageHeader title="Parcels from abroad" subtitle={sending ? 'Send a parcel home with a trusted freight forwarder. We bring it to the door.' : 'What family abroad sends you, followed until it is in your hands.'} />
      <div className="mx-auto max-w-3xl">
        <MyParcels />
        {!sending && sides.coming === 0 && (
          <Card className="mb-5 p-5">
            <p className="flex items-center gap-2.5 text-sm font-semibold text-[#0F172A]"><PackageCheck size={18} className="shrink-0 text-[#047857]" /> <span>No parcel registered for you</span></p>
            <p className="mt-1.5 text-[13px] text-[#5B6B82]">When family abroad hands a parcel to our partner with your phone number, it appears here by itself. You get a message, your code, and each step until the delivery.</p>
          </Card>
        )}
        {sending && <SendParcel />}
        <Card className="mb-5 p-5">
          <SectionHeader title="How it works" />
          <ol className="space-y-4">{STEPS.map((s, i) => (
            <li key={s.title} className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#0F172A]"><s.icon size={18} /></span>
              <span className="min-w-0"><span className="block text-sm font-semibold"><span translate="no">{i + 1}. </span><span>{s.title}</span></span><span className="block text-xs leading-relaxed text-[#5B6B82]">{s.text}</span></span>
            </li>
          ))}</ol>
        </Card>
        <button onClick={questions} className="mb-5 flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-5 py-3.5 text-left transition hover:bg-[#F8FAFC]">
          <CircleHelp size={18} className="text-[#0F172A]" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Questions about parcels</span><span className="block text-xs text-[#5B6B82]">Prices, customs, forbidden goods, delays</span></span>
          <ChevronRight size={18} className="text-[#5B6B82]" />
        </button>
        <button onClick={() => onNavigate('send')} className="mx-auto block min-h-[44px] px-3 text-[13px] font-semibold text-[#047857] underline">Send a parcel in the city instead</button>
      </div>
    </>
  );
}
