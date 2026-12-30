// Admin Security Center (SIEM). Everything here reads real data:
// events come from database detectors (see supabase/migrations/*_siem.sql),
// the score and report from security_report(), and the AI briefing from the
// siem-analyst Edge Function. Admins can change an event's status, isolate
// or release accounts, run scans and download reports. They cannot add,
// edit or delete events.
import { AppFaults } from '@/components/AppFaults';
import { printPage } from '@/lib/print';
import { CaseDesk, green, plain, useCase } from '@/components/CaseFile';
import { AutoIsolate, IncidentRadar } from '@/components/IncidentRadar';
import type { CaseData } from '@/lib/case';
import { formatMoney } from '@/lib/money';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, Ban, Bug, Code, CreditCard, Download, Eye, EyeOff, FileText, Gauge, KeyRound, Loader2, Lock,
  RefreshCw, Scale, Scan, Settings2, Shield, ShieldAlert, ShieldCheck, Siren, Sparkles, UserCog, UserX, Users, Wallet, Zap,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Sentences } from '@/components/Sentences';
import { language } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { formatRelative } from '@/lib/utils';
import { PageHeader, Card, SectionHeader, EmptyState, Spinner } from '@/components/ui';
import { AttackTest } from '@/components/AttackTest';
import { BarChart, RankBars, StackedBars } from '@/components/Charts';
import { approxArea } from '@/lib/device';

type Severity = 'low' | 'medium' | 'high' | 'critical';
type Status = 'logged' | 'investigating' | 'resolved' | 'escalated';

interface SiemEvent {
  id: string;
  event_type: string;
  severity: Severity;
  user_id: string | null;
  user_email: string | null;
  description: string;
  recommended_action: string | null;
  occurrences: number;
  source: string;
  status: Status;
  created_at: string;
  last_seen_at: string;
}

interface Priority { title: string; severity: Severity; why: string; action: string }

interface Scan {
  id: string;
  scan_type: string;
  status: string;
  anomalies_found: number;
  findings: Array<Partial<Priority> & { description?: string }> | null;
  ai_summary: string | null;
  ai_model: string | null;
  score: number | null;
  started_at: string;
}

interface Isolation {
  id: string;
  user_id: string;
  user_name: string | null;
  user_email: string | null;
  reason: string;
  severity: Severity;
  isolated_by: string;
  isolated_at: string;
}

interface RiskAccount { user_id: string; account: string; role: string | null; open_events: number; risk: number; isolated: boolean }

interface Report {
  generated_at: string;
  period_days: number;
  score: number;
  events: { total: number; open: number; by_severity: Record<string, number>; by_type: Record<string, number>; by_day: Array<{ day: string; count: number }> };
  open_items: Array<{ type: string; severity: Severity; description: string; action: string | null; occurrences: number; user: string | null; last_seen: string }>;
  riskiest_accounts: RiskAccount[];
  payments: { attempts: number; succeeded: number; failed: number; pending: number; success_rate_pct: number | null; volume_xaf: number; by_operator: Record<string, number> };
  privacy: { pending_deletions: number; overdue_deletions: number; exports_in_period: number; open_incidents: number; marketing_consents: number };
  access: { admins: number; isolated_accounts: number; admin_actions_in_period: number; demo_topups_on: boolean };
  last_scan: { at: string; findings: number; score: number } | null;
}

interface Timeline {
  daily: { day: string; critical: number; high: number; medium: number; low: number }[];
  by_hour: number[];
  by_type: Record<string, number>;
  resolved: number;
  mttr_hours: number | null;
  open_by_severity: Partial<Record<Severity, number>>;
  auto_holds: number;
  last_event_at: string | null;
}

// --- presentation helpers ---------------------------------------------------

const SEVERITY_STYLE: Record<Severity, { chip: string; dot: string; label: string }> = {
  critical: { chip: 'bg-[#FEF2F2] text-[#B91C1C] ring-1 ring-[#FECACA]', dot: 'bg-[#DC2626]', label: 'Critical' },
  high: { chip: 'bg-[#FFF7ED] text-[#C2410C] ring-1 ring-[#FED7AA]', dot: 'bg-[#EA580C]', label: 'High' },
  medium: { chip: 'bg-[#FFFBEB] text-[#B45309] ring-1 ring-[#FDE68A]', dot: 'bg-[#F59E0B]', label: 'Medium' },
  low: { chip: 'bg-[#F1F5F9] text-[#475569] ring-1 ring-[#E2E8F0]', dot: 'bg-[#94A3B8]', label: 'Low' },
};

const EVENT_META: Record<string, { label: string; icon: typeof Shield; group: string }> = {
  fraud_scam: { label: 'Fraud or scam', icon: Siren, group: 'Fraud' },
  payment_anomaly: { label: 'Payment anomaly', icon: CreditCard, group: 'Payments' },
  wallet_anomaly: { label: 'Wallet anomaly', icon: Wallet, group: 'Payments' },
  ai_anomaly: { label: 'AI anomaly', icon: Sparkles, group: 'Payments' },
  account_takeover_risk: { label: 'Account takeover risk', icon: UserX, group: 'Accounts' },
  suspicious_activity: { label: 'Suspicious activity', icon: Eye, group: 'Accounts' },
  failed_login: { label: 'Failed sign-in', icon: Lock, group: 'Accounts' },
  brute_force: { label: 'Brute force', icon: Zap, group: 'Accounts' },
  privilege_escalation: { label: 'Privilege escalation', icon: KeyRound, group: 'Accounts' },
  pii_exposure: { label: 'Personal data exposure', icon: EyeOff, group: 'Personal data' },
  data_breach_attempt: { label: 'Data breach attempt', icon: ShieldAlert, group: 'Personal data' },
  policy_violation: { label: 'Data protection rule', icon: Scale, group: 'Personal data' },
  sql_injection: { label: 'SQL injection probe', icon: Bug, group: 'Attacks' },
  xss_attempt: { label: 'Script injection probe', icon: Code, group: 'Attacks' },
  rate_limit_hit: { label: 'Rate limit', icon: Activity, group: 'Attacks' },
  blocked_request: { label: 'Blocked request', icon: Ban, group: 'Attacks' },
  config_risk: { label: 'Risky setting', icon: Settings2, group: 'Configuration' },
  admin_action: { label: 'Admin action', icon: UserCog, group: 'Audit trail' },
};
const GROUPS = ['All', 'Fraud', 'Payments', 'Accounts', 'Personal data', 'Attacks', 'Configuration', 'Audit trail'];
const GROUP_STYLE: Record<string, { icon: typeof Shield; on: string; off: string }> = {
  All: { icon: Shield, on: 'bg-[#0F172A] text-white', off: 'bg-white text-[#0F172A] ring-[#E2E8F0]' },
  Fraud: { icon: Siren, on: 'bg-[#DC2626] text-white', off: 'bg-[#FEF2F2] text-[#B91C1C] ring-[#FECACA]' },
  Payments: { icon: CreditCard, on: 'bg-[#D97706] text-white', off: 'bg-[#FFFBEB] text-[#B45309] ring-[#FDE68A]' },
  Accounts: { icon: UserX, on: 'bg-[#2563EB] text-white', off: 'bg-[#EFF6FF] text-[#1D4ED8] ring-[#BFDBFE]' },
  'Personal data': { icon: EyeOff, on: 'bg-[#7C3AED] text-white', off: 'bg-[#F5F3FF] text-[#6D28D9] ring-[#DDD6FE]' },
  Attacks: { icon: Bug, on: 'bg-[#E11D48] text-white', off: 'bg-[#FFF1F2] text-[#BE123C] ring-[#FECDD3]' },
  Configuration: { icon: Settings2, on: 'bg-[#475569] text-white', off: 'bg-[#F8FAFC] text-[#334155] ring-[#E2E8F0]' },
  'Audit trail': { icon: UserCog, on: 'bg-[#047857] text-white', off: 'bg-[#ECFDF5] text-[#047857] ring-[#A7F3D0]' },
};

const meta = (type: string) => EVENT_META[type] ?? { label: type.replace(/_/g, ' '), icon: Shield, group: 'Attacks' };
const xaf = formatMoney;
const scoreTone = (s: number) => (s >= 90 ? '#047857' : s >= 70 ? '#B45309' : s >= 50 ? '#C2410C' : '#B91C1C');
const scoreWord = (s: number) => (s >= 90 ? 'Good' : s >= 70 ? 'Fair' : s >= 50 ? 'Weak' : 'At risk');

function SeverityChip({ severity }: { severity: Severity }) {
  const s = SEVERITY_STYLE[severity] ?? SEVERITY_STYLE.low;
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${s.chip}`}><span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />{s.label}</span>;
}

function ScoreRing({ score }: { score: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const tone = scoreTone(score);
  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="#E2E8F0" strokeWidth="9" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={tone} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-3xl font-semibold" style={{ color: tone }}>{score}</span>
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B82]">{scoreWord(score)}</span>
      </div>
    </div>
  );
}

function DarkScore({ score }: { score: number }) {
  const r = 46, c = 2 * Math.PI * r;
  return (
    <div className="relative h-28 w-28 shrink-0" role="img" aria-label={`Security score ${score} out of 100`}>
      <svg viewBox="0 0 110 110" className="h-full w-full -rotate-90">
        <circle cx="55" cy="55" r={r} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="9" />
        <circle cx="55" cy="55" r={r} fill="none" stroke={scoreTone(score) === '#047857' ? '#10B981' : scoreTone(score)} strokeWidth="9" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} style={{ transition: 'stroke-dashoffset 1s ease' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="font-display text-3xl font-bold">{score}</span><span className="text-[11px] uppercase tracking-wider text-[#94A3B8]">{scoreWord(score)}</span></div>
    </div>
  );
}

function Tile({ label, value, hint, icon, tone = 'slate' }: { label: string; value: string; hint?: string; icon: React.ReactNode; tone?: 'slate' | 'red' | 'green' | 'amber' }) {
  const tones = { slate: 'bg-[#F1F5F9] text-[#334155]', red: 'bg-[#FEF2F2] text-[#B91C1C]', green: 'bg-[#ECFDF5] text-[#047857]', amber: 'bg-[#FFFBEB] text-[#B45309]' };
  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-card">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[#5B6B82]">{label}</span>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>{icon}</span>
      </div>
      <p className="mt-3 font-display text-2xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-[12px] text-[#5B6B82]">{hint}</p>}
    </div>
  );
}

const btn = 'inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition disabled:opacity-60';
const btnPrimary = `${btn} bg-[#047857] text-white hover:bg-[#065F46]`;
const btnGhost = `${btn} border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]`;

async function isolate(userId: string, label: string) {
  const reason = window.prompt(`Isolate ${label}? They will not be able to book, pay, top up or accept rides until released.\n\nReason:`);
  if (!reason) return false;
  const { error } = await supabase.rpc('isolate_user', { p_user: userId, p_reason: reason, p_severity: 'high' });
  if (error) { window.alert(error.message.includes('ADMIN') ? 'Administrators cannot be isolated.' : 'Could not isolate this account.'); return false; }
  return true;
}

function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
}

/** Opens a printable report (Save as PDF from the print dialog). */
function openPrintableReport(report: Report, briefing: Scan | null, author: string) {
  const rows = report.open_items.map((i) => `<tr><td>${escapeHtml(SEVERITY_STYLE[i.severity]?.label)}</td><td>${escapeHtml(meta(i.type).label)}</td><td>${escapeHtml(i.description)}</td><td>${escapeHtml(i.action ?? '')}</td><td>${i.occurrences}</td></tr>`).join('');
  const priorities = (briefing?.findings ?? []).map((p) => `<li><b>${escapeHtml(p.title)}</b> (${escapeHtml(p.severity)}): ${escapeHtml(p.why)} <i>${escapeHtml(p.action)}</i></li>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>MboaExpress security report</title>
<style>body{font-family:system-ui,sans-serif;color:#0f172a;max-width:900px;margin:32px auto;padding:0 16px;font-size:13px}h1{font-size:22px;margin:0}h2{font-size:15px;margin-top:28px;border-bottom:1px solid #e2e8f0;padding-bottom:6px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #e2e8f0;padding:6px;text-align:left;vertical-align:top}.k{display:inline-block;margin-right:24px}.k b{font-size:20px;display:block}.muted{color:#64748b}</style></head><body>
<h1>MboaExpress security report</h1>
<p class="muted">Last ${report.period_days} days · generated ${escapeHtml(new Date(report.generated_at).toLocaleString())} by ${escapeHtml(author)} · personal data is masked</p>
<div><span class="k"><b>${report.score}/100</b>Security score</span><span class="k"><b>${report.events.open}</b>Open issues</span><span class="k"><b>${report.events.total}</b>Events in period</span><span class="k"><b>${report.payments.success_rate_pct ?? '–'}%</b>Payment success</span></div>
${briefing ? `<h2>Analyst briefing (${escapeHtml(briefing.ai_model === 'rules' ? 'rule-based' : briefing.ai_model ?? '')})</h2><p>${escapeHtml(briefing.ai_summary)}</p><ol>${priorities}</ol>` : ''}
<h2>Open issues</h2><table><tr><th>Severity</th><th>Type</th><th>What happened</th><th>Recommended action</th><th>Seen</th></tr>${rows || '<tr><td colspan="5">None</td></tr>'}</table>
<h2>Payments</h2><p>${report.payments.attempts} attempts · ${report.payments.succeeded} succeeded · ${report.payments.failed} failed · ${report.payments.pending} pending · volume ${escapeHtml(xaf(report.payments.volume_xaf))}</p>
<h2>Personal data (Law No. 2024/017)</h2><p>${report.privacy.pending_deletions} deletion requests pending (${report.privacy.overdue_deletions} overdue) · ${report.privacy.exports_in_period} data exports · ${report.privacy.open_incidents} incidents not yet reported to the Authority · ${report.privacy.marketing_consents} marketing consents</p>
<h2>Access</h2><p>${report.access.admins} administrators · ${report.access.isolated_accounts} isolated accounts · ${report.access.admin_actions_in_period} admin actions · demo top-ups ${report.access.demo_topups_on ? '<b>ON</b>' : 'off'}</p>
</body></html>`;
  printPage(html, 'mboaexpress-security');
}

// --- Security Center ----------------------------------------------------------

/** What the team can do with an alarm, inside its file. */
function EventActions({ c, again }: { c: CaseData; again: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const set = async (status: Status) => { setBusy(true); setBad(''); const { error } = await supabase.from('siem_events').update({ status }).eq('id', c.id); if (error) setBad('Could not update the event.'); else await again(); setBusy(false); };
  const over = c.status === 'resolved';
  return <section><div className="flex flex-wrap gap-2">{over ? <button disabled={busy} onClick={() => void set('logged')} className={plain}>Reopen</button> : <><button disabled={busy} onClick={() => void set('resolved')} className={green}>Close the incident</button>{c.status === 'logged' && <button disabled={busy} onClick={() => void set('investigating')} className={plain}>I am looking into it</button>}{c.status === 'investigating' && <span className="flex min-h-[46px] items-center text-sm font-semibold text-[#1D4ED8]">Investigating</span>}</>}</div>{bad && <p role="alert" className="mt-2 text-[13px] font-semibold text-[#B91C1C]">{bad}</p>}</section>;
}

export function SiemDashboard() {
  const [turn, setTurn] = useState(0);
  return <CaseDesk onChanged={() => setTurn((n) => n + 1)} actions={(c, again) => <EventActions c={c} again={again} />}><SiemBoard turn={turn} /></CaseDesk>;
}

function SiemBoard({ turn }: { turn: number }) {
  const openCase = useCase();
  const { profile } = useAuth();
  const [days, setDays] = useState(7);
  const [report, setReport] = useState<Report | null>(null);
  const [events, setEvents] = useState<SiemEvent[]>([]);
  const [briefing, setBriefing] = useState<Scan | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [group, setGroup] = useState('All'), [many, setMany] = useState(10);
  const [severity, setSeverity] = useState<'all' | Severity>('all');
  const [view, setView] = useState<'open' | 'resolved' | 'all'>('open');
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [search, setSearch] = useState('');
  const [pulse, setPulse] = useState(false);

  const load = useCallback(async () => {
    const [rep, ev, ai, tl] = await Promise.all([
      supabase.rpc('security_report', { p_days: days }),
      supabase.from('siem_events').select('*').order('last_seen_at', { ascending: false }).limit(300),
      supabase.from('security_scans').select('*').eq('scan_type', 'ai_analysis').order('started_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.rpc('security_timeline', { p_days: days }),
    ]);
    if (rep.data) setReport(rep.data as Report);
    if (tl.data) setTimeline(tl.data as Timeline);
    setEvents((ev.data as SiemEvent[]) ?? []);
    setBriefing((ai.data as Scan) ?? null);
    setLoading(false);
  }, [days]);

  useEffect(() => {
    load();
    // New events appear live; the poll covers projects without Realtime.
    const channel = supabase.channel('siem-events')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'siem_events' }, () => { setPulse(true); window.setTimeout(() => setPulse(false), 2500); load(); })
      .subscribe();
    const timer = window.setInterval(load, 30_000);
    return () => { supabase.removeChannel(channel); window.clearInterval(timer); };
  }, [load]);

  useEffect(() => { if (turn) void load(); }, [turn, load]);

  const runScan = async () => {
    setBusy('scan');
    const { data, error } = await supabase.rpc('run_security_scan');
    setBusy(null);
    if (error) { setNotice('The scan could not run. Please try again.'); return; }
    const n = (data as { findings: unknown[] }).findings.length;
    setNotice(n === 0 ? 'Scan complete: nothing new found.' : `Scan complete: ${n} issue(s) logged.`);
    load();
  };

  const askAnalyst = async () => {
    setBusy('ai');
    const { error } = await supabase.functions.invoke('siem-analyst', { body: { days, lang: language() } });
    setBusy(null);
    if (error) { setNotice('The analyst is not reachable. Is the siem-analyst function running?'); return; }
    setNotice('');
    load();
  };

  const setStatus = async (id: string, status: Status) => {
    setEvents((list) => list.map((e) => (e.id === id ? { ...e, status } : e)));
    const { error } = await supabase.from('siem_events').update({ status }).eq('id', id);
    if (error) { setNotice('Could not update the event.'); load(); }
  };



  const shown = events.filter((e) => {
    if (view === 'open' && !(e.status === 'logged' || e.status === 'investigating')) return false;
    if (view === 'resolved' && e.status !== 'resolved') return false;
    if (severity !== 'all' && e.severity !== severity) return false;
    if (search && !`${e.description} ${e.user_email ?? ''} ${meta(e.event_type).label}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (group === 'All') return e.event_type !== 'admin_action' || view !== 'open';
    return meta(e.event_type).group === group;
  });

  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of events) if (e.status === 'logged' || e.status === 'investigating') counts[meta(e.event_type).group] = (counts[meta(e.event_type).group] ?? 0) + 1;
    return counts;
  }, [events]);

  if (loading) return <Spinner />;
  if (!report) {
    return <EmptyState icon={<ShieldAlert size={24} />} title="Security Center unavailable" subtitle="Apply the latest database migrations (npx supabase migration up) and sign in as an administrator." />;
  }

  const openSev = timeline?.open_by_severity ?? {};
  const openCritical = (openSev.critical ?? 0) + (openSev.high ?? 0);
  const threat = (openSev.critical ?? 0) > 0 ? { label: 'Severe', cls: 'bg-[#DC2626]', text: 'Critical issues are open. Act now.' }
    : (openSev.high ?? 0) > 0 ? { label: 'Elevated', cls: 'bg-[#C2410C]', text: 'High-severity issues need review today.' }
    : (openSev.medium ?? 0) > 0 ? { label: 'Guarded', cls: 'bg-[#B45309]', text: 'A few medium issues to review this week.' }
    : { label: 'Low', cls: 'bg-[#10B981]', text: 'No open issue above low severity.' };
  const typeRows = Object.entries(timeline?.by_type ?? report.events.by_type)
    .filter(([t]) => t !== 'admin_action')
    .reduce<Record<string, number>>((acc, [t, n]) => { const g = meta(t).group; acc[g] = (acc[g] ?? 0) + Number(n); return acc; }, {});
  const hours = timeline?.by_hour ?? [];
  const peakHour = hours.length ? hours.indexOf(Math.max(...hours)) : -1;

  return (
    <>
      <PageHeader title="Security Center" subtitle="Fraud, payment and personal-data monitoring for MboaExpress, live." action={
        <div className="flex flex-wrap gap-2">
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Report period" className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-xs font-semibold">
            <option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
          <button onClick={runScan} disabled={busy !== null} className={btnGhost}>{busy === 'scan' ? <Loader2 size={15} className="animate-spin" /> : <Scan size={15} />} Run scan</button>
          <button onClick={() => openPrintableReport(report, briefing, profile?.full_name ?? 'Admin')} className={btnGhost}><Download size={15} /> Security report</button>
          <button onClick={askAnalyst} disabled={busy !== null} className={btnPrimary}>{busy === 'ai' ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} AI briefing</button>
        </div>
      } />

      {notice && <p className="mb-4 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 text-xs font-semibold text-[#334155]">{notice}</p>}

      {/* Command band */}
      <section className="relative mb-5 overflow-hidden rounded-3xl p-5 text-white sm:p-6 obs">
        <div className="relative grid gap-6 lg:grid-cols-[auto_1fr] lg:items-center">
          <div className="flex items-center gap-5">
            <DarkScore score={report.score} />
            <div>
              <p className="flex items-center gap-2 text-[12px] font-semibold text-[#9FB5AB]">
                <span className="relative flex h-2.5 w-2.5"><span className={`absolute inline-flex h-full w-full rounded-full bg-[#10B981] ${pulse ? 'animate-ping' : ''}`} /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#10B981]" /></span>
                Live{timeline?.last_event_at ? ` · last event ${formatRelative(timeline.last_event_at)}` : ''}
              </p>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-xl font-semibold sm:text-2xl">Threat level <span className={`rounded-full px-3 py-0.5 text-sm ${threat.cls}`}>{threat.label}</span></p>
              <p className="mt-1 text-sm text-[#CBD5E1]">{threat.text}</p>
              <p className="mt-1 text-[12px] text-[#94A3B8]">{report.last_scan ? `Last scan ${formatRelative(report.last_scan.at)}` : 'No scan yet. Run one now.'}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'Open issues', value: String(report.events.open), hint: `${report.events.total} events in period`, alert: report.events.open > 0 },
              { label: 'Critical + high open', value: String(openCritical), hint: `${openSev.critical ?? 0} critical`, alert: openCritical > 0 },
              { label: 'Time to resolve', value: timeline?.mttr_hours != null ? `${timeline.mttr_hours} h` : '—', hint: `${timeline?.resolved ?? 0} resolved in period`, alert: false },
              { label: 'Payment success', value: report.payments.success_rate_pct == null ? '–' : `${report.payments.success_rate_pct}%`, hint: `${report.payments.failed} failed · ${report.payments.pending} pending`, alert: (report.payments.success_rate_pct ?? 100) < 80 },
            ].map((t) => (
              <div key={t.label} className={`rounded-2xl p-4 ring-1 ${t.alert ? 'bg-[#DC2626]/10 ring-[#DC2626]/40' : 'bg-white/[0.04] ring-white/10'}`}>
                <p className="text-[12px] text-[#94A3B8]">{t.label}</p>
                <p className="mt-1 font-display text-2xl font-bold">{t.value}</p>
                <p className="text-[11px] text-[#94A3B8]">{t.hint}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="relative mt-5 flex flex-wrap gap-2 text-[12px]">
          {(['critical', 'high', 'medium', 'low'] as const).map((sv) => (
            <button key={sv} onClick={() => { setSeverity(sv); setView('open'); document.getElementById('siem-events')?.scrollIntoView({ behavior: 'smooth' }); }} className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 font-semibold ring-1 ring-white/10 hover:bg-white/10">
              <span className={`h-2 w-2 rounded-full ${SEVERITY_STYLE[sv].dot}`} />{SEVERITY_STYLE[sv].label} open · {openSev[sv] ?? 0}
            </button>
          ))}
          <span className="flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1.5 font-semibold ring-1 ring-white/10"><UserX size={12} /> {report.access.isolated_accounts} isolated · {timeline?.auto_holds ?? 0} automatic driver holds</span>
        </div>
      </section>

      <IncidentRadar days={days} blips={events.filter((e) => e.event_type !== 'admin_action').map((e) => ({ id: e.id, at: e.created_at, severity: e.severity, lane: meta(e.event_type).group, label: meta(e.event_type).label, text: e.description, times: e.occurrences, open: e.status === 'logged' || e.status === 'investigating', user: e.user_id }))} />
      <AutoIsolate />

      <div className="mb-5 grid gap-5 xl:grid-cols-[2fr_1fr]">
        <Card className="p-5">
          <div className="mb-2 flex items-baseline justify-between"><p className="text-sm font-semibold">Security events per day</p><span className="text-[12px] text-[#5B6B82]">by severity · hover a day</span></div>
          {timeline?.daily?.length ? (
            <StackedBars label="Security events per day by severity" data={timeline.daily.map((d) => ({ label: new Date(d.day).toLocaleDateString([], { day: '2-digit', month: 'short' }), hint: new Date(d.day).toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' }), values: { critical: d.critical, high: d.high, medium: d.medium, low: d.low } }))}
              keys={[{ key: 'critical', label: 'Critical', color: '#DC2626' }, { key: 'high', label: 'High', color: '#EA580C' }, { key: 'medium', label: 'Medium', color: '#F59E0B' }, { key: 'low', label: 'Low', color: '#94A3B8' }]} />
          ) : <p className="py-10 text-center text-xs text-[#5B6B82]">No events in this period.</p>}
        </Card>
        <Card className="p-5">
          <p className="mb-3 text-sm font-semibold">Where the risk comes from</p>
          {Object.keys(typeRows).length ? <RankBars rows={Object.entries(typeRows).sort((x, y) => y[1] - x[1]).map(([g, n]) => ({ label: g, value: n }))} format={(v) => String(v)} /> : <p className="text-xs text-[#5B6B82]">No events in this period.</p>}
          <p className="mt-4 text-[12px] text-[#5B6B82]">{`Events by category over the last ${report.period_days} days (admin actions excluded).`}</p>
        </Card>
      </div>

      <div className="mb-5 grid gap-5 lg:grid-cols-[1fr_1.4fr]">
        <Card className="p-5">
          <div className="mb-2 flex items-baseline justify-between"><p className="text-sm font-semibold">Activity by hour</p><span className="text-[12px] text-[#5B6B82]">Douala time{peakHour >= 0 && hours[peakHour] > 0 ? ` · peak ${String(peakHour).padStart(2, '0')}:00` : ''}</span></div>
          {hours.some((h) => h > 0) ? <BarChart data={hours.map((v, h) => ({ label: `${h}h`, hint: `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59`, value: v }))} label="Security events by hour" highlightMax height={150} /> : <p className="py-8 text-center text-xs text-[#5B6B82]">No events in this period.</p>}
          <p className="mt-2 text-[12px] text-[#5B6B82]">Night-time spikes often mean automated attacks; daytime ones, fraud attempts during trips.</p>
        </Card>
        <Card>
          <SectionHeader title="Analyst briefing" subtitle={briefing ? `${briefing.ai_model === 'rules' ? 'Rule-based (add an AI key for deeper analysis)' : `AI analysis · ${briefing.ai_model}`} · ${formatRelative(briefing.started_at)}` : 'Not generated yet'} />
          <div className="px-5 pb-5 sm:px-6">
            {briefing ? (
              <>
                <p className="text-sm leading-relaxed text-[#334155]"><Sentences text={briefing.ai_summary ?? ''} /></p>
                <ol className="mt-4 space-y-2.5">
                  {(briefing.findings ?? []).map((p, i) => (
                    <li key={i} className="flex gap-3 rounded-xl bg-[#F8FAFC] p-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-[12px] font-bold text-white">{i + 1}</span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{p.title}</p>{p.severity && <SeverityChip severity={p.severity as Severity} />}</div>
                        {p.why && <p className="mt-0.5 text-xs text-[#5B6B82]">{p.why}</p>}
                        {p.action && <p className="mt-1 text-xs font-semibold text-[#047857]">→ {p.action}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <div className="flex items-center gap-3 rounded-2xl bg-[#F8FAFC] p-4 text-sm text-[#5B6B82]"><Sparkles size={18} className="shrink-0 text-[#B45309]" /> <span>Press “AI briefing” for a plain-language summary of what needs attention, in priority order.</span></div>
            )}
          </div>
        </Card>
      </div>

      <Card className="mb-5 scroll-mt-4" >
        <div id="siem-events" />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <SectionHeader title="Security events" subtitle="Detected automatically. Identities are masked." />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search events" aria-label="Search events" className="mx-5 mb-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs outline-none focus:border-[#047857] sm:mx-6 sm:mb-0 sm:w-56" />
        </div>
        <div className="flex flex-wrap gap-2 px-5 pb-3 sm:px-6">
          {GROUPS.map((g) => {
            const st = GROUP_STYLE[g];
            const GIcon = st.icon;
            const on = group === g;
            return (
              <button key={g} onClick={() => setGroup(g)} aria-pressed={on} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition hover:-translate-y-px ${on ? `${st.on} ring-transparent shadow-sm` : `${st.off} hover:shadow-sm`}`}>
                <GIcon size={13} />{g}{g !== 'All' && groupCounts[g] ? <span className={`ml-0.5 rounded-full px-1.5 text-[11px] ${on ? 'bg-white/25 text-white' : 'bg-white text-[#0F172A]'}`}>{groupCounts[g]}</span> : null}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-[#F1F5F9] px-5 pb-3 sm:px-6">
          <div className="flex rounded-xl bg-[#F1F5F9] p-0.5">
            {(['open', 'resolved', 'all'] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} className={`rounded-lg px-3 py-1 text-[12px] font-semibold capitalize transition ${view === v ? 'bg-white text-[#047857] shadow-sm' : 'text-[#5B6B82]'}`}>{v}</button>
            ))}
          </div>
          <span className="mx-1 h-4 w-px bg-[#E2E8F0]" />
          {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sv) => (
            <button key={sv} onClick={() => setSeverity(sv)} className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold capitalize transition ${severity === sv ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F8FAFC]'}`}>{sv !== 'all' && <span className={`h-2 w-2 rounded-full ${SEVERITY_STYLE[sv].dot}`} />}{sv}</button>
          ))}
        </div>
        {shown.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-12 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-[#10B981] to-[#047857] text-white shadow-[0_10px_30px_rgba(4,120,87,0.3)]"><ShieldCheck size={28} /></span>
            <p className="mt-4 font-display text-base font-bold">{view === 'open' ? 'All clear' : 'Nothing matches'}</p>
            <p className="mt-1 max-w-sm text-xs text-[#5B6B82]">{view === 'open' ? `No open ${group === 'All' ? '' : group.toLowerCase() + ' '}issues${severity !== 'all' ? ` at ${severity} severity` : ''}. Detectors keep watching in real time.` : 'Try another category, severity or search.'}</p>
            {(group !== 'All' || severity !== 'all' || search) && <button onClick={() => { setGroup('All'); setSeverity('all'); setSearch(''); }} className="mt-4 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Clear filters</button>}
          </div>
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {shown.slice(0, many).map((e) => {
              const m = meta(e.event_type);
              const Icon = m.icon;
              const open = e.status === 'logged' || e.status === 'investigating';
              return (
                <div key={e.id} className={`relative flex flex-col gap-3 py-4 pl-6 pr-5 transition hover:bg-[#F8FAFC] sm:flex-row sm:items-start sm:justify-between sm:pr-6 ${open ? '' : 'opacity-70'}`}>
                  <span className={`absolute inset-y-3 left-0 w-1 rounded-r-full ${SEVERITY_STYLE[e.severity].dot}`} aria-hidden="true" />
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${e.severity === 'critical' ? 'bg-[#FEF2F2] text-[#B91C1C]' : e.severity === 'high' ? 'bg-[#FFF7ED] text-[#C2410C]' : 'bg-[#F1F5F9] text-[#334155]'}`}><Icon size={18} /></span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold">{m.label}</p>
                        <SeverityChip severity={e.severity} />
                        {e.occurrences > 1 && <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">×{e.occurrences}</span>}
                        {e.status === 'investigating' && <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">Investigating</span>}
                      </div>
                      <p className="mt-1 text-xs text-[#334155]">{e.description}</p>
                      {e.recommended_action && open && <p className="mt-1 text-xs font-medium text-[#047857]">→ {e.recommended_action}</p>}
                      <p className="mt-1.5 text-[11px] text-[#5B6B82]">{formatRelative(e.last_seen_at)}{e.user_email ? ` · ${e.user_email}` : ''} · {e.source}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1.5 sm:justify-end">
                    <button onClick={() => openCase('event', e.id)} className="rounded-lg bg-[#0B1A15] px-2.5 py-1.5 text-[12px] font-semibold text-white">Open the file</button>
                    {open && e.status === 'logged' && <button onClick={() => setStatus(e.id, 'investigating')} className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-[12px] font-semibold hover:bg-[#F8FAFC]">Investigate</button>}
                    {open && <button onClick={() => setStatus(e.id, 'resolved')} className="rounded-lg bg-[#ECFDF5] px-2.5 py-1.5 text-[12px] font-semibold text-[#047857] hover:bg-[#D1FAE5]">Resolve</button>}
                    {!open && <button onClick={() => setStatus(e.id, 'logged')} className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-[12px] font-semibold text-[#5B6B82] hover:bg-[#F8FAFC]">Reopen</button>}
                  </div>
                </div>
              );
            })}
            {shown.length > many && <button onClick={() => setMany(many + 20)} className="min-h-[52px] w-full text-[13px] font-semibold text-[#047857]">{`Show more (${shown.length - many})`}</button>}
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-card">
          <div className="flex items-center gap-3 obs px-5 py-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15"><Users size={18} /></span>
            <div><p className="font-display text-base font-bold">Accounts to watch</p><p className="text-[12px] text-white/75">Highest risk from open events</p></div>
            <span className="ml-auto rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-bold">{report.riskiest_accounts.length}</span>
          </div>
          {report.riskiest_accounts.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-10 text-center"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={22} /></span><p className="mt-3 text-sm font-semibold">No risky accounts</p><p className="mt-1 text-xs text-[#5B6B82]">Open events are not tied to any account.</p></div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {report.riskiest_accounts.map((a) => (
                <div key={a.user_id} className="px-5 py-3 transition hover:bg-[#FEF2F2]/40">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0"><p className="truncate text-sm font-semibold">{a.account}</p><p className="text-[12px] capitalize text-[#5B6B82]">{a.role ?? 'user'} · {a.open_events} open</p></div>
                    {a.isolated ? <span className="rounded-lg bg-[#F1F5F9] px-2 py-1 text-[11px] font-semibold text-[#475569]">Isolated</span>
                      : <button onClick={() => openCase('person', a.user_id)} className="min-h-[40px] rounded-lg border border-[#E2E8F0] px-3 text-[12px] font-semibold">Open the file</button>}
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#F1F5F9]"><div className="h-full rounded-full" style={{ width: `${a.risk}%`, background: a.risk >= 40 ? '#DC2626' : a.risk >= 20 ? '#EA580C' : '#F59E0B' }} /></div>
                  <p className="mt-1 text-right text-[11px] font-semibold text-[#5B6B82]">risk {a.risk}/100</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-card">
          <div className="flex items-center gap-3 obs px-5 py-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15"><Scale size={18} /></span>
            <div><p className="font-display text-base font-bold">Personal data</p><p className="text-[12px] text-white/75">Law No. 2024/017 compliance</p></div>
          </div>
          <div className="grid grid-cols-2 gap-3 p-5">
            {[
              { label: 'Deletion requests', value: report.privacy.pending_deletions, sub: report.privacy.overdue_deletions ? `${report.privacy.overdue_deletions} overdue` : 'pending', warn: report.privacy.overdue_deletions > 0, icon: <UserX size={15} /> },
              { label: 'Data exports', value: report.privacy.exports_in_period, sub: 'in period', warn: false, icon: <FileText size={15} /> },
              { label: 'Incidents to report', value: report.privacy.open_incidents, sub: 'to the authority', warn: report.privacy.open_incidents > 0, icon: <ShieldAlert size={15} /> },
              { label: 'Marketing consents', value: report.privacy.marketing_consents, sub: 'opted in', warn: false, icon: <Eye size={15} /> },
            ].map((t) => (
              <div key={t.label} className={`rounded-2xl p-3 ring-1 ${t.warn ? 'bg-[#FEF2F2] ring-[#FECACA]' : 'bg-[#F5F3FF] ring-[#EDE9FE]'}`}>
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${t.warn ? 'bg-[#DC2626] text-white' : 'bg-white text-[#6D28D9]'}`}>{t.icon}</span>
                <p className="mt-2 font-display text-2xl font-bold">{t.value}</p>
                <p className="text-[12px] font-semibold text-[#334155]">{t.label}</p>
                <p className={`text-[11px] ${t.warn ? 'font-semibold text-[#B91C1C]' : 'text-[#5B6B82]'}`}>{t.sub}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-3xl border border-[#E2E8F0] bg-white shadow-card">
          <div className="flex items-center gap-3 obs px-5 py-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15"><KeyRound size={18} /></span>
            <div><p className="font-display text-base font-bold">Access & settings</p><p className="text-[12px] text-white/75">Who can do what</p></div>
          </div>
          <ul className="space-y-2 p-5">
            {[
              { label: 'Administrators', value: String(report.access.admins), icon: <UserCog size={15} />, tone: 'bg-[#ECFDF5] text-[#047857]', warn: report.access.admins > 3, hint: report.access.admins > 3 ? 'Keep admins to the minimum' : 'OK' },
              { label: 'Admin actions in period', value: String(report.access.admin_actions_in_period), icon: <Activity size={15} />, tone: 'bg-[#EFF6FF] text-[#1D4ED8]', warn: false, hint: 'All logged in the audit trail' },
              { label: 'Isolated accounts', value: String(report.access.isolated_accounts), icon: <Ban size={15} />, tone: 'bg-[#FFF7ED] text-[#C2410C]', warn: false, hint: 'Blocked from payments and trips' },
              { label: 'Demo wallet top-ups', value: report.access.demo_topups_on ? 'ON' : 'Off', icon: <Wallet size={15} />, tone: report.access.demo_topups_on ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]', warn: report.access.demo_topups_on, hint: report.access.demo_topups_on ? 'Turn off before going live' : 'Off, as in production' },
            ].map((r) => (
              <li key={r.label} className={`flex items-center gap-3 rounded-2xl p-3 ring-1 transition hover:shadow-sm ${r.warn ? 'bg-[#FEF2F2] ring-[#FECACA]' : 'bg-[#F8FAFC] ring-[#F1F5F9]'}`}>
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${r.tone}`}>{r.icon}</span>
                <span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-[#0F172A]">{r.label}</span><span className={`block text-[11px] ${r.warn ? 'font-semibold text-[#B91C1C]' : 'text-[#5B6B82]'}`}>{r.hint}</span></span>
                <span className={`font-display text-lg font-bold ${r.warn ? 'text-[#B91C1C]' : 'text-[#0F172A]'}`}>{r.value}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <DeviceMonitor />
    </>
  );
}

function Row({ label, value, warn, extra }: { label: string; value: number | string; warn?: boolean; extra?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-[#5B6B82]">{label}</dt>
      <dd className={`font-semibold ${warn ? 'text-[#B91C1C]' : 'text-[#0F172A]'}`}>{value}{extra && <span className="ml-1.5 font-normal text-[#B91C1C]">({extra})</span>}</dd>
    </div>
  );
}

// --- Scans and isolation ----------------------------------------------------

export function AiSecurityScanner() {
  const [scans, setScans] = useState<Scan[]>([]);
  const [isolated, setIsolated] = useState<Isolation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [s, i] = await Promise.all([
      supabase.from('security_scans').select('*').neq('scan_type', 'attack_test').order('started_at', { ascending: false }).limit(20),
      supabase.from('isolated_users').select('*').eq('status', 'isolated').order('isolated_at', { ascending: false }),
    ]);
    setScans((s.data as Scan[]) ?? []);
    setIsolated((i.data as Isolation[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const runScan = async () => {
    setBusy(true);
    await supabase.rpc('run_security_scan');
    setBusy(false);
    load();
  };

  const release = async (row: Isolation) => {
    if (!window.confirm(`Release ${row.user_name ?? row.user_email ?? 'this account'}? They will be able to book and pay again.`)) return;
    const { error } = await supabase.rpc('release_user', { p_isolation: row.id });
    if (error) window.alert('Could not release this account.');
    load();
  };

  const latest = scans.find((s) => s.scan_type === 'full_scan');

  return (
    <>
      <PageHeader title="Scans & isolation" subtitle="Automatic checks for fraud, payment problems, data-protection deadlines and risky settings." action={
        <button onClick={runScan} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} {busy ? 'Scanning…' : 'Run scan now'}</button>
      } />

      <AttackTest />

      <div className="mb-5 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Tile label="Security score" value={latest?.score != null ? `${latest.score}/100` : '–'} hint="from the last scan" icon={<Gauge size={16} />} tone={(latest?.score ?? 100) >= 90 ? 'green' : 'amber'} />
        <Tile label="Last scan findings" value={latest ? String(latest.anomalies_found) : '–'} hint={latest ? formatRelative(latest.started_at) : 'never'} icon={<Scan size={16} />} tone={latest?.anomalies_found ? 'amber' : 'green'} />
        <Tile label="Isolated accounts" value={String(isolated.length)} icon={<Ban size={16} />} tone={isolated.length ? 'red' : 'slate'} />
        <Tile label="Scans recorded" value={String(scans.length)} hint="latest 20" icon={<FileText size={16} />} />
      </div>

      <AppFaults />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionHeader title="Isolated accounts" subtitle="Cannot book, pay, top up or accept rides" />
          {loading ? <Spinner /> : isolated.length === 0 ? (
            <EmptyState icon={<ShieldCheck size={24} />} title="No isolated accounts" subtitle="Isolate from the Security Center when an event needs it." />
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {isolated.map((u) => (
                <div key={u.id} className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B91C1C]"><UserX size={18} /></span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{u.user_name ?? u.user_email}</p><SeverityChip severity={u.severity} /></div>
                      <p className="mt-0.5 text-xs text-[#475569]">{u.reason}</p>
                      <p className="mt-1 text-[11px] text-[#5B6B82]">{formatRelative(u.isolated_at)} · by {u.isolated_by === 'ai' ? 'automatic rule' : 'admin'}{u.user_email ? ` · ${u.user_email}` : ''}</p>
                    </div>
                  </div>
                  <button onClick={() => release(u)} className="shrink-0 rounded-lg bg-[#ECFDF5] px-3 py-1.5 text-[12px] font-semibold text-[#047857] hover:bg-[#D1FAE5]">Release</button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader title="Scan history" subtitle="Hourly when scheduling is enabled, or on demand" />
          {loading ? <Spinner /> : scans.length === 0 ? (
            <EmptyState icon={<Scan size={24} />} title="No scans yet" subtitle="Run a scan to see results here." />
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {scans.map((s) => (
                <div key={s.id} className="px-5 py-4 sm:px-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${s.scan_type === 'ai_analysis' ? 'bg-[#FEF9C3] text-[#854D0E]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{s.scan_type === 'ai_analysis' ? <Sparkles size={16} /> : <Scan size={16} />}</span>
                      <div>
                        <p className="text-sm font-semibold">{s.scan_type === 'ai_analysis' ? 'Analyst briefing' : 'Security scan'}</p>
                        <p className="text-[12px] text-[#5B6B82]">{formatRelative(s.started_at)}{s.score != null ? ` · score ${s.score}/100` : ''}</p>
                      </div>
                    </div>
                    <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">{s.anomalies_found} item(s)</span>
                  </div>
                  {s.ai_summary && <p className="mt-2 rounded-lg bg-[#F8FAFC] p-2.5 text-[12px] leading-relaxed text-[#475569]"><Sentences text={s.ai_summary} /></p>}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {latest?.findings && latest.findings.length > 0 && (
        <Card className="mt-5">
          <SectionHeader title="Latest scan findings" />
          <div className="divide-y divide-[#F1F5F9]">
            {latest.findings.map((f, i) => (
              <div key={i} className="flex items-start justify-between gap-3 px-5 py-3.5 sm:px-6">
                <div>
                  <p className="text-sm font-semibold">{f.title}</p>
                  <p className="mt-0.5 text-xs text-[#475569]">{f.description}</p>
                  {f.action && <p className="mt-1 text-[12px] font-semibold text-[#047857]">→ {f.action}</p>}
                </div>
                {f.severity && <SeverityChip severity={f.severity as Severity} />}
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Devices: which phones and computers use which accounts, roughly where.
// Coarse by design (platform, browser, ~10 km area, no IP); every viewing is
// logged. A device can be blocked on one account or on every account.
// ---------------------------------------------------------------------------
interface AdminDevice {
  id: string; user_id: string; user_name: string | null; user_email: string | null; label: string; platform: string; browser: string | null;
  form_factor: string; installed: boolean; app_version: string | null; approx_lat: number | null; approx_lng: number | null; country_code: string | null;
  first_seen: string; last_seen: string; seen_count: number; status: 'active' | 'signed_out' | 'blocked'; block_scope: 'account' | 'all_accounts' | null;
  blocked_reason: string | null; accounts_on_device: number; user_isolated: boolean;
}

function DeviceMonitor() {
  const [filter, setFilter] = useState<'recent' | 'new' | 'shared' | 'blocked'>('recent');
  const [search, setSearch] = useState('');
  const [list, setList] = useState<AdminDevice[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc('admin_devices', { p_filter: filter, p_search: search.trim() || null, p_user: null });
    setLoading(false);
    if (error) { setNotice('Could not load the devices.'); return; }
    setList((data as AdminDevice[]) ?? []);
  }, [filter, search]);
  useEffect(() => { const t = window.setTimeout(load, search ? 400 : 0); return () => window.clearTimeout(t); }, [load, search]);

  const block = async (d: AdminDevice, scope: 'account' | 'all_accounts') => {
    const who = scope === 'all_accounts' ? `on all ${d.accounts_on_device} accounts that used it` : `on ${d.user_name ?? 'this account'} only`;
    const reason = window.prompt(`Block "${d.label}" ${who}? It is signed out at once and cannot book, pay, top up or accept jobs.\n\nReason (kept in the audit log):`);
    if (!reason) return;
    const { data, error } = await supabase.rpc('admin_block_device', { p_device: d.id, p_scope: scope, p_reason: reason });
    if (error) { setNotice(error.message.replace(/^[A-Z_]+: ?/, '')); return; }
    const r = data as { blocked: number; sessions_revoked: number };
    setNotice(`Blocked on ${r.blocked} account${r.blocked > 1 ? 's' : ''}; ${r.sessions_revoked} session${r.sessions_revoked === 1 ? '' : 's'} signed out.`);
    load();
  };
  const unblock = async (d: AdminDevice) => {
    const reason = window.prompt(`Unblock "${d.label}"? Reason (kept in the audit log):`);
    if (!reason) return;
    const { error } = await supabase.rpc('admin_unblock_device', { p_device: d.id, p_reason: reason });
    if (error) { setNotice(error.message.replace(/^[A-Z_]+: ?/, '')); return; }
    setNotice('Device unblocked. The user can sign in again from it.'); load();
  };
  const isolateUser = async (d: AdminDevice) => { if (await isolate(d.user_id, d.user_name ?? 'this account')) { setNotice('Account isolated.'); load(); } };

  const counts = useMemo(() => ({
    phones: list.filter((d) => d.form_factor === 'phone').length,
    computers: list.filter((d) => d.form_factor === 'computer').length,
    shared: list.filter((d) => d.accounts_on_device >= 2).length,
    blocked: list.filter((d) => d.status === 'blocked').length,
  }), [list]);

  return (
    <Card className="mt-6">
      <SectionHeader title="Devices" subtitle="Device type and approximate area (about 10 km) per account. No exact position, no IP address. Each viewing is logged."
        action={<button onClick={load} className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh</button>} />
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
            {([['recent', 'Last 30 days'], ['new', 'New (24 h)'], ['shared', 'Shared by accounts'], ['blocked', 'Blocked']] as [typeof filter, string][]).map(([k, l]) => (
              <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`rounded-lg px-3 py-1.5 ${filter === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>
            ))}
          </span>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email or phone" aria-label="Search devices" className="ml-auto w-56 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs" />
        </div>
        <p className="text-xs text-[#5B6B82]">{list.length} devices shown · {counts.phones} phones · {counts.computers} computers · {counts.shared} used by several accounts · {counts.blocked} blocked</p>
        {notice && <p role="status" className="rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#0F172A]">{notice}</p>}
        {list.length === 0 ? <EmptyState icon={<Shield size={22} />} title="No devices here" subtitle="Devices appear when people sign in with the current app version." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[#5B6B82]"><tr><th className="py-2 pr-3">Account</th><th className="pr-3">Device</th><th className="pr-3">Approximate area</th><th className="pr-3">Last used</th><th className="pr-3">Accounts on it</th><th className="text-right">Action</th></tr></thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {list.map((d) => (
                  <tr key={d.id} className={d.status === 'blocked' ? 'bg-[#FEF2F2]/60' : ''}>
                    <td className="py-2.5 pr-3"><span className="font-semibold">{d.user_name ?? 'Unknown'}</span>{d.user_isolated && <span className="ml-1 rounded-full bg-[#FEE2E2] px-1.5 text-[11px] font-semibold text-[#B91C1C]">isolated</span>}<span className="block text-[#5B6B82]">{d.user_email}</span></td>
                    <td className="pr-3">{d.label}<span className="block text-[#5B6B82]">{d.app_version ?? ''} · first seen {new Date(d.first_seen).toLocaleDateString()}</span></td>
                    <td className="pr-3">{approxArea(d.approx_lat, d.approx_lng) ?? <span className="text-[#5B6B82]">not shared</span>}{d.country_code ? <span className="block text-[#5B6B82]">account country {d.country_code}</span> : null}</td>
                    <td className="pr-3">{formatRelative(d.last_seen)}<span className="block text-[#5B6B82]">{d.seen_count} visits</span></td>
                    <td className={`pr-3 font-semibold ${d.accounts_on_device >= 3 ? 'text-[#B91C1C]' : d.accounts_on_device === 2 ? 'text-[#B45309]' : ''}`}>{d.accounts_on_device}</td>
                    <td className="text-right">
                      {d.status === 'blocked' ? (
                        <div className="flex flex-col items-end gap-1"><span className="text-[12px] font-semibold text-[#B91C1C]">Blocked{d.block_scope === 'all_accounts' ? ' (all accounts)' : ''}: {d.blocked_reason}</span>
                          <button onClick={() => unblock(d)} className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[12px] font-semibold">Unblock</button></div>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-1">
                          <button onClick={() => block(d, 'account')} className="flex items-center gap-1 rounded-lg bg-[#B91C1C] px-2.5 py-1 text-[12px] font-semibold text-white"><Ban size={11} /> Block device</button>
                          {d.accounts_on_device >= 2 && <button onClick={() => block(d, 'all_accounts')} className="rounded-lg border border-[#FECACA] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#B91C1C]">On all {d.accounts_on_device} accounts</button>}
                          {!d.user_isolated && <button onClick={() => isolateUser(d)} className="flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[12px] font-semibold"><UserX size={11} /> Isolate account</button>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[12px] text-[#5B6B82]">Blocking a device signs it out and refuses its actions, without touching the account's other devices. Isolating an account stops it on every device. The device ID is a random number made by the app, stored only as a hash: someone who resets the app gets a new one, so use isolation for repeat cases.</p>
      </div>
    </Card>
  );
}
