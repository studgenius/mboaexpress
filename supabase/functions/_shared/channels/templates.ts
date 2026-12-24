// WhatsApp message templates. A day after the customer's last message, Meta
// accepts only texts it has approved. Each one below is word for word a message
// the database writes (channel_notify_status, errand_notify), with {{n}} where
// the details go: the details are read back from the message itself.
//   WHATSAPP_TEMPLATES=on   once Meta has approved them (docs/WHATSAPP.md)
// A test compares this list with docs/WHATSAPP.md and with the database texts.
import type { Env, FetchLike } from '../payments/types.ts';

export interface Template { name: string; lang: 'fr' | 'en'; body: string; examples: string[] }
export const TEMPLATES: Template[] = [
  { name: 'trip_driver_coming', lang: 'fr', body: 'MboaExpress : {{1}} arrive ({{2}}). Votre code PIN est {{3}} : donnez-le au chauffeur au départ.', examples: ['Eric', 'Toyota Yaris LT 482 AB', '4827'] },
  { name: 'trip_driver_coming', lang: 'en', body: 'MboaExpress: {{1}} is coming ({{2}}). Your trip PIN is {{3}}: give it to the driver at pickup.', examples: ['Eric', 'Toyota Yaris LT 482 AB', '4827'] },
  { name: 'trip_driver_here', lang: 'fr', body: 'MboaExpress : votre chauffeur est arrivé à {{1}}. Code PIN {{2}}.', examples: ['Akwa', '4827'] },
  { name: 'trip_driver_here', lang: 'en', body: 'MboaExpress: your driver has arrived at {{1}}. PIN {{2}}.', examples: ['Akwa', '4827'] },
  { name: 'trip_cancelled', lang: 'fr', body: 'MboaExpress : votre course a été annulée. Réservez à nouveau quand vous voulez.', examples: [] },
  { name: 'trip_cancelled', lang: 'en', body: 'MboaExpress: your trip was cancelled. Book again any time.', examples: [] },
  { name: 'order_basket_ready', lang: 'fr', body: "MboaExpress : le panier {{1}} est prêt : {{2}} d'articles (+ {{3}} livraison et service). Répondez OK pour accepter, ou ouvrez l'application pour voir les photos.", examples: ['MX-1042', '12500 FCFA', '1500'] },
  { name: 'order_basket_ready', lang: 'en', body: 'MboaExpress: basket for {{1}} is ready: {{2}} of goods (+ {{3}} delivery and service). Reply OK to approve, or open the app to see the photos.', examples: ['MX-1042', '12500 FCFA', '1500'] },
  { name: 'order_on_the_way', lang: 'fr', body: 'MboaExpress : la commande {{1}} est en route. Code de livraison : {{2}}.', examples: ['MX-1042', '4827'] },
  { name: 'order_on_the_way', lang: 'en', body: 'MboaExpress: errand {{1}} is on its way. Delivery code: {{2}}.', examples: ['MX-1042', '4827'] },
];
const shape = (body: string) => new RegExp(`^${body.split(/\{\{\d\}\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.{1,120}?)')}$`);
const SHAPES = TEMPLATES.map((t) => ({ t, re: shape(t.body) }));
// No vehicle known: the database leaves the brackets out, a template cannot.
const NO_VEHICLE: [RegExp, string][] = [[/^(MboaExpress : .{1,60}? arrive)(\. Votre code)/, '$1 (véhicule dans l’application)$2'], [/^(MboaExpress: .{1,60}? is coming)(\. Your trip)/, '$1 (vehicle in the app)$2']];

export function templateFor(message: string): { template: Template; params: string[] } | null {
  const text = NO_VEHICLE.reduce((s, [re, to]) => s.replace(re, to), message.trim());
  for (const { t, re } of SHAPES) {
    const m = re.exec(text);
    if (m) return { template: t, params: m.slice(1) };
  }
  return null;
}

/** Null when there is no approved template for this message: it goes by SMS. */
export async function sendTemplate(env: Env, to: string, message: string, doFetch: FetchLike = fetch): Promise<{ ok: boolean; error?: string } | null> {
  const token = env('WHATSAPP_TOKEN'), phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if ((env('WHATSAPP_TEMPLATES') ?? '').toLowerCase() !== 'on' || !token || !phoneId) return null;
  const found = templateFor(message);
  if (!found) return null;
  const res = await doFetch(`https://graph.facebook.com/${env('WHATSAPP_API_VERSION') || GRAPH_VERSION}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace(/\D/g, ''), type: 'template', template: {
      name: found.template.name, language: { code: found.template.lang },
      ...(found.params.length ? { components: [{ type: 'body', parameters: found.params.map((text) => ({ type: 'text', text })) }] } : {}),
    } }),
  });
  if (res.ok) return { ok: true };
  const err = await res.json().catch(() => null);
  return { ok: false, error: String(err?.error?.message ?? `HTTP ${res.status}`).slice(0, 200) };
}

/** Meta switches old versions off: v25.0 works until 29 July 2028. */
export const GRAPH_VERSION = 'v25.0';
