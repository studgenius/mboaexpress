// One booking conversation for every channel: WhatsApp and SMS (free text),
// USSD (numbered menus, short screens) and phone calls (keypad digits).
// Pure logic: the Edge Functions pass a Backend that talks to the database,
// so this file is unit-tested without a network.
//
// Flow: register (new numbers: name, then accept the terms) -> menu ->
// pickup -> destination -> Moto or Car with server prices -> booked (PIN).
// One-liners work too: "moto from Akwa to Bonamoussadi".
//
// Errands (WhatsApp and SMS): "4" or COURSES -> the list (typed, or on
// WhatsApp a photo or voice note turned into items before it gets here) ->
// delivery place -> estimate and wallet hold -> YES. GAZ / EAU order from the
// catalogue (cash allowed). OK approves the basket the shopper sent.

import { CAMEROON, helpLine, type HelpNumber } from '../emergency.ts';
import { moneyText } from '../money.ts';
export type Channel = 'whatsapp' | 'sms' | 'ussd' | 'voice';
export type Lang = 'en' | 'fr';

export interface Place { name: string; lat: number; lng: number }
export interface Status {
  status: string; pickup: string; destination: string; fare: number; driver?: string | null;
  vehicle?: string | null; pin?: string | null; active: boolean;
}
export interface ErrandItem { name: string; qty: number; unit: string; note?: string; catalog_id?: string }
export interface CatalogItem { id: string; name: string; unit: string; price: number }
export interface ErrandQuote { estimate: number; delivery_fee: number; service_fee: number; hold: number; total_estimate: number; wallet_balance: number; cash_allowed: boolean }
export interface ErrandStatus { code: string; kind: string; status: string; goods_total: number | null; estimate: number; fees: number; driver: string | null; delivery_code: string | null; items: string | null }
export interface ErrandBackend {
  parseList(text: string): Promise<{ items: ErrandItem[]; hint: 'market' | 'gas' | 'water' }>;
  catalog(kind: 'gas' | 'water'): Promise<CatalogItem[]>;
  quote(p: Record<string, unknown>): Promise<ErrandQuote>;
  create(p: Record<string, unknown>): Promise<{ code: string; hold: number; delivery_code: string | null }>;
  status(): Promise<ErrandStatus | null>;
  approve(): Promise<{ charged: number } | null>;
}
export interface Backend {
  findPlaces(text: string): Promise<Place[]>;
  quote(from: Place, to: Place): Promise<{ distance_km: number; prices: Record<string, number>; busy_pct?: number }>;
  book(service: 'moto' | 'standard', from: Place, to: Place): Promise<{ fare: number; pin: string | null }>;
  status(): Promise<Status | null>;
  cancel(): Promise<{ cancelled: boolean; fee?: number }>;
  register(name: string, lang: Lang): Promise<void>;
  /** Asks the team to call this person; missing in tests and previews. */
  callBack?(): Promise<boolean>;
  termsUrl?: string;
  errands?: ErrandBackend;
}
export interface State {
  step?: 'reg_name' | 'reg_terms' | 'pickup' | 'pickup_pick' | 'dest' | 'dest_pick' | 'service'
    | 'e_list' | 'e_cat' | 'e_addr' | 'e_addr_pick' | 'e_pay' | 'e_confirm';
  lang?: Lang;
  /** A person of the team has taken over (shared inbox only). */
  human?: boolean;
  name?: string;
  pickup?: Place;
  dest?: Place;
  choices?: Place[];
  prices?: Record<string, number>;
  service?: 'moto' | 'standard';
  errand?: { kind: 'market' | 'essentials'; items: ErrandItem[]; catalog?: CatalogItem[]; place?: Place; pay?: 'wallet' | 'cash'; quote?: ErrandQuote };
}
export interface Input { text?: string; location?: { lat: number; lng: number; name?: string }; items?: ErrandItem[] }
export interface Reply { text: string; end?: boolean; state: State }

export const TERMS_URL = 'https://mboaexpress.vercel.app/terms';

const T = {
  en: {
    welcome: 'Welcome to MboaExpress! To book rides by message, reply with your full name.',
    terms: (n: string, url = TERMS_URL) => `Thanks ${n}. Reply YES to accept our terms of use and privacy policy (${url}). Your data is protected under Law No. 2024/017.`,
    termsAgain: 'Please reply YES to accept the terms, or STOP to leave.',
    registered: (n: string) => `Your account is ready, ${n}.`,
    menu: 'Reply:\n1 Book a ride\n2 My trip\n3 Cancel my trip\n4 Errands: market, gas, water\n5 My errand\n0 Help',
    menuShort: '1 Book a ride\n2 My trip\n3 Cancel trip\n0 Help',
    askPickup: (loc: boolean) => `Where are you? Type a landmark or neighbourhood${loc ? ', or send your location (📎 > Location)' : ''}.`,
    askDest: 'Where are you going?',
    pick: (list: string) => `Which one?\n${list}\nOr type another place.`,
    unknown: (loc: boolean) => `I don't know that place. Try a well-known landmark nearby${loc ? ' or send your location' : ''}.`,
    choose: (from: string, to: string, km: number, moto?: string, car?: string, busy = 0) => `${from} → ${to} (${km} km)\n${moto ? `1 Moto: ${moto}\n` : ''}${car ? `2 Car: ${car}\n` : ''}${busy > 0 ? `Busy time: +${Math.round(busy)}% included.\n` : ''}Pay cash to the driver. Reply 1 or 2.`,
    booked: (svc: string, fare: string, pin: string | null) => `Booked! We are finding your ${svc}. Fare ${fare} (cash).\n${pin ? `Trip PIN: ${pin}. Give it to the driver only at pickup.` : 'Your trip PIN comes by SMS as soon as a driver accepts. Give it to the driver only at pickup.'}\nReply 2 to follow your trip, 3 to cancel.`,
    noTrip: 'You have no trip right now. Reply 1 to book.',
    status: (s: Status) => s.active
      ? `${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]}: ${STATUS_EN[s.status] ?? s.status}.${s.driver ? ` Driver ${s.driver}${s.vehicle ? `, ${s.vehicle}` : ''}.` : ''}${s.pin ? ` PIN ${s.pin}.` : ''}`
      : `Your last trip (${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]}) is ${STATUS_EN[s.status] ?? s.status}. Reply 1 to book again.`,
    cancelled: 'Your trip is cancelled.',
    cancelFee: (f: number) => `Your driver is already on the way: cancelling now costs ${f} FCFA, paid to the driver. Open the app to confirm, or call your driver.`,
    nothingToCancel: 'There is no trip to cancel.',
    help: (cities: string, sos: string) => `MboaExpress books moto and car rides${cities ? ` in ${cities}` : ''}.${sos ? `\nEmergency: ${sos}.` : ''}\nHelp: reply "agent" to have our team call you back.`,
    agent: 'Our team has your request and will contact you on this number. Reply MENU to go back.',
    activeRide: 'You already have a trip in progress. Reply 2 to follow it or 3 to cancel it.',
    intercity: 'For trips between cities, please book in the app or call us.',
    restricted: 'Your account cannot book right now. Please contact support.',
    error: 'Sorry, something went wrong. Please try again in a moment.',
    bye: 'Goodbye! Message us any time to book.',
    svc: { moto: 'moto', standard: 'car' },
    eAsk: (wa: boolean) => `Send your shopping list${wa ? ' (type it, or send a photo of the list or a voice note)' : ''}, e.g. "2 kg rice, 1 L oil, 3 heaps of tomatoes".\nFor gas reply GAS, for drinking water reply WATER.`,
    eNone: 'I could not read any item. Please type one item per line, e.g. "2 kg rice".',
    eList: (list: string) => `Your list:\n${list}`,
    eAddr: (wa: boolean) => `Where should we deliver? Type a landmark or neighbourhood${wa ? ', or send your location (📎 > Location)' : ''}.`,
    eCat: (kind: string, list: string) => `${kind === 'gas' ? 'Gas refill' : 'Drinking water'}:\n${list}\nReply with the number.`,
    eCatNone: 'This is not available right now. Reply 4 for a market errand.',
    eQuote: (q: ErrandQuote, market: boolean) => `Estimate: goods ${money(q.estimate)} + delivery ${money(q.delivery_fee)}${q.service_fee ? ` + service ${money(q.service_fee)}` : ''}.\n${market ? `We hold ${money(q.hold)} from your wallet; the shopper sends photos and prices for your OK before buying, and the rest comes back.` : `Total ${money(q.total_estimate)}.`}`,
    ePay: 'Reply 1 to pay cash at delivery, 2 to pay from your wallet.',
    eConfirm: 'Reply YES to order.',
    eLow: (bal: number, need: number) => `Your wallet has ${money(bal)}; ${money(need)} is needed. Top up in the app (Wallet > Top up) or by Mobile Money, then reply YES.`,
    ePlaced: (code: string, pin: string | null) => `Order ${code} placed!${pin ? ` Delivery code: ${pin} (give it to the shopper only at your door).` : ''} We will message you when a shopper accepts${pin ? '' : ', with your delivery code'}. Reply 5 to follow it.`,
    eStatus: (e: ErrandStatus) => `Errand ${e.code}: ${E_STATUS_EN[e.status] ?? e.status}.${e.driver ? ` Shopper: ${e.driver}.` : ''}${e.status === 'awaiting_approval' ? `\n${e.items ?? ''}\nGoods ${money(e.goods_total ?? 0)} + ${money(e.fees)}. Reply OK to approve.` : ''}${e.delivery_code && ['accepted', 'shopping', 'approved', 'delivering'].includes(e.status) ? ` Delivery code: ${e.delivery_code}.` : ''}`,
    eNoErrand: 'You have no errand in progress. Reply 4 to order.',
    eApproved: (n: number) => `Approved: ${money(n)} charged. The shopper buys now and brings it to you.`,
    eNothingToApprove: 'There is no basket waiting for your OK.',
    eError: (m: string) => (m.includes('TOO_MANY_ACTIVE') ? 'You already have 3 errands in progress.' : m.includes('TOO_FAR') ? 'That place is too far for an errand.' : m.includes('PHONE') ? 'Please add your phone number in the app first.' : m.includes('BASKET_TOO_LARGE') ? 'This basket is too large for one errand; split it in two.' : 'Sorry, we could not place this errand. Please try in the app.'),
  },
  fr: {
    welcome: 'Bienvenue chez MboaExpress ! Pour réserver par message, répondez avec votre nom complet.',
    terms: (n: string, url = TERMS_URL) => `Merci ${n}. Répondez OUI pour accepter nos conditions d'utilisation et notre politique de confidentialité (${url}). Vos données sont protégées par la loi n° 2024/017.`,
    termsAgain: 'Répondez OUI pour accepter les conditions, ou STOP pour quitter.',
    registered: (n: string) => `Votre compte est prêt, ${n}.`,
    menu: 'Répondez :\n1 Réserver une course\n2 Ma course\n3 Annuler ma course\n4 Courses : marché, gaz, eau\n5 Ma commande\n0 Aide',
    menuShort: '1 Réserver\n2 Ma course\n3 Annuler\n0 Aide',
    askPickup: (loc: boolean) => `Où êtes-vous ? Écrivez un lieu connu ou un quartier${loc ? ', ou envoyez votre position (📎 > Position)' : ''}.`,
    askDest: 'Où allez-vous ?',
    pick: (list: string) => `Lequel ?\n${list}\nOu écrivez un autre lieu.`,
    unknown: (loc: boolean) => `Je ne connais pas ce lieu. Essayez un lieu connu à proximité${loc ? ' ou envoyez votre position' : ''}.`,
    choose: (from: string, to: string, km: number, moto?: string, car?: string, busy = 0) => `${from} → ${to} (${km} km)\n${moto ? `1 Moto : ${moto}\n` : ''}${car ? `2 Voiture : ${car}\n` : ''}${busy > 0 ? `Forte demande : +${Math.round(busy)} % inclus.\n` : ''}Paiement en espèces au chauffeur. Répondez 1 ou 2.`,
    booked: (svc: string, fare: string, pin: string | null) => `Réservé ! Nous cherchons votre ${svc}. Prix ${fare} (espèces).\n${pin ? `Code de course : ${pin}. Donnez-le au chauffeur seulement à la prise en charge.` : 'Votre code de course arrive par SMS dès qu\'un chauffeur accepte. Donnez-le au chauffeur seulement à la prise en charge.'}\nRépondez 2 pour suivre la course, 3 pour annuler.`,
    noTrip: "Vous n'avez pas de course en ce moment. Répondez 1 pour réserver.",
    status: (s: Status) => s.active
      ? `${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]} : ${STATUS_FR[s.status] ?? s.status}.${s.driver ? ` Chauffeur ${s.driver}${s.vehicle ? `, ${s.vehicle}` : ''}.` : ''}${s.pin ? ` Code ${s.pin}.` : ''}`
      : `Votre dernière course (${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]}) est ${STATUS_FR[s.status] ?? s.status}. Répondez 1 pour réserver.`,
    cancelled: 'Votre course est annulée.',
    cancelFee: (f: number) => `Votre chauffeur est déjà en route : annuler maintenant coûte ${f} FCFA, versés au chauffeur. Ouvrez l’application pour confirmer, ou appelez votre chauffeur.`,
    nothingToCancel: "Il n'y a pas de course à annuler.",
    help: (cities: string, sos: string) => `MboaExpress réserve des motos et voitures${cities ? ` : ${cities}` : ''}.${sos ? `\nUrgence : ${sos}.` : ''}\nAide : répondez « agent » pour être rappelé par notre équipe.`,
    agent: 'Notre équipe a reçu votre demande et vous contactera sur ce numéro. Répondez MENU pour revenir.',
    activeRide: 'Vous avez déjà une course en cours. Répondez 2 pour la suivre ou 3 pour l’annuler.',
    intercity: "Pour un trajet entre deux villes, réservez dans l'application ou appelez-nous.",
    restricted: 'Votre compte ne peut pas réserver pour le moment. Contactez le support.',
    error: 'Désolé, un problème est survenu. Réessayez dans un instant.',
    bye: 'Au revoir ! Écrivez-nous quand vous voulez pour réserver.',
    svc: { moto: 'moto', standard: 'voiture' },
    eAsk: (wa: boolean) => `Envoyez votre liste de courses${wa ? ' (écrite, en photo ou en note vocale)' : ''}, ex. « 2 kg de riz, 1 L d'huile, 3 tas de tomates ».\nPour le gaz répondez GAZ, pour l'eau répondez EAU.`,
    eNone: "Je n'ai reconnu aucun article. Écrivez un article par ligne, ex. « 2 kg de riz ».",
    eList: (list: string) => `Votre liste :\n${list}`,
    eAddr: (wa: boolean) => `Où livrer ? Écrivez un lieu connu ou un quartier${wa ? ', ou envoyez votre position (📎 > Position)' : ''}.`,
    eCat: (kind: string, list: string) => `${kind === 'gas' ? 'Recharge de gaz' : 'Eau potable'} :\n${list}\nRépondez avec le numéro.`,
    eCatNone: "Ce n'est pas disponible pour le moment. Répondez 4 pour des courses au marché.",
    eQuote: (q: ErrandQuote, market: boolean) => `Estimation : articles ${money(q.estimate)} + livraison ${money(q.delivery_fee)}${q.service_fee ? ` + service ${money(q.service_fee)}` : ''}.\n${market ? `Nous bloquons ${money(q.hold)} sur votre portefeuille ; le livreur vous envoie photos et prix pour accord avant d'acheter, et le reste vous revient.` : `Total ${money(q.total_estimate)}.`}`,
    ePay: 'Répondez 1 pour payer en espèces à la livraison, 2 pour payer avec le portefeuille.',
    eConfirm: 'Répondez OUI pour commander.',
    eLow: (bal: number, need: number) => `Votre portefeuille contient ${money(bal)} ; il faut ${money(need)}. Rechargez dans l'application (Portefeuille > Recharger) ou par Mobile Money, puis répondez OUI.`,
    ePlaced: (code: string, pin: string | null) => `Commande ${code} enregistrée !${pin ? ` Code de livraison : ${pin} (à donner au livreur seulement à votre porte).` : ''} Nous vous écrivons dès qu'un livreur accepte${pin ? '' : ', avec votre code de livraison'}. Répondez 5 pour suivre.`,
    eStatus: (e: ErrandStatus) => `Commande ${e.code} : ${E_STATUS_FR[e.status] ?? e.status}.${e.driver ? ` Livreur : ${e.driver}.` : ''}${e.status === 'awaiting_approval' ? `\n${e.items ?? ''}\nArticles ${money(e.goods_total ?? 0)} + ${money(e.fees)}. Répondez OK pour valider.` : ''}${e.delivery_code && ['accepted', 'shopping', 'approved', 'delivering'].includes(e.status) ? ` Code de livraison : ${e.delivery_code}.` : ''}`,
    eNoErrand: "Vous n'avez pas de commande en cours. Répondez 4 pour commander.",
    eApproved: (n: number) => `Validé : ${money(n)} débités. Le livreur achète maintenant et vous apporte tout.`,
    eNothingToApprove: "Aucun panier n'attend votre accord.",
    eError: (m: string) => (m.includes('TOO_MANY_ACTIVE') ? 'Vous avez déjà 3 commandes en cours.' : m.includes('TOO_FAR') ? 'Ce lieu est trop loin pour une course.' : m.includes('PHONE') ? "Ajoutez d'abord votre numéro dans l'application." : m.includes('BASKET_TOO_LARGE') ? 'Ce panier est trop grand pour une seule commande ; divisez-le en deux.' : "Désolé, impossible d'enregistrer cette commande. Essayez dans l'application."),
  },
};
const E_STATUS_EN: Record<string, string> = { searching: 'looking for a shopper', accepted: 'shopper on the way to the shop', shopping: 'shopping now', awaiting_approval: 'waiting for your OK', approved: 'approved, buying', delivering: 'on the way to you', delivered: 'delivered', cancelled: 'cancelled' };
const E_STATUS_FR: Record<string, string> = { searching: "recherche d'un livreur", accepted: 'livreur en route vers la boutique', shopping: 'achats en cours', awaiting_approval: 'en attente de votre accord', approved: 'validée, achat en cours', delivering: 'en route vers vous', delivered: 'livrée', cancelled: 'annulée' };
const STATUS_EN: Record<string, string> = { searching: 'looking for a driver', accepted: 'driver on the way', arrived: 'driver has arrived', in_progress: 'trip in progress', completed: 'completed', cancelled: 'cancelled' };
const STATUS_FR: Record<string, string> = { searching: 'recherche d’un chauffeur', accepted: 'chauffeur en route', arrived: 'chauffeur arrivé', in_progress: 'course en cours', completed: 'terminée', cancelled: 'annulée' };

const FR_HINT = /\b(bonjour|bonsoir|salut|je|veux|vers|réserver|reserver|voiture|aller|oui|merci|svp|stp|course|courses|annuler|gaz|eau|riz|huile|tas|commande)\b/i;
export const detectLang = (text: string): Lang => (FR_HINT.test(text) ? 'fr' : 'en');

const money = (n: number) => moneyText(n);
const short = (p: Place) => p.name.split(',')[0];
const norm = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** "moto from Akwa to Bonamoussadi", "voiture de Akwa à Deido", "Akwa to Deido". */
export function parseOneLiner(text: string): { from: string; to: string; service?: 'moto' | 'standard' } | null {
  const t = text.trim();
  const m = t.match(/(?:from|de|depuis)\s+(.+?)\s+(?:to|a|à|vers|jusqu'?a|jusqu'?à)\s+(.+)/i) || t.match(/^(.{3,}?)\s+(?:to|vers|->|→)\s+(.{3,})$/i);
  if (!m) return null;
  const clean = (s: string) => s.replace(/^(i want|i need|book|get me|please|je veux|une?|a|an|the|la|le)\s+/i, '').replace(/^(car|moto|taxi|voiture|bike|okada|benskin)\s+/i, '').replace(/[.?!]+$/, '').trim();
  const from = clean(m[1]), to = clean(m[2]);
  if (from.length < 2 || to.length < 2) return null;
  const service = /\b(moto|bike|okada|benskin)\b/i.test(t) ? 'moto' : /\b(car|taxi|voiture)\b/i.test(t) ? 'standard' : undefined;
  return { from, to, service };
}

const choicesText = (list: Place[]) => list.map((p, i) => `${i + 1} ${p.name}`).join('\n');

export async function converse(opts: { channel: Channel; registered: boolean; name?: string | null; state: State; input: Input; backend: Backend; inbox?: boolean; cities?: string | null; emergency?: HelpNumber[] }): Promise<Reply> {
  const { channel, backend } = opts;
  const state: State = { ...opts.state };
  const text = (opts.input.text ?? '').trim();
  const n = norm(text);
  state.lang ??= detectLang(text);
  const L = T[state.lang];
  const canLocate = channel === 'whatsapp';
  const canErrand = channel === 'whatsapp' || channel === 'sms';
  const isUssd = channel === 'ussd';
  const menu = isUssd ? L.menuShort : L.menu;
  const reply = (t: string, s: State = state, end = false): Reply => ({ text: t, state: s, end });
  const home = (prefix = ''): Reply => reply(`${prefix ? `${prefix}\n` : ''}${menu}`, { lang: state.lang, name: state.name });

  try {
    if (/^(stop|quit|exit|quitter|arreter)$/.test(n)) return reply(L.bye, { lang: state.lang }, true);

    // --- Registration for numbers we don't know -------------------------------
    if (!opts.registered) {
      if (state.step === 'reg_name' && text.length >= 2 && !/^\d+$/.test(text)) {
        const name = text.replace(/\s+/g, ' ').slice(0, 60);
        return reply(L.terms(name.split(' ')[0], backend.termsUrl), { lang: state.lang, step: 'reg_terms', name });
      }
      if (state.step === 'reg_terms' && state.name) {
        if (/^(yes|oui|ok|1|y|o)$/.test(n)) {
          await backend.register(state.name, state.lang);
          return home(L.registered(state.name.split(' ')[0]));
        }
        return reply(L.termsAgain);
      }
      return reply(L.welcome, { lang: state.lang, step: 'reg_name' });
    }

    // --- Commands that work from anywhere -------------------------------------
    if (/^(menu|hi|hello|hey|bonjour|bonsoir|salut)$/.test(n) || (n === '' && !opts.input.location && !opts.input.items?.length && !state.step)) return home();
    if ((!state.step && n === '0') || /^(help|aide)$/.test(n)) return reply(L.help(opts.cities ?? '', helpLine(opts.emergency ?? CAMEROON, state.lang === 'fr')), { lang: state.lang });
    if (/^(agent|human|humain|conseiller)$/.test(n)) {
      await backend.callBack?.();
      return reply(L.agent, { lang: state.lang, ...(opts.inbox ? { human: true } : {}) }, isUssd);
    }
    // In the menu, 2 and 3 mean "my trip" and "cancel"; the words work anywhere.
    if ((!state.step && n === '2') || /^(status|statut|my trip|ma course)$/.test(n)) {
      const s = await backend.status();
      return reply(s ? L.status(s) : L.noTrip, { lang: state.lang }, isUssd);
    }
    if ((!state.step && n === '3') || /^(cancel|annuler)$/.test(n)) {
      const r = await backend.cancel();
      return reply(r.cancelled ? L.cancelled : r.fee ? L.cancelFee(r.fee) : L.nothingToCancel, { lang: state.lang }, isUssd);
    }

    // --- Errands (WhatsApp / SMS) -------------------------------------------------
    const eb = canErrand ? backend.errands : undefined;
    if (eb) {
      if ((!state.step && n === '5') || /^(my errand|ma commande|mes courses|commande)$/.test(n)) {
        const st = await eb.status();
        return reply(st ? L.eStatus(st) : L.eNoErrand, { lang: state.lang });
      }
      if (!state.step && /^(ok|valider|valide|approve|d'accord|daccord)$/.test(n)) {
        const r = await eb.approve();
        return reply(r ? L.eApproved(r.charged) : L.eNothingToApprove, { lang: state.lang });
      }
      if (/^(gaz|gas)$/.test(n)) return await catalogStep('gas');
      if (/^(eau|water)$/.test(n)) return await catalogStep('water');
      if ((!state.step && n === '4') || /^(courses|errand|errands|shopping|marche)$/.test(n)) {
        return reply(L.eAsk(canLocate), { lang: state.lang, name: state.name, step: 'e_list' });
      }
      if (!state.step && opts.input.items?.length) state.step = 'e_list';
      const errandReply = await errandStep();
      if (errandReply) return errandReply;
    }

    // --- One-liner booking -------------------------------------------------------
    if (!state.step || state.step === 'pickup') {
      const one = parseOneLiner(text);
      if (one) {
        const [a, b] = await Promise.all([backend.findPlaces(one.from), backend.findPlaces(one.to)]);
        if (a.length && b.length) {
          state.pickup = a[0]; state.dest = b[0];
          return await priceStep(state, one.service);
        }
      }
    }

    // --- Step by step ------------------------------------------------------------
    if (!state.step) {
      if (/^(1|book|reserver|ride|course)$/.test(n)) return reply(L.askPickup(canLocate), { lang: state.lang, name: state.name, step: 'pickup' });
      if (opts.input.location) { state.step = 'pickup'; } else return home();
    }

    if (state.step === 'pickup' || state.step === 'dest') {
      const which = state.step;
      let place: Place | null = null;
      if (opts.input.location) {
        place = { name: opts.input.location.name || (state.lang === 'fr' ? 'Position partagée' : 'Shared location'), lat: opts.input.location.lat, lng: opts.input.location.lng };
      } else if (text) {
        const found = await backend.findPlaces(text);
        if (found.length === 1 || (found.length > 1 && norm(found[0].name) === n)) place = found[0];
        else if (found.length > 1) return reply(L.pick(choicesText(found)), { ...state, step: which === 'pickup' ? 'pickup_pick' : 'dest_pick', choices: found });
        else return reply(L.unknown(canLocate));
      } else return reply(which === 'pickup' ? L.askPickup(canLocate) : L.askDest);
      return await afterPlace(which, place);
    }

    if (state.step === 'pickup_pick' || state.step === 'dest_pick') {
      const which = state.step === 'pickup_pick' ? 'pickup' : 'dest';
      const i = Number(n) - 1;
      const chosen = Number.isInteger(i) && state.choices?.[i];
      if (chosen) return await afterPlace(which, chosen);
      return await converse({ ...opts, state: { ...state, step: which, choices: undefined } });
    }

    if (state.step === 'service' && state.pickup && state.dest && state.prices) {
      const service = /^(1|moto)$/.test(n) ? 'moto' : /^(2|car|voiture|taxi)$/.test(n) ? 'standard' : null;
      if (!service || state.prices[service] == null) return reply(L.choose(short(state.pickup), short(state.dest), 0, fmt(state.prices.moto), fmt(state.prices.standard)).replace(/ \(0 km\)/, ''));
      const b = await backend.book(service, state.pickup, state.dest);
      return reply(L.booked(L.svc[service], money(b.fare), b.pin ?? null), { lang: state.lang }, isUssd);
    }

    return home();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes('ACTIVE_RIDE')) return reply(L.activeRide, { lang: state.lang }, isUssd);
    if (msg.includes('INTERCITY')) return reply(L.intercity, { lang: state.lang }, isUssd);
    if (msg.includes('RESTRICTED')) return reply(L.restricted, { lang: state.lang }, true);
    if (state.step?.startsWith('e_')) return reply(L.eError(msg), { lang: state.lang });
    return reply(L.error, { lang: state.lang }, isUssd);
  }

  function fmt(v?: number) { return v == null ? undefined : money(v); }

  async function afterPlace(which: 'pickup' | 'dest', place: Place): Promise<Reply> {
    if (which === 'pickup') return reply(L.askDest, { ...state, pickup: place, choices: undefined, step: 'dest' });
    return await priceStep({ ...state, dest: place, choices: undefined });
  }

  async function priceStep(s: State, wanted?: 'moto' | 'standard'): Promise<Reply> {
    const q = await backend.quote(s.pickup!, s.dest!);
    if (wanted && q.prices[wanted] != null) {
      const b = await backend.book(wanted, s.pickup!, s.dest!);
      return reply(L.booked(L.svc[wanted], money(b.fare), b.pin ?? null), { lang: s.lang }, isUssd);
    }
    return reply(L.choose(short(s.pickup!), short(s.dest!), q.distance_km, fmt(q.prices.moto), fmt(q.prices.standard), q.busy_pct), { ...s, step: 'service', prices: q.prices });
  }

  async function catalogStep(kind: 'gas' | 'water'): Promise<Reply> {
    const list = await backend.errands!.catalog(kind);
    if (!list.length) return reply(L.eCatNone, { lang: state.lang });
    if (list.length === 1) return reply(`${L.eList(`${list[0].name}: ${money(list[0].price)}`)}\n${L.eAddr(canLocate)}`,
      { lang: state.lang, name: state.name, step: 'e_addr', errand: { kind: 'essentials', items: [{ name: list[0].name, qty: 1, unit: list[0].unit, catalog_id: list[0].id }] } });
    return reply(L.eCat(kind, list.map((c, i) => `${i + 1} ${c.name}: ${money(c.price)}`).join('\n')),
      { lang: state.lang, name: state.name, step: 'e_cat', errand: { kind: 'essentials', items: [], catalog: list } });
  }

  function itemsText(items: ErrandItem[]) {
    return items.map((i) => `• ${i.qty !== 1 || i.unit ? `${i.qty}${i.unit ? ` ${i.unit}` : ''} ` : ''}${i.name}`).join('\n');
  }

  function payload(e: NonNullable<State['errand']>) {
    return { kind: e.kind, items: e.items, address: e.place!.name, lat: e.place!.lat, lng: e.place!.lng, payment_method: e.pay ?? 'wallet' };
  }

  async function quoteStep(s: State): Promise<Reply> {
    const e = s.errand!;
    const q = await backend.errands!.quote(payload(e));
    const market = e.kind === 'market';
    if (!market && q.cash_allowed && !e.pay) return reply(`${L.eQuote(q, false)}\n${L.ePay}`, { ...s, step: 'e_pay', errand: { ...e, quote: q } });
    const pay = e.pay ?? 'wallet';
    const need = market ? q.hold : q.total_estimate;
    const low = pay === 'wallet' && q.wallet_balance < need;
    return reply(`${L.eQuote(q, market)}\n${low ? L.eLow(q.wallet_balance, need) : L.eConfirm}`, { ...s, step: 'e_confirm', errand: { ...e, pay, quote: q } });
  }

  async function errandStep(): Promise<Reply | null> {
    const eb = backend.errands!;
    const e = state.errand;
    if (state.step === 'e_list') {
      let items = opts.input.items ?? [];
      let hint: 'market' | 'gas' | 'water' = 'market';
      if (!items.length && text) ({ items, hint } = await eb.parseList(text));
      if (hint !== 'market' && items.length <= 2) return await catalogStep(hint);
      if (!items.length) return reply(L.eNone);
      return reply(`${L.eList(itemsText(items))}\n${L.eAddr(canLocate)}`, { ...state, step: 'e_addr', errand: { kind: 'market', items } });
    }
    if (state.step === 'e_cat' && e?.catalog) {
      const c = e.catalog[Number(n) - 1];
      if (!c) return reply(L.eCat('gas', e.catalog.map((x, i) => `${i + 1} ${x.name}: ${money(x.price)}`).join('\n')));
      return reply(L.eAddr(canLocate), { ...state, step: 'e_addr', errand: { kind: 'essentials', items: [{ name: c.name, qty: 1, unit: c.unit, catalog_id: c.id }] } });
    }
    if (state.step === 'e_addr' && e) {
      let place: Place | null = null;
      if (opts.input.location) place = { name: opts.input.location.name || (state.lang === 'fr' ? 'Position partagée' : 'Shared location'), lat: opts.input.location.lat, lng: opts.input.location.lng };
      else if (text) {
        const found = await backend.findPlaces(text);
        if (found.length === 1 || (found.length > 1 && norm(found[0].name) === n)) place = found[0];
        else if (found.length > 1) return reply(L.pick(choicesText(found)), { ...state, step: 'e_addr_pick', choices: found });
        else return reply(L.unknown(canLocate));
      } else return reply(L.eAddr(canLocate));
      return await quoteStep({ ...state, choices: undefined, errand: { ...e, place } });
    }
    if (state.step === 'e_addr_pick' && e) {
      const chosen = state.choices?.[Number(n) - 1];
      if (chosen) return await quoteStep({ ...state, choices: undefined, errand: { ...e, place: chosen } });
      state.step = 'e_addr'; state.choices = undefined;
      return await errandStep();
    }
    if (state.step === 'e_pay' && e) {
      const pay = n === '1' || /^(cash|especes|espece)$/.test(n) ? 'cash' : n === '2' || /^(wallet|portefeuille)$/.test(n) ? 'wallet' : null;
      if (!pay) return reply(L.ePay);
      return await quoteStep({ ...state, errand: { ...e, pay } });
    }
    if (state.step === 'e_confirm' && e?.place) {
      if (!/^(yes|oui|ok|y|o|1)$/.test(n)) return reply(L.eConfirm);
      try {
        const r = await eb.create(payload(e));
        return reply(L.ePlaced(r.code, r.delivery_code), { lang: state.lang });
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        if (m.includes('INSUFFICIENT_WALLET_BALANCE')) {
          const need = e.kind === 'market' ? e.quote?.hold ?? 0 : e.quote?.total_estimate ?? 0;
          return reply(L.eLow(e.quote?.wallet_balance ?? 0, need));
        }
        return reply(L.eError(m), { lang: state.lang });
      }
    }
    return null;
  }
}

// --- Phone calls (keypad only) ------------------------------------------------
export interface VoiceBackend { callBack?(): Promise<boolean>; status(): Promise<Status | null>; cancel(): Promise<{ cancelled: boolean; fee?: number }>; rebook(): Promise<{ fare: number; pin: string | null; pickup: string; destination: string } | null> }
export type VoiceAction = { say: string; getDigits?: boolean; dial?: string; hangup?: boolean };

const digitsSpaced = (s: string) => s.split('').join(' ');

export async function voiceMenu(digits: string | undefined, registered: boolean, b: VoiceBackend, agentNumber?: string): Promise<VoiceAction> {
  const menuText = 'Welcome to MboaExpress. Bienvenue chez MboaExpress. Press 1 for your trip. Press 2 to book your last trip again. Press 3 to cancel your trip. Press 0 to speak to our team. Press 9 for emergency numbers.';
  if (!digits) return { say: registered ? menuText : 'Welcome to MboaExpress. This number has no account yet. Send us a WhatsApp or SMS message to create one, or press 0 to speak to our team.', getDigits: true };
  try {
    switch (digits[0]) {
      case '1': {
        const s = await b.status();
        if (!s) return { say: 'You have no trip right now.', hangup: true };
        return { say: `Your trip from ${s.pickup.split(',')[0]} to ${s.destination.split(',')[0]} is ${STATUS_EN[s.status] ?? s.status}.${s.driver ? ` Your driver is ${s.driver}.` : ''}${s.pin ? ` Your trip PIN is ${digitsSpaced(s.pin)}.` : ''}`, hangup: true };
      }
      case '2': {
        const r = await b.rebook();
        if (!r) return { say: 'We could not find a previous trip to book again. Please book by WhatsApp or SMS.', hangup: true };
        return { say: `Booked from ${r.pickup.split(',')[0]} to ${r.destination.split(',')[0]}. The fare is ${r.fare} francs, in cash. ${r.pin ? `Your trip PIN is ${digitsSpaced(r.pin)}. We will send it by SMS too.` : 'Your trip PIN will come by SMS as soon as a driver accepts.'}`, hangup: true };
      }
      case '3': {
        const r = await b.cancel();
        return { say: r.cancelled ? 'Your trip is cancelled.' : r.fee ? `Your driver is on the way. Cancelling now costs ${r.fee} francs. Please open the app to confirm.` : 'There is no trip to cancel.', hangup: true };
      }
      case '0':
        if (agentNumber) return { say: 'Connecting you to our team.', dial: agentNumber };
        return { say: (await b.callBack?.()) ? 'Our team will call you back on this number.' : 'Our team cannot take your call now. Please send us a WhatsApp or SMS message with your name.', hangup: true };
      case '9':
        return { say: 'In an emergency, call the police on 1 1 7, or the gendarmerie on 1 1 3.', hangup: true };
      default:
        return { say: menuText, getDigits: true };
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes('ACTIVE_RIDE')) return { say: 'You already have a trip in progress. Press 1 on your next call to hear its status.', hangup: true };
    return { say: 'Sorry, something went wrong. Please try again later.', hangup: true };
  }
}

const xmlEscape = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

/** Africa's Talking voice XML. */
export function voiceXml(a: VoiceAction, callbackUrl: string): string {
  if (a.getDigits) return `<?xml version="1.0" encoding="UTF-8"?><Response><GetDigits timeout="20" numDigits="1" callbackUrl="${xmlEscape(callbackUrl)}"><Say>${xmlEscape(a.say)}</Say></GetDigits><Say>We did not get your choice. Goodbye.</Say></Response>`;
  if (a.dial) return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xmlEscape(a.say)}</Say><Dial phoneNumbers="${xmlEscape(a.dial)}" record="false" sequential="true"/></Response>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xmlEscape(a.say)}</Say></Response>`;
}

/** USSD text from Africa's Talking is cumulative ("1*Akwa*2"): the latest entry is what was just typed. */
export function ussdLatest(text: string): string {
  if (!text) return '';
  const parts = text.split('*');
  return parts[parts.length - 1] ?? '';
}

/** USSD screens hold about 160 characters. */
export function ussdScreen(r: Reply): string {
  const body = r.text.length > 182 ? `${r.text.slice(0, 179)}...` : r.text;
  return `${r.end ? 'END' : 'CON'} ${body}`;
}
