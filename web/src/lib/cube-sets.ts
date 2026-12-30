// The subjects of the observatory: their measures, their words, their first charts and their made-up example.
import type { Cell, Sums } from './cube';

export type SetKey = 'trips' | 'money' | 'people' | 'papers' | 'coaches' | 'buses' | 'payouts' | 'training' | 'errands' | 'shops' | 'content' | 'offers' | 'security' | 'surveys' | 'reviews' | 'complaints';
export interface Measure { key: string; label: string; kind: 'count' | 'money' | 'pct' | 'min' | 'score' | 'hours'; of: (s: Sums) => number | null; /** A rate: made of these sums, so it is never added up. */ needs?: string[]; /** Less is better. */ low?: boolean; words: string }
export type ChartKind = 'river' | 'dial' | 'week' | 'bars' | 'flow' | 'map' | 'ring';
export interface ChartSpec { kind: ChartKind; dim?: string; to?: string; title: string; wide?: boolean }
export interface CubeSet {
  title: string; measures: Measure[]; about: Record<string, string>; dims: Record<string, string>; /** Shown as they are: names of places and shops. */ names?: string[]; charts: ChartSpec[]; days?: number;
  sample: Record<string, [Cell, number][] | true>; sampleRows?: number; make: (o: Record<string, Cell>, r: () => number) => Record<string, number>;
}
const div = (a: number, b: number, k = 1) => (b > 0 ? (a / b) * k : null);
const count = (key: string, label: string, words: string): Measure => ({ key, label, kind: 'count', of: (s) => s[key] ?? 0, words });
const money = (key: string, label: string, words: string): Measure => ({ key, label, kind: 'money', of: (s) => s[key] ?? 0, words });
const share = (key: string, label: string, a: string, b: string, words: string, low = false): Measure => ({ key, label, kind: 'pct', of: (s) => div(s[a], s[b], 100), needs: [a, b], low, words });
const T: Record<string, string> = { day: 'Day', hour: 'Hour', dow: 'Day of the week' };
const PLACES: [Cell, number][] = [['Akwa', 20], ['Bonamoussadi', 17], ['Bonapriso', 12], ['Deïdo', 11], ['Makepe', 10], ['Bonabéri', 8], ['Ndokoti', 9], ['Logbessou', 5], ['Airport', 5], ['New Bell', 4]];
const SERVICES: [Cell, number][] = [['standard', 34], ['moto', 31], ['coride', 16], ['private_driver', 6], ['airport', 6], ['intercity', 4], ['deluxe', 3]];
const PAY: [Cell, number][] = [['Cash', 52], ['MTN MoMo', 20], ['Orange Money', 14], ['Wallet', 10], ['Card', 4]];
const PRICE: Record<string, number> = { moto: 700, standard: 1900, coride: 550, private_driver: 3400, airport: 6200, intercity: 26000, deluxe: 14000 };

export const SETS: Record<SetKey, CubeSet> = {
  trips: {
    title: 'Trips', dims: { ...T, service: 'Service', vehicle: 'Vehicle', payment: 'Payment', status: 'Result', reason: 'Why it was lost', from: 'From', to: 'To', channel: 'Booked by' }, names: ['from', 'to'],
    about: { n: 'requests', done: 'completed trips', lost: 'cancelled or without a driver', fare: 'price of completed trips', commission: 'share of MboaExpress', discount: 'discounts paid by MboaExpress', wait: 'minutes between the request and the driver, added up', waited: 'requests with a known wait', km: 'kilometres' },
    measures: [count('n', 'Requests', 'request demand demande'), money('fare', 'Fares', 'fare revenue money sales prix recette chiffre montant argent'), money('commission', 'Our share', 'commission share income part revenu'), share('rate', 'Completed', 'done', 'n', 'completion success reussite terminee'), share('lost', 'Lost', 'lost', 'n', 'lost cancel cancelled annule perdu', true),
      { key: 'wait', label: 'Wait for a driver', kind: 'min', of: (s) => div(s.wait, s.waited), needs: ['wait', 'waited'], low: true, words: 'wait waiting attente' }, { key: 'avg', label: 'Average fare', kind: 'money', of: (s) => div(s.fare, s.done), needs: ['fare', 'done'], words: 'average panier moyen moyenne' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'dial', title: 'Around the clock' }, { kind: 'bars', dim: 'service', title: 'Services' }, { kind: 'flow', dim: 'from', to: 'to', title: 'From where to where', wide: true }, { kind: 'map', dim: 'service', title: 'Volume and quality' }, { kind: 'week', title: 'The week, hour by hour', wide: true }, { kind: 'ring', dim: 'payment', title: 'Payments' }, { kind: 'bars', dim: 'from', title: 'Departures' }, { kind: 'bars', dim: 'reason', title: 'Why requests are lost' }],
    sample: { day: true, hour: true, service: SERVICES, vehicle: [['car', 1]], payment: PAY, status: [['completed', 80], ['cancelled', 20]], reason: [[null, 1]], from: PLACES, to: PLACES, channel: [['app', 80], ['whatsapp', 14], ['ussd', 6]] },
    make: (o, r) => {
      const bad = (o.hour as number) >= 21 || o.from === 'Logbessou' ? 0.3 : 0; if (r() < bad) o.status = 'cancelled';
      o.vehicle = o.service === 'moto' ? 'moto' : ['private_driver', 'deluxe'].includes(String(o.service)) ? 'private' : 'car';
      const lost = o.status === 'cancelled', n = 1 + Math.floor(r() * 3); if (lost) o.reason = r() < (bad ? 0.75 : 0.45) ? 'No driver' : r() < 0.5 ? 'Before a driver' : r() < 0.5 ? 'After a driver' : 'Passenger absent';
      const fare = lost ? 0 : Math.round(((PRICE[String(o.service)] ?? 1500) * n * (0.7 + r() * 0.7)) / 50) * 50;
      return { n, done: lost ? 0 : n, lost: lost ? n : 0, fare, commission: Math.round(fare * 0.11), discount: r() < 0.1 ? Math.round(fare * 0.1) : 0, wait: lost ? 0 : Math.round(n * (3 + r() * 5 + (bad ? 6 : 0))), waited: lost ? 0 : n, km: Math.round(n * (3 + r() * 8)) };
    },
  },
  money: {
    title: 'Payments', dims: { ...T, method: 'Method', purpose: 'For what', status: 'Result', failure: 'Why it failed' },
    about: { n: 'payments', amount: 'amount', ok: 'paid', failed: 'failed' },
    measures: [money('amount', 'Amount', 'amount money montant argent'), count('n', 'Payments', 'payment paiement number nombre'), share('ok', 'Paid', 'ok', 'n', 'paid success reussi paye'), share('failed', 'Failed', 'failed', 'n', 'failed echec', true), { key: 'avg', label: 'Average payment', kind: 'money', of: (s) => div(s.amount, s.n), needs: ['amount', 'n'], words: 'average moyenne' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'ring', dim: 'method', title: 'Methods' }, { kind: 'map', dim: 'method', title: 'Volume and quality' }, { kind: 'bars', dim: 'failure', title: 'Why it failed' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'week', title: 'The week, hour by hour', wide: true }, { kind: 'bars', dim: 'purpose', title: 'For what' }],
    sample: { day: true, hour: true, method: PAY, purpose: [['ride', 70], ['topup', 16], ['errand', 10], ['gift', 4]], status: [['paid', 1]], failure: [[null, 1]] },
    make: (o, r) => { const n = 1 + Math.floor(r() * 3), bad = o.method === 'Orange Money' ? 0.2 : o.method === 'MTN MoMo' ? 0.09 : o.method === 'Card' ? 0.14 : 0, f = r() < bad; o.status = f ? 'failed' : r() < 0.03 ? 'waiting' : 'paid'; if (f) o.failure = r() < 0.5 ? 'Not enough money' : r() < 0.6 ? 'No answer on the phone' : 'Operator down'; return { n, amount: Math.round((n * (700 + r() * 3200)) / 50) * 50, ok: o.status === 'paid' ? n : 0, failed: f ? n : 0 }; },
  },
  people: {
    title: 'Passengers', days: 90, dims: { ...T, country: 'Country', language: 'Language', rides: 'Trips made', seen: 'Last trip', plan: 'Membership', came: 'How they came' },
    about: { n: 'people signed up', trips: 'completed trips', spent: 'paid for trips', back: 'people with two trips or more' },
    measures: [count('n', 'Sign-ups', 'signup people passenger inscription passager personne'), count('trips', 'Trips made', 'trip course'), money('spent', 'Spent', 'spent money depense argent'), share('back', 'Came back', 'back', 'n', 'back return loyal revenu fidele'), { key: 'avg', label: 'Trips per person', kind: 'score', of: (s) => div(s.trips, s.n), needs: ['trips', 'n'], words: 'average per moyenne' }],
    charts: [{ kind: 'river', title: 'Sign-ups over time', wide: true }, { kind: 'bars', dim: 'seen', title: 'Last trip' }, { kind: 'ring', dim: 'rides', title: 'Trips made' }, { kind: 'dial', title: 'When people sign up' }, { kind: 'map', dim: 'came', title: 'Volume and loyalty' }, { kind: 'bars', dim: 'plan', title: 'Memberships' }, { kind: 'bars', dim: 'country', title: 'Countries' }],
    sample: { day: true, hour: true, country: [['CM', 88], ['FR', 7], ['GD', 3], ['CI', 2]], language: [['French', 76], ['English', 24]], rides: [['0', 22], ['1', 24], ['2-5', 30], ['6-20', 18], ['20+', 6]], seen: [['This week', 30], ['This month', 24], ['Asleep', 24], ['Never travelled', 22]], plan: [['none', 90], ['club', 8], ['deluxe', 2]], came: [['Alone', 72], ['Invited', 28]] },
    make: (o, r) => { const n = 1 + Math.floor(r() * 3), k = { 0: 0, 1: 1, '2-5': 3, '6-20': 11, '20+': 27 }[String(o.rides)] ?? 0; if (k === 0) o.seen = 'Never travelled'; else if (o.seen === 'Never travelled') o.seen = 'This month'; const t = Math.round(k * n * (o.came === 'Invited' ? 1.3 : 1)); return { n, trips: t, spent: t * 1500, back: k > 1 ? n : 0 }; },
  },
  papers: {
    title: 'Papers of drivers', dims: { ...T, paper: 'Paper', state: 'State', expiry: 'End date', vehicle: 'Vehicle', country: 'Country' }, about: { n: 'papers' },
    measures: [count('n', 'Papers', 'paper document papier')],
    charts: [{ kind: 'bars', dim: 'expiry', title: 'When they end' }, { kind: 'ring', dim: 'state', title: 'State' }, { kind: 'bars', dim: 'paper', title: 'Papers' }, { kind: 'bars', dim: 'vehicle', title: 'Vehicles' }, { kind: 'bars', dim: 'country', title: 'Countries' }],
    sample: { day: true, paper: [['driving_licence', 20], ['vehicle_registration', 18], ['insurance', 18], ['technical_inspection', 16], ['transport_licence', 14], ['national_id', 14]], state: [['approved', 74], ['pending', 18], ['rejected', 8]], expiry: [['Expired', 9], ['Within 30 days', 13], ['Within 90 days', 18], ['Later', 52], ['No date', 8]], vehicle: [['car', 60], ['moto', 40]], country: [['CM', 96], ['GD', 4]] },
    make: () => ({ n: 1 }),
  },
  coaches: {
    title: 'Intercity buses', dims: { ...T, company: 'Company', from: 'From', to: 'To', class: 'Class', country: 'Country', status: 'State' }, names: ['company', 'from', 'to'], about: { n: 'departures a day', price: 'prices added up', minutes: 'minutes of travel added up' },
    measures: [count('n', 'Departures a day', 'departure bus depart'), { key: 'avg', label: 'Average price', kind: 'money', of: (s) => div(s.price, s.n), needs: ['price', 'n'], low: true, words: 'price prix tarif' }, { key: 'time', label: 'Average duration', kind: 'min', of: (s) => div(s.minutes, s.n), needs: ['minutes', 'n'], low: true, words: 'duration time duree temps' }],
    charts: [{ kind: 'flow', dim: 'from', to: 'to', title: 'From where to where', wide: true }, { kind: 'dial', title: 'Departures around the clock' }, { kind: 'bars', dim: 'company', title: 'Companies' }, { kind: 'map', dim: 'company', title: 'Departures and price' }, { kind: 'ring', dim: 'class', title: 'Classes' }],
    sampleRows: 260, sample: { hour: true, company: [['Example Voyages', 30], ['Littoral Express (example)', 26], ['Mont Cars (example)', 24], ['Wouri Lines (example)', 20]], from: [['Douala', 50], ['Yaoundé', 34], ['Bafoussam', 16]], to: [['Yaoundé', 40], ['Douala', 30], ['Bafoussam', 16], ['Kribi', 14]], class: [['VIP', 36], ['Classic', 64]], country: [['CM', 1]], status: [['published', 1]] },
    make: (o, r) => ({ n: 1, price: (o.class === 'VIP' ? 8000 : 4500) + Math.round(r() * 4) * 500, minutes: 220 + Math.round(r() * 90) }),
  },
  buses: {
    title: 'Bus lines', dims: { ...T, country: 'Country', zone: 'Zone', line: 'Line', status: 'State', every: 'How often' }, names: ['zone', 'line'], about: { lines: 'lines', buses: 'buses an hour', stops: 'stops', live: 'buses on the road now' },
    measures: [count('lines', 'Lines', 'line ligne'), count('stops', 'Stops', 'stop arret'), count('buses', 'Buses an hour', 'bus frequency frequence'), count('live', 'On the road now', 'live now direct maintenant')],
    charts: [{ kind: 'bars', dim: 'zone', title: 'Zones' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'bars', dim: 'line', title: 'Lines' }, { kind: 'ring', dim: 'every', title: 'How often' }, { kind: 'bars', dim: 'country', title: 'Countries' }],
    sampleRows: 200, sample: { hour: true, country: [['GD', 1]], zone: [['Zone 1', 30], ['Zone 2', 22], ['Zone 3', 18], ['Zone 5', 16], ['Zone 8', 14]], line: [['Line A (example)', 30], ['Line B (example)', 26], ['Line C (example)', 24], ['Line D (example)', 20]], status: [['published', 1]], every: [['Up to 15 min', 40], ['Up to 30 min', 38], ['More than 30 min', 22]] },
    make: (o, r) => ({ lines: r() < 0.06 ? 1 : 0, buses: 1 + Math.floor(r() * 4), stops: r() < 0.06 ? 8 + Math.floor(r() * 9) : 0, live: r() < 0.05 ? 1 : 0 }),
  },
  payouts: {
    title: 'Payouts to drivers', dims: { ...T, operator: 'Operator', status: 'State', delay: 'Paid within' }, about: { n: 'payouts', amount: 'amount', hours: 'hours before payment, added up', done: 'payouts answered' },
    measures: [money('amount', 'Amount', 'amount montant argent'), count('n', 'Payouts', 'payout retrait'), { key: 'wait', label: 'Hours to pay', kind: 'hours', of: (s) => div(s.hours, s.done), needs: ['hours', 'done'], low: true, words: 'delay wait hours attente delai' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'bars', dim: 'delay', title: 'Paid within' }, { kind: 'ring', dim: 'operator', title: 'Operators' }, { kind: 'dial', title: 'When drivers ask' }, { kind: 'bars', dim: 'status', title: 'State' }],
    sample: { day: true, hour: true, operator: [['MTN MoMo', 62], ['Orange Money', 38]], status: [['paid', 84], ['requested', 11], ['rejected', 5]], delay: [['Under 4 hours', 48], ['Same day', 36], ['More than a day', 16]] },
    make: (o, r) => { if (o.status === 'requested') o.delay = 'Waiting'; const h = { 'Under 4 hours': 2, 'Same day': 11, 'More than a day': 34 }[String(o.delay)] ?? 0; return { n: 1, amount: 1000 + Math.round(r() * 60) * 500, hours: Math.round(h * (0.7 + r() * 0.6)), done: o.status === 'requested' ? 0 : 1 }; },
  },
  training: {
    title: 'Training of drivers', dims: { ...T, module: 'Lesson', state: 'State', vehicle: 'Vehicle' }, about: { n: 'drivers', attempts: 'attempts', score: 'best scores added up' },
    measures: [count('n', 'Drivers', 'driver chauffeur'), count('attempts', 'Attempts', 'attempt essai'), { key: 'avg', label: 'Average score', kind: 'score', of: (s) => (s.attempts > 0 ? div(s.score, s.n) : null), needs: ['score', 'n'], words: 'score note' }],
    charts: [{ kind: 'ring', dim: 'state', title: 'State' }, { kind: 'bars', dim: 'module', title: 'Lessons' }, { kind: 'map', dim: 'module', title: 'Drivers and score' }, { kind: 'bars', dim: 'vehicle', title: 'Vehicles' }],
    sample: { day: true, module: [['Road safety', 24], ['Welcome and service', 22], ['Passenger privacy', 18], ['SOS and accidents', 20], ['Using the app', 16]], state: [['Certified', 48], ['Started', 22], ['Not started', 30]], vehicle: [['car', 58], ['moto', 42]] },
    make: (o, r) => ({ n: 1, attempts: o.state === 'Not started' ? 0 : 1 + Math.floor(r() * 2), score: o.state === 'Not started' ? 0 : 60 + Math.round(r() * 40) }),
  },
  errands: {
    title: 'Errands', dims: { ...T, kind: 'Errand', status: 'Result', payment: 'Payment', zone: 'District', channel: 'Booked by' }, names: ['zone'],
    about: { n: 'requests', done: 'delivered', lost: 'cancelled', spent: 'paid by customers', fees: 'delivery and service fees', commission: 'share of MboaExpress', minutes: 'minutes to deliver, added up', timed: 'deliveries with a known time' },
    measures: [count('n', 'Requests', 'request demande course'), money('spent', 'Spent', 'spent money sales montant argent'), money('fees', 'Fees', 'fee frais'), money('commission', 'Our share', 'commission share part'), share('rate', 'Delivered', 'done', 'n', 'delivered success livre'), share('lost', 'Lost', 'lost', 'n', 'lost cancel annule perdu', true), { key: 'time', label: 'Minutes to deliver', kind: 'min', of: (s) => div(s.minutes, s.timed), needs: ['minutes', 'timed'], low: true, words: 'time wait minutes temps delai' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'bars', dim: 'kind', title: 'Errands' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'map', dim: 'kind', title: 'Volume and quality' }, { kind: 'week', title: 'The week, hour by hour', wide: true }, { kind: 'bars', dim: 'zone', title: 'Districts' }, { kind: 'ring', dim: 'payment', title: 'Payments' }],
    sample: { day: true, hour: true, kind: [['market', 30], ['shop', 34], ['essentials', 22], ['moving', 5], ['delivery', 9]], status: [['delivered', 86], ['cancelled', 14]], payment: [['Wallet', 40], ['Cash', 60]], zone: PLACES, channel: [['app', 86], ['whatsapp', 14]] },
    make: (o, r) => { const n = 1 + Math.floor(r() * 2), ok = o.status !== 'cancelled', s = ok ? Math.round((n * (o.kind === 'moving' ? 38000 : 6500) * (0.6 + r() * 0.8)) / 50) * 50 : 0; return { n, done: ok ? n : 0, lost: ok ? 0 : n, spent: s, fees: Math.round(s * 0.2), commission: Math.round(s * 0.05), minutes: ok ? Math.round(n * (38 + r() * 45 + (o.kind === 'market' ? 30 : 0))) : 0, timed: ok ? n : 0 }; },
  },
  shops: {
    title: 'Partner shops', dims: { ...T, shop: 'Shop', category: 'Kind of shop', city: 'City', status: 'State' }, names: ['shop', 'city'], about: { orders: 'orders', sales: 'sales of the shops', commission: 'share of MboaExpress', lost: 'cancelled orders', shops: 'shops' },
    measures: [count('orders', 'Orders', 'order commande'), money('sales', 'Sales', 'sales money vente argent'), money('commission', 'Our share', 'commission share part'), share('lost', 'Lost', 'lost', 'orders', 'lost cancel annule perdu', true), count('shops', 'Shops', 'shop boutique partner partenaire'), { key: 'avg', label: 'Average basket', kind: 'money', of: (s) => div(s.sales, s.orders - s.lost), needs: ['sales', 'orders', 'lost'], words: 'average basket panier moyenne' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'bars', dim: 'shop', title: 'Shops' }, { kind: 'map', dim: 'shop', title: 'Orders and quality' }, { kind: 'ring', dim: 'category', title: 'Kinds of shops' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'bars', dim: 'city', title: 'Cities' }],
    sample: { day: true, hour: true, shop: [['Bakery (example)', 28], ['Restaurant (example)', 30], ['Grocery (example)', 20], ['Pharmacy (example)', 12], ['Drinks (example)', 10]], category: [['bakery', 1]], city: [['Douala', 82], ['Yaoundé', 18]], status: [['active', 1]] },
    make: (o, r) => { o.category = { 'Bakery (example)': 'bakery', 'Restaurant (example)': 'restaurant', 'Grocery (example)': 'grocery', 'Pharmacy (example)': 'pharmacy', 'Drinks (example)': 'drinks' }[String(o.shop)] ?? 'bakery'; const n = 1 + Math.floor(r() * 2), bad = r() < (o.shop === 'Grocery (example)' ? 0.26 : 0.09), s = bad ? 0 : Math.round((n * (2500 + r() * 6500)) / 50) * 50; return { orders: n, sales: s, commission: Math.round(s * 0.12), lost: bad ? n : 0, shops: r() < 0.004 ? 1 : 0 }; },
  },
  content: {
    title: 'Content', dims: { ...T, country: 'Country', kind: 'Kind', status: 'State', words: 'Languages', for: 'For whom', season: 'When' }, about: { n: 'contents' }, measures: [count('n', 'Contents', 'content contenu')],
    charts: [{ kind: 'bars', dim: 'country', title: 'Countries' }, { kind: 'ring', dim: 'status', title: 'State' }, { kind: 'bars', dim: 'kind', title: 'Kinds' }, { kind: 'bars', dim: 'words', title: 'Languages' }, { kind: 'ring', dim: 'for', title: 'For whom' }],
    sampleRows: 90, sample: { country: [['CM', 40], ['GD', 20], ['BB', 14], ['CI', 14], ['BF', 12]], kind: [['faq', 50], ['place', 22], ['event', 14], ['card', 14]], status: [['published', 60], ['draft', 40]], words: [['French and English', 80], ['English only', 20]], for: [['everyone', 60], ['customer', 26], ['driver', 14]], season: [['All year', 80], ['Season', 20]] },
    make: () => ({ n: 1 }),
  },
  offers: {
    title: 'Offers used', dims: { ...T, offer: 'Offer', service: 'Service', state: 'State', zone: 'District' }, names: ['zone'], about: { n: 'uses', given: 'paid by MboaExpress', fare: 'full price of these trips' },
    measures: [money('given', 'Given', 'given cost cout donne depense'), count('n', 'Uses', 'use utilisation'), money('fare', 'Trips brought', 'fare sales course'), { key: 'cost', label: 'Cost for 100 of trips', kind: 'pct', of: (s) => div(s.given, s.fare, 100), needs: ['given', 'fare'], low: true, words: 'rate cost percent taux' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'bars', dim: 'offer', title: 'Offers' }, { kind: 'map', dim: 'offer', title: 'Uses and cost' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'ring', dim: 'service', title: 'Services' }, { kind: 'bars', dim: 'zone', title: 'Districts' }],
    sample: { day: true, hour: true, offer: [['First trip', 34], ['Points', 26], ['Loyal passenger', 18], ['Birthday gift', 6], ['Quiet hours', 16]], service: SERVICES.slice(0, 3), state: [['used', 92], ['held', 8]], zone: PLACES },
    make: (o, r) => { const f = Math.round((900 + r() * 2400) / 50) * 50, k = { 'First trip': 0.2, Points: 0.3, 'Loyal passenger': 0.2, 'Birthday gift': 0.75, 'Quiet hours': 0.05 }[String(o.offer)] ?? 0.2; return { n: 1, given: Math.round((f * k) / 50) * 50, fare: f }; },
  },
  security: {
    title: 'Security events', dims: { ...T, kind: 'Event', severity: 'Severity', source: 'Source', status: 'State' }, about: { n: 'events', open: 'events still open' },
    measures: [count('n', 'Events', 'event evenement alerte'), { ...count('open', 'Still open', 'open ouvert'), low: true }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'bars', dim: 'kind', title: 'Events' }, { kind: 'ring', dim: 'severity', title: 'Severity' }, { kind: 'week', title: 'The week, hour by hour', wide: true }, { kind: 'dial', title: 'Around the clock' }, { kind: 'bars', dim: 'source', title: 'Source' }],
    sample: { day: true, hour: true, kind: [['admin_action', 30], ['suspicious_activity', 24], ['payment_anomaly', 16], ['fraud_scam', 12], ['account_takeover_risk', 8], ['policy_violation', 10]], severity: [['low', 52], ['medium', 30], ['high', 14], ['critical', 4]], source: [['audit', 40], ['rule', 40], ['app', 20]], status: [['resolved', 80], ['open', 20]] },
    make: (o, r) => ({ n: 1 + Math.floor(r() * 2), open: o.status === 'open' ? 1 : 0 }),
  },
  surveys: {
    title: 'Surveys', days: 90, dims: { ...T, survey: 'Survey', role: 'Who', group: 'Opinion', words: 'Comment' }, about: { n: 'answers', score: 'scores added up', fans: 'scores of 9 or 10', critics: 'scores of 6 or less' },
    measures: [{ key: 'nps', label: 'Recommendation score', kind: 'score', of: (s) => (s.n > 0 ? ((s.fans - s.critics) / s.n) * 100 : null), needs: ['fans', 'critics', 'n'], words: 'nps recommendation score' }, count('n', 'Answers', 'answer reponse'), { key: 'avg', label: 'Average score', kind: 'score', of: (s) => div(s.score, s.n), needs: ['score', 'n'], words: 'average moyenne note' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'ring', dim: 'group', title: 'Opinions' }, { kind: 'bars', dim: 'role', title: 'Who' }, { kind: 'map', dim: 'role', title: 'Answers and score' }, { kind: 'bars', dim: 'survey', title: 'Surveys' }],
    sample: { day: true, survey: [['pulse-2026-q4', 1]], role: [['customer', 66], ['driver', 26], ['partner', 8]], group: [['Fans', 52], ['Neutral', 30], ['Critics', 18]], words: [['With a comment', 40], ['Score only', 60]] },
    make: (o, r) => ({ n: 1, score: o.group === 'Fans' ? 9 + Math.round(r()) : o.group === 'Neutral' ? 7 + Math.round(r()) : 2 + Math.round(r() * 4), fans: o.group === 'Fans' ? 1 : 0, critics: o.group === 'Critics' ? 1 : 0 }),
  },
  reviews: {
    title: 'Ratings of trips', dims: { ...T, kind: 'For what', stars: 'Stars', words: 'Comment' }, about: { n: 'ratings', stars_sum: 'stars added up', punctual: 'on time, added up', courtesy: 'welcome, added up', driving: 'driving, added up', vehicle_note: 'vehicle, added up', noted: 'ratings with details' },
    measures: [{ key: 'avg', label: 'Average rating', kind: 'score', of: (s) => div(s.stars_sum, s.n), needs: ['stars_sum', 'n'], words: 'average rating note moyenne' }, count('n', 'Ratings', 'rating avis'), { key: 'punctual', label: 'On time', kind: 'score', of: (s) => div(s.punctual, s.noted), needs: ['punctual', 'noted'], words: 'time ponctuel' }, { key: 'driving', label: 'Safe driving', kind: 'score', of: (s) => div(s.driving, s.noted), needs: ['driving', 'noted'], words: 'driving conduite' }, { key: 'vehicle_note', label: 'Clean vehicle', kind: 'score', of: (s) => div(s.vehicle_note, s.noted), needs: ['vehicle_note', 'noted'], words: 'vehicle clean propre' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'bars', dim: 'stars', title: 'Stars' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'week', title: 'The week, hour by hour', wide: true }, { kind: 'ring', dim: 'kind', title: 'For what' }],
    sample: { day: true, hour: true, kind: [['ride', 84], ['errand', 16]], stars: [['5', 58], ['4', 26], ['3', 9], ['2', 4], ['1', 3]], words: [['With a comment', 34], ['Score only', 66]] },
    make: (o, r) => { const v = Number(o.stars ?? 4), k = () => Math.max(1, Math.min(5, v + Math.round(r() * 1.4 - 0.7))); return { n: 1, stars_sum: v, punctual: k(), courtesy: k(), driving: k(), vehicle_note: k(), noted: 1 }; },
  },
  complaints: {
    title: 'Complaints', dims: { ...T, category: 'Subject', priority: 'Priority', route: 'Sent to', sentiment: 'Mood', status: 'State' }, about: { n: 'complaints', open: 'not answered yet', hours: 'hours before an answer, added up', solved: 'answered' },
    measures: [count('n', 'Complaints', 'complaint reclamation litige'), { ...count('open', 'Still open', 'open ouvert'), low: true }, { key: 'wait', label: 'Hours to answer', kind: 'hours', of: (s) => div(s.hours, s.solved), needs: ['hours', 'solved'], low: true, words: 'hours wait delay attente delai reponse' }],
    charts: [{ kind: 'river', title: 'Over time', wide: true }, { kind: 'flow', dim: 'category', to: 'route', title: 'Who receives what', wide: true }, { kind: 'bars', dim: 'priority', title: 'Priority' }, { kind: 'map', dim: 'category', title: 'Volume and delay' }, { kind: 'dial', title: 'Around the clock' }, { kind: 'ring', dim: 'sentiment', title: 'Mood' }],
    sample: { day: true, hour: true, category: [['payment', 28], ['driver', 24], ['safety', 8], ['lost_item', 16], ['app', 14], ['delivery', 10]], priority: [['low', 34], ['normal', 40], ['high', 20], ['urgent', 6]], route: [['support', 44], ['finance', 28], ['safety', 12], ['operations', 16]], sentiment: [['calm', 46], ['upset', 38], ['angry', 16]], status: [['resolved', 82], ['open', 18]] },
    make: (o, r) => { if (o.category === 'payment') o.route = 'finance'; if (o.category === 'safety') { o.route = 'safety'; o.priority = 'urgent'; } const open = o.status === 'open'; return { n: 1, open: open ? 1 : 0, hours: open ? 0 : Math.round((o.category === 'payment' ? 30 : 12) * (0.5 + r())), solved: open ? 0 : 1 }; },
  },
};

const WORDS: Record<string, string> = {
  standard: 'Taxi', moto: 'Moto', coride: 'Shared taxi', private_driver: 'Private car', private_driver_city: 'Private car', airport: 'Airport', intercity: 'Other cities', deluxe: 'Deluxe', own_car: 'Driver for your car', delivery: 'Parcel', car: 'Car', private: 'Private car',
  completed: 'Completed', cancelled: 'Cancelled', running: 'Under way', paid: 'Paid', failed: 'Failed', waiting: 'Waiting', delivered: 'Delivered', ride: 'Ride', errand: 'Errand', topup: 'Top-up', gift: 'Gift', none: 'No membership', club: 'Mboa Club', app: 'App', whatsapp: 'WhatsApp', ussd: 'USSD', sms: 'SMS', voice: 'Phone call', call: 'Phone call',
  market: 'Market basket', shop: 'Shop order', essentials: 'Gas and water', moving: 'Moving', approved: 'Approved', pending: 'To check', rejected: 'Refused', missing: 'Missing', published: 'Published', draft: 'Draft', active: 'Active', requested: 'To pay', used: 'Used', held: 'Booked',
  driving_licence: 'Driving licence', vehicle_registration: 'Registration card', insurance: 'Insurance', technical_inspection: 'Technical inspection', transport_licence: 'Transport licence', national_id: 'Identity card', profile_photo: 'Portrait',
  admin_action: 'Action of the team', suspicious_activity: 'Suspicious activity', payment_anomaly: 'Payment anomaly', fraud_scam: 'Fraud attempt', account_takeover_risk: 'Account at risk', policy_violation: 'Rule broken', low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical', normal: 'Normal', urgent: 'Urgent', audit: 'Log book', rule: 'Automatic rule', logged: 'Logged', open: 'Still open', resolved: 'Solved',
  customer: 'Passengers', driver: 'Drivers', partner: 'Partners', owner: 'Owners', everyone: 'Everyone', faq: 'Questions', place: 'Places', event: 'Events', card: 'Cards', payment: 'Payment', safety: 'Safety', lost_item: 'Lost item', support: 'Support', finance: 'Finance', operations: 'Operations', calm: 'Calm', upset: 'Upset', angry: 'Angry', other: 'Other',
  bakery: 'Bakery', restaurant: 'Restaurant', grocery: 'Grocery', pharmacy: 'Pharmacy', drinks: 'Drinks', forwarder: 'Forwarder',
};
export const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** The word on the screen for a value of the data. */
export function say(dim: string, v: Cell): string {
  if (v === null || v === '') return 'Not known';
  if (dim === 'dow') return WEEK[Number(v) - 1] ?? String(v);
  if (dim === 'hour') return `${v} h`;
  if (dim === 'stars') return `${v} ★`;
  if (dim === 'country' && /^[A-Z]{2}$/.test(String(v))) { try { return new Intl.DisplayNames([typeof document === 'undefined' ? 'en' : document.documentElement.lang || 'en'], { type: 'region' }).of(String(v)) ?? String(v); } catch { return String(v); } }
  const s = String(v);
  return WORDS[s] ?? (/^[a-z]+(_[a-z]+)+$/.test(s) ? `${s[0].toUpperCase()}${s.slice(1).replace(/_/g, ' ')}` : s);
}
/** Values that stay as they are in every language. */
export const isName = (set: SetKey, dim: string) => ['hour', 'stars', 'rides', 'survey', 'country'].includes(dim) || Boolean(SETS[set].names?.includes(dim));
