// Backup email of a trip or errand summary (French or English), built from
// public_summary-shaped data. Pure functions: tested in tests/server.

import { moneyText } from '../money.ts';
import type { Env, FetchLike } from '../payments/types.ts';

export interface SummaryItem { name: string; substitution?: string | null; qty: number; unit?: string | null; status: string; estimate?: number | null; price?: number | null }
export interface Summary {
  kind: 'trip' | 'errand'; ref: string; status: string;
  // trips
  service?: string | null; vehicle_type?: string | null; pickup?: string; destination?: string; fare?: number;
  started_at?: string | null; completed_at?: string | null; plate?: string | null;
  receipt?: { receipt_no: string; distance_km?: number | null; duration_min?: number | null; base_fare: number; distance_amount: number; time_amount: number; minimum_topup: number; discount?: number; adjustment: number; fare: number; estimated?: boolean } | null;
  // errands
  errand_kind?: string; shop?: string | null; market?: string | null; address?: string; recipient?: string | null; items?: SummaryItem[];
  estimate?: number; goods_total?: number | null; delivery_fee?: number; service_fee?: number; charged?: number | null; delivered_at?: string | null;
  // both
  created_at: string; driver?: string | null; vehicle?: string | null; payment_method?: string | null; payment_status?: string | null;
  tip?: { amount: number; method: string; status: string } | null; cancel_reason?: string | null;
}
export interface OutboxRow { id: number; to: string; name: string | null; lang: 'fr' | 'en'; token: string; app_url: string | null; summary: Summary }
export interface Mail { subject: string; text: string; html: string }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const money = (n: number | null | undefined, lang: 'fr' | 'en') =>
  moneyText(n, lang === 'fr' ? 'fr-FR' : 'en-GB');
const day = (iso: string | null | undefined, lang: 'fr' | 'en', time = true) => (iso
  ? new Date(iso).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Africa/Douala', day: 'numeric', month: 'short', year: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) })
  : '');

export function summaryUrl(base: string, token: string) {
  return `${base.replace(/\/$/, '')}/?summary=${encodeURIComponent(token)}`;
}

/** What the customer paid in total (tip excluded). */
export function summaryTotal(s: Summary): number {
  if (s.kind === 'trip') return s.receipt?.fare ?? s.fare ?? 0;
  if (s.charged != null) return s.charged;
  return (s.goods_total ?? s.estimate ?? 0) + (s.delivery_fee ?? 0) + (s.service_fee ?? 0);
}

const T = {
  fr: {
    trip: 'course', errand: 'commande', hello: (n: string) => (n ? `Bonjour ${n},` : 'Bonjour,'),
    tripIntro: 'voici le récapitulatif de votre course, à garder comme reçu.', errandIntro: 'voici le récapitulatif de votre commande, à garder comme reçu.',
    subjectTrip: (d: string, t: string, r: string) => `Votre course MboaExpress du ${d} · ${t} (${r})`,
    subjectErrand: (r: string, st: string, t: string) => `Votre commande MboaExpress ${r} · ${st} · ${t}`,
    from: 'Départ', to: 'Arrivée', date: 'Date', driver: 'Chauffeur', courier: 'Livreur', vehicle: 'Véhicule', distance: 'Distance', duration: 'Durée',
    base: 'Prise en charge', perKm: 'Distance', perMin: 'Temps', minimum: 'Complément minimum', round: 'Arrondi aux 50 FCFA supérieurs', adjust: 'Ajustements (promotions, arrondi…)',
    total: 'Total payé', payment: 'Paiement', tip: 'Pourboire', shop: 'Boutique', market: 'Marché', deliveredTo: 'Livré à', forWho: 'Pour',
    goods: 'Articles', delivery: 'Livraison', service: 'Service', items: 'Articles', unavailable: 'indisponible', replacedBy: 'remplacé par',
    status: { completed: 'terminée', delivered: 'livrée', cancelled: 'annulée' } as Record<string, string>,
    kinds: { market: 'Courses au marché', essentials: 'Gaz et eau', moving: 'Déménagement', vendor: 'Commande en boutique' } as Record<string, string>,
    view: 'Voir le récapitulatif en ligne', estimated: 'distance calculée sur la carte',
    footer: 'Vous recevez cet e-mail en sauvegarde de vos courses et commandes MboaExpress. Pour ne plus les recevoir : Profil › E-mails récapitulatifs. Vos données sont traitées selon la loi n° 2024/017 relative à la protection des données personnelles.',
  },
  en: {
    trip: 'trip', errand: 'order', hello: (n: string) => (n ? `Hello ${n},` : 'Hello,'),
    tripIntro: 'here is the summary of your trip, to keep as a receipt.', errandIntro: 'here is the summary of your order, to keep as a receipt.',
    subjectTrip: (d: string, t: string, r: string) => `Your MboaExpress trip on ${d} · ${t} (${r})`,
    subjectErrand: (r: string, st: string, t: string) => `Your MboaExpress order ${r} · ${st} · ${t}`,
    from: 'From', to: 'To', date: 'Date', driver: 'Driver', courier: 'Courier', vehicle: 'Vehicle', distance: 'Distance', duration: 'Duration',
    base: 'Base fare', perKm: 'Distance', perMin: 'Time', minimum: 'Minimum fare top-up', round: 'Rounded up to the next 50 FCFA', adjust: 'Adjustments (promotions, rounding…)',
    total: 'Total paid', payment: 'Payment', tip: 'Tip', shop: 'Shop', market: 'Market', deliveredTo: 'Delivered to', forWho: 'For',
    goods: 'Goods', delivery: 'Delivery', service: 'Service', items: 'Items', unavailable: 'unavailable', replacedBy: 'replaced by',
    status: { completed: 'completed', delivered: 'delivered', cancelled: 'cancelled' } as Record<string, string>,
    kinds: { market: 'Market basket', essentials: 'Gas & water', moving: 'Moving', vendor: 'Shop order' } as Record<string, string>,
    view: 'View the summary online', estimated: 'distance worked out from the map',
    footer: 'You receive this email as a backup of your MboaExpress trips and orders. To stop them: Profile › Summary emails. Your data is handled under Law No. 2024/017 on personal data protection.',
  },
};

export function summaryEmail(row: OutboxRow, base: string): Mail {
  const lang = row.lang === 'en' ? 'en' : 'fr';
  const t = T[lang];
  const s = row.summary;
  const link = summaryUrl(base, row.token);
  const total = summaryTotal(s);
  const lines: [string, string][] = [];
  const items: string[] = [];
  let subject: string;
  let intro: string;

  if (s.kind === 'trip') {
    intro = t.tripIntro;
    subject = t.subjectTrip(day(s.completed_at ?? s.created_at, lang, false), money(total, lang), s.ref);
    lines.push([t.date, day(s.started_at ?? s.created_at, lang)], [t.from, s.pickup ?? ''], [t.to, s.destination ?? '']);
    if (s.driver) lines.push([t.driver, s.driver]);
    if (s.vehicle || s.plate) lines.push([t.vehicle, [s.vehicle, s.plate].filter(Boolean).join(' · ')]);
    const r = s.receipt;
    if (r) {
      if (r.distance_km != null) lines.push([t.distance, `${r.distance_km} km${r.estimated ? ` (${t.estimated})` : ''}`]);
      if (r.duration_min != null) lines.push([t.duration, `${Math.round(Number(r.duration_min))} min`]);
      lines.push([t.base, money(r.base_fare, lang)]);
      if (r.distance_amount) lines.push([t.perKm, money(r.distance_amount, lang)]);
      if (r.time_amount) lines.push([t.perMin, money(r.time_amount, lang)]);
      if (r.minimum_topup) lines.push([t.minimum, money(r.minimum_topup, lang)]);
      if (r.discount) lines.push([lang === 'fr' ? 'Code de réduction' : 'Discount code', `−${money(r.discount, lang)}`]);
      if (r.adjustment) lines.push([r.adjustment > 0 && r.adjustment < 50 ? t.round : t.adjust, money(r.adjustment, lang)]);
    }
  } else {
    intro = t.errandIntro;
    subject = t.subjectErrand(s.ref, t.status[s.status] ?? s.status, money(total, lang));
    lines.push([t.date, day(s.delivered_at ?? s.created_at, lang)]);
    if (s.errand_kind) lines.push(['Type', t.kinds[s.errand_kind] ?? s.errand_kind]);
    if (s.shop) lines.push([t.shop, s.shop]); else if (s.market) lines.push([t.market, s.market]);
    if (s.recipient) lines.push([t.forWho, s.recipient]);
    if (s.address) lines.push([t.deliveredTo, s.address]);
    if (s.driver) lines.push([t.courier, s.driver]);
    for (const i of s.items ?? []) {
      if (i.status === 'declined') continue;
      const label = `${i.qty}${i.unit ? ` ${i.unit}` : ''} × ${i.name}${i.substitution ? ` (${t.replacedBy} ${i.substitution})` : ''}`;
      const price = i.status === 'unavailable' ? t.unavailable : money(i.price ?? i.estimate ?? 0, lang);
      items.push(`${label}: ${price}`);
    }
    lines.push([t.goods, money(s.goods_total ?? s.estimate ?? 0, lang)]);
    if (s.delivery_fee) lines.push([t.delivery, money(s.delivery_fee, lang)]);
    if (s.service_fee) lines.push([t.service, money(s.service_fee, lang)]);
  }
  lines.push([t.total, money(total, lang)]);
  if (s.payment_method) lines.push([t.payment, s.payment_method]);
  if (s.tip?.amount) lines.push([t.tip, money(s.tip.amount, lang)]);

  const hello = t.hello(row.name ?? '');
  const text = [
    hello, intro, '', `${s.kind === 'trip' ? t.trip : t.errand} ${s.ref}`.toUpperCase(),
    ...lines.map(([k, v]) => `${k}: ${v}`),
    ...(items.length ? ['', `${t.items}:`, ...items.map((x) => `- ${x}`)] : []),
    '', `${t.view}: ${link}`, '', t.footer,
  ].join('\n');

  const row2 = ([k, v]: [string, string], strong = false) =>
    `<tr><td style="padding:6px 0;color:#64748B;font-size:13px">${esc(k)}</td><td style="padding:6px 0;text-align:right;font-size:13px;${strong ? 'font-weight:700;color:#0F172A' : 'color:#0F172A'}">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0">
<tr><td style="background:#0F172A;padding:20px 24px;color:#ffffff"><div style="font-size:18px;font-weight:700">MboaExpress</div><div style="font-size:12px;color:#94A3B8;margin-top:4px">${esc(`${s.kind === 'trip' ? t.trip : t.errand} ${s.ref}`)}</div>
<div style="font-size:28px;font-weight:700;margin-top:12px">${esc(money(total, lang))}</div></td></tr>
<tr><td style="padding:20px 24px;color:#334155;font-size:14px"><p style="margin:0 0 4px">${esc(hello)}</p><p style="margin:0 0 16px">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${lines.map((l) => row2(l, l[0] === t.total)).join('')}</table>
${items.length ? `<p style="margin:16px 0 6px;font-size:12px;font-weight:700;color:#64748B;text-transform:uppercase">${esc(t.items)}</p><ul style="margin:0;padding-left:18px;font-size:13px;color:#334155">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<p style="margin:24px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 18px;border-radius:12px">${esc(t.view)}</a></p>
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #F1F5F9;color:#94A3B8;font-size:11px;line-height:1.5">${esc(t.footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

/** Sends one email with Resend (MAIL_PROVIDER=log prints it instead, for local development). */
export async function sendMail(env: Env, to: string, mail: Mail, doFetch: FetchLike = fetch): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (env('MAIL_PROVIDER') === 'log') {
    console.log(`[summary:email:log] to ${to}\nSubject: ${mail.subject}\n${mail.text}`);
    return { ok: true, id: 'log' };
  }
  const key = env('RESEND_API_KEY'), from = env('MAIL_FROM');
  if (!key || !from) return { ok: false, error: 'RESEND_API_KEY and MAIL_FROM are not set' };
  const res = await doFetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject: mail.subject, text: mail.text, html: mail.html, reply_to: env('MAIL_REPLY_TO') || undefined }),
  });
  const body = await res.json().catch(() => null) as { id?: string; message?: string } | null;
  return res.ok ? { ok: true, id: body?.id } : { ok: false, error: `HTTP ${res.status}${body?.message ? `: ${body.message}` : ''}` };
}

export const mailConfigured = (env: Env) => env('MAIL_PROVIDER') === 'log' || Boolean(env('RESEND_API_KEY') && env('MAIL_FROM'));

// ---------------------------------------------------------------------------
// Order confirmation (sent when the order is placed)
// ---------------------------------------------------------------------------
export interface Confirmation {
  ref: string; errand_kind: string; shop?: string | null; slot_from?: string | null; slot_to?: string | null; address?: string | null;
  recipient?: string | null; total: number; cash: boolean; track: string; items?: { name: string; qty: number; unit?: string | null }[] | null;
}
export interface ConfirmationRow { id: number; type: 'confirmation'; to: string; name: string | null; lang: 'fr' | 'en'; token: string; app_url: string | null; summary: Confirmation }

const C = {
  fr: {
    subject: (r: string) => `Commande ${r} enregistrée`, intro: 'votre commande est bien enregistrée.', date: 'Date prévue', slot: 'Créneau',
    total: 'Total estimé', cash: 'à payer en espèces à la livraison', next: 'Nous vous prévenons dès que le livreur se met en route. Votre code de livraison à 4 chiffres apparaît dans l’application quand un livreur accepte : donnez-le seulement en recevant vos articles.',
    follow: 'Suivre ma commande', footer: 'Vous recevez cet e-mail parce que vous avez passé une commande sur MboaExpress. Pour recevoir un SMS à la place : Profil › E-mails récapitulatifs. Vos données sont traitées selon la loi n° 2024/017.',
  },
  en: {
    subject: (r: string) => `Order ${r} received`, intro: 'your order has been received.', date: 'Expected date', slot: 'Time slot',
    total: 'Estimated total', cash: 'to pay in cash on delivery', next: 'We will tell you as soon as the courier sets off. Your 4-digit delivery code appears in the app once a courier accepts: give it only when you receive your items.',
    follow: 'Follow my order', footer: 'You receive this email because you placed an order on MboaExpress. To get an SMS instead: Profile › Summary emails. Your data is handled under Law No. 2024/017.',
  },
};

export function confirmationEmail(row: ConfirmationRow, base: string): Mail {
  const lang = row.lang === 'en' ? 'en' : 'fr';
  const t = T[lang], c = C[lang], o = row.summary;
  const link = `${base.replace(/\/$/, '')}/?o=${encodeURIComponent(o.track)}`;
  const at = (iso: string, opt: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Africa/Douala', ...opt });
  const lines: [string, string][] = [];
  if (o.slot_from && o.slot_to) {
    const h: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
    lines.push([c.date, at(o.slot_from, { weekday: 'long', day: 'numeric', month: 'long' })], [c.slot, `${at(o.slot_from, h)} – ${at(o.slot_to, h)}`]);
  }
  lines.push(['Type', t.kinds[o.errand_kind] ?? o.errand_kind]);
  if (o.shop) lines.push([t.shop, o.shop]);
  if (o.recipient) lines.push([t.forWho, o.recipient]);
  if (o.address) lines.push([lang === 'fr' ? 'Livraison à' : 'Deliver to', o.address]);
  lines.push([c.total, `${money(o.total, lang)}${o.cash ? ` (${c.cash})` : ''}`]);
  const items = (o.items ?? []).map((i) => `${i.qty}${i.unit ? ` ${i.unit}` : ''} × ${i.name}`);
  const hello = t.hello(row.name ?? '');
  const text = [hello, c.intro, '', ...lines.map(([k, v]) => `${k}: ${v}`), ...(items.length ? ['', `${t.items}:`, ...items.map((x) => `- ${x}`)] : []), '', c.next, '', `${c.follow}: ${link}`, '', c.footer].join('\n');
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E2E8F0">
<tr><td style="background:#0F172A;padding:20px 24px;color:#ffffff"><div style="font-size:18px;font-weight:700">MboaExpress</div><div style="font-size:20px;font-weight:700;margin-top:10px">${esc(c.subject(o.ref))}</div></td></tr>
<tr><td style="padding:20px 24px;color:#334155;font-size:14px;line-height:1.5"><p style="margin:0 0 16px">${esc(hello)} ${esc(c.intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lines.map(([k, v]) => `<tr><td style="padding:6px 0;color:#64748B;font-size:13px">${esc(k)}</td><td style="padding:6px 0;text-align:right;font-size:13px;font-weight:700;color:#0F172A">${esc(v)}</td></tr>`).join('')}</table>
${items.length ? `<ul style="margin:12px 0 0;padding-left:18px;font-size:13px">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
<p style="margin:16px 0 0">${esc(c.next)}</p>
<p style="margin:20px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 18px;border-radius:12px">${esc(c.follow)}</a></p></td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #F1F5F9;color:#94A3B8;font-size:11px;line-height:1.5">${esc(c.footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: c.subject(o.ref), text, html };
}

// ---------------------------------------------------------------------------
// "Rate later": the questions, as a link
// ---------------------------------------------------------------------------
export interface RatingRow { id: number; type: 'rating'; to: string; name: string | null; lang: 'fr' | 'en'; token: string; app_url: string | null; summary: { kind: 'ride' | 'errand'; driver: string; what: string; at: string } }
const R = {
  fr: {
    subject: (d: string, errand: boolean) => (errand ? `Votre livraison${d ? ` avec ${d}` : ''} : donnez votre avis` : `Votre course${d ? ` avec ${d}` : ''} : donnez votre avis`),
    intro: (errand: boolean) => (errand ? 'vous avez choisi de noter votre livraison plus tard. Trois questions, moins d’une minute.' : 'vous avez choisi de noter votre course plus tard. Quatre questions, moins d’une minute.'),
    go: 'Donner mon avis', until: 'Ce lien fonctionne une seule fois, pendant 14 jours. Ne le transférez pas : il permet de répondre à votre place.',
    footer: 'Vous recevez cet e-mail parce que vous avez touché « Noter plus tard » dans MboaExpress. Pour ne plus en recevoir : Profil › E-mails récapitulatifs. Vos données sont traitées selon la loi n° 2024/017.',
  },
  en: {
    subject: (d: string, errand: boolean) => (errand ? `Your delivery${d ? ` with ${d}` : ''}: tell us how it went` : `Your trip${d ? ` with ${d}` : ''}: tell us how it went`),
    intro: (errand: boolean) => (errand ? 'you chose to rate your delivery later. Three questions, less than a minute.' : 'you chose to rate your trip later. Four questions, less than a minute.'),
    go: 'Rate now', until: 'This link works once, for 14 days. Do not forward it: it lets anyone answer for you.',
    footer: 'You receive this email because you tapped "Rate later" in MboaExpress. To stop them: Profile › Summary emails. Your data is handled under Law No. 2024/017.',
  },
};
export function ratingEmail(row: RatingRow, base: string): Mail {
  const lang = row.lang === 'en' ? 'en' : 'fr', r = R[lang], o = row.summary, errand = o.kind === 'errand';
  const link = `${base.replace(/\/$/, '')}/?rate=${encodeURIComponent(row.token)}`;
  const hello = T[lang].hello(row.name ?? ''), subject = r.subject(o.driver, errand), about = `${o.what} · ${day(o.at, lang)}`;
  const text = [hello, r.intro(errand), '', about, '', `${r.go}: ${link}`, '', r.until, '', r.footer].join('\n');
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #ECE8DD">
<tr><td style="background:#065F46;padding:20px 24px;color:#ffffff"><div style="font-size:16px;font-weight:700">MboaExpress</div><div style="font-size:20px;font-weight:700;margin-top:10px">${esc(subject)}</div><div style="font-size:13px;color:#D1FAE5;margin-top:4px">${esc(about)}</div></td></tr>
<tr><td style="padding:20px 24px;color:#334155;font-size:14px;line-height:1.5"><p style="margin:0">${esc(hello)} ${esc(r.intro(errand))}</p>
<p style="margin:20px 0"><a href="${esc(link)}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 22px;border-radius:12px">${esc(r.go)}</a></p>
<p style="margin:0;font-size:12px;color:#64748B">${esc(r.until)}</p></td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #F1F5F9;color:#64748B;font-size:11px;line-height:1.5">${esc(r.footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
