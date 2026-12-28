# Roadmap

What is built, what is incomplete and what comes next. Reviewed on 27 December 2026.

## 0. Where we are

**Objective:** one app for moving, errands, shops and family parcels, made for Cameroon first, then Africa and the Caribbean, usable by the diaspora from anywhere: safe, clear prices, simple on any phone.

### In the test site

| Area | State |
|---|---|
| Rides | Taxi, shared taxi, moto (two passengers where allowed), private car, driver for the passenger's car, airport, other cities, carpool, trips booked ahead, older people and teenagers |
| Taxi en course | 2,500 FCFA the first hour, then each minute; stops added by both; same timer on both phones; one total at the end |
| Errands and shops | Market basket, gas and water, moving, partner shops, parcels in the city |
| Diaspora | Parcels through forwarders, paying a relative's ride, wallet from abroad |
| Buses | Intercity departures with a ride to the station; bus lines (Grenada) |
| Pro | Company account, higher-end services first, hotels and restaurants of 8 countries |
| Culture | Places and festivities per country; guided visits with a licensed agency |
| Safety | PIN, plate check, trip sharing, SOS on every trip with a page for the team, driver files, selfie on hold |
| Team | Prices, content, countries, complaints, security centre with a monthly attack test |

Checks of 27 December: 108 groups of security tests, 218 server tests, about 80 pages at 5 widths, French on every page.

### Incomplete, and the proposed solution

| # | Gap | Why it matters | Proposed solution | Who |
|---|---|---|---|---|
| 1 | No SMS service | An SOS cannot text the family by itself; a relative without the app gets no PIN; phone numbers are not checked at sign-up | Orange SMS API first, Africa's Talking as a second route; set `SMS_PROVIDER` and its keys; then turn on the check of phone numbers | Owner opens the account, then half a day of work |
| 2 | No payment service | Mobile Money and cards are simulated | Several local providers, one after the other; test each with a small real payment and payout. In the meantime, the passenger pays the driver directly (built on 28 December 2026) | Company to register first |
| 3 | Nobody on call for SOS | An alert is only as good as the person who answers | A named person per open city, day and night, with the app installed and notifications on; a second person called after 2 minutes without an answer (to build) | Owner, then development |
| 4 | No agreement with the police | The app shows and calls the police, it does not alert a station | Letter to the DGSN and the Gendarmerie; first agreement in Douala, entered in SOS alerts | Owner |
| 5 | A driver can end a trip early and the SOS button goes with it | The person may still be in the car | When a trip ends far from its destination or much too early, ask "Are you safe?" for 10 minutes, and call the team without an answer (to build, first in line) | Development |
| 6 | Web app only | iPhone and Android stop the position and the sound when the screen is locked | The Android test app exists; publish it to testers, then iPhone. Real drivers need it before opening | Developer accounts (paid) |
| 7 | Public map and search servers | Meant for tests, may refuse many requests | Own or paid servers in `ROUTING_URL` and `PLACES_URL` | Before opening |
| 8 | Prices are first estimates | Hourly prices outside Cameroon, one-way private car, visits | A week with 10 drivers in Douala, then Admin > Prices | Owner |
| 9 | Exact positions of most hotels | Found on the map at the first tap, else the person chooses | Enter them in Content by country | Team |
| 10 | Taxi en course by WhatsApp or USSD | People without internet cannot book it | A short menu: place, "1 hour", confirmation; the driver writes the stops | Development |
| 11 | Free questions to Awa | She answers from the prepared texts only | AI key, with a monthly limit (postponed by choice) | Owner |
| 12 | Independent security test | Our own tests do not see everything | An outside company before real payments | Budget |

### Decided on 27 December 2026: who ends a trip (built on 28 December 2026)

1. Near the destination: nothing changes, the app ends the trip on arrival, or the driver does.
2. Far from the destination, the driver chooses a reason (passenger's wish, breakdown, blocked road, no network, danger). The passenger is asked "Your driver ended the trip. Is that right?". "No", or no answer: SOS stays on screen for 10 minutes and the team is alerted. This replaces the separate "Are you safe?" question of gap 5.
3. The passenger can ask to end it ("I get out here"); the driver confirms.
4. Price: **the passenger gets out early by choice: the full agreed price** (decided by the owner). The driver stops: only the distance covered; nothing for a breakdown in the first minutes.
5. Early ends by a driver count in Drivers to watch.

Not concerned: taxi en course (its own rule), parcels (code of the recipient), another city (agreed drop-off).

### Pro account (built on 28 December 2026)

- Pro is chosen on the home page or in the menu, and is the default for people of an active company account. Every page then keeps to work: private car, Deluxe, airport, by the hour, other cities, documents, a car for a client, office move, receipts, company account. Family, household, carpool, visits and points stay in Everyday.
- My work day: meetings kept on the phone, time to leave with traffic and a margin, one-tap booking, one car by the hour for several meetings, a "running late" message.
- Quiet trip: the driver reads that the passenger has a call.
- Next: monthly invoice instead of paying each trip (needs the registered company and the accountant), several managers for one company, spending limits per person.

### Order of work proposed

1. **January:** answers of the ministries; SMS; "Are you safe?" and the second person on call; tests on real phones with 5 drivers and 20 passengers.
2. **February:** payments with real sums; Android app for testers; map servers; prices checked in the street.
3. **March:** outside security test; training of the team and the first 50 drivers; one city, Douala, with taxi, moto, parcels and SOS only. The other services open one by one.
4. **Then:** Yaoundé, intercity buses with one company, guided visits with one agency; Grenada bus lines; the diaspora parcels with two forwarders.

### Looking simpler

The app offers a lot. At the opening each city should show five services at most, and the others when they are ready ("In preparation" in Admin > Countries > Services). This is a setting, not a development.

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
2. **Ride to the border and ride on (relay).** *Built as a prototype on 28 December 2026 for Kyé-Ossi with Bitam, closed to the public: see ARCHITECTURE.md. Still needed: a Gabonese licence or a licensed partner, 5 to 10 checked drivers in Bitam, both meeting points agreed with the post and their exact position, a legal opinion on data sent to Gabon, the price of the Gabonese half and its tax.* Two bookings in one: a driver on each side, the passenger crosses on foot with their own papers. Needs MboaExpress open on both sides, a meeting point agreed with the border post, and prices in both currencies. First pairs to study: Kye-Ossi with Bitam (Gabon) and Ebebiyin (Equatorial Guinea), both in the CEMAC and in the same currency.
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

## 5. One app for every market

Direction, 23 December 2026: the app must be able to meet the rules of Africa, the Caribbean, Europe, South America and the United States. Development goes first to **Africa and the Caribbean**. Nobody can certify an app for "every country": each one opens only when its own checklist is done (Admin > Countries), with its own database.

### How: the strictest common rules everywhere, the rest per country

| Everywhere, by default | Per country, in its record |
|---|---|
| Consent, access, correction, export, deletion, breach log (GDPR level) | Data authority, registration, where data may be stored |
| Verified identity, licence, vehicle papers, insurance dates | List of papers, criminal record check, insurance amounts |
| Price shown before booking, receipt | Fare ceilings, taxes, currency, invoice rules |
| Reasons and a human review for blocks and refusals; how trips are offered explained to drivers | Driver status (independent or employee), minimum pay, hours |
| SOS, trip sharing, PIN | Emergency numbers, police contact |

### What each region adds (to confirm with a local lawyer before any launch)

| Region | Main points found |
|---|---|
| Africa | See the country profiles in the rollout plan. |
| Caribbean | Each island has its own transport authority. Jamaica treats app drivers as public passenger vehicles, which need a road licence, and is still writing its ride-hailing policy (2026). Barbados and Jamaica have data laws close to the GDPR, with limits on sending data abroad. Guadeloupe and Martinique follow French law: professional card and VTC register. |
| Europe | GDPR. Platform Work Directive, to be in national law by 2 December 2026 (many countries are late): possible employee status, transparency of automated decisions, human review, declaring the work to the authorities. France checks platforms against the VTC register. |
| South America | Brazil: a federal law of 2018 lets each city set its rules; bills on platform work are still in Congress. Each country separately. |
| United States | State or city permit for the company, background and driving-record checks, and at least $1 million of liability cover during a trip. The cost of insurance makes it the last market, not the first. |

### What must change in the app first

1. **Money: done on 23 December 2026.** One currency per database, with cents where they exist (EC$, Bds$, TT$, euro, US$). See `COUNTRY_DATABASES.md`. Left: a card provider for the Caribbean, and real prices.
2. **Phone numbers, addresses, legal texts** per country (today: +237 and Law No. 2024/017 by default).
3. **Languages:** Spanish, Portuguese, Haitian Creole, Antillean Creole, next to section 4.
4. **Papers per country** instead of the Cameroonian list.
5. **Driver protections** of the European level, everywhere.

### Services and content by country

**In the test site** (`supabase/migrations/20270108090000_content_by_country.sql`).

* **Services.** Admin > Countries > a country > Services: 13 services, each "Not offered", "In preparation" or "Open". Opening one needs the authority and the reference of the agreement; it closes by itself after its end date. The server refuses a closed service on every channel. In a new country database everything starts "In preparation".
* **Content.** Admin > Content by country: suggestions on the home page and answers in Help & support, in English and French, per country, city, dates and kind of person (new, in the country, family abroad, driver, business).
* **Which country.** The person's choice in Help & support, else the nearest city when the phone already shares its position (compared on the phone, never sent), else the country of the app.
* General answers take the emergency numbers, payment services and data law of the country. Next: legal pages, driver papers and offices per country.

### Buses and shared taxis (Caribbean, and useful in Africa)

In the Caribbean many people travel by minibus or shared taxi on fixed routes: ZR vans in Barbados, maxi taxis in Trinidad, route taxis and coasters in Jamaica. They are not booked door to door, so this is a new service, not another car type.

| Step | For the passenger | For the driver or owner |
|---|---|---|
| A. Lines | Lines, stops and fares on the map; next bus, live | "Start my line", position shared, "full" or "seats left" |
| B. Pay | Pay the fare in the app: a QR code at boarding, or cash | Daily total and count of passengers |
| C. Reserve | Book a seat at a stop, or a whole minibus for a group | See who waits at the next stops |
| D. Operators | | Owners and associations manage vehicles, drivers and lines |

Rules to respect: the route licence and the colour or number of the line stay with the operator; fares are the official ones, no busy-time increase; children and pensioners may travel free or at a reduced fare. The associations are partners, not competitors: the app brings them passengers. Existing co-rides (seats) and live positions give a base.

**Countries chosen (23 December 2026): Grenada and Barbados.**

* **Grenada:** private minibuses on numbered routes, zones 1 to 9 and Carriacou, with a sticker colour per zone. A new official schedule applies from 1 January 2027: +EC$1 on 32 routes and +EC$0.50 on 14; school uniform fares unchanged. Contacts: Grenada Transport Commission, National Bus Association. Fares differ per route and on Sundays and holidays, so the fare belongs to the line and the day.
* **Barbados:** Transport Board buses, yellow minibuses and ZR vans, one fare of Bds$3.50. Apps already show buses there, and the Transport Board has its own tracking. Contact: Transport Authority.

**Intercity buses, step 1 is in the test site** (`supabase/migrations/20270106090000_intercity_buses.sql`): companies, stations, departures and prices for Douala-Yaoundé, with a planned ride to the station and home on arrival. Several companies and marketplaces already sell tickets, so the value is the whole journey in one place. Next: (2) a pilot with one company that reserves a few seats per departure, sold with a QR ticket and a commission, once the Ministry of Transport has said whether reselling needs an authorisation; (3) a connection to the companies' ticket software. Outside test projects the companies start as drafts: check every price, time and station with the company before publishing.

**Step A is in the test site** (`supabase/migrations/20270105090000_bus_lines.sql`):

* Passengers: "Buses" (lines, stops, fares, live buses, estimated wait, nearest stop; the last list opens without internet). Drivers allowed on a line: "My bus line" (start, seats left, turn round, end). Team: "Bus lines" (stops on the map, fares, drivers, a test bus for demonstrations, test project only).
* Passengers never see who drives. Only the last position is kept, erased at the end of the run; runs are deleted after 90 days.
* 12 main Grenada lines are entered with the fares published before the rise. They stop showing after 31 December 2026, until the team enters the official 2027 fares. Stop positions are approximate.
* Still to get from the bus association: the official 2027 list, exact stops, the remaining lines (Carriacou included), school fares, and a few pilot drivers.

Proposed pilot: one zone in Grenada, step A, with the bus association. Others are working on bus apps there too, so an early agreement matters.

## 6. Later

* MboaExpress's own scooters for express delivery.
* Corporate accounts: limits per employee (the account, the monthly list and the receipts are built).
* Taxi en course: change the order of the stops; a fixed price for half a day.
* Night mode for drivers; a home-screen widget with the timer of the trip.
* Family plan: a relative abroad sets a monthly amount for a parent, instead of paying ride by ride. Today: wallet gifts and "Ask a relative to pay".
* Prices shown in more currencies. Only the euro has a fixed rate with the CFA franc.

## Sources

Markets: jamaica-gleaner.com and jamaicaobserver.com (2025-2026), our.today (March 2026), nowgrenada.com (December 2026), grenadabus.com, wikigrenada.com, gov.bb, gov.uk and travel.gc.ca (emergency numbers), barbadostoday.bb (July 2025), chambers.com (Jamaica 2026), uwi.edu (Barbados), commission.europa.eu (2 December 2026), hrw.org (30 November 2026), ecologie.gouv.fr, kohenavocats.fr, naic.org (December 2025), insurancejournal.com (Brazil 2018), brasildefato.com.br (February 2026).

Languages: Wikipedia (Languages of Cameroon), clearglobal.org, arXiv 2511.09690 (Omnilingual ASR).

Decree and sanctions: journalducameroun.com and cameroon-tribune.cm (May 2026), ecomatin.net. Fares: cameroun24.net and cameroon-tribune.cm (February 2024). Tax: ecomatin.net (correction), blog.avocats.deloitte.fr, lefisk.cm. Pink card: atlas-mag.net, gabonreview.com. Conventions: logistiqueconseil.org, UN fellowship paper on Cameroon. Border posts: ecowas.int, financialafrik.com, koaci.com. Travel advice: diplomatie.gouv.fr, voyage.gc.ca.
