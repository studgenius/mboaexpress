// Bring a friend: one code to share, points for both after the friend's first paid ride.
import { useState } from 'react';
import { Check, Copy, Share2, UserPlus } from 'lucide-react';
import { ActionButton } from '@/components/ActionButton';
import { Card } from '@/components/ui';
import { copyText, shareOrCopy } from '@/lib/clipboard';
import { useCountry } from '@/lib/country-config';
import { inviteLink, useInvites, type Invites } from '@/lib/invites';
import { job } from '@/lib/jobs';
import { translate } from '@/i18n';

export function InviteCard() {
  const { v, setV } = useInvites();
  const { formatCurrency } = useCountry();
  const [copied, setCopied] = useState(false), [code, setCode] = useState(''), [phase, setPhase] = useState<'idle' | 'busy'>('idle'), [error, setError] = useState('');
  if (!v?.on || !v.code) return null;
  const mine = v.code;
  const share = () => void shareOrCopy({ title: 'MboaExpress', text: translate(`Ride with MboaExpress: ${v.friend} points for you after your first ride. My code: ${mine}`), url: inviteLink(mine) }).then((r) => { if (r === 'copied') { setCopied(true); window.setTimeout(() => setCopied(false), 2000); } });
  const enter = async () => { setPhase('busy'); setError(''); try { setV(await job<Invites>('use_invite', { p_code: code })); setCode(''); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setPhase('idle'); };
  return (
    <Card className="mb-5 p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FDFBF4] text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><UserPlus size={20} strokeWidth={1.8} /></span>
        <div className="min-w-0 flex-1"><p className="text-[15px] font-semibold text-[#0F172A]">Invite a friend</p><p className="text-xs text-[#5B6B82]">{`${v.inviter} points for you, ${v.friend} for your friend`}</p></div>
      </div>
      <div className="mt-4 flex items-center gap-2 rounded-2xl bg-[#FDFBF4] py-1.5 pl-4 pr-1.5 ring-1 ring-[#E9DDB4]">
        <span className="min-w-0 flex-1"><span className="block text-[11px] text-[#5B6B82]">Your code</span><span translate="no" className="block font-display text-lg font-bold tracking-[0.12em] text-[#0F172A]">{mine}</span></span>
        <button onClick={() => void copyText(mine).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); })} aria-label="Copy the code" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#7A5F0B]">{copied ? <Check size={18} /> : <Copy size={18} />}</button>
      </div>
      <ActionButton onClick={share} icon={<Share2 size={16} />} className="mt-3 w-full">Share my code</ActionButton>
      <ul className="mt-3.5 space-y-1.5 text-xs text-[#475569]">
        <li>{`Your friend creates an account with your code, then pays a first ride of ${formatCurrency(v.min_fare)} or more.`}</li>
        <li>{`Up to ${v.per_month} friends a month. One account per phone.`}</li>
      </ul>
      {(v.joined > 0 || v.paid > 0) && <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-[#F1EEE5] pt-3 text-xs text-[#5B6B82]">{([['Signed up', v.joined], ['First ride done', v.paid], ['Points earned', v.earned]] as const).map(([k, n]) => <div key={k}><dt>{k}</dt><dd translate="no" className="mt-0.5 text-base font-semibold text-[#0F172A]">{n}</dd></div>)}</dl>}
      {v.mine === 'joined' && <p className="mt-3 text-xs font-semibold text-[#047857]">A friend invited you: your points arrive after your first ride.</p>}
      {v.can_enter && <div className="mt-3 border-t border-[#F1EEE5] pt-3"><label className="block text-[12px] font-semibold text-[#475569]" htmlFor="mbx-invite">Did a friend give you a code?</label>
        <div className="mt-1 flex gap-2"><input id="mbx-invite" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 12))} autoCapitalize="characters" autoComplete="off" placeholder="MB…" className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 text-sm font-semibold uppercase outline-none focus:border-[#047857]" /><ActionButton look="line" onClick={() => void enter()} phase={phase} disabled={code.length < 6}>Use</ActionButton></div></div>}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
