// One booking conversation for every channel: WhatsApp and SMS (free text),
// USSD (numbered menus, short screens) and phone calls (keypad digits).
// Pure logic: the Edge Functions pass a Backend that talks to the database,
// so this file is unit-tested without a network.
//
// Flow: register (new numbers: name, then accept the terms) -> menu ->
// pickup -> destination -> Moto or Car with server prices -> booked (PIN).
// One-liners work too: "moto from Akwa to Bonamoussadi".

export type Channel = 'whatsapp' | 'sms' | 'ussd' | 'voice';
export type Lang = 'en' | 'fr';

export interface Place { name: string; lat: number; lng: number }
export interface Status {
  status: string; pickup: string; destination: string; fare: number; driver?: string | null;
  vehicle?: string | null; pin?: string | null; active: boolean;
}
export interface Backend {
  findPlaces(text: string): Promise<Place[]>;
  quote(from: Place, to: Place): Promise<{ distance_km: number; prices: Record<string, number> }>;
  book(service: 'moto' | 'standard', from: Place, to: Place): Promise<{ fare: number; pin: string | null }>;
  status(): Promise<Status | null>;
  cancel(): Promise<{ cancelled: boolean }>;
  register(name: string): Promise<void>;
}
export interface State {
  step?: 'reg_name' | 'reg_terms' | 'pickup' | 'pickup_pick' | 'dest' | 'dest_pick' | 'service';
  lang?: Lang;
  name?: string;
  pickup?: Place;
  dest?: Place;
  choices?: Place[];
  prices?: Record<string, number>;
  service?: 'moto' | 'standard';
}
export interface Input { text?: string; location?: { lat: number; lng: number; name?: string } }
export interface Reply { text: string; end?: boolean; state: State }

export const TERMS_URL = 'https://mboaexpress.cm/terms';

const T = {
  en: {
    welcome: 'Welcome to MboaExpress! To book rides by message, reply with your full name.',
    terms: (n: string) => `Thanks ${n}. Reply YES to accept our terms of use and privacy policy (${TERMS_URL}). Your data is protected under Law No. 2024/017.`,
    termsAgain: 'Please reply YES to accept the terms, or STOP to leave.',
    registered: (n: string) => `Your account is ready, ${n}.`,
    menu: 'Reply:\n1 Book a ride\n2 My trip\n3 Cancel my trip\n0 Help',
    menuShort: '1 Book a ride\n2 My trip\n3 Cancel trip\n0 Help',
    askPickup: (loc: boolean) => `Where are you? Type a landmark or neighbourhood${loc ? ', or send your location (📎 > Location)' : ''}.`,
    askDest: 'Where are you going?',
    pick: (list: string) => `Which one?\n${list}\nOr type another place.`,
    unknown: (loc: boolean) => `I don't know that place. Try a well-known landmark nearby${loc ? ' or send your location' : ''}.`,
    choose: (from: string, to: string, km: number, moto?: string, car?: string) => `${from} → ${to} (${km} km)\n${moto ? `1 Moto: ${moto}\n` : ''}${car ? `2 Car: ${car}\n` : ''}Pay cash to the driver. Reply 1 or 2.`,
    booked: (svc: string, fare: string, pin: string) => `Booked! Your ${svc} is on its way soon. Fare ${fare} (cash).\nTrip PIN: ${pin}. Give it to the driver only at pickup.\nReply 2 to follow your trip, 3 to cancel.`,
    noTrip: 'You have no trip right now. Reply 1 to book.',
    status: (s: Status) => s.active
      ? `${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]}: ${STATUS_EN[s.status] ?? s.status}.${s.driver ? ` Driver ${s.driver}${s.vehicle ? `, ${s.vehicle}` : ''}.` : ''}${s.pin ? ` PIN ${s.pin}.` : ''}`
      : `Your last trip (${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]}) is ${STATUS_EN[s.status] ?? s.status}. Reply 1 to book again.`,
    cancelled: 'Your trip is cancelled.',
    nothingToCancel: 'There is no trip to cancel.',
    help: 'MboaExpress books moto and car rides in Douala and Yaoundé.\nEmergency: police 117, gendarmerie 113.\nHelp: reply "agent" to have our team call you back.',
    agent: 'Our team will contact you on this number.',
    activeRide: 'You already have a trip in progress. Reply 2 to follow it or 3 to cancel it.',
    intercity: 'For trips between cities, please book in the app or call us.',
    restricted: 'Your account cannot book right now. Please contact support.',
    error: 'Sorry, something went wrong. Please try again in a moment.',
    bye: 'Goodbye! Message us any time to book.',
    svc: { moto: 'moto', standard: 'car' },
  },
  fr: {
    welcome: 'Bienvenue chez MboaExpress ! Pour réserver par message, répondez avec votre nom complet.',
    terms: (n: string) => `Merci ${n}. Répondez OUI pour accepter nos conditions d'utilisation et notre politique de confidentialité (${TERMS_URL}). Vos données sont protégées par la loi n° 2024/017.`,
    termsAgain: 'Répondez OUI pour accepter les conditions, ou STOP pour quitter.',
    registered: (n: string) => `Votre compte est prêt, ${n}.`,
    menu: 'Répondez :\n1 Réserver une course\n2 Ma course\n3 Annuler ma course\n0 Aide',
    menuShort: '1 Réserver\n2 Ma course\n3 Annuler\n0 Aide',
    askPickup: (loc: boolean) => `Où êtes-vous ? Écrivez un lieu connu ou un quartier${loc ? ', ou envoyez votre position (📎 > Position)' : ''}.`,
    askDest: 'Où allez-vous ?',
    pick: (list: string) => `Lequel ?\n${list}\nOu écrivez un autre lieu.`,
    unknown: (loc: boolean) => `Je ne connais pas ce lieu. Essayez un lieu connu à proximité${loc ? ' ou envoyez votre position' : ''}.`,
    choose: (from: string, to: string, km: number, moto?: string, car?: string) => `${from} → ${to} (${km} km)\n${moto ? `1 Moto : ${moto}\n` : ''}${car ? `2 Voiture : ${car}\n` : ''}Paiement en espèces au chauffeur. Répondez 1 ou 2.`,
    booked: (svc: string, fare: string, pin: string) => `Réservé ! Votre ${svc} arrive bientôt. Prix ${fare} (espèces).\nCode de course : ${pin}. Donnez-le au chauffeur seulement à la prise en charge.\nRépondez 2 pour suivre la course, 3 pour annuler.`,
    noTrip: "Vous n'avez pas de course en ce moment. Répondez 1 pour réserver.",
    status: (s: Status) => s.active
      ? `${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]} : ${STATUS_FR[s.status] ?? s.status}.${s.driver ? ` Chauffeur ${s.driver}${s.vehicle ? `, ${s.vehicle}` : ''}.` : ''}${s.pin ? ` Code ${s.pin}.` : ''}`
      : `Votre dernière course (${s.pickup.split(',')[0]} → ${s.destination.split(',')[0]}) est ${STATUS_FR[s.status] ?? s.status}. Répondez 1 pour réserver.`,
    cancelled: 'Votre course est annulée.',
    nothingToCancel: "Il n'y a pas de course à annuler.",
    help: 'MboaExpress réserve des motos et voitures à Douala et Yaoundé.\nUrgence : police 117, gendarmerie 113.\nAide : répondez « agent » pour être rappelé par notre équipe.',
    agent: 'Notre équipe vous contactera sur ce numéro.',
    activeRide: 'Vous avez déjà une course en cours. Répondez 2 pour la suivre ou 3 pour l’annuler.',
    intercity: "Pour un trajet entre deux villes, réservez dans l'application ou appelez-nous.",
    restricted: 'Votre compte ne peut pas réserver pour le moment. Contactez le support.',
    error: 'Désolé, un problème est survenu. Réessayez dans un instant.',
    bye: 'Au revoir ! Écrivez-nous quand vous voulez pour réserver.',
    svc: { moto: 'moto', standard: 'voiture' },
  },
};
const STATUS_EN: Record<string, string> = { searching: 'looking for a driver', accepted: 'driver on the way', arrived: 'driver has arrived', in_progress: 'trip in progress', completed: 'completed', cancelled: 'cancelled' };
const STATUS_FR: Record<string, string> = { searching: 'recherche d’un chauffeur', accepted: 'chauffeur en route', arrived: 'chauffeur arrivé', in_progress: 'course en cours', completed: 'terminée', cancelled: 'annulée' };

const FR_HINT = /\b(bonjour|bonsoir|salut|je|veux|vers|réserver|reserver|voiture|aller|oui|merci|svp|stp|course|annuler)\b/i;
export const detectLang = (text: string): Lang => (FR_HINT.test(text) ? 'fr' : 'en');

const money = (n: number) => `${n.toLocaleString('fr-FR').replace(/ | /g, ' ')} FCFA`;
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

export async function converse(opts: { channel: Channel; registered: boolean; name?: string | null; state: State; input: Input; backend: Backend }): Promise<Reply> {
  const { channel, backend } = opts;
  const state: State = { ...opts.state };
  const text = (opts.input.text ?? '').trim();
  const n = norm(text);
  state.lang ??= detectLang(text);
  const L = T[state.lang];
  const canLocate = channel === 'whatsapp';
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
        return reply(L.terms(name.split(' ')[0]), { lang: state.lang, step: 'reg_terms', name });
      }
      if (state.step === 'reg_terms' && state.name) {
        if (/^(yes|oui|ok|1|y|o)$/.test(n)) {
          await backend.register(state.name);
          return home(L.registered(state.name.split(' ')[0]));
        }
        return reply(L.termsAgain);
      }
      return reply(L.welcome, { lang: state.lang, step: 'reg_name' });
    }

    // --- Commands that work from anywhere -------------------------------------
    if (/^(menu|hi|hello|hey|bonjour|bonsoir|salut)$/.test(n) || (n === '' && !opts.input.location && !state.step)) return home();
    if ((!state.step && n === '0') || /^(help|aide)$/.test(n)) return reply(L.help, { lang: state.lang });
    if (/^(agent|human|humain|conseiller)$/.test(n)) return reply(L.agent, { lang: state.lang }, isUssd);
    // In the menu, 2 and 3 mean "my trip" and "cancel"; the words work anywhere.
    if ((!state.step && n === '2') || /^(status|statut|my trip|ma course)$/.test(n)) {
      const s = await backend.status();
      return reply(s ? L.status(s) : L.noTrip, { lang: state.lang }, isUssd);
    }
    if ((!state.step && n === '3') || /^(cancel|annuler)$/.test(n)) {
      const r = await backend.cancel();
      return reply(r.cancelled ? L.cancelled : L.nothingToCancel, { lang: state.lang }, isUssd);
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
      return reply(L.booked(L.svc[service], money(b.fare), b.pin ?? '----'), { lang: state.lang }, isUssd);
    }

    return home();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes('ACTIVE_RIDE')) return reply(L.activeRide, { lang: state.lang }, isUssd);
    if (msg.includes('INTERCITY')) return reply(L.intercity, { lang: state.lang }, isUssd);
    if (msg.includes('RESTRICTED')) return reply(L.restricted, { lang: state.lang }, true);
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
      return reply(L.booked(L.svc[wanted], money(b.fare), b.pin ?? '----'), { lang: s.lang }, isUssd);
    }
    return reply(L.choose(short(s.pickup!), short(s.dest!), q.distance_km, fmt(q.prices.moto), fmt(q.prices.standard)), { ...s, step: 'service', prices: q.prices });
  }
}

// --- Phone calls (keypad only) ------------------------------------------------
export interface VoiceBackend { status(): Promise<Status | null>; cancel(): Promise<{ cancelled: boolean }>; rebook(): Promise<{ fare: number; pin: string | null; pickup: string; destination: string } | null> }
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
        return { say: `Booked from ${r.pickup.split(',')[0]} to ${r.destination.split(',')[0]}. The fare is ${r.fare} francs, in cash. Your trip PIN is ${digitsSpaced(r.pin ?? '')}. We will send it by SMS too.`, hangup: true };
      }
      case '3': {
        const r = await b.cancel();
        return { say: r.cancelled ? 'Your trip is cancelled.' : 'There is no trip to cancel.', hangup: true };
      }
      case '0':
        return agentNumber ? { say: 'Connecting you to our team.', dial: agentNumber } : { say: 'Our team will call you back on this number.', hangup: true };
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
