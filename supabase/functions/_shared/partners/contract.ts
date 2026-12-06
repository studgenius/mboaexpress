// Partnership contracts for partner vendors. The AI (ANTHROPIC_API_KEY)
// drafts from the vendor's details and the agreed terms; without it, or if it
// fails, a complete template is filled in. Either way an admin reviews and
// edits the text before approving it, and a lawyer should validate the model
// before real use.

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
export interface Draft { body: string; drafted_by: 'ai' | 'template'; terms: ContractContext['terms'] }

const CATEGORY_FR: Record<string, string> = { supermarket: 'supermarché', bakery: 'boulangerie-pâtisserie', restaurant: 'restaurant', bar: 'bar', pharmacy: 'pharmacie', grocery: 'épicerie', other: 'commerce' };
const FREQ_FR: Record<string, string> = { daily: 'quotidienne', weekly: 'hebdomadaire', monthly: 'mensuelle' };
const blank = (v?: string | null) => (v && v.trim() ? v.trim() : '[à compléter]');
const blankEn = (v?: string | null) => (v && v.trim() ? v.trim() : '[to be completed]');

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Obligations that depend on the kind of business (paragraph 2.4). */
export function categoryParagraph(category: string, profile: Record<string, unknown> | null | undefined, lang: 'fr' | 'en'): string | null {
  const p = profile ?? {};
  const fr = lang === 'fr';
  const b = fr ? blank : blankEn;
  switch (category) {
    case 'restaurant':
    case 'bakery':
      return fr
        ? `2.4 Le Partenaire indique dans l'application les principaux allergènes de ses produits et toute préparation contenant de l'alcool, respecte la chaîne du froid et remet les plats chauds dans des emballages adaptés.${p.custom_cakes ? ' Les commandes spéciales (gâteaux sur mesure) sont acceptées selon le délai indiqué dans son profil.' : ''}`
        : `2.4 The Partner shows in the app the main allergens of its products and any preparation containing alcohol, keeps the cold chain and hands over hot dishes in suitable packaging.${p.custom_cakes ? ' Special orders (custom cakes) are accepted with the notice stated in its profile.' : ''}`;
    case 'bar':
      return fr
        ? `2.4 Le Partenaire déclare exercer sous la licence de débit de boissons n° ${b(str(p.alcohol_licence))}. Les boissons alcoolisées et le tabac sont signalés « 18+ » dans l'application et ne sont vendus qu'aux personnes majeures : le client le confirme à la commande et le livreur vérifie une pièce d'identité à la remise ; à défaut, la livraison est refusée et la commande annulée.`
        : `2.4 The Partner operates under drinks licence No. ${b(str(p.alcohol_licence))}. Alcoholic drinks and tobacco are marked "18+" in the app and sold to adults only: the customer confirms it when ordering and the courier checks an ID at hand-over; otherwise delivery is refused and the order cancelled.`;
    case 'pharmacy':
      return fr
        ? `2.4 La pharmacie est placée sous la responsabilité de ${b(str(p.pharmacist_name))}, pharmacien inscrit à l'Ordre national des pharmaciens du Cameroun sous le n° ${b(str(p.order_number))}. Seuls les produits de parapharmacie et les médicaments délivrés sans ordonnance sont vendus par l'application ; les médicaments soumis à prescription sont signalés et restent délivrés à l'officine, sur ordonnance. Le Partenaire respecte les conditions de conservation des produits pendant la préparation.`
        : `2.4 The pharmacy is under the responsibility of ${b(str(p.pharmacist_name))}, pharmacist registered with the National Order of Pharmacists of Cameroon under No. ${b(str(p.order_number))}. Only parapharmacy products and medicines available without prescription are sold through the app; prescription medicines are marked and remain dispensed at the pharmacy, on prescription. The Partner keeps products in proper storage conditions during preparation.`;
    case 'supermarket':
    case 'grocery':
      return fr
        ? `2.4 Le Partenaire vérifie les dates de péremption des produits remis et ne remplace un article manquant qu'avec l'accord du client. Les produits « 18+ » (alcool, tabac) suivent la règle de vérification d'âge à la livraison.`
        : `2.4 The Partner checks the expiry dates of the products handed over and only replaces a missing item with the customer's agreement. "18+" products (alcohol, tobacco) follow the age check at delivery.`;
    default:
      return null;
  }
}

/** A complete contract from the template (French or English). */
export function templateContract(c: ContractContext, today = new Date()): string {
  const v = c.vendor, t = c.terms, co = c.company;
  const has = (k: Clause) => t.clauses.includes(k);
  const cat = categoryParagraph(v.category, c.profile, c.language === 'en' ? 'en' : 'fr');
  const date = today.toLocaleDateString(c.language === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  if (c.language === 'en') {
    const sections: string[] = [
      `# PARTNERSHIP AGREEMENT\n\nVersion ${c.next_version} · Draft of ${date}`,
      `## Between\n\n**${co.name}**, ${co.city}, ${co.country}, trade register (RCCM) ${blankEn(co.rccm)}, tax number (NIU) ${blankEn(co.niu)}, represented by ${blankEn(co.signatory)}, ${blankEn(co.signatory_title)} ("MboaExpress"),\n\nand\n\n**${v.name}**, ${v.category}, ${v.address}, ${v.city}, RCCM ${blankEn(v.rccm)}, NIU ${blankEn(v.niu)}, represented by ${v.contact_name}${v.contact_title ? `, ${v.contact_title}` : ''} (the "Partner").`,
      `## 1. Purpose\n\nThe Partner lists its products in the MboaExpress app. Customers order and pay through the app; MboaExpress drivers collect the orders from the Partner and deliver them.`,
      `## 2. Catalogue and orders\n\n2.1 The Partner keeps its products, prices, availability and opening hours (${blankEn(v.opening_hours)}) accurate in the app. Prices shown are the prices charged, all taxes included.\n\n2.2 The Partner accepts or declines each order promptly and prepares accepted orders within ${t.prep_minutes} minutes, then marks them ready.\n\n2.3 An order declined or not prepared is refunded in full to the customer.${cat ? `\n\n${cat}` : ''}`,
    ];
    if (has('commission_payouts')) sections.push(`## 3. Commission and payouts\n\n3.1 MboaExpress keeps a commission of **${t.commission_pct}%** of the value of the goods of each delivered order. Delivery fees are paid by the customer and kept by MboaExpress and its drivers.\n\n3.2 The Partner's share is credited to its balance in the app at delivery. Payouts are made to the Partner's mobile money account on a ${t.payout_frequency} basis, from ${t.min_payout} FCFA, after verification.\n\n3.3 Refunds caused by the Partner (missing, wrong or damaged items) are deducted from its balance.`);
    if (has('quality_hygiene')) sections.push(`## 4. Quality and hygiene\n\nThe Partner complies with the hygiene and food-safety rules that apply to its activity, packs orders so that they travel safely (sealed bags, hot and cold kept apart) and never sells products that are expired, counterfeit or prohibited. Alcohol is only sold to adults, in line with the law.`);
    if (has('data_protection')) sections.push(`## 5. Personal data\n\nEach party protects the personal data it receives under Law No. 2024/017 on personal data protection in Cameroon. The Partner uses customers' names, phone numbers and addresses only to prepare and hand over orders, does not keep them longer than needed and never uses them for its own marketing without consent.`);
    if (has('promotions')) sections.push(`## 6. Promotions and visibility\n\nThe Partner may publish offers and a menu of the day in the app. Featured placement may be offered under separate written terms. This agreement is not exclusive unless the parties agree otherwise in writing.`);
    sections.push(
      `## 7. Duration and termination\n\nThis agreement starts on acceptance and runs for one year, renewed automatically. Either party may end it with 30 days' written notice, or immediately for serious breach. Orders in progress are completed.`,
      `## 8. Liability\n\nThe Partner is responsible for the products it sells. MboaExpress is responsible for delivery from collection to hand-over. Neither party is liable for events beyond its control.`,
      `## 9. Law and disputes\n\nThis agreement is governed by Cameroonian law and the OHADA Uniform Acts. The parties seek an amicable solution first; failing that, the courts of ${co.city} have jurisdiction.`,
      `## 10. Acceptance\n\nThe Partner accepts this agreement electronically in the MboaExpress app (name, title, signature, date and time recorded), which has the same value as a handwritten signature.`,
    );
    return sections.join('\n\n');
  }
  const sections: string[] = [
    `# CONTRAT DE PARTENARIAT COMMERCIAL\n\nVersion ${c.next_version} · Projet du ${date}`,
    `## Entre les soussignés\n\n**${co.name}**, ${co.city}, ${co.country}, RCCM ${blank(co.rccm)}, NIU ${blank(co.niu)}, représentée par ${blank(co.signatory)}, ${blank(co.signatory_title)} (ci-après « MboaExpress »),\n\net\n\n**${v.name}**, ${CATEGORY_FR[v.category] ?? 'commerce'}, ${v.address}, ${v.city}, RCCM ${blank(v.rccm)}, NIU ${blank(v.niu)}, représenté par ${v.contact_name}${v.contact_title ? `, ${v.contact_title}` : ''} (ci-après « le Partenaire »).`,
    `## Article 1 – Objet\n\nLe Partenaire propose ses produits dans l'application MboaExpress. Les clients commandent et paient dans l'application ; les livreurs MboaExpress récupèrent les commandes chez le Partenaire et les livrent.`,
    `## Article 2 – Catalogue et commandes\n\n2.1 Le Partenaire tient à jour dans l'application ses produits, prix, disponibilités et horaires (${blank(v.opening_hours)}). Les prix affichés sont les prix facturés, toutes taxes comprises.\n\n2.2 Le Partenaire accepte ou refuse chaque commande sans délai et prépare les commandes acceptées en ${t.prep_minutes} minutes au plus, puis les signale comme prêtes.\n\n2.3 Toute commande refusée ou non préparée est intégralement remboursée au client.${cat ? `\n\n${cat}` : ''}`,
  ];
  if (has('commission_payouts')) sections.push(`## Article 3 – Commission et versements\n\n3.1 MboaExpress perçoit une commission de **${t.commission_pct} %** sur la valeur des articles de chaque commande livrée. Les frais de livraison sont payés par le client et reviennent à MboaExpress et à ses livreurs.\n\n3.2 La part du Partenaire est créditée sur son solde dans l'application à la livraison. Les versements sont effectués sur son compte Mobile Money selon une fréquence ${FREQ_FR[t.payout_frequency] ?? 'hebdomadaire'}, à partir de ${t.min_payout} FCFA, après vérification.\n\n3.3 Les remboursements imputables au Partenaire (articles manquants, erronés ou abîmés) sont déduits de son solde.`);
  if (has('quality_hygiene')) sections.push(`## Article 4 – Qualité et hygiène\n\nLe Partenaire respecte les règles d'hygiène et de sécurité alimentaire applicables à son activité, emballe les commandes pour un transport sûr (sacs fermés, chaud et froid séparés) et ne vend jamais de produits périmés, contrefaits ou interdits. L'alcool n'est vendu qu'aux personnes majeures, conformément à la loi.`);
  if (has('data_protection')) sections.push(`## Article 5 – Données personnelles\n\nChaque partie protège les données personnelles reçues conformément à la loi n° 2024/017 relative à la protection des données à caractère personnel au Cameroun. Le Partenaire n'utilise les noms, numéros et adresses des clients que pour préparer et remettre les commandes, ne les conserve pas au-delà du nécessaire et ne les utilise pas pour sa propre prospection sans consentement.`);
  if (has('promotions')) sections.push(`## Article 6 – Promotions et visibilité\n\nLe Partenaire peut publier des offres et un menu du jour dans l'application. Une mise en avant peut être proposée selon des conditions écrites distinctes. Le présent contrat n'est pas exclusif, sauf accord écrit contraire.`);
  sections.push(
    `## Article 7 – Durée et résiliation\n\nLe contrat prend effet à son acceptation pour une durée d'un an, renouvelable tacitement. Chaque partie peut y mettre fin par écrit avec un préavis de 30 jours, ou immédiatement en cas de manquement grave. Les commandes en cours sont honorées.`,
    `## Article 8 – Responsabilité\n\nLe Partenaire est responsable des produits qu'il vend. MboaExpress est responsable de la livraison, de l'enlèvement à la remise. Aucune partie n'est responsable des cas de force majeure.`,
    `## Article 9 – Droit applicable et litiges\n\nLe contrat est régi par le droit camerounais et les Actes uniformes OHADA. Les parties recherchent d'abord une solution amiable ; à défaut, les tribunaux de ${co.city} sont compétents.`,
    `## Article 10 – Acceptation\n\nLe Partenaire accepte le présent contrat électroniquement dans l'application MboaExpress (nom, fonction, signature, date et heure enregistrés), ce qui vaut signature manuscrite.`,
  );
  return sections.join('\n\n');
}

const SYSTEM = `You draft commercial partnership agreements between MboaExpress (a delivery and ride app in Cameroon) and partner businesses (supermarkets, bakeries, restaurants, bars, pharmacies...).
Write in the requested language (French by default, formal legal style used in Cameroon), in Markdown with "#" title and "##" article headings.
Use ONLY the facts and terms given: never invent a figure, a registration number or an obligation that is not implied. Where a fact is missing write "[à compléter]" (or "[to be completed]" in English).
Keep these articles, in this order, adapting the wording to the business type (e.g. food safety for restaurants and bakeries, age rules for alcohol in bars, regulated products for pharmacies): Parties; Purpose; Catalogue and orders; then only the selected clauses among Commission and payouts, Quality and hygiene, Data protection (Law No. 2024/017), Promotions and visibility; then Duration and termination (1 year, tacit renewal, 30 days' notice); Liability; Governing law (Cameroonian law and OHADA Uniform Acts, courts of the company's city); Electronic acceptance in the app.
The commission applies to the value of the goods; delivery fees go to MboaExpress and its drivers. Return the contract text only, no comments.`;

export function cleanDraft(text: string): string | null {
  const t = text.replace(/^```(?:markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();
  if (t.length < 800 || !/^#\s/m.test(t)) return null;
  // The commission figure must survive the drafting.
  return t.slice(0, 50000);
}

export async function draftContract(env: Env, c: ContractContext, instructions: string | undefined, doFetch: FetchLike = fetch): Promise<Draft> {
  const fallback = (): Draft => ({ body: templateContract(c), drafted_by: 'template', terms: c.terms });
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
    return { body: draft, drafted_by: 'ai', terms: c.terms };
  } catch (e) {
    console.error('contract AI failed', e);
    return fallback();
  }
}
