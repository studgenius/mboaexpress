// Texts and email for sharing a road-accident report with an insurer or the
// police. Pure functions, tested in tests/server/accident.test.ts.

export interface ShareInfo {
  token: string; occurred_at: string; location_text: string | null; injuries: string;
  driver: string | null; plate: string | null; insurer: string | null; policy: string | null;
}

export function reportLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, '')}/?accident=${encodeURIComponent(token)}`;
}

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });
const INJ: Record<string, string> = { none: 'aucun blessé / no injuries', minor: 'blessés légers / minor injuries', serious: 'blessés graves / serious injuries', unknown: 'blessés : inconnu / injuries unknown' };

/** One SMS (under 320 characters), bilingual where it counts. */
export function accidentSms(i: ShareInfo, link: string): string {
  const parts = [
    `MboaExpress - Accident ${when(i.occurred_at)}`,
    i.location_text ? `Lieu: ${i.location_text.slice(0, 60)}` : null,
    `Conducteur: ${i.driver ?? '?'}${i.plate ? ` (${i.plate})` : ''}`,
    i.insurer ? `Assureur: ${i.insurer}${i.policy ? ` police ${i.policy}` : ''}` : null,
    INJ[i.injuries] ?? INJ.unknown,
    `Constat: ${link}`,
  ].filter(Boolean);
  let text = parts.join('. ');
  if (text.length > 320) text = `${parts.slice(0, 3).join('. ')}. Constat: ${link}`;
  return text;
}

export function accidentEmail(i: ShareInfo, link: string) {
  const subject = `Déclaration d'accident / Accident report - ${i.plate ?? i.driver ?? 'MboaExpress'} - ${when(i.occurred_at)}`;
  const lines = [
    "Bonjour, / Hello,",
    '',
    `Un conducteur partenaire MboaExpress déclare un accident de la circulation. / A MboaExpress partner driver reports a road accident.`,
    '',
    `Date: ${when(i.occurred_at)}`,
    `Lieu / Place: ${i.location_text ?? '-'}`,
    `Conducteur / Driver: ${i.driver ?? '-'}`,
    `Véhicule / Vehicle: ${i.plate ?? '-'}`,
    `Assurance / Insurance: ${i.insurer ?? '-'}${i.policy ? `, police / policy ${i.policy}` : ''}`,
    `Blessés / Injuries: ${INJ[i.injuries] ?? INJ.unknown}`,
    '',
    `Déclaration complète (position, autre partie, description) / Full report: ${link}`,
    '',
    'Ce lien expire après 30 jours. / This link expires after 30 days.',
  ];
  const text = lines.join('\n');
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0F172A">${lines.map((l) => (l.startsWith('Déclaration complète') ? `<p><a href="${esc(link)}">${esc(l)}</a></p>` : l ? `<p style="margin:4px 0">${esc(l)}</p>` : '<br>')).join('')}</div>`;
  return { subject, text, html };
}
