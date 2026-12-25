// Privacy controls (Law No. 2024/017): consent choices, download my data,
// delete my account. All checks happen in the database functions.
import { useEffect, useState } from 'react';
import { Download, Lock, MapPin, Megaphone, Trash2, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { PRIVACY_NOTICE_VERSION } from '@/lib/auth';

type Purpose = 'location' | 'marketing';

export function PrivacyControls() {
  const [consents, setConsents] = useState<Record<Purpose, boolean>>({ location: false, marketing: false });
  const [deletion, setDeletion] = useState<{ effective: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    supabase.from('consents').select('purpose, granted, created_at').order('created_at', { ascending: false }).then(({ data }) => {
      const latest: Record<string, boolean> = {};
      for (const row of (data ?? []) as { purpose: string; granted: boolean }[]) {
        if (!(row.purpose in latest)) latest[row.purpose] = row.granted;
      }
      setConsents({ location: latest.location ?? false, marketing: latest.marketing ?? false });
    });
    supabase.from('data_requests').select('requested_at').eq('kind', 'deletion').eq('status', 'pending').maybeSingle().then(({ data }) => {
      if (data) setDeletion({ effective: new Date(new Date(data.requested_at as string).getTime() + 7 * 864e5).toLocaleDateString() });
    });
  }, []);

  const toggle = async (purpose: Purpose) => {
    const next = !consents[purpose];
    setBusy(purpose);
    const { error } = await supabase.rpc('record_consent', { p_purpose: purpose, p_version: PRIVACY_NOTICE_VERSION, p_granted: next });
    setBusy(null);
    if (error) { setMsg('Could not save your choice. Please try again.'); return; }
    setConsents({ ...consents, [purpose]: next });
    setMsg('Your choice was saved.');
  };

  const download = async () => {
    setBusy('export');
    const [{ data, error }, devices] = await Promise.all([supabase.rpc('export_my_data'), supabase.rpc('export_my_devices')]);
    setBusy(null);
    if (error) { setMsg('Could not prepare your data. Please try again.'); return; }
    const all = data && typeof data === 'object' ? { ...(data as Record<string, unknown>), devices: devices.data ?? [] } : data;
    const url = URL.createObjectURL(new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `mboaexpress-my-data-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const requestDeletion = async () => {
    if (!window.confirm('Delete your account? Your profile, saved places and contacts will be erased after 7 days. Ride and payment records are kept anonymised, as the law requires.')) return;
    setBusy('delete');
    const { data, error } = await supabase.rpc('request_account_deletion');
    setBusy(null);
    if (error) { setMsg('Could not record your request. Please try again.'); return; }
    setDeletion({ effective: new Date((data as { effective_after: string }).effective_after).toLocaleDateString() });
  };

  const cancelDeletion = async () => {
    setBusy('delete');
    await supabase.rpc('cancel_account_deletion');
    setBusy(null);
    setDeletion(null);
    setMsg('Deletion cancelled.');
  };

  const row = 'flex items-center justify-between gap-3 px-5 py-4 sm:px-6';
  const switchCls = (on: boolean) => `relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`;
  const knob = (on: boolean) => `absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${on ? 'left-[22px]' : 'left-0.5'}`;

  return (
    <div className="divide-y divide-[#F1F5F9]">
      <div className={row}>
        <div><p className="flex items-center gap-2 text-sm font-semibold"><Lock size={14} /> Encryption</p><p className="mt-0.5 text-xs text-[#5B6B82]">Data is encrypted in transit (HTTPS) and at rest by our hosting provider.</p></div>
      </div>
      <div className={row}>
        <div><p className="flex items-center gap-2 text-sm font-semibold"><MapPin size={14} /> Use my location</p><p className="mt-0.5 text-xs text-[#5B6B82]">To find nearby drivers and price trips. Last-known positions are deleted after 30 days.</p></div>
        <button disabled={busy !== null} onClick={() => toggle('location')} className={switchCls(consents.location)} aria-pressed={consents.location} aria-label="Use my location"><span className={knob(consents.location)} /></button>
      </div>
      <div className={row}>
        <div><p className="flex items-center gap-2 text-sm font-semibold"><Megaphone size={14} /> Offers and news</p><p className="mt-0.5 text-xs text-[#5B6B82]">Promotions by SMS or email. Off unless you turn it on.</p></div>
        <button disabled={busy !== null} onClick={() => toggle('marketing')} className={switchCls(consents.marketing)} aria-pressed={consents.marketing} aria-label="Offers and news"><span className={knob(consents.marketing)} /></button>
      </div>
      <div className={row}>
        <div><p className="flex items-center gap-2 text-sm font-semibold"><Download size={14} /> Download my data</p><p className="mt-0.5 text-xs text-[#5B6B82]">Everything we hold about you, as a file.</p></div>
        <button disabled={busy !== null} onClick={download} className="shrink-0 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#F8FAFC]">{busy === 'export' ? <Loader2 size={14} className="animate-spin" /> : 'Download'}</button>
      </div>
      <div className={row}>
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-[#B91C1C]"><Trash2 size={14} /> Delete my account</p>
          <p className="mt-0.5 text-xs text-[#5B6B82]">{deletion ? `Scheduled for ${deletion.effective}. You can still cancel.` : 'Erased after a 7-day cooling-off period.'}</p>
        </div>
        {deletion
          ? <button disabled={busy !== null} onClick={cancelDeletion} className="shrink-0 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold hover:bg-[#F8FAFC]">Cancel</button>
          : <button disabled={busy !== null} onClick={requestDeletion} className="shrink-0 rounded-lg border border-[#FECACA] px-3 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]">Delete</button>}
      </div>
      {msg && <p className="px-5 py-3 text-xs font-semibold text-[#047857]">{msg}</p>}
    </div>
  );
}
