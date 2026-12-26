# Regulation: what the app applies (Cameroon)

Checked on 23 December 2026. Not legal or tax advice: the points marked **to confirm** need a written answer from the authority or a lawyer. Migration `20261228090000_rules_tax_borders.sql`; team page: Admin › Rules & licences.

## 1. Licences of the platform
Decree 2022/8801/PM of 10 October 2022: special transport licence S10 plus an authorisation to operate the platform. The team records both (number, issuer, dates); the page warns 90 days before the end. The app does not switch itself off without them.

## 2. Papers of drivers
* Needed from every driver: ID, driving licence, carte grise, insurance, **transport licence, blue card, technical inspection, capacity certificate** (T for taxi, MT for moto). It is the list used in the sanctions of May 2026, and the list promised in our draft letter to the Ministry of Transport. Motos: decree 2008/3447/PM (licence S2, transport card, inspection, category A, certificate MT).
* New drivers cannot send their file without them. Drivers approved before the rule have until `verification.transport_from` (6 January 2027, changed in the admin). After that `guard_driver_online()` and `accept_ride()` refuse them, also when the driving licence or insurance has expired. `rules_sweep()` (05:10 UTC) takes them offline and warns 30, 14, 7, 3, 1 and 0 days before an expiry.
* A checked paper can no longer be edited or deleted by its owner; a renewal is a new copy, checked again.
* Private owners who share seats at cost price are not asked for the four transport papers. **To confirm.**

## 3. Taxi fare limits
Order of MINCOMMERCE of 26 February 2024: 3,000 F by day and 3,500 F at night (from 22:00) for a drop-off. Recorded in `fare_caps`, for the Standard car, trips up to 30 km. **To confirm:** whether it binds app rides (the order also says fares are negotiated under the ceilings), the number of the order, and the distance: 30 km is our own choice, the order gives none.

## 4. Tax of drivers
* CGI 2026 art. 56 (2) g (income of individuals on digital platforms), art. 58 (passenger transport: 20% of the gross fare is taxable), art. 69 (3) (5%, final). So 1% of the fare. The DGI circular 008 of 2 March 2026 has the platform withhold it and pay it by the 15th of the next month.
* Kept per ride in `driver_earnings.tax_withheld`, `trip_receipts.tax_withheld` and `driver_tax`; never mixed with the commission. Digital rides: kept at once. Cash rides: taken from the driver's wallet, oldest first, as soon as it holds enough; until then the amount is shown as still with the driver, and MboaExpress owes it to the tax office all the same.
* Team: monthly total, list per driver with NIU (CSV), payment with receipt number, attestation numbers. The official attestation must come from the tax office's own system; ours is only a statement.
* **To confirm with the DGI or a tax adviser:** (a) the council surcharge of art. 71 (+10%, which would make 1.1%): set to 0 as in the published example, one field to change; (b) deliveries, errands and parcels: art. 58 names passenger transport only, so nothing is withheld and the driver page lists this income as "to declare"; (c) drivers working for a fleet owner: the owner stays under ordinary law; (d) the 2027 finance law, which plans a 5.5% withholding on sums paid to vehicle owners; (e) VAT on our own commission (art. 149 quater).

## 5. Borders (proof of concept)
* `country_at()` finds the country of a point: a known border town within 2 km, else the outlines of Cameroon and its six neighbours (Natural Earth, public domain, about 700 m). A place outside these seven countries has no country and is not blocked.
* `guard_cross_border` refuses every ride across, however it is booked. `border_plan()` gives the posts instead, and the app offers the ride to the post.
* A post is "open" only for 30 days after the team confirmed it (who confirmed is recorded). At the start none is confirmed. Garoua-Boulaï and Kousséri are closed: governments advise against travel there.
* The positions of Abang-Minko'o, Ntam, Ekok, Garoua-Boulaï and Kousséri are approximate. **To confirm**, like the papers asked for at each post.
* `border_demand` counts requests per country and day, without any person.
* Next: a partner on the other side with a second booking and a meeting point, then licensed partners.

## Sources
investiraucameroun.com, cameroon-tribune.cm, journalducameroun.com (decree, sanctions); stopblablacam.com, newsducamer.com (fares); impots.cm (CGI 2026), lefisk.cm (circular), ecomatin.net (2027 bill); afrik.com (motos); koaci.com, gabonreview.com (free movement, expulsions); dlca.logcluster.org (Kyé-Ossi).


## Driver papers and legal texts by country (24 December 2026)

The country of the account decides the papers, the terms, the data law and the driver tax. Admin > Countries > a country > **Driver papers** holds the list, the rule behind each paper, the authority, and who confirmed the list. Outside a test project nobody can send a file before the list is confirmed, and any change asks for a new confirmation.

| Paper | Grenada | Barbados |
|---|---|---|
| Driving licence | Class C, up to 17 passengers (Road Traffic Act, Cap. 289A, s. 40). Under 25: special test (s. 33) | Driver's licence, **plus** a yearly public service vehicle licence and badge (Regulations 1984, regs. 6, 8, 71 to 74) |
| Vehicle | Registration (s. 6) and licence as a taxi or omnibus (s. 12) | Registration and Transport Authority permit (Cap. 295A) |
| Inspection | Yearly notice in the Gazette | Inspector's certificate (reg. 13) |
| Insurance | Cap. 202 | Yes |
| Police certificate of character | Our own request; s. 62B bars some convictions | Asked by the Transport Authority, under 6 months old |
| Medical certificate | Only if the licensing office asks (s. 38) | To confirm |

Sources: grenadaparliament.gd (Cap. 289A), barbadoslawcourts.gov.bb (Road Traffic Regulations 1984), ta.gov.bb (Apply for New Permit). The texts online may miss later changes: ask the authority.

**To confirm:** the whole list with each authority; the business papers; whether an app needs its own licence; whether Grenada's Data Protection Act is in force; whether Barbados now asks data controllers to register (sources disagree). The terms and privacy policy of both countries are marked "Draft" until a local lawyer has read them: then set `reviewed: true` in `web/src/lib/legal-countries.ts`.

Files for the authority of another country go to `AUTHORITY_EMAIL_GD`, `AUTHORITY_EMAIL_BB`…, never to the Cameroonian address.

### Côte d'Ivoire and Burkina Faso (24 December 2026)

**Côte d'Ivoire, decree No. 2021-860 of 15 December 2021** (transports.gouv.ci):
- The platform must check seven papers of each driver: licence, technical inspection, vignette, transport card, transport authorisation, insurance, CACR (art. 6). Some convictions bar the driver (art. 3).
- VTC car: under 5 years old, 4 to 9 seats, 4 doors, 84 kW unless hybrid or electric (art. 24), marked as VTC (art. 26).
- Platform: approval of the ministry (art. 7), an Ivorian company with at least 25% national capital (art. 8), 20,000,000 FCFA (art. 16), a data centre and its copy in Côte d'Ivoire (art. 38). The length of the approval (two or five years) must be read in the signed text.
- Data: Law No. 2013-450, prior declaration to ARTCI. Consumers: Law No. 2016-412.

**Burkina Faso**: Law No. 037-2026/ALP (promulgated on 22 September 2026) replaced Law No. 001-2021/AN; ARCOD replaces the CIL once installed; six months to comply. Sensitive data must stay in the country, and a local firm reports that transfers abroad are forbidden: **no Burkina data in the European database before the authority answers**. Vehicles: transport authorisation card (decree 2014-683), CCVA inspection. No rule for app rides was found. An older decree on road offences cites a category D licence for some passenger vehicles: ask the DGTTM about taxis.


## Paying from Europe (25 December 2026)

Wallet top-ups and gifts of credit are **closed for people in Europe** until a lawyer or the ACPR answers in writing: stored credit may be electronic money, and collecting money for others is a payment service reserved for licensed providers in France. Migration `20270112090000_paying_from_europe.sql`.

* Who is "in Europe" (`europe_closed()`): a European phone number, the payer's or the account's; or a connection from Europe when the number is not from one of our countries. A traveller from Douala keeps the wallet in Paris. The country of the connection is compared, never stored. This is a reasonable check, not proof of residence.
* Still open: rides, errands, shops, a balance already held, and "Ask a relative to pay". **To confirm with the lawyer:** that payment is credited to the passenger's wallet for the ride and stays there if the ride is cancelled. It may have to go back to the payer instead.
* Since 26 December 2026 the same rule applies to **the United States** (`credit_closed_region()`): US numbers (Canada and the Caribbean share +1 and stay open; Puerto Rico, the US Virgin Islands and Guam are American) and connections from the US. Money transmission is licensed State by State there: a US lawyer must answer first.
* Admin > Countries & rollout has one switch per region (**Top-ups and gifts from Europe**, **… from the United States**): opening needs the name and date of the legal answer; every change is in the audit log.
* Money transfer apps (Taptap Send, Sendwave): no link in the app. The relative receives the money on MTN MoMo or Orange Money and pays in the app. The personal accounts of Taptap Send forbid business use.


## Rules of every market (26 December 2026)

Table `market_rules` (migration `20270117090000_market_rules.sql`), shown in Admin > Countries > a country > **Rules** and, for the rules that concern the public, in Help & support. Each rule has a state (in force, announced, not in force yet, to confirm), a source, the date it was last checked, and what applies it: the app, the team, or nobody (information). Research, not legal advice.

| Market | Main points | Before opening |
|---|---|---|
| Côte d'Ivoire | Decree 2021-860: approval, 25% national capital, 20,000,000 FCFA, data centre in the country, cars under 5 years. Pilot authorisation, price ceiling and price comparison announced in August 2026. Patente transport since 1 March 2026 | Approval, ARTCI |
| Burkina Faso | No rule for ride apps found. Law 037-2026/ALP on data | DGTTM, ARCOD or CIL |
| Senegal | Decree 2024-847 signed, never published; new draft in April 2026. 1% tax per ride in the draft tax code | Ministry, CDP |
| Gabon | No text for ride platforms, says the press | Ministry, APDPVP |
| Congo | Moto-taxis: one passenger, Congolese drivers only | Ministry, data commission |
| Barbados | Licensed taxis only, official fares. A law on ride apps is asked for | Transport Authority, Commissioner |
| Grenada | Vehicle licensed as taxi or omnibus. Data Protection Act adopted, no starting date | Grenada Transport Commission |
| France | VTC card by exam only since 12 August 2026; register; car under 7 years unless hybrid or electric; booking in advance with proof; no map of free cars; 9 € a ride, 1 € a km, 30 € an hour; withdrawal function since 19 June 2026; platform checks by 1 December 2027; directive 2024/2831 not transposed | Lawyer on the driver contract, mediator, CNIL file, own database |

**What the database applies** (only while the rule is "in force"): `vehicle_limits` (file refused, driver kept offline; only the year is known, so the team reads the exact date), `licensed_taxis_only`, `booking_proof` (phone of the passenger only where asked), `hide_nearby`, `min_driver_pay` (car rides cannot open with fares under it; the monthly minimum income: see below), `data_decision`.
**Opening a country** needs, besides the checklist, a written answer recorded for each blocking rule, the decision of the data authority and the hosting.

Emergency numbers in the driver report, the complaint form, the SOS text, the chat robot and WhatsApp now follow the country; they were Cameroonian everywhere.

**Under study (migration `20270118090000`):** Belgium, Portugal, Germany, Italy, Spain, United States (Maryland, Texas, Florida, New York City), Brazil, Chile, Colombia. Column `countries.study`: the team sees their rules, nobody can choose them in the app; moving one to "Preparing" ends the study. Other EU countries and US States are not covered.

**Minimum income (France):** `driver_pay_check()` counts the time from acceptance (`ride_requests.accepted_at`) to pickup, plus the ride; a ride booked ahead counts 15% of its time as approach, 5 minutes at most. `pay_guarantee_sweep()` runs every day, treats each past month once per driver and credits the difference (`GAR-` lines). Only where the rule `min_driver_pay` is in force for the country of the database. Text: ARPE, agreement of 19 December 2023.
**Not verified:** several platforms announced 32 € an hour for October and November 2026; whether the legal amount changes in 2027; texts without a "checked on" date; US money-transmission rules for wallet credit.
