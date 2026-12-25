// Team: portraits and private owners waiting for a check, and the papers a
// person sent (used for drivers, owners and businesses).
import { useCallback, useEffect, useState } from 'react';
import { Camera, CarFront, Check, FileText } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { photoLink } from '@/lib/photo';
import { Card } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import { PAPER } from '@/components/StartGuide';
import { ROLE_LABEL } from '@/lib/roles';
import type { UserRole } from '@/lib/types';

function Portrait({ path, name }: { path: string; name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { void photoLink(path).then(setUrl); }, [path]);
  return url ? <a href={url} target="_blank" rel="noreferrer" className="shrink-0"><img src={url} alt={`Photo of ${name}`} className="h-28 w-28 max-w-none rounded-2xl object-cover" /></a> : <DriverFace driverId={null} name={name} size={112} />;
}

interface Doc { id: string; document_type: string; document_number: string | null; expiry_date: string | null; verification_status: string; document_file_path: string }
export function PersonPapers({ userId }: { userId: string }) {
  const [docs, setDocs] = useState<Doc[]>([]);
  useEffect(() => {
    supabase.from('provider_documents').select('id, document_type, document_number, expiry_date, verification_status, document_file_path').eq('provider_id', userId).not('document_file_path', 'is', null).order('created_at', { ascending: false })
      .then(({ data }) => { const seen = new Set<string>(); setDocs(((data ?? []) as Doc[]).filter((d) => !seen.has(d.document_type) && Boolean(seen.add(d.document_type)))); });
  }, [userId]);
  const open = async (path: string) => { const w = window.open('', '_blank'); const { data } = await supabase.storage.from('driver-documents').createSignedUrl(path, 600); if (data?.signedUrl && w) w.location.href = data.signedUrl; else w?.close(); };
  if (docs.length === 0) return <p className="text-xs text-[#5B6B82]">No papers sent from the app yet.</p>;
  return (
    <ul className="grid gap-2 sm:grid-cols-2">{docs.map((d) => (
      <li key={d.id}><button onClick={() => open(d.document_file_path)} className="flex w-full items-center gap-3 rounded-xl border border-[#E2E8F0] p-3 text-left hover:bg-[#F8FAFC]">
        <FileText size={18} className="shrink-0 text-[#047857]" />
        <span className="min-w-0"><span className="block truncate text-xs font-semibold">{PAPER[d.document_type]?.title ?? d.document_type}</span><span className="block truncate text-[12px] text-[#5B6B82]">{[d.document_number, d.expiry_date && `until ${new Date(d.expiry_date).toLocaleDateString()}`].filter(Boolean).join(' · ') || 'Open'}</span></span>
      </button></li>
    ))}</ul>
  );
}

interface SentPaper { id: string; driver: string; name: string; plate: string | null; type: string; number: string | null; expiry: string | null; path: string }
interface Files { papers: SentPaper[]; photos: { id: string; name: string; role: string; path: string; at: string }[]; owners: { id: string; name: string; phone: string; since: string }[]; without_photo: number }
export function AdminPeopleFiles() {
  const [f, setF] = useState<Files | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_people_files'); if (data) setF(data as Files); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!f) return null;
  const decide = async (fn: string, args: Record<string, unknown>) => { setMsg(''); try { await job(fn, args); await load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } };
  const photos = f.photos.filter((p) => !f.owners.some((o) => o.id === p.id));
  const buttons = (id: string, yes: () => void, no: () => void) => (
    <div className="mt-3 space-y-2">
      <input value={note[id] ?? ''} onChange={(e) => setNote({ ...note, [id]: e.target.value.slice(0, 300) })} placeholder="What to change (needed to refuse)" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none" />
      <div className="flex gap-2"><button onClick={yes} className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#047857] text-sm font-semibold text-white"><Check size={15} /> Approve</button><button onClick={no} disabled={(note[id] ?? '').trim().length < 5} className="min-h-[42px] flex-1 rounded-xl border border-[#FDE68A] text-sm font-semibold text-[#B45309] disabled:opacity-50">Ask to change</button></div>
    </div>
  );
  const papers = f.papers ?? [];
  const openPaper = async (path: string) => { const w = window.open('', '_blank'); const { data } = await supabase.storage.from('driver-documents').createSignedUrl(path, 600); if (data?.signedUrl && w) w.location.href = data.signedUrl; else w?.close(); };
  if (!photos.length && !f.owners.length && !f.without_photo && !papers.length) return null;
  return (
    <div className="mb-6 space-y-4">
      {msg && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{msg}</p>}
      {f.without_photo > 0 && <p className="flex items-center gap-2 rounded-xl bg-[#FFFBEB] px-4 py-3 text-xs font-semibold text-[#854D0E]"><Camera size={15} className="shrink-0" /> {`${f.without_photo} approved drivers have no photo yet. The app asks them for it on their home page.`}</p>}
      {f.owners.map((o) => (
        <Card key={o.id} className="p-5">
          <p className="flex items-center gap-2 text-xs font-semibold text-[#5B6B82]"><CarFront size={15} /> Private owner to check</p>
          <div className="mt-3 flex items-start gap-4">{f.photos.find((p) => p.id === o.id) ? <Portrait path={f.photos.find((p) => p.id === o.id)!.path} name={o.name} /> : <DriverFace driverId={o.id} name={o.name} size={112} />}<div className="min-w-0"><p className="font-semibold" translate="no">{o.name}</p><p className="text-xs text-[#5B6B82]" translate="no">{o.phone}</p></div></div>
          <div className="mt-3"><PersonPapers userId={o.id} /></div>
          {buttons(o.id, () => decide('admin_review_owner', { p_owner: o.id, p_ok: true }), () => decide('admin_review_owner', { p_owner: o.id, p_ok: false, p_note: note[o.id] }))}
        </Card>
      ))}
      {papers.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">{papers.map((p) => (
          <Card key={p.id} className="p-5">
            <p className="text-xs font-semibold text-[#5B6B82]">Paper of an approved driver</p>
            <p className="mt-1 font-semibold">{PAPER[p.type]?.title ?? p.type}</p>
            <p className="text-xs text-[#5B6B82]" translate="no">{[p.name, p.plate, p.number, p.expiry && `→ ${new Date(p.expiry).toLocaleDateString('fr-FR')}`].filter(Boolean).join(' · ')}</p>
            <button onClick={() => openPaper(p.path)} className="mt-3 flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] text-sm font-semibold"><FileText size={16} className="text-[#047857]" /> Open the paper</button>
            {buttons(p.id, () => decide('admin_review_paper', { p_id: p.id, p_ok: true }), () => decide('admin_review_paper', { p_id: p.id, p_ok: false, p_note: note[p.id] }))}
          </Card>
        ))}</div>
      )}
      {photos.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">{photos.map((p) => (
          <Card key={p.id} className="p-5">
            <div className="flex items-start gap-4"><Portrait path={p.path} name={p.name} /><div className="min-w-0"><p className="font-semibold" translate="no">{p.name}</p><p className="text-xs text-[#5B6B82]">{ROLE_LABEL[p.role as UserRole] ?? p.role}</p><p className="mt-2 text-xs text-[#475569]">Same person as on the ID card? Face clear, alone, no sunglasses or helmet?</p></div></div>
            {buttons(p.id, () => decide('admin_review_photo', { p_driver: p.id, p_ok: true }), () => decide('admin_review_photo', { p_driver: p.id, p_ok: false, p_note: note[p.id] }))}
          </Card>
        ))}</div>
      )}
    </div>
  );
}
