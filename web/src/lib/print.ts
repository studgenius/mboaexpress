/** Opens a page made here and asks to print it (Save as PDF). The site's rules forbid scripts inside such a page, so we ask from here. */
export function printPage(html: string, name: string): void {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })), w = window.open(url, '_blank');
  if (w) w.addEventListener('load', () => window.setTimeout(() => { try { w.print(); } catch { /* the page stays open, the person prints */ } }, 300));
  else { const a = document.createElement('a'); a.href = url; a.download = `${name}.html`; a.click(); }
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
}
