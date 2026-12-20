/**
 * Copies text in every browser: the Clipboard API where it exists (HTTPS,
 * recent browsers), otherwise the older selection + execCommand route used by
 * older Android browsers and in-app browsers. Never throws.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* blocked: try the fallback */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** Opens the phone's share sheet when there is one, otherwise copies the text. */
export async function shareOrCopy(data: { title?: string; text?: string; url?: string }): Promise<'shared' | 'copied' | 'failed'> {
  if (typeof navigator.share === 'function') {
    try { await navigator.share(data); return 'shared'; } catch (e) { if ((e as Error)?.name === 'AbortError') return 'shared'; }
  }
  const text = [data.text, data.url].filter(Boolean).join(' ');
  return (await copyText(text)) ? 'copied' : 'failed';
}
