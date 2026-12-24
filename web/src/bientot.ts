// "Coming soon" page (/bientot, /soon). Separate from the app: a few kilobytes,
// no library, so it opens fast from Facebook or Instagram on a weak network.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;
const CONSENT = '2026-12';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
let en = params.get('l') === 'en' || (params.get('l') !== 'fr' && (location.pathname.startsWith('/soon') || !/^fr/i.test(navigator.language || 'fr')));
const say = (fr: string, e: string) => (en ? e : fr);

const words = [...document.querySelectorAll<HTMLElement>('[data-en]')].map((el) => ({ el, fr: el.innerHTML, en: el.dataset.en ?? '' }));
function show() {
  document.documentElement.lang = en ? 'en' : 'fr';
  // Texts written in this page only: nothing typed by anyone ends up here.
  for (const w of words) w.el.innerHTML = en ? w.en : w.fr;
  document.title = say('MboaExpress, bientôt au Cameroun', 'MboaExpress, coming soon to Cameroon');
  $('lang').textContent = say('English', 'Français'); $('lang').lang = en ? 'fr' : 'en';
  $('err').hidden = true; $('erased').hidden = true; $('left').textContent = '';
  const link = `${location.origin}/${say('bientot', 'soon')}?s=wa`;
  $<HTMLAnchorElement>('wa').href = `https://wa.me/?text=${encodeURIComponent(say(`Un taxi, un colis, le marché ? MboaExpress arrive bientôt au Cameroun 🇨🇲 Laisse ton contact pour être prévenu : ${link}`, `A taxi, a parcel, the market? MboaExpress is coming soon to Cameroon 🇨🇲 Leave your contact to be told first: ${link}`))}`;
}
$('lang').addEventListener('click', () => { en = !en; show(); });
show();

async function call(fn: string, body: unknown): Promise<string | null> {
  if (!url || !key) return 'DOWN';
  try {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key, ...(key.startsWith('ey') ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
    if (r.ok) return null;
    return ((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? 'DOWN';
  } catch { return 'NETWORK'; }
}
const reason = (e: string) => (e === 'CONTACT' ? say('Vérifiez ce contact. Hors du Cameroun, commencez par + et l’indicatif du pays.', 'Check this contact. Outside Cameroon, start with + and the country code.')
  : e === 'NETWORK' ? say('Pas de réseau. Réessayez dans un instant, votre saisie est gardée.', 'No network. Try again in a moment, what you typed is kept.')
  : say('Cela n’a pas marché. Réessayez dans un instant.', 'That did not work. Try again in a moment.'));

/** "06 12 34 56 78" from someone who says they live in France. */
const withCode = (v: string, place: string) => { const d = v.replace(/[ .()-]/g, ''); return place === 'FR' && /^0[1-9]\d{8}$/.test(d) ? `+33${d.slice(1)}` : v; };

$('join').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const contact = $<HTMLInputElement>('contact'), send = $<HTMLButtonElement>('send'), err = $('err');
  const fail = (t: string, on?: HTMLElement) => { err.textContent = t; err.hidden = false; on?.focus(); };
  err.hidden = true; $('erased').hidden = true;
  if (contact.value.trim().length < 6) return fail(say('Écrivez votre numéro WhatsApp ou votre e-mail.', 'Write your WhatsApp number or your email.'), contact);
  if (!$<HTMLInputElement>('ok').checked) return fail(say('Cochez la case pour nous donner votre accord.', 'Tick the box to give your agreement.'), $('ok'));
  send.disabled = true;
  // A field people do not see: only robots fill it in.
  const e = $<HTMLInputElement>('site').value ? null : await call('waitlist_join', { p: { contact: withCode(contact.value, $<HTMLSelectElement>('place').value), place: $<HTMLSelectElement>('place').value, lang: en ? 'en' : 'fr', source: params.get('s'), consent: CONSENT,
    interests: [...document.querySelectorAll<HTMLInputElement>('input[name=i]:checked')].map((x) => x.value) } });
  send.disabled = false;
  if (e) return fail(reason(e), e === 'CONTACT' ? contact : undefined);
  $('join').hidden = true; $('done').hidden = false; $('done').focus();
});
$('again').addEventListener('click', () => { $<HTMLFormElement>('join').reset(); $('done').hidden = true; $('join').hidden = false; $('contact').focus(); });
$('leave').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const box = $<HTMLInputElement>('gone');
  if (!box.value.trim()) return box.focus();
  const go = $('leave').querySelector('button')!;
  $('left').textContent = ''; go.disabled = true;
  const e = await call('waitlist_leave', { p_contact: box.value });
  go.disabled = false;
  if (e) { $('left').textContent = reason(e); return; }
  // Back to a fresh page, as after a reload, but without needing the network
  // and with the confirmation still in view.
  $<HTMLFormElement>('leave').reset(); $<HTMLFormElement>('join').reset();
  $('done').hidden = true; $('join').hidden = false; $('err').hidden = true;
  document.querySelector('details')!.open = false;
  $('erased').textContent = say('C’est fait. Si ce contact était dans la liste, il est supprimé.', 'Done. If this contact was on the list, it is deleted.');
  $('erased').hidden = false; window.scrollTo(0, 0); $('erased').focus({ preventScroll: true });
});
export {};
