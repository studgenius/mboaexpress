// What the terms and the privacy policy say differently in each country, and
// the name of its data law. Cameroon's text is in components/Legal.tsx; the
// others replace the paragraphs that depend on the law. No app imports: tested.
export interface T { en: string; fr: string }
/** "terms:9:1" = second paragraph of section 9 of the terms. null: not shown here. */
type Changes = Record<string, T | null>;
export interface CountryLegal { law: T; reviewed: boolean; prevails: 'en' | 'fr'; changes: Changes; extra: T | null }

const WHO = (en: string, fr: string): T => ({
  en: `MboaExpress is a platform that connects passengers with independent drivers and, where they are open, offers bus lines, deliveries, errands and partner shops. These terms apply to accounts of ${en}. Each service opens only with the agreement of the authorities of the country.`,
  fr: `MboaExpress est une plateforme qui met en relation des passagers et des chauffeurs indépendants et propose, là où ces services sont ouverts, des lignes de bus, des livraisons, des services et des boutiques partenaires. Ces conditions s’appliquent aux comptes ${fr}. Chaque service n’ouvre qu’avec l’accord des autorités du pays.`,
});
const PAY: T = {
  en: 'The app shows the ways to pay in your country before you confirm. On a bus you pay the driver or the conductor. Card details are entered on the secure page of a licensed payment partner and never stored by MboaExpress.',
  fr: 'L’application indique les moyens de paiement de votre pays avant que vous confirmiez. Dans un bus, vous payez le chauffeur ou le receveur. Les données de carte sont saisies sur la page sécurisée d’un partenaire de paiement agréé et ne sont jamais conservées par MboaExpress.',
};
const GIFTS: T = {
  en: 'Where the wallet is open, its credit pays for services in MboaExpress and customers cannot withdraw it as cash. A gift to a number with no account waits for that person to sign up and returns to the sender after 90 days if unclaimed.',
  fr: 'Là où le portefeuille est ouvert, son crédit paie les services de MboaExpress et les clients ne peuvent pas le retirer en espèces. Un cadeau envoyé à un numéro sans compte attend que la personne s’inscrive et revient à l’expéditeur après 90 jours s’il n’est pas réclamé.',
};
const KEEP: T = {
  en: 'Payment and accounting records: as long as the tax and company law of the country requires. Messages about a trip or a delivery: 180 days; our team can read them only for an open complaint about that trip, and each reading is recorded. Trip records: shown in your history, moved to Archives after 180 days; precise location traces are anonymised after 24 months. Survey answers: 2 years. Security logs: as long as needed to investigate, then deleted. When you close your account, other data is deleted or anonymised unless the law requires us to keep it.',
  fr: 'Paiements et comptabilité : aussi longtemps que la loi fiscale et la loi sur les sociétés du pays l’exigent. Messages d’une course ou d’une livraison : 180 jours ; notre équipe ne peut les lire que pour une réclamation ouverte sur cette course, et chaque lecture est enregistrée. Courses : visibles dans votre historique, archivées après 180 jours ; les tracés précis sont anonymisés après 24 mois. Réponses aux enquêtes : 2 ans. Journaux de sécurité : le temps d’une enquête, puis supprimés. À la fermeture du compte, les autres données sont supprimées ou anonymisées, sauf si la loi nous oblige à les garder.',
};
const RIGHTS = (en: string, fr: string): T => ({
  en: `You can access, correct, download, or ask us to delete your data, object to some uses, and withdraw consent at any time, from Settings › Privacy or by writing to our team from Help & support. ${en}`,
  fr: `Vous pouvez consulter, corriger, télécharger ou faire supprimer vos données, vous opposer à certains usages et retirer votre accord à tout moment, depuis Paramètres › Confidentialité ou en écrivant à notre équipe depuis Aide et support. ${fr}`,
});
const EXTRA = (en: string, fr: string): T => ({
  en: `Drivers also send an extract of their criminal record. Only our verification team and the transport authority can open it. Your data can be stored on servers outside ${en}.`,
  fr: `Les chauffeurs envoient aussi un extrait de casier judiciaire. Seules notre équipe de vérification et l’autorité des transports peuvent l’ouvrir. Vos données peuvent être conservées sur des serveurs situés hors ${fr}.`,
});

export const LEGAL: Record<string, CountryLegal> = {
  CM: { law: { en: 'Law No. 2024/017', fr: 'loi n° 2024/017' }, reviewed: true, prevails: 'fr', changes: {}, extra: null },
  GD: {
    law: { en: 'Data Protection Act, 2023', fr: 'Data Protection Act de 2023' }, reviewed: false, prevails: 'en', extra: EXTRA('Grenada', 'de la Grenade'),
    changes: {
      'terms:1:0': WHO('Grenada', 'de la Grenade'), 'terms:4:0': PAY, 'terms:8:0': GIFTS, 'terms:9:2': null,
      'terms:9:1': { en: 'In an emergency call 911 first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord le 911, puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under Grenada’s Consumer Protection Act, No. 2 of 2018. If we cannot settle a dispute amicably, the courts of Grenada have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par le Consumer Protection Act de la Grenade (n° 2 de 2018). Si un litige ne se règle pas à l’amiable, les tribunaux de la Grenade sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We follow the principles of Grenada’s Data Protection Act, No. 1 of 2023, including while the date it takes effect is not confirmed. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous suivons les principes du Data Protection Act de la Grenade (n° 1 de 2023), même tant que sa date d’entrée en vigueur n’est pas confirmée. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('The Act also creates an Information Commission, which receives complaints once it is working.', 'La loi crée aussi une Information Commission, qui reçoit les plaintes dès qu’elle fonctionne.'),
    },
  },
  BB: {
    law: { en: 'Data Protection Act, 2019-29', fr: 'Data Protection Act 2019-29' }, reviewed: false, prevails: 'en', extra: EXTRA('Barbados', 'de la Barbade'),
    changes: {
      'terms:1:0': WHO('Barbados', 'de la Barbade'), 'terms:4:0': PAY, 'terms:8:0': GIFTS, 'terms:9:2': null,
      'terms:9:1': { en: 'In an emergency call the police (211), an ambulance (511) or the fire service (311) first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord la police (211), une ambulance (511) ou les pompiers (311), puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under the Consumer Protection Act, Cap. 326D, of Barbados. You can also write to the Fair Trading Commission. If we cannot settle a dispute amicably, the courts of Barbados have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par le Consumer Protection Act de la Barbade (Cap. 326D). Vous pouvez aussi écrire à la Fair Trading Commission. Si un litige ne se règle pas à l’amiable, les tribunaux de la Barbade sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We process personal data in line with the Data Protection Act, 2019-29, of Barbados. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon le Data Protection Act 2019-29 de la Barbade. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also complain to the Data Protection Commissioner of Barbados. We report a data breach that puts you at risk to the Commissioner within 72 hours where possible.', 'Vous pouvez aussi vous plaindre auprès du Data Protection Commissioner de la Barbade. Nous signalons à ce dernier, si possible sous 72 heures, toute fuite de données qui vous met en danger.'),
    },
  },
  CI: {
    law: { en: 'Law No. 2013-450', fr: 'loi n° 2013-450' }, reviewed: false, prevails: 'fr',
    extra: { en: 'Drivers also send an extract of their criminal record. Only our verification team and the transport authority can open it.', fr: 'Les chauffeurs envoient aussi un extrait de casier judiciaire. Seules notre équipe de vérification et l’autorité des transports peuvent l’ouvrir.' },
    changes: {
      'terms:1:0': WHO('Côte d’Ivoire', 'de Côte d’Ivoire'), 'terms:4:0': PAY, 'terms:8:0': GIFTS,
      'terms:9:1': { en: 'In an emergency call the police (170), medical help (185) or the fire brigade (180) first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord la police (170), le SAMU (185) ou les pompiers (180), puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under Law No. 2016-412 of 15 June 2016 on consumption. If we cannot settle a dispute amicably, the courts of Abidjan have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par la loi n° 2016-412 du 15 juin 2016 relative à la consommation. Si un litige ne se règle pas à l’amiable, les tribunaux d’Abidjan sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We process personal data in line with Côte d’Ivoire’s Law No. 2013-450 of 19 June 2013. The processing is declared to ARTCI before the service opens. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon la loi n° 2013-450 du 19 juin 2013. Les traitements sont déclarés à l’ARTCI avant l’ouverture du service. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also complain to ARTCI, the authority for personal data in Côte d’Ivoire.', 'Vous pouvez aussi vous plaindre auprès de l’ARTCI, l’autorité de protection des données en Côte d’Ivoire.'),
    },
  },
  BF: {
    law: { en: 'Law No. 037-2026/ALP', fr: 'loi n° 037-2026/ALP' }, reviewed: false, prevails: 'fr',
    extra: { en: 'Drivers also send an extract of their criminal record. Only our verification team and the transport authority can open it.', fr: 'Les chauffeurs envoient aussi un extrait de casier judiciaire. Seules notre équipe de vérification et l’autorité des transports peuvent l’ouvrir.' },
    changes: {
      'terms:1:0': WHO('Burkina Faso', 'du Burkina Faso'), 'terms:4:0': PAY, 'terms:8:0': GIFTS,
      'terms:9:1': { en: 'In an emergency call the police (17), the gendarmerie (16) or the fire brigade (18) first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord la police (17), la gendarmerie (16) ou les pompiers (18), puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under the consumer protection laws of Burkina Faso. If we cannot settle a dispute amicably, the courts of Ouagadougou have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par les lois du Burkina Faso sur la protection des consommateurs. Si un litige ne se règle pas à l’amiable, les tribunaux de Ouagadougou sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We process personal data in line with Burkina Faso’s Law No. 037-2026/ALP, which replaced the law of 2021. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon la loi n° 037-2026/ALP du Burkina Faso, qui a remplacé celle de 2021. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also complain to ARCOD, or to the CIL until ARCOD is installed.', 'Vous pouvez aussi vous plaindre auprès de l’ARCOD, ou de la CIL tant que l’ARCOD n’est pas installée.'),
    },
  },
  SN: {
    law: { en: 'Law No. 2008-12', fr: 'loi n° 2008-12' }, reviewed: false, prevails: 'fr',
    extra: EXTRA('Senegal', 'du Sénégal'),
    changes: {
      'terms:1:0': WHO('Senegal', 'du Sénégal'), 'terms:4:0': PAY, 'terms:8:0': GIFTS,
      'terms:9:1': { en: 'In an emergency call the emergency number (112) first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord le numéro d’urgence (112), puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under the consumer protection laws of Senegal. If we cannot settle a dispute amicably, the courts of Dakar have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par les lois du Sénégal sur la protection des consommateurs. Si un litige ne se règle pas à l’amiable, les tribunaux de Dakar sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We process personal data in line with Law No. 2008-12 of Senegal. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon la loi n° 2008-12 du Sénégal. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also complain to the CDP, the data protection commission of Senegal.', 'Vous pouvez aussi vous plaindre auprès de la CDP, la commission des données personnelles du Sénégal.'),
    },
  },
  GA: {
    law: { en: 'Law No. 025/2023', fr: 'loi n° 025/2023' }, reviewed: false, prevails: 'fr',
    extra: EXTRA('Gabon', 'du Gabon'),
    changes: {
      'terms:1:0': WHO('Gabon', 'du Gabon'), 'terms:4:0': PAY, 'terms:8:0': GIFTS,
      'terms:9:1': { en: 'In an emergency call the police (177) or medical help (1300) first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord la police (177) ou les secours médicaux (1300), puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under the consumer protection laws of Gabon. If we cannot settle a dispute amicably, the courts of Libreville have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par les lois du Gabon sur la protection des consommateurs. Si un litige ne se règle pas à l’amiable, les tribunaux de Libreville sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We process personal data in line with Law No. 025/2023 of Gabon. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon la loi n° 025/2023 du Gabon. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also complain to the APDPVP, the data protection authority of Gabon.', 'Vous pouvez aussi vous plaindre auprès de l’APDPVP, l’autorité des données personnelles du Gabon.'),
    },
  },
  CG: {
    law: { en: 'Law No. 29-2019', fr: 'loi n° 29-2019' }, reviewed: false, prevails: 'fr',
    extra: EXTRA('Congo', 'du Congo'),
    changes: {
      'terms:1:0': WHO('Congo', 'du Congo'), 'terms:4:0': PAY, 'terms:8:0': GIFTS,
      'terms:9:1': { en: 'In an emergency call the police (117) or the fire brigade (118) first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord la police (117) ou les pompiers (118), puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under the consumer protection laws of Congo. If we cannot settle a dispute amicably, the courts of Brazzaville have jurisdiction, unless the law gives you another choice.', fr: 'Vous gardez tous vos droits prévus par les lois du Congo sur la protection des consommateurs. Si un litige ne se règle pas à l’amiable, les tribunaux de Brazzaville sont compétents, sauf si la loi vous donne un autre choix.' },
      'privacy:1:0': { en: 'We process personal data in line with Law No. 29-2019 of Congo. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon la loi n° 29-2019 du Congo. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also complain to the national data protection commission once it is working.', 'Vous pouvez aussi vous plaindre auprès de la commission nationale des données personnelles dès qu’elle fonctionne.'),
    },
  },
  FR: {
    law: { en: 'GDPR', fr: 'RGPD' }, reviewed: false, prevails: 'fr',
    extra: null,
    changes: {
      'terms:1:0': WHO('France', 'de France'), 'terms:4:0': PAY, 'terms:8:0': GIFTS, 'terms:9:2': null,
      'terms:9:1': { en: 'In an emergency call 112 first, then use SOS in the Safety center.', fr: 'En urgence, appelez d’abord le 112, puis utilisez SOS dans le Centre de sécurité.' },
      'terms:10:1': { en: 'You keep all your rights under French and European consumer law. For purchases covered by the 14-day right to change your mind, use “Withdraw from the contract here” in Help & support. The name of our consumer mediator will be written here before the service opens. You can bring a dispute before the court of the place where you live.', fr: 'Vous gardez tous vos droits prévus par le droit français et européen de la consommation. Pour les achats couverts par le délai de rétractation de 14 jours, utilisez « Renoncer au contrat ici » dans Aide et support. Le nom de notre médiateur de la consommation sera écrit ici avant l’ouverture du service. Vous pouvez porter un litige devant le tribunal de votre domicile.' },
      'privacy:1:0': { en: 'We process personal data in line with the General Data Protection Regulation (GDPR) and the French Data Protection Act of 1978. We rely on the contract for your trips and payments, on the law for accounting, on our legitimate interest for safety and against fraud, and on your consent for the rest. We collect only what we need, keep it only as long as needed, and protect it.', fr: 'Nous traitons les données personnelles selon le Règlement général sur la protection des données (RGPD) et la loi Informatique et Libertés de 1978. Nous nous appuyons sur le contrat pour vos courses et paiements, sur la loi pour la comptabilité, sur notre intérêt légitime pour la sécurité et contre la fraude, et sur votre accord pour le reste. Nous ne collectons que le nécessaire, ne le gardons que le temps utile et le protégeons.' },
      'privacy:6:0': KEEP,
      'privacy:7:0': RIGHTS('You can also ask for a copy in a common format, for a limit on some uses, and for a person to review any decision made by a machine. You can complain to the CNIL.', 'Vous pouvez aussi demander une copie dans un format courant, la limitation de certains usages, et qu’une personne revoie toute décision prise par une machine. Vous pouvez vous plaindre auprès de la CNIL.'),
    },
  },
};
export const legalFor = (code: string | null | undefined): { code: string; legal: CountryLegal } => (code && LEGAL[code] ? { code, legal: LEGAL[code] } : { code: 'CM', legal: LEGAL.CM });

/** The document of one country: the common text with its own paragraphs. */
export function legalText(doc: 'terms' | 'privacy', sections: { h: string; p: string[] }[], code: string): { h: string; p: (string | T)[] }[] {
  const { legal } = legalFor(code);
  return sections.map((s) => {
    const n = /^\w+/.exec(s.h)?.[0] ?? '';
    const p = s.p.map((t, i) => { const c = legal.changes[`${doc}:${n}:${i}`]; return c === undefined ? t : c; }).filter((x): x is string | T => x !== null);
    return { h: s.h, p: doc === 'privacy' && n === '2' && legal.extra ? [...p, legal.extra] : p };
  });
}
/** People accept the text of their own country; Cameroon keeps the plain number. */
export const noticeVersion = (base: string, code: string | null | undefined): string => { const c = legalFor(code).code; return c === 'CM' ? base : `${base}-${c}`; };
