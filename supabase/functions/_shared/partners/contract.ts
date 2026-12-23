// Partnership contracts for partner vendors. The AI (ANTHROPIC_API_KEY)
// drafts from the vendor's details and the agreed terms; without it, or if it
// fails, a complete template is filled in. Either way an admin reviews and
// edits the text before approving it, and a lawyer should validate the model
// before real use.

import { moneyText } from '../money.ts';
import type { Env, FetchLike } from '../payments/types.ts';

export type Clause = 'commission_payouts' | 'quality_hygiene' | 'data_protection' | 'promotions';
export interface ContractContext {
  vendor: { name: string; category: string; address: string; city: string; phone: string; email?: string | null; contact_name: string; contact_title?: string | null; rccm?: string | null; niu?: string | null; opening_hours?: string | null };
  terms: { commission_pct: number; payout_frequency: 'daily' | 'weekly' | 'monthly'; min_payout: number; prep_minutes: number; clauses: Clause[] };
  company: { name: string; city: string; country: string; rccm?: string; niu?: string; signatory?: string; signatory_title?: string };
  language: 'fr' | 'en';
  next_version: number;
  /** Business profile (fields depend on the kind of business). */
  profile?: Record<string, unknown> | null;
}
export interface Draft { body: string; drafted_by: 'ai' | 'template'; terms: ContractContext['terms'] & { company?: ContractContext['company'] } }

const CATEGORY_FR: Record<string, string> = { supermarket: 'supermarché', bakery: 'boulangerie-pâtisserie', restaurant: 'restaurant', bar: 'bar', pharmacy: 'pharmacie', grocery: 'épicerie', forwarder: 'transitaire (colis de la diaspora)', other: 'commerce' };
const FREQ_FR: Record<string, string> = { daily: 'quotidienne', weekly: 'hebdomadaire', monthly: 'mensuelle' };
const blank = (v?: string | null) => (v && v.trim() ? v.trim() : '[à compléter]');
const blankEn = (v?: string | null) => (v && v.trim() ? v.trim() : '[to be completed]');

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Obligations that depend on the kind of business (last paragraph of the catalogue article). */
export function categoryParagraph(category: string, profile: Record<string, unknown> | null | undefined, lang: 'fr' | 'en'): string | null {
  const p = profile ?? {};
  const fr = lang === 'fr';
  const b = fr ? blank : blankEn;
  switch (category) {
    case 'restaurant':
    case 'bakery':
      return fr
        ? `Le Partenaire indique dans l'application les principaux allergènes de ses produits et toute préparation contenant de l'alcool, respecte la chaîne du froid et remet les plats chauds dans des emballages adaptés.${p.custom_cakes ? ' Les commandes spéciales (gâteaux sur mesure) sont acceptées selon le délai indiqué dans son profil.' : ''}`
        : `The Partner shows in the app the main allergens of its products and any preparation containing alcohol, keeps the cold chain and hands over hot dishes in suitable packaging.${p.custom_cakes ? ' Special orders (custom cakes) are accepted with the notice stated in its profile.' : ''}`;
    case 'bar':
      return fr
        ? `Le Partenaire déclare exercer sous la licence de débit de boissons n° ${b(str(p.alcohol_licence))}. Les boissons alcoolisées et le tabac sont signalés « 18+ » dans l'application et ne sont vendus qu'aux personnes majeures : le client le confirme à la commande et le livreur vérifie une pièce d'identité à la remise ; à défaut, la livraison est refusée et la commande annulée.`
        : `The Partner operates under drinks licence No. ${b(str(p.alcohol_licence))}. Alcoholic drinks and tobacco are marked "18+" in the app and sold to adults only: the customer confirms it when ordering and the courier checks an ID at hand-over; otherwise delivery is refused and the order cancelled.`;
    case 'pharmacy':
      return fr
        ? `La pharmacie est placée sous la responsabilité de ${b(str(p.pharmacist_name))}, pharmacien inscrit à l'Ordre national des pharmaciens du Cameroun sous le n° ${b(str(p.order_number))}. Seuls les produits de parapharmacie et les médicaments délivrés sans ordonnance sont vendus par l'application ; les médicaments soumis à prescription sont signalés et restent délivrés à l'officine, sur ordonnance. Le Partenaire respecte les conditions de conservation des produits pendant la préparation.`
        : `The pharmacy is under the responsibility of ${b(str(p.pharmacist_name))}, pharmacist registered with the National Order of Pharmacists of Cameroon under No. ${b(str(p.order_number))}. Only parapharmacy products and medicines available without prescription are sold through the app; prescription medicines are marked and remain dispensed at the pharmacy, on prescription. The Partner keeps products in proper storage conditions during preparation.`;
    case 'supermarket':
    case 'grocery':
      return fr
        ? `Le Partenaire vérifie les dates de péremption des produits remis et ne remplace un article manquant qu'avec l'accord du client. Les produits « 18+ » (alcool, tabac) suivent la règle de vérification d'âge à la livraison.`
        : `The Partner checks the expiry dates of the products handed over and only replaces a missing item with the customer's agreement. "18+" products (alcohol, tobacco) follow the age check at delivery.`;
    case 'forwarder':
      return fr
        ? `Pour les colis de la diaspora, le Partenaire n'enregistre dans l'application que des colis arrivés à son dépôt, ayant fait l'objet des contrôles de sûreté au départ (agent habilité ou chargeur connu${p.regulated_agent_ref ? `, réf. ${str(p.regulated_agent_ref)}` : ''}) et dédouanés par son commissionnaire agréé (${b(str(p.customs_broker))}). Il déclare de bonne foi le contenu, le poids, la valeur et les droits, et refuse les marchandises interdites (armes, stupéfiants, devises, marchandises dangereuses). Il remet chaque colis uniquement au livreur désigné dans l'application, après vérification de son nom et de sa plaque, ou au destinataire contre son code à 4 chiffres. Les droits payés dans l'application lui sont reversés ; les frais de livraison et de service qu'il encaisse lui-même sont dus à MboaExpress.`
        : `For diaspora parcels, the Partner only registers in the app parcels that have reached its depot, passed security controls at departure (regulated agent or known consignor${p.regulated_agent_ref ? `, ref. ${str(p.regulated_agent_ref)}` : ''}) and been cleared by its licensed customs broker (${b(str(p.customs_broker))}). It declares the contents, weight, value and duties in good faith and refuses forbidden goods (weapons, drugs, currency, dangerous goods). It hands each parcel only to the courier named in the app, after checking their name and plate, or to the recipient against their 4-digit code. Duties paid in the app are paid over to it; delivery and service fees it collects itself are owed to MboaExpress.`;
    default:
      return null;
  }
}

const FREQ_EN: Record<string, string> = { daily: 'daily', weekly: 'weekly', monthly: 'monthly' };
const CATEGORY_EN: Record<string, string> = { supermarket: 'supermarket', bakery: 'bakery', restaurant: 'restaurant', bar: 'bar', pharmacy: 'pharmacy', grocery: 'grocery', forwarder: 'freight forwarder (diaspora parcels)', other: 'business' };

interface Article { title: string; paras: string[] }

/** The articles of the agreement, in order, with the optional clauses chosen in the settings. */
export function contractArticles(c: ContractContext): Article[] {
  const v = c.vendor, t = c.terms, co = c.company;
  const has = (k: Clause) => t.clauses.includes(k);
  const cat = categoryParagraph(v.category, c.profile, c.language === 'en' ? 'en' : 'fr');
  if (c.language === 'en') {
    const b = blankEn;
    return [
      { title: 'Purpose', paras: [`This agreement sets the conditions under which the Partner offers its products to MboaExpress customers through the MboaExpress app, and under which MboaExpress takes the orders, collects payment and delivers them through its couriers.`] },
      { title: 'Definitions', paras: [`"App": the MboaExpress mobile and web application. "Customer": a person who orders through the App. "Order": a request for the Partner's products placed and paid in the App. "Courier": a driver approved by MboaExpress who collects and delivers Orders. "Partner's share": the value of the goods of a delivered Order minus the commission.`] },
      { title: 'Term and entry into force', paras: [`This agreement takes effect when the Partner accepts it electronically in the App, for an initial period of one (1) year, renewed automatically for one-year periods unless terminated under the article on termination.`] },
      { title: 'Catalogue, prices and orders', paras: [
        `The Partner keeps its products, prices, availability and opening hours (${b(v.opening_hours)}) accurate in the App. Prices shown are the prices charged, all taxes included, and are not higher than in its shop.`,
        `The Partner accepts or declines each Order promptly and prepares accepted Orders within ${t.prep_minutes} minutes, then marks them ready for collection.`,
        `An Order declined, not prepared or not available is refunded in full to the Customer. Refunds caused by the Partner (missing, wrong or damaged items) are deducted from its share.`,
        ...(cat ? [cat] : []),
      ] },
      { title: 'Obligations of MboaExpress', paras: [`MboaExpress provides the App and its partner tools free of subscription; collects payment from Customers by MTN Mobile Money, Orange Money, wallet or card through licensed payment partners; has accepted Orders collected and delivered by its Couriers, who hand them over only against the Customer's delivery code; handles Customer support for delivery; and gives the Partner a statement of its Orders, share and payouts in the App at all times.`] },
      ...(has('commission_payouts') ? [{ title: 'Commission and payouts', paras: [
        `MboaExpress keeps a commission of **${t.commission_pct}%** of the value of the goods of each delivered Order. Delivery fees are paid by the Customer and kept by MboaExpress and its Couriers. No other fee is charged to the Partner without its written agreement.`,
        `The Partner's share is credited to its balance in the App at delivery. Payouts are made to the Partner's mobile money account on a ${FREQ_EN[t.payout_frequency] ?? 'weekly'} basis, from ${moneyText(t.min_payout)}, after verification, with the transaction reference shown in the App.`,
        `Each party remains responsible for its own taxes and declarations.`,
      ] }] : []),
      ...(has('quality_hygiene') ? [{ title: 'Quality and hygiene', paras: [`The Partner complies with the hygiene and food-safety rules that apply to its activity, packs Orders so that they travel safely (sealed bags, hot and cold kept apart) and never sells products that are expired, counterfeit or prohibited. MboaExpress may suspend a product or the shop after repeated justified complaints, after informing the Partner.`] }] : []),
      ...(has('data_protection') ? [{ title: 'Personal data', paras: [`Each party protects the personal data it receives under Law No. 2024/017 on personal data protection in Cameroon. The Partner uses Customers' names, phone numbers and addresses only to prepare and hand over Orders, does not keep them longer than needed, never uses them for its own marketing without consent, and informs MboaExpress without delay of any data breach.`] }] : []),
      ...(has('promotions') ? [{ title: 'Promotions, visibility and exclusivity', paras: [`The Partner may publish offers and a menu of the day in the App. Featured placement may be offered under separate written terms. This agreement is not exclusive: each party remains free to work with others, unless the parties agree otherwise in writing.`] }] : []),
      { title: 'Brands and confidentiality', paras: [`Each party authorises the other to display its name and logo only to present the partnership in the App and in communications about it, for the duration of this agreement. The commercial terms of this agreement and the information exchanged under it are confidential.`] },
      { title: 'Liability', paras: [`The Partner is responsible for the products it sells, their conformity and their preparation. MboaExpress is responsible for delivery from collection to hand-over. Neither party is liable for indirect losses.`] },
      { title: 'Force majeure', paras: [`Neither party is liable for a failure caused by an event beyond its control (natural disaster, civil unrest, general network outage, decision of an authority). The party affected informs the other promptly; if the event lasts more than thirty (30) days, either party may end this agreement without compensation.`] },
      { title: 'Termination', paras: [`Either party may end this agreement at any time with thirty (30) days' written notice through the App or by email. Either party may end it immediately in case of serious breach by the other (in particular unsafe or prohibited products, fraud or repeated failure to serve Customers). Orders in progress are completed and amounts due are settled.`] },
      { title: 'Notices', paras: [`Notices are sent through the App, by email or by SMS to the contacts given by each party: for MboaExpress, ${co.name}, ${co.city}; for the Partner, ${v.contact_name}, ${v.phone}${v.email ? `, ${v.email}` : ''}.`] },
      { title: 'Governing law and disputes', paras: [`This agreement is governed by Cameroonian law and the OHADA Uniform Acts. The parties seek an amicable solution for thirty (30) days first; failing that, the competent courts of ${co.city} have jurisdiction.`] },
      { title: 'Electronic acceptance and evidence', paras: [`In accordance with Law No. 2010/021 on electronic commerce, the Partner accepts this agreement electronically in the App. Its full name, title, typed signature, date and time, and the digital fingerprint of the accepted text are recorded and have the same value as a handwritten signature. MboaExpress's approval is recorded in the same way.`] },
    ];
  }
  const b = blank;
  return [
    { title: 'Objet', paras: [`Le présent contrat définit les conditions dans lesquelles le Partenaire propose ses produits aux clients de MboaExpress dans l'application MboaExpress, et dans lesquelles MboaExpress prend les commandes, encaisse les paiements et assure les livraisons par ses livreurs.`] },
    { title: 'Définitions', paras: [`« Application » : l'application mobile et web MboaExpress. « Client » : toute personne qui commande dans l'Application. « Commande » : une demande de produits du Partenaire passée et payée dans l'Application. « Livreur » : un chauffeur agréé par MboaExpress qui récupère et livre les Commandes. « Part du Partenaire » : la valeur des articles d'une Commande livrée, déduction faite de la commission.`] },
    { title: 'Durée et entrée en vigueur', paras: [`Le présent contrat prend effet à son acceptation électronique par le Partenaire dans l'Application, pour une durée initiale d'un (1) an, renouvelable tacitement par périodes d'un an, sauf résiliation dans les conditions de l'article relatif à la résiliation.`] },
    { title: 'Catalogue, prix et commandes', paras: [
      `Le Partenaire tient à jour dans l'Application ses produits, prix, disponibilités et horaires (${b(v.opening_hours)}). Les prix affichés sont les prix facturés, toutes taxes comprises, et ne sont pas supérieurs à ceux pratiqués en boutique.`,
      `Le Partenaire accepte ou refuse chaque Commande sans délai et prépare les Commandes acceptées en ${t.prep_minutes} minutes au plus, puis les signale comme prêtes à être récupérées.`,
      `Toute Commande refusée, non préparée ou indisponible est intégralement remboursée au Client. Les remboursements imputables au Partenaire (articles manquants, erronés ou abîmés) sont déduits de sa part.`,
      ...(cat ? [cat] : []),
    ] },
    { title: 'Obligations de MboaExpress', paras: [`MboaExpress met à disposition l'Application et ses outils partenaires sans abonnement ; encaisse les paiements des Clients par MTN Mobile Money, Orange Money, portefeuille ou carte auprès de prestataires de paiement agréés ; fait récupérer et livrer les Commandes acceptées par ses Livreurs, qui ne les remettent que contre le code de livraison du Client ; assure le service client pour la livraison ; et donne au Partenaire, à tout moment dans l'Application, le relevé de ses Commandes, de sa part et de ses versements.`] },
    ...(has('commission_payouts') ? [{ title: 'Commission et versements', paras: [
      `MboaExpress perçoit une commission de **${t.commission_pct} %** sur la valeur des articles de chaque Commande livrée. Les frais de livraison sont payés par le Client et reviennent à MboaExpress et à ses Livreurs. Aucun autre frais n'est facturé au Partenaire sans son accord écrit.`,
      `La part du Partenaire est créditée sur son solde dans l'Application à la livraison. Les versements sont effectués sur son compte Mobile Money selon une fréquence ${FREQ_FR[t.payout_frequency] ?? 'hebdomadaire'}, à partir de ${moneyText(t.min_payout)}, après vérification, avec la référence de la transaction indiquée dans l'Application.`,
      `Chaque partie reste responsable de ses propres impôts et déclarations.`,
    ] }] : []),
    ...(has('quality_hygiene') ? [{ title: 'Qualité et hygiène', paras: [`Le Partenaire respecte les règles d'hygiène et de sécurité alimentaire applicables à son activité, emballe les Commandes pour un transport sûr (sacs fermés, chaud et froid séparés) et ne vend jamais de produits périmés, contrefaits ou interdits. MboaExpress peut suspendre un produit ou la boutique après des réclamations justifiées et répétées, après en avoir informé le Partenaire.`] }] : []),
    ...(has('data_protection') ? [{ title: 'Données personnelles', paras: [`Chaque partie protège les données personnelles reçues conformément à la loi n° 2024/017 relative à la protection des données à caractère personnel au Cameroun. Le Partenaire n'utilise les noms, numéros et adresses des Clients que pour préparer et remettre les Commandes, ne les conserve pas au-delà du nécessaire, ne les utilise pas pour sa propre prospection sans consentement et informe MboaExpress sans délai de toute violation de données.`] }] : []),
    ...(has('promotions') ? [{ title: 'Promotions, visibilité et exclusivité', paras: [`Le Partenaire peut publier des offres et un menu du jour dans l'Application. Une mise en avant peut être proposée selon des conditions écrites distinctes. Le présent contrat n'est pas exclusif : chaque partie reste libre de travailler avec d'autres, sauf accord écrit contraire.`] }] : []),
    { title: 'Marques et confidentialité', paras: [`Chaque partie autorise l'autre à afficher son nom et son logo uniquement pour présenter le partenariat dans l'Application et dans les communications qui s'y rapportent, pendant la durée du contrat. Les conditions commerciales du présent contrat et les informations échangées à ce titre sont confidentielles.`] },
    { title: 'Responsabilité', paras: [`Le Partenaire est responsable des produits qu'il vend, de leur conformité et de leur préparation. MboaExpress est responsable de la livraison, de l'enlèvement à la remise. Aucune partie n'est responsable des dommages indirects.`] },
    { title: 'Force majeure', paras: [`Aucune partie n'est responsable d'un manquement causé par un événement échappant à son contrôle (catastrophe naturelle, troubles, panne générale des réseaux, décision d'une autorité). La partie concernée en informe l'autre sans délai ; si l'événement dure plus de trente (30) jours, chaque partie peut mettre fin au contrat sans indemnité.`] },
    { title: 'Résiliation', paras: [`Chaque partie peut mettre fin au contrat à tout moment moyennant un préavis écrit de trente (30) jours, notifié dans l'Application ou par e-mail. Chaque partie peut y mettre fin immédiatement en cas de manquement grave de l'autre (notamment produits dangereux ou interdits, fraude ou défaut répété de service aux Clients). Les Commandes en cours sont honorées et les sommes dues réglées.`] },
    { title: 'Notifications', paras: [`Les notifications sont adressées par l'Application, par e-mail ou par SMS aux contacts indiqués par chaque partie : pour MboaExpress, ${co.name}, ${co.city} ; pour le Partenaire, ${v.contact_name}, ${v.phone}${v.email ? `, ${v.email}` : ''}.`] },
    { title: 'Droit applicable et litiges', paras: [`Le contrat est régi par le droit camerounais et les Actes uniformes OHADA. Les parties recherchent d'abord une solution amiable pendant trente (30) jours ; à défaut, les tribunaux compétents de ${co.city} sont saisis.`] },
    { title: 'Acceptation électronique et preuve', paras: [`Conformément à la loi n° 2010/021 régissant le commerce électronique, le Partenaire accepte le présent contrat électroniquement dans l'Application. Ses nom, fonction, signature saisie, date et heure, ainsi que l'empreinte numérique du texte accepté, sont enregistrés et valent signature manuscrite. L'approbation de MboaExpress est enregistrée de la même façon.`] },
  ];
}

/** A complete contract from the template (French or English). */
export function templateContract(c: ContractContext, today = new Date()): string {
  const v = c.vendor, co = c.company;
  const en = c.language === 'en';
  const date = today.toLocaleDateString(en ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const parts: string[] = [
    en ? `# PARTNERSHIP AGREEMENT\n\nVersion ${c.next_version} · Draft of ${date}`
       : `# CONTRAT DE PARTENARIAT COMMERCIAL\n\nVersion ${c.next_version} · Projet du ${date}`,
    en ? `## Between\n\n**${co.name}**, ${co.city}, ${co.country}, trade register (RCCM) ${blankEn(co.rccm)}, tax number (NIU) ${blankEn(co.niu)}, represented by ${blankEn(co.signatory)}, ${blankEn(co.signatory_title)} ("MboaExpress"),\n\nand\n\n**${v.name}**, ${CATEGORY_EN[v.category] ?? 'business'}, ${v.address}, ${v.city}, RCCM ${blankEn(v.rccm)}, NIU ${blankEn(v.niu)}, represented by ${v.contact_name}${v.contact_title ? `, ${v.contact_title}` : ''} (the "Partner").\n\nTogether "the parties". It is agreed as follows.`
       : `## Entre les soussignés\n\n**${co.name}**, ${co.city}, ${co.country}, RCCM ${blank(co.rccm)}, NIU ${blank(co.niu)}, représentée par ${blank(co.signatory)}, ${blank(co.signatory_title)} (ci-après « MboaExpress »),\n\net\n\n**${v.name}**, ${CATEGORY_FR[v.category] ?? 'commerce'}, ${v.address}, ${v.city}, RCCM ${blank(v.rccm)}, NIU ${blank(v.niu)}, représenté par ${v.contact_name}${v.contact_title ? `, ${v.contact_title}` : ''} (ci-après « le Partenaire »).\n\nEnsemble « les parties ». Il a été convenu ce qui suit.`,
  ];
  contractArticles(c).forEach((a, i) => {
    const n = i + 1;
    const head = en ? `## ${n}. ${a.title}` : `## Article ${n} – ${a.title}`;
    const body = a.paras.length === 1 ? a.paras[0] : a.paras.map((p, k) => `${n}.${k + 1} ${p}`).join('\n\n');
    parts.push(`${head}\n\n${body}`);
  });
  parts.push(en ? `Done in ${co.city}, electronically, in one original kept in the App and available to each party.`
                : `Fait à ${co.city}, sous forme électronique, en un original conservé dans l'Application et accessible à chaque partie.`);
  return parts.join('\n\n');
}

const SYSTEM = `You draft commercial partnership agreements between MboaExpress (a delivery and ride app in Cameroon) and partner businesses (supermarkets, bakeries, restaurants, bars, pharmacies...).
Write in the requested language (French by default, formal legal style used in Cameroon), in Markdown with "#" title and "##" article headings.
Use ONLY the facts and terms given: never invent a figure, a registration number or an obligation that is not implied. Where a fact is missing write "[à compléter]" (or "[to be completed]" in English).
Keep the template's articles, in the same order and with the same headings and automatic numbering (Purpose; Definitions; Term; Catalogue, prices and orders, including the paragraph for the kind of business; Obligations of MboaExpress; the selected clauses among Commission and payouts, Quality and hygiene, Personal data under Law No. 2024/017, Promotions and exclusivity; Brands and confidentiality; Liability; Force majeure; Termination with 30 days' notice; Notices; Cameroonian law and OHADA Uniform Acts, courts of the company's city; Electronic acceptance under Law No. 2010/021), improving the wording for the business type and applying the admin's instructions when they are consistent with the terms. Do not add a signature block: the app adds the electronic signatures.
The commission applies to the value of the goods; delivery fees go to MboaExpress and its drivers. Return the contract text only, no comments.`;

export function cleanDraft(text: string): string | null {
  const t = text.replace(/^```(?:markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();
  if (t.length < 800 || !/^#\s/m.test(t)) return null;
  // The commission figure must survive the drafting.
  return t.slice(0, 50000);
}

export async function draftContract(env: Env, c: ContractContext, instructions: string | undefined, doFetch: FetchLike = fetch): Promise<Draft> {
  const terms = { ...c.terms, company: c.company } as Draft['terms'];
  const fallback = (): Draft => ({ body: templateContract(c), drafted_by: 'template', terms });
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return fallback();
  const user = `Language: ${c.language === 'en' ? 'English' : 'French'}\nVersion: ${c.next_version}\nCompany: ${JSON.stringify(c.company)}\nPartner: ${JSON.stringify(c.vendor)}\nBusiness profile: ${JSON.stringify(c.profile ?? {})}\nTerms: ${JSON.stringify(c.terms)}\n${instructions ? `Admin instructions (apply if consistent with the terms): ${instructions.slice(0, 1500)}\n` : ''}Template to follow and improve:\n\n${templateContract(c)}`;
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5', max_tokens: 6000, system: SYSTEM, messages: [{ role: 'user', content: user }] }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const body = await res.json() as { content?: { type: string; text?: string }[] };
    const text = (body.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n');
    const draft = cleanDraft(text);
    // Guard: the agreed commission must appear as written.
    const pct = String(c.terms.commission_pct);
    if (!draft || !(draft.includes(pct) || draft.includes(pct.replace('.', ',')))) return fallback();
    return { body: draft, drafted_by: 'ai', terms };
  } catch (e) {
    console.error('contract AI failed', e);
    return fallback();
  }
}
