# Roadmap

What is decided but not built. Each item says what must be true before work starts.

## 1. Before a paid launch in Cameroon

| Item | Why | Needed first |
|---|---|---|
| Platform licence and prior authorisation | Decree of 10 October 2022: passenger transport by taxi through a mobile platform needs both. In May 2026 the Ministry of Transport sanctioned a platform and ordered it to suspend vehicles without a transport licence, blue card, compliant insurance, technical inspection and driver's capacity certificate. | The dossier for the Ministry of Transport; then make `transport_authorization` one of the `required_documents` (`app_settings.verification`). |
| Tax withheld for drivers | Finance law 2026: income of drivers on platforms is taxed at 5% of 20% of the price of the ride (1% of the fare). Several newspapers wrote "20% per ride", which the text does not say. | Confirmation by a tax adviser of who withholds and how it is paid, then a line on receipts and statements. |
| Fare ceilings | The Ministry of Commerce sets ceilings for taxis (order of 26 February 2024: pickup 350 F by day and 400 F by night, whole-car trip "dépôt" 3,000 F and 3,500 F). | A written answer: do they apply to rides booked in an app, and which busy-time increase is allowed? Record it in Admin > Pricing. |

## 2. Selfie check of drivers (on hold)

Goal: before going online, and at random, the driver takes a photo that is compared with the approved portrait, so an account cannot be lent.

* **Step A, no biometrics:** the photo is compared by a person of the team, only after a report from a passenger ("this is not the driver in the photo"). It can start soon.
* **Step B, automatic comparison:** face comparison creates biometric data. Not before: legal advice on Law No. 2024/017, the authorisation or opinion of the data protection authority if it is required, an impact assessment, separate consent, another way for those who refuse, a person who reviews every refusal, tests on dark skin and in poor light, and deletion of the comparison data at once.

The portrait asked today is an ordinary photo looked at by a person. It is never given to an AI service.

## 3. Crossing borders

**Status, 23 December 2026:** steps 1 (block) and the first half of 2 (ride to the border post, papers, state of each post) are built as a proof of concept. See `REGULATION.md`. Licence papers, taxi limits and the driver tax of section 1 are built too.

Principle: a driver approved in one country drives in that country. Nobody crosses a border by accident, and MboaExpress never offers a crossing that the vehicle, driver or passenger may not make.

### What we know (December 2026, to be confirmed by each ministry)

* Cameroon, Chad, the Central African Republic, Congo, Gabon and Equatorial Guinea form the CEMAC. The CEMAC pink card ("carte rose") extends a vehicle's liability insurance to the six countries. Nigeria is outside the CEMAC: it uses the ECOWAS brown card, so a Cameroonian policy does not cover it.
* The road conventions of 13 April 1999 between Cameroon and Chad and between Cameroon and the Central African Republic concern goods, not passengers in a car. No text allowing a ride-hailing car to carry paying passengers across was found.
* The Ekok-Mfum joint border post links Cameroon and Nigeria. The border with Equatorial Guinea at Kye-Ossi has been closed several times without notice.
* Foreign ministries advise against travel near the borders with Chad and the Central African Republic.

### Steps

1. **Block (small, next).** Trips with a pickup and a destination in two countries are refused with an explanation, and the driver is warned when the map shows the border is near. Needs reliable border outlines; today only Cameroon is open, and places are searched in Cameroon only.
2. **Ride to the border and ride on (relay).** Two bookings in one: a driver on each side, the passenger crosses on foot with their own papers. Needs MboaExpress open on both sides, a meeting point agreed with the border post, and prices in both currencies. First pairs to study: Kye-Ossi with Bitam (Gabon) and Ebebiyin (Equatorial Guinea), both in the CEMAC and in the same currency.
3. **Licensed partners.** Bus and coach companies that already hold an international permit sell their seats in the app. They keep the responsibility for the crossing.
4. **Direct crossing by an approved driver.** Only with a written agreement of both Ministries of Transport. The file of the vehicle then holds, with expiry dates: pink card, international transport permit, technical inspection, customs pass for the vehicle, driver's passport. The passenger's travel document is checked at booking, for minors also the parents' authorisation.

For each pair of countries, the team records in `countries`: open or closed border posts, papers for people, papers for vehicles, insurance, currency, who to call, and the date of the last check. A pair without a check in the last 30 days is closed in the app.

Data: sending trip data to another country is a transfer under Law No. 2024/017 and follows the rule recorded for each country in Countries & rollout.

## 4. Traditional languages

Goal: people who do not read French or English can book, stay safe and be understood. Cameroon has about 260 languages, so the choice follows where the app opens and who can check the translation.

| Order | Language | Where it helps |
|---|---|---|
| 1 | Cameroon Pidgin | North-West, South-West, Douala |
| 1 | Duala | Douala and the coast |
| 2 | Ewondo | Yaoundé, Centre, South |
| 2 | Fulfulde | Garoua, Maroua, Ngaoundéré |
| 3 | Basaa, Ghomala', Bulu | Edéa, Bafoussam, Ebolowa |
| With each country | Wolof (Senegal), then Dioula, Baoulé (Côte d'Ivoire), Fang (Gabon), Lingala, Kituba (Congo) | To confirm with local speakers |

Steps:

1. **Words first.** About 60 short texts: home, booking, trip status, PIN, SOS, payment. Terms of use, privacy and consent stay in French and English, because those are the texts that bind.
2. **Voice.** The same texts recorded by native speakers, with a "listen" button and on the phone line. Many speakers do not read their language, so voice matters more than text.
3. **WhatsApp and phone.** Choose the language once; replies follow it.
4. **Understanding speech.** Test open speech recognition (Meta's Omnilingual ASR lists Ewondo, Bulu, Basaa, Duala and Cameroon Pidgin) on real recordings. Used only if it understands addresses well enough, always with a confirmation before booking.

Rules: every text is translated by one paid native speaker and checked by a second; no machine translation for safety messages; recordings of customers are used only with their consent (Law No. 2024/017). Languages of each city are noted in Admin > Countries > Cities.

Before starting: two native speakers per language, and a budget for translation and recording.

## 5. Later

* MboaExpress's own scooters for express delivery.
* Corporate accounts: monthly invoice, limits per employee.
* Family plan: a relative abroad sets a monthly amount for a parent, instead of paying ride by ride. Today: wallet gifts and "Ask a relative to pay".
* Prices shown in more currencies. Only the euro has a fixed rate with the CFA franc.

## Sources

Languages: Wikipedia (Languages of Cameroon), clearglobal.org, arXiv 2511.09690 (Omnilingual ASR).

Decree and sanctions: journalducameroun.com and cameroon-tribune.cm (May 2026), ecomatin.net. Fares: cameroun24.net and cameroon-tribune.cm (February 2024). Tax: ecomatin.net (correction), blog.avocats.deloitte.fr, lefisk.cm. Pink card: atlas-mag.net, gabonreview.com. Conventions: logistiqueconseil.org, UN fellowship paper on Cameroon. Border posts: ecowas.int, financialafrik.com, koaci.com. Travel advice: diplomatie.gouv.fr, voyage.gc.ca.
