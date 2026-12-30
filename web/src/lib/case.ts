// The case file of an incident: one tape of facts, read around the exact moment. No drawing and no server here.
export type Kind = 'event' | 'sos' | 'complaint' | 'driver' | 'person';
export interface Step { at: string; k: string; a: string | null; b: string | null; v: number | null; hot: boolean }
export interface Device { id: string; label: string; form: string; platform: string; version: string | null; first: string; last: string; visits: number; status: string; reason: string | null; accounts: number; lat: number | null; lng: number | null; doubt: number; why: string[] }
export interface Who { id?: string; name: string; role: string; phone: string | null; plate: string | null; since?: string; trips?: number; rating?: number | null; isolated?: boolean; isolation?: string | null }
export interface CaseData {
  kind: Kind; id: string; ref: string; at: string; from: string; to: string; type: string; severity: 'low' | 'medium' | 'high' | 'critical'; status: string; text: string | null; title?: string; advice?: string | null; times?: number; last?: string;
  alike?: number; alike_people?: number; safe_at?: string | null; taken_at?: string | null; taken_by?: string | null; closed_at?: string | null; lat?: number | null; lng?: number | null; texts?: number; texts_failed?: number; reply?: string | null; sent_at?: string;
  decision?: string | null; stats?: Record<string, number>; days?: [string, number, number][]; complaints?: number; sos?: number; alarms?: number; who: Who | null; other: Who | null;
  ride: { id: string; from: string; to: string; service: string | null; status: string; fare: number; started: string | null; ended: string | null } | null; trail: Step[]; devices: Device[];
}
export interface Group extends Step { n: number; until: string }

/** The same fact several times in a row is one line with a count: ten sign-ins do not hide a payment. */
export function gather(trail: Step[], minutes = 30): Group[] {
  const out: Group[] = [];
  for (const s of trail) {
    const p = out[out.length - 1];
    if (p && p.k === s.k && p.a === s.a && p.b === s.b && p.v === s.v && new Date(s.at).getTime() - new Date(p.until).getTime() <= minutes * 60_000) { p.n += 1; p.until = s.at; p.hot = p.hot || s.hot; }
    else out.push({ ...s, n: 1, until: s.at });
  }
  return out;
}
/** 95 → "1 h 35". */
export function lasting(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`;
  const d = Math.round(m / 1440); return `${d} days`;
}
export const between = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60_000;
/** Where a fact stands from the moment: "−12 min", "+3 min". */
export function offset(at: string, zero: string): string {
  const m = between(zero, at);
  return Math.abs(m) < 0.5 ? '0' : `${m < 0 ? '−' : '+'}${lasting(Math.abs(m))}`;
}
/** Place on the tape, 0 to 1. The middle is the moment; minutes near it get as much room as days far from it. */
export function place(at: string, zero: string, from: string, to: string): number {
  const m = between(zero, at), side = m < 0 ? Math.max(1, -between(zero, from)) : Math.max(1, between(zero, to));
  const x = Math.min(1, Math.log1p(Math.abs(m)) / Math.log1p(side));
  return m < 0 ? 0.5 - x / 2 : 0.5 + x / 2;
}

const NET: Record<string, string> = { mtn: 'MTN MoMo', orange: 'Orange Money' };
const ALARMS: Record<string, string> = { fraud_scam: 'Fraud or scam', payment_anomaly: 'Payment anomaly', wallet_anomaly: 'Wallet anomaly', ai_anomaly: 'AI anomaly', account_takeover_risk: 'Account takeover risk', suspicious_activity: 'Suspicious activity', failed_login: 'Failed sign-in', brute_force: 'Brute force', privilege_escalation: 'Privilege escalation', pii_exposure: 'Personal data exposure', data_breach_attempt: 'Data breach attempt', policy_violation: 'Data protection rule', sql_injection: 'SQL injection probe', xss_attempt: 'Script injection probe', rate_limit_hit: 'Rate limit', blocked_request: 'Blocked request', config_risk: 'Risky setting', sos: 'SOS alert', complaint: 'Complaint', driver: 'Driver to watch', person: 'Account' };
export const nameOf = (type: string) => ALARMS[type] ?? type.replace(/_/g, ' ');
export type Tone = 'trip' | 'money' | 'device' | 'alarm' | 'team';
/** One fact in plain words: [what, detail]. */
export function tell(s: Step, money: (n: number) => string, t: (s: string) => string = (x) => x): { what: string; more: string; tone: Tone } {
  const way = s.a && s.b ? `${s.a} → ${s.b}` : s.a ?? '', v = Number(s.v ?? 0);
  const T: Record<string, [string, string, Tone]> = {
    ride_asked: ['Trip asked', s.v ? `${way} · ${money(v)}` : way, 'trip'], ride_offered: ['Trip offered', way, 'trip'], ride_accepted: ['Trip accepted', way, 'trip'], driver_there: ['Driver at the pickup', way, 'trip'], ride_started: ['Trip started', way, 'trip'],
    ride_done: ['Trip finished', s.v ? `${s.a ?? ''} · ${money(v)}` : way, 'trip'], ride_cancelled: ['Trip cancelled', s.b ? s.b.replace(/_/g, ' ') : '', 'trip'], ended_early: ['Trip ended before the destination', (s.a ?? '').replace(/_/g, ' '), 'alarm'],
    sos: ['SOS pressed', '', 'alarm'], sos_safe: ['“I am safe” pressed', '', 'trip'], sos_taken: ['Alert taken by the team', s.a ?? '', 'team'], sos_text: ['Text sent to a relative', s.a ?? '', 'team'], sos_text_failed: ['Text to a relative not sent', s.a ?? '', 'alarm'], sos_closed: ['Alert closed', s.a ?? '', 'team'],
    device_new: ['New device on the account', v > 1 ? `${s.a} · ${v} accounts on it` : s.a ?? '', 'device'], signed_in: ['Signed in', s.a ?? '', 'device'], device_blocked: ['Device isolated', [s.a, s.b].filter(Boolean).join(' · '), 'team'], account_isolated: ['Account isolated', s.a ?? '', 'team'], account_released: ['Account released', '', 'team'],
    money_in: ['Money in', `${money(v)} · ${t(s.a ?? '')}`, 'money'], money_out: ['Money out', `${money(v)} · ${t(s.a ?? '')}`, 'money'], pay_done: ['Payment done', `${money(v)} · ${NET[s.a ?? ''] ?? s.a ?? ''}`, 'money'], pay_waits: ['Payment waiting', `${money(v)} · ${NET[s.a ?? ''] ?? s.a ?? ''}`, 'money'], pay_failed: ['Payment failed', [money(v), NET[s.a ?? ''] ?? s.a, s.b && t(s.b)].filter(Boolean).join(' · '), 'alarm'],
    alarm: [nameOf(s.a ?? ''), v > 1 ? `${v} times` : '', 'alarm'], team_action: ['Action of the team', s.a ?? '', 'team'], complained: ['Complaint sent', s.a ?? '', 'alarm'], complaint_routed: ['Complaint handed over', s.a ?? '', 'team'], complaint_solved: ['Complaint answered', s.a ?? '', 'team'],
    drop_given_back: ['Trip given back by the driver', s.a ?? '', 'alarm'], drop_cancelled_before: ['Cancelled by the passenger on the way', '', 'trip'], drop_cancelled_at_pickup: ['Cancelled by the passenger at the pickup', '', 'trip'], drop_no_show: ['The passenger did not come', '', 'trip'], drop_ended_early: ['Ended before the destination', '', 'alarm'], drop_seen: ['Seen at the destination after the cancellation', '', 'alarm'],
    rated: ['Rating received', `${v} / 5`, v <= 2 ? 'alarm' : 'trip'],
  };
  const [what, more, tone] = T[s.k] ?? [s.k.replace(/_/g, ' '), way, 'trip'];
  return { what, more, tone: s.hot && tone !== 'team' ? 'alarm' : tone };
}
export const WHY: Record<string, string> = { named: 'Named by the alarm', fresh: 'First seen just before', shared: 'Used by several accounts', far: 'Far from the usual device', last_in: 'Last to sign in before the moment' };
/** The device to look at first, when one stands out. */
export const suspect = (d: Device[]): Device | null => { const [a, b] = d.filter((x) => x.status !== 'blocked'); return a && a.doubt >= 35 && (!b || a.doubt - b.doubt >= 5 || a.doubt >= 60) ? a : null; };

/** The story in a few sentences, only from what is written in the file. */
export function story(c: CaseData): string[] {
  const out: string[] = [], who = c.who?.name ?? 'Someone';
  const before = c.trail.filter((s) => s.hot && between(s.at, c.at) > 0.5 && between(s.at, c.at) < 24 * 60 && s.k !== 'device_new');
  if (c.kind === 'sos') {
    out.push(`${who} asked for help.`);
    out.push(c.ride ? `It was during a trip from ${c.ride.from} to ${c.ride.to}.` : 'No trip was in progress.');
    if (c.texts || c.texts_failed) out.push(c.texts ? `Relatives told by text: ${c.texts}.` : 'No text could be sent to the relatives.');
    if (c.safe_at) out.push(`“I am safe” was pressed after ${lasting(between(c.at, c.safe_at))}.`);
    out.push(c.taken_at ? `The team took the alert after ${lasting(between(c.at, c.taken_at))}.` : 'Nobody in the team has taken the alert yet.');
    if (c.closed_at) out.push(`It was closed after ${lasting(between(c.at, c.closed_at))}.`);
    if (c.alike) out.push(`This person has pressed SOS before: ${c.alike} ${c.alike === 1 ? 'time' : 'times'}.`);
  } else if (c.kind === 'event') {
    out.push(`The app raised the alarm by itself: ${nameOf(c.type)}.`);
    if ((c.times ?? 1) > 1 && c.last) out.push(`It happened ${c.times} times over ${lasting(between(c.at, c.last))}.`);
    if (before.length) out.push(`In the 24 hours before, ${before.length} other ${before.length === 1 ? 'sign' : 'signs'} on this account.`);
    if ((c.alike ?? 0) > 2) out.push(`Same alarm ${c.alike} other times in 30 days, on ${c.alike_people} accounts.`);
  } else if (c.kind === 'complaint') {
    out.push(c.ride ? `The complaint is about a trip from ${c.ride.from} to ${c.ride.to}.` : 'The complaint is not tied to a trip.');
    if (c.alike) out.push(`This person has already sent ${c.alike} other ${c.alike === 1 ? 'complaint' : 'complaints'}.`);
    out.push(c.closed_at ? 'It has been answered.' : 'It is waiting for an answer.');
  } else if (c.kind === 'person') {
    const done = (c.days ?? []).reduce((n, d) => n + d[1], 0), lost = (c.days ?? []).reduce((n, d) => n + d[2], 0);
    out.push(done ? `${done} trips finished in 30 days, ${lost} cancelled.` : 'No trip finished in 30 days.');
    out.push(c.alarms ? `Security alarms in 30 days: ${c.alarms}.` : 'No security alarm in 30 days.');
    if (c.complaints) out.push(`Complaints sent since the start: ${c.complaints}.`);
    if (c.sos) out.push(`SOS pressed since the start: ${c.sos}.`);
  } else {
    const s = c.stats ?? {};
    out.push(`${s.pct ?? 0}% of ${s.total ?? 0} trips were not done.`);
    if (s.seen) out.push(`Seen at the destination after a cancellation: ${s.seen}.`);
    if (s.asked) out.push(`Passengers say the driver asked them to cancel: ${s.asked}.`);
    out.push(!s.seen && !s.asked ? 'Nothing shows a trip done outside the app.' : 'These are signs, not proof: call the driver first.');
  }
  const d = c.kind === 'event' ? suspect(c.devices) : null;
  if (d) out.push(`The device to look at first: ${d.label}.`);
  return out;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
/** The report, ready to print or to save as PDF. `t` translates, `when` writes a date. */
export function report(c: CaseData, o: { t: (s: string) => string; when: (d: string) => string; money: (n: number) => string; author: string; now: string }): string {
  const { t, when, money } = o, line = (a: string, b: unknown) => (b === null || b === undefined || b === '' ? '' : `<tr><th>${esc(t(a))}</th><td>${esc(b)}</td></tr>`);
  const sev = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' }[c.severity];
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(c.ref)} – MboaExpress</title><style>body{font:13px/1.5 system-ui,sans-serif;color:#0f172a;max-width:820px;margin:28px auto;padding:0 18px}header{border-bottom:3px solid #047857;padding-bottom:12px}h1{font-size:21px;margin:4px 0}h2{font-size:14px;margin:24px 0 6px;color:#065f46}small,.m{color:#5b6b82}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ece8dd;padding:6px 8px 6px 0;text-align:left;vertical-align:top}th{font-weight:600;width:190px}.k{white-space:nowrap;width:150px}.hot{color:#b91c1c;font-weight:600}.zero td{background:#ecfdf5;font-weight:700}tr{break-inside:avoid}.c{border:1px solid #e9ddb4;background:#fdfbf4;padding:10px 12px;border-radius:8px;margin-top:22px}</style></head><body>
<header><small>MboaExpress · ${esc(t('Incident report'))}</small><h1>${esc(c.ref)} · ${esc(c.title ?? t(nameOf(c.type)))}</h1><span class="m">${esc(t('The moment'))}: <b>${esc(when(c.at))}</b> · ${esc(t(sev))}</span></header>
<h2>${esc(t('In short'))}</h2><p>${story(c).map((s) => esc(t(s))).join(' ')}</p>${c.text ? `<p>« ${esc(t(c.text))} »</p>` : ''}
<h2>${esc(t('People'))}</h2><table>${line(c.who?.role === 'driver' ? 'Driver' : 'Passenger', c.who && [c.who.name, c.who.phone, c.who.plate].filter(Boolean).join(' · '))}${line(c.other?.role === 'driver' ? 'Driver' : 'Passenger', c.other && [c.other.name, c.other.phone, c.other.plate].filter(Boolean).join(' · '))}${line('Trip', c.ride && `${c.ride.from} → ${c.ride.to} · ${money(c.ride.fare)}`)}${line('Taken by', c.taken_by)}${line('Closed on', c.closed_at && when(c.closed_at))}${line('Reply sent', c.reply)}</table>
<h2>${esc(t('What happened, minute by minute'))}</h2><table>${(() => { let zero = false; return gather(c.trail).map((s) => { const x = tell(s, money, t), z = !zero && new Date(s.at) >= new Date(c.at); if (z) zero = true; return `${z ? `<tr class="zero"><td class="k">${esc(when(c.at))}</td><td>${esc(t('The moment'))}</td></tr>` : ''}<tr><td class="k">${esc(when(s.at))}</td><td class="${x.tone === 'alarm' ? 'hot' : ''}">${esc(t(x.what))}${s.n > 1 ? ` ×${s.n}` : ''}${x.more ? ` <span class="m">${esc(t(x.more))}</span>` : ''}</td></tr>`; }).join(''); })() || `<tr><td>${esc(t('Nothing else is written for this moment.'))}</td></tr>`}</table>
${c.devices.length ? `<h2>${esc(t('Devices of the account'))}</h2><table>${c.devices.map((d) => `<tr><th>${esc(d.label)}</th><td>${esc(t('Suspicion'))} ${d.doubt}/100 · ${d.status === 'blocked' ? `<b>${esc(t('Isolated'))}</b>` : esc(t('Active'))}${d.why.length ? ` · ${d.why.map((w) => esc(t(WHY[w] ?? w))).join(', ')}` : ''}</td></tr>`).join('')}</table>` : ''}
<p class="c">${esc(t('Confidential. For the team in charge only: this report names people. The suspicion score is a help, not a proof; a person decides.'))}<br><span class="m">${esc(when(o.now))} · ${esc(o.author)}</span></p></body></html>`;
}
