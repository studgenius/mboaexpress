// A booking in the calendar of the phone: it reminds by itself, even without network or notifications.
export interface CalendarTrip { id: string; at: string; title: string; place: string; note?: string; /** Minutes before, for the alarm. */ before?: number; minutes?: number }
const stamp = (d: Date) => `${d.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
const safe = (t: string) => t.replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
/** Lines of a calendar file are 75 bytes at most; the rest goes on, after a space. */
const fold = (l: string) => { const out: string[] = []; let cur = '', n = 0; for (const c of l) { const w = new TextEncoder().encode(c).length; if (n + w > 73) { out.push(cur); cur = ' '; n = 1; } cur += c; n += w; } out.push(cur); return out.join('\r\n'); };
export function calendarFile(t: CalendarTrip, now = new Date()): string {
  const start = new Date(t.at), end = new Date(start.getTime() + (t.minutes ?? 60) * 60_000);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MboaExpress//Trips//FR', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${t.id}@mboaexpress`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${safe(t.title)}`, `LOCATION:${safe(t.place)}`, ...(t.note ? [`DESCRIPTION:${safe(t.note)}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${safe(t.title)}`, `TRIGGER:-PT${t.before ?? 45}M`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
export function addToCalendar(t: CalendarTrip) {
  const url = URL.createObjectURL(new Blob([calendarFile(t)], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = 'mboaexpress.ics'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
