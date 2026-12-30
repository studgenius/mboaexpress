# MboaExpress — unified architecture

This repository (branch `main`) merges the two former apps into one product:
one backend, one account system, one booking and payment model.

```
                 ┌──────────────────────────────────────────────┐
  Passengers ───▶│  Web app / PWA  (web/)                       │
  Drivers    ───▶│  installable on Android & iOS, works on 3G   │
  Owners     ───▶│  passenger · driver · owner · admin screens  │
  Admins     ───▶└───────────────┬──────────────────────────────┘
                                 │ supabase-js (anon key + user JWT)
                 ┌───────────────▼──────────────────────────────┐
                 │  Supabase  (single backend)                  │
                 │  Auth  · Postgres + RLS · Storage · Edge Fns │
                 │  quote_trip → book_ride_from_quote           │
                 │  wallet_topup / wallet_pay / cancel_ride     │
                 └───────┬───────────────────────────┬──────────┘
                         │                           │
          payment-webhook│(Edge Function)            │ Google Maps
                 ┌───────▼────────┐          ┌───────▼────────┐
                 │ MTN MoMo /     │          │ Geocoding for  │
                 │ Orange Money   │          │ typed addresses│
                 │ (aggregator)   │          └────────────────┘
                 └────────────────┘

  Native Expo app (repo root): kept, fixed, not deleted. Next step is to
  point it at the same Supabase backend as a driver app (background GPS).
```

## What came from where

| Capability | From | Where it lives now |
| --- | --- | --- |
| Roles (passenger, driver, owner, admin), provider onboarding & compliance, admin console, Ubuntu Circle (trusted emergency contacts), complaints routing, Cameroon country config (XAF, MoMo, Orange Money) | Web platform (Bolt) | `web/`, `supabase/migrations/` |
| Server-side pricing from coordinates | Native app (`lib/server/pricing.ts`) | `quote_trip` / `trip_estimate` in `20261203120000_unified_trip_pricing.sql` |
| "Never trust the client about money" payment model: pending → provider confirms → marked paid exactly once | Native app (Stripe flow, `lib/server/payments.ts`) | `wallet_topup` + `wallet_confirm_topup` + `supabase/functions/payment-webhook` |
| Real geocoding (Google) | Native app (Places + Directions) | `web/src/lib/geo.ts` |
| Card payments (Stripe) | Native app | Kept in the native app for card markets; Stripe does not onboard Cameroon-based businesses, so mobile money is the primary rail |

## Why Supabase is the single backend

- It already holds the richer domain: roles, compliance, wallet, XAF pricing,
  mobile-money methods, Cameroonian landmarks.
- Auth, database, storage and server functions in one place: one login, one
  set of permissions (Row Level Security), fewer moving parts to operate.
- The native app's Clerk + Neon stack covered only booking + card payment;
  its valuable logic (server pricing, verified payments) was ported, not lost.

## Deploy (production, Douala pilot)

There are no real users yet (the old Bolt project held mock data), so
production starts from a **new Supabase project**; nothing is migrated.

1. Create the project in the chosen region (see the data protection
   proposal: Paris `eu-west-3` for the pilot, under a transfer authorisation).
2. `supabase link --project-ref <ref>` then `supabase db push`: applies every
   file in `supabase/migrations/` in order.
3. Enable the `pg_cron` extension, then re-run
   `20261204110000_privacy_compliance.sql` (or its final `DO` block) so the
   daily privacy job is scheduled.
4. Set the Edge Function secrets (template: `supabase/functions/.env.example`)
   and deploy: `supabase functions deploy payment-collect payment-status` and
   `supabase functions deploy payment-webhook --no-verify-jwt`.
5. Register each provider's callback URL:
   `https://<ref>.supabase.co/functions/v1/payment-webhook?provider=<id>`
   (`campay`, `notchpay`, `mtn_momo`, `orange_money`, `camoo`).
6. Deploy the web app (`web/`) with `VITE_SUPABASE_URL`,
   `VITE_SUPABASE_ANON_KEY` and `VITE_GOOGLE_MAPS_API_KEY`.
7. Create the first admin by hand (SQL editor:
   `update profiles set role = 'admin' where id = '<user id>'`); nobody can
   grant themselves admin from the app.
8. Keep `app_settings.demo_wallet_topups = false`.

Tests before each deploy:

```bash
npm run test:server                                         # payments, pricing, auth
TEST_PSQL="-h localhost -U postgres" npm run test:server        # + real SQL
PSQL_FLAGS="-h localhost -U postgres" tests/supabase/run.sh     # schema security + privacy
```

## Mobile money

`payment-collect` validates and prices the payment in the database
(`start_payment`), then asks the providers in `PAYMENT_PROVIDER_ORDER`
(default `campay,notchpay,mtn_momo,orange_money,camoo`), moving to the next
one if a provider fails. Only providers whose secrets are set are used.
Callbacks (`payment-webhook`) are checked against each provider's signature
where one is documented, but the result always comes from the provider's
status API; `payment-status` lets the app poll. `settle_payment` credits the
wallet or marks the ride paid once, and refuses a different amount.

| Provider | How the payer approves | Callback check |
| --- | --- | --- |
| Campay | Prompt on the phone (USSD) | JWT `signature`, HS256 with the webhook key |
| Notch Pay | Hosted payment page | `x-notch-signature`, HMAC-SHA256 of the body |
| MTN MoMo (direct) | Prompt on the phone | Not signed: status re-read |
| Orange Money (direct) | Orange payment page | `notif_token` match + status re-read |
| CamooPay | Prompt on the phone | `sig`, HMAC-SHA256 with the API secret |

Orange Money and CamooPay endpoint URLs come from their onboarding documents
and are configuration, not code.

## Data protection

See `docs/DATA_PROTECTION.md` and the full proposal document.

## Roadmap after the merge

| Phase | Work |
| --- | --- |
| 1 (this branch) | One backend, fixed security, server pricing, verified wallet, PWA |
| 2 | Native driver app on Supabase (Expo): background GPS, live driver locations, push notifications; dispatch by distance using `ride_requests.pickup_lat/lng` |
| 3 | Road distances (Google Routes or self-hosted OSRM) in an Edge Function; server-side quotes for hourly, airport and delivery bookings |
| 4 | Multi-country: one `countries` row + one payment adapter per market |

## Security Center (SIEM)

Migration `supabase/migrations/20261205100000_siem.sql`, UI in
`web/src/components/SecurityViews.tsx`, AI analyst in
`supabase/functions/siem-analyst` (+ `_shared/siem/analyst.ts`).

- **Detection in the database**, so it cannot be bypassed from the app:
  booking bursts, SQL/script injection probes, repeated payment failures, one
  mobile-money number used by several accounts, large payments, wallet credit
  spikes, Mobile Money PIN/OTP requests in trip chat, card numbers in chat or
  complaints (masked before they are stored), role and provider-status changes.
- **Scan** (`run_security_scan()`, hourly if pg_cron is enabled, or on demand):
  statistical payment outliers (more than 3 standard deviations above the
  30-day mean), dormant accounts that suddenly pay, stuck payments, overdue
  deletion requests and retention, incidents not reported to the Authority,
  demo top-ups switched on, too many admins, drivers without verified documents.
- **Tamper-resistant log**: only `siem_log()` writes events; admins can change
  an event's status, never its content, and cannot delete events. Identities
  are masked (`e***@domain`, `••••1234`).
- **Isolation is enforced**: an isolated account cannot book, pay, top up or
  accept rides (`ACCOUNT_RESTRICTED`) until an admin releases it. Admins
  cannot be isolated; every isolation and release is logged.
- **AI analyst**: sends `security_report()` (counts and masked identities, with
  ids and anything resembling an email or phone number removed) to Claude when
  `ANTHROPIC_API_KEY` is set, and falls back to a rule-based briefing
  otherwise. Thresholds live in `app_settings.siem_thresholds`.
- Not covered yet: failed sign-ins (Supabase Auth keeps them in its own logs;
  forward them with a log drain or Auth hook when going live) and network-level
  protection (rate limiting, WAF) at the hosting layer.

## Live map

`web/src/components/LiveMap.tsx` (Leaflet, OpenStreetMap data; CARTO Voyager
style when `VITE_CARTO_KEY` is set, standard OpenStreetMap images otherwise,
`VITE_MAP_TILE_URL` for any other provider), `web/src/lib/live-map.ts`,
migration `20261206090000_live_map.sql`.

- Drivers share GPS while online (every 10 s at most, only inside Cameroon)
  into `user_locations`, which is purged after 30 days.
- `nearby_drivers()` returns anonymous vehicles (kind and heading only),
  rounded to about 100 m, for online approved drivers who are not on a trip.
- `assigned_driver_location()` returns the exact position only to the
  customer of that ride (or an admin) while the ride is under way.
- The route line is drawn as an arc between pickup and destination; it is not
  turn-by-turn routing. Add a routing service (e.g. OSRM or Google Directions)
  before showing exact road paths.

## Trip PIN and SOS texts

Migration `20261206110000_trip_pin_and_sos_sms.sql`.

- **Trip PIN**: `ride_pins` holds a 4-digit PIN per ride, readable only by the
  ride's passenger. The driver starts the trip with `start_trip_with_pin()`;
  the app cannot set `in_progress` itself and only a started trip can be
  completed. Five wrong PINs lock starting for 2 minutes and log a Security
  Center event. The PIN is deleted when the ride ends.
- **SOS texts**: the app records the alert, then calls the `sos-notify` Edge
  Function. `claim_sos_alert()` checks the alert is the caller's, sends once
  per alert and at most 3 alerts an hour. The text (≤ 300 characters) carries
  the first name, time, a map link, the current trip and vehicle plate, and
  the police number. Providers in `_shared/sms/sms.ts`: Orange SMS API
  (Cameroon sender `tel:+2370000`), Twilio, or `log` for testing; a comma list
  falls back in order. Results are stored in `sos_notifications` (no phone
  numbers).
- **SOS on every trip** (`20270216090000_sos_on_trips.sql`, `lib/sos.ts`, `components/Sos.tsx`): one red
  button in the top bar during a trip, for the passenger and the driver (asked again on 27 December). The alert leaves after
  five seconds unless stopped. `sos_fill` finds the trip on the server; `sos_call_team` notifies every admin
  phone; `AdminSos.tsx` (`asos`) lists who to call. The person can say "I am safe" but only the team closes an
  alert, with a note. Families get the live trip link. `police_posts` holds the stations: only those with a
  written agreement (`agreed`, `agreed_ref`) are texted; the others are shown to call or drive to. With the
  `log` provider nobody is told that a text was sent.
- **Hotels and restaurants for Pro** (`20270215090000_fine_places.sql`, `FinePlaces.tsx`): by country and city,
  edited in Content by country. Without an exact position the map is asked, and only a sure match is used.

## Airport, intercity and flight details

Migration `20261206120000_airport_intercity_and_flights.sql`, UI in
`web/src/components/SpecialTripPanel.tsx` and `FlightPopup.tsx`, function
`supabase/functions/flight-info` (+ `_shared/flights/flights.ts`).

- Airport and intercity trips are priced by `quote_trip` and booked with
  `book_special_trip()`, which forces the airport side to the airport's real
  name and position, checks the quote matches the trip (±1 km), the flight
  number format, the time window and moto rules. Intercity needs a departure
  time and an intercity-distance quote. The app can no longer insert these
  rides directly, and other direct inserts cannot go below the minimum fare.
- The booking page has no airport or intercity button: `lib/trip-shape.ts`
  recognises an airport in the address, and the distance tells another city.
  From an airport, the transfer is one more choice beside the normal cars.
- Transfer price = the car on the same trip + `airport_supplement()` (the base
  fare of the `airport` service, 2,500 FCFA; `20270123090000`).
- Timing advice: pickup at arrivals = landing + 45 min (international) or
  25 min (domestic); drop-off = 3 h (international) or 1 h 30 (domestic)
  before departure, minus the drive and 15 min.
- Flight pop-up (driver, also passenger/admin): `flight_lookup_context()`
  checks the caller is on the ride; AviationStack gives live status when
  configured (cached 10 min per flight/day); Claude writes the briefing when
  `ANTHROPIC_API_KEY` is set, rules otherwise. Only flight facts are sent.

## Deluxe (premium membership)

- Standard services stay as they are. Deluxe (executive sedan, luxury SUV,
  luxury van) is visible and bookable only for members.
- `premium_memberships` (one row per user). `enroll_premium(plan)` debits the
  wallet and extends `expires_at`; no automatic renewal. Prices live in
  `app_settings.premium` (monthly, yearly, stop fee, minimum notice).
- `quote_rides` returns Deluxe prices only when `is_premium(auth.uid())`.
  Deluxe rides can only be created by `book_deluxe_trip` (a trigger refuses
  any other insert): member check, quote check, 45 min to 90 days ahead,
  occasion/amenity lists, up to 3 stops at a fixed fee each. Details go in
  `ride_requests.deluxe_details`.
- Chauffeurs: `profiles.deluxe_approved` is set only by an admin through
  `set_deluxe_driver` (logged in the Security Center); `driver_can_take`
  hides Deluxe requests from other drivers.

## Trip automation, calls and sharing

- Positions saved in `user_locations` run `trip_geofence()`: within 120 m of
  the pickup an accepted ride becomes `arrived`; within 150 m of the drop-off
  (and at least 30 s after the PIN start) an in-progress ride is completed
  with `completed_by = 'auto'`. Hourly and private-driver bookings are never
  auto-completed. Radii live in `app_settings.trip_automation`.
- `ride_status_messages()` posts the automatic "I'm here" / "We have arrived"
  messages in the driver's name. `arrived_at`, `started_at`, `completed_at`
  are set by the server only.
- Payment at the end: wallet rides are already paid; cash is confirmed by the
  driver (`confirm_cash_payment`); mobile money can be paid from the end
  screen (`start_payment` accepts completed rides that are still pending).
- Calls: `call-bridge` + `start_call_session` (active trip or 30 min after,
  5 calls / 10 min). Without a provider it returns the number for the
  dialler; with Africa's Talking it calls the user and bridges, so numbers
  stay hidden. Sessions are logged in `call_sessions` (admins only).
- Sharing: `create_trip_share` (passenger only) gives a 12 h token;
  `shared_trip(token)` (also anon) returns first names, vehicle, plate,
  route, status and the live car position, never phone numbers, and nothing
  one hour after the trip ends. Opened at `/?track=<token>`.

## Driver verification and plans

- `verification_cases` / `verification_steps`: submitted → ai_check →
  platform_review → sent_to_authority → authority_review → approved. Only the
  functions change them: `submit_verification` (driver, checks the identity,
  licence, vehicle, 6 photos and confirmations), `record_ai_check` (server),
  `admin_review_verification`, `record_authority_dispatch` (server),
  `admin_mark_dossier_sent`, `record_authority_decision` (admin, with the
  authority's reference). Approval activates the driver, verifies the vehicle
  and documents and issues a certificate number.
- `vehicle-inspect`: downloads the photos (service key) and asks Claude for a
  per-photo verdict when `ANTHROPIC_API_KEY` is set; otherwise a rules check.
  It never approves on its own.
- `authority-dispatch`: on the team's approval, builds a bilingual dossier
  with 14-day private file links and emails it (`AUTHORITY_CHANNEL=email`,
  Resend), or prepares it for hand delivery. There is no public authority API,
  so the decision is recorded by the team.
- Lock: from submission until changes are requested, vehicle fields and photos
  cannot change (database triggers). Drivers can no longer set any
  verification result themselves (applications, documents, vehicles,
  provider applications).
- Plans: `driver_plans` (day / week pass from the wallet). `record_driver_earning`
  uses `driver_commission_rate`, so a pass lowers the commission to 5%.
  `driver_plan_summary` compares the options on the last 7 days.
- `driver_quality()`: 40 rating, 25 reliability, 20 documents & training,
  15 safety, computed live with tips.

## Operations, protocols and tips

- Services: `service_config` rows can be added by admins (validated key and
  ranges). A ride's `service_type` must exist there or be built in
  (`check_ride_service_type`), so a new service is quoted and booked with no
  code change. Keys starting with `moto` are served by motorbikes.
- `admin_analytics(days)`: KPIs vs the previous period, daily series, demand
  by hour (Douala time), service and payment mix, top drivers, cancellation
  reasons. `admin-insights` turns it into findings (Claude with only
  aggregates; rules otherwise).
- Driver status: `admin_set_driver_status` (active / suspended / restricted,
  reason required, audit + SIEM). Only active drivers can be online
  (`guard_driver_online`). Automatic protocols: 2 critical incident reports
  from different people in 30 days → suspended; trip-PIN lockouts on 2 trips
  in 7 days → restricted (one report alone is only flagged).
  `driver_risk_signals()` feeds the admin security watch.
- `admin_passenger_contact` returns a passenger's contact card (email from
  auth.users) and logs each opening.
- Tips: `ride_tips`, `add_tip` (during the trip or 24 h after; 100–cap XAF,
  cap = min(10,000, 50% of the fare); wallet = instant transfer, cash =
  pledged then confirmed by the driver). No commission on tips.
  `driver_savings` + `move_savings` (jar inside the wallet),
  `ownership_interest` (non-binding register only: no securities, no money).

## Feedback, complaints, legal and sign-in security

- **Complaint triage** (`complaint-triage` function, `_shared/triage`): after
  a complaint is filed, Claude (or keyword rules in French and English)
  stores `ai_category`, `ai_nature`, `ai_priority`, `ai_sentiment`,
  `ai_summary`, `ai_route`. Clients cannot write these fields
  (`guard_complaint_triage`). It only suggests: an admin assigns teams or
  records an authority referral in `complaint_routes`; nothing is sent to an
  authority automatically.
- **Support robot** (`support-assistant`, `_shared/assist`): answers from
  the role's help articles; emergencies get 117/113 at once without waiting
  for a model; phone numbers are masked; 60 questions a day per user
  (`support_assist_allowance`). "Talk to a person" files a complaint.
- **Surveys**: `survey_responses` (one per user per round, role and scores
  cleaned by trigger). `survey_summary` gives admins anonymous aggregates;
  `survey-assess` adds findings and actions (Claude or rules).
- **Trip archive**: `trip_archive` (owner-only RLS). Completed trips older
  than 180 days show in Archives; payment records are kept 10 years (OHADA),
  precise traces anonymised after 24 months (`app_settings.retention`).
- **Terms and privacy**: text in `web/src/components/Legal.tsx`; acceptance
  is recorded in `consents` (purposes `terms`, `privacy_notice`) at sign-up
  and by the consent gate when `PRIVACY_NOTICE_VERSION` changes.
- **Two-step verification**: Supabase Auth TOTP. `is_admin()` is false for
  an admin who has a verified factor until the session is `aal2`, so a
  password alone cannot use admin powers, even through the API.
  `mfa_overview()` counts who uses it.
- **Card payments**: operator `card` in `start_payment`/`payment_attempts`;
  the Notch Pay adapter opens its hosted, PCI-DSS checkout without a locked
  mobile channel. No card data reaches MboaExpress.

## Booking by WhatsApp, SMS, USSD and phone

- One conversation engine (`_shared/channels/conversation.ts`, unit-tested)
  serves every channel: register (name + YES to the terms, consent recorded
  at sign-up), menu (1 book, 2 my trip, 3 cancel, 0 help), pickup and
  destination (landmarks, Google geocoding, or a WhatsApp location pin),
  Moto/Car with server prices, booking with the trip PIN. French or English
  is detected from the first message. USSD uses the same steps on short
  CON/END screens; the phone line is keypad-only (status, book the last trip
  again, cancel, transfer to the team, emergency numbers).
- Functions: `channel-whatsapp` (Meta Cloud API, signature checked),
  `channel-sms`, `channel-ussd`, `channel-voice` (Africa's Talking, secret
  key in the callback URL), `channel-notify` (sends `channel_outbox`:
  driver coming with PIN, arrived, started, finished, cancelled; schedule
  it every minute with Supabase Cron), `channel-try` (the in-app preview,
  with the user's token).
- Database (service role only): `channel_session`, `channel_find_place`,
  `channel_quote`, `channel_book` (priced from coordinates, cash, one active
  trip per person, isolated accounts refused), `channel_rebook`,
  `channel_ride_status`, `channel_cancel`; `ride_requests.booking_channel`.
- New numbers get an account through the Auth admin API (phone confirmed by
  the operator).

## Countries & rollout

- `countries.launch_status`: planned, preparing, pilot, live, paused.
  `is_active` follows it, so users only see pilot and live countries.
- `country_launch_tasks`: the standard checklist (legal, payments, safety,
  operations, channels, marketing) is added to each new country. Moving to
  pilot or live goes through `admin_set_country_status` and needs every
  required task done; changes are logged in the Security Center.
- Per country: currency, payment methods, languages, time zone, cities,
  booking channels, emergency numbers (used by Safety and Help & support
  for countries not in the verified list), regulator, data law.

## Driver wallet, payouts, training and accidents

- **Wallet:** when a trip paid by wallet, mobile money or card is completed
  and paid, `settle_driver_trip` credits the driver's earning (after
  commission) once (`driver_settlements`). Cash trips are not credited:
  the driver keeps the cash. `driver_wallet_summary()` feeds the page.
- **Payouts:** `request_payout` (min 1 000 XAF, one open request, amount
  held from the wallet), `cancel_payout`, `admin_process_payout` (paid with
  the operator's reference, or rejected and refunded; logged).
- **Training:** `training_modules` (lesson points, optional video, quiz;
  answers readable by admins only), `training_catalog()`,
  `submit_training_quiz()` graded on the server (5 tries a day). Each
  certificate adds a point to "Documents & training" in `driver_quality()`
  (up to 5 with the onboarding check). Accidents a driver reports
  themselves no longer lower their safety score.
- **Accidents:** `driver_accident_context()` (driver, vehicle, insurance,
  insurer claims contact from `insurers`), `create_accident_report()` (also
  opens a high/critical incident for the safety team),
  `accident_report_public(token)` for the shared page (30 days, revocable),
  `accident-share` function sends the link by SMS/email and records it.

## Trip receipts and driver finances (tax)

- `trip_receipts`: one numbered receipt per completed trip (`MBX-YYYY-000001`),
  built when the earning is recorded: base fare, distance × rate, time ×
  rate, minimum-fare top-up, other adjustments (promotions, shared seats,
  hourly bookings, rounding), fare, commission (% and pass), driver
  earning. Lines always add up to the fare; `estimated` marks trips whose
  distance was worked out from the map. Prices come from `service_config`
  at completion.
- `driver_finances(from, to)`: totals, months, cash vs digital, passes,
  payouts, tips. `profiles.tax_id` holds the driver's NIU.
- `create_tax_statement` freezes a period's figures with a 12-character
  verification code; `verify_tax_statement(token or code)` is the public
  page for the tax office (`/?statement=...`). No tax is withheld by the
  platform yet (`tax_withheld` = 0).

## Errands (market baskets, gas and water, gifts, moving)

- Tables: `errands` (one per errand; `kind` market | essentials | moving,
  status searching → accepted → shopping → awaiting_approval → approved →
  delivering → delivered, or cancelled; gas/water and moves skip the
  shopping steps), `errand_items` (estimate, usual price, real price, photo,
  replacement, flag), `errand_events` (timeline), `errand_codes` (4-digit
  delivery code, customer only), `errand_catalog` (gas/water), `market_prices`
  (usual prices per unit with aliases), `household_cycles` (reminders).
  Settings in `app_settings.errands` (admin › Errands).
- Money: `create_errand` holds the estimate (+ margin for baskets) from the
  wallet (`ERH-…`); `approve_errand` (baskets) or `complete_errand` (others)
  captures the real total, releasing (`ERR-…`) or charging the difference
  (`ERX-…`); cancelling refunds (`ERC-…`). At delivery the driver is credited
  the goods they advanced plus their share of the fee (`ERP-…`). Gas/water
  may be cash (`payment_status` cash_due → cash_paid; no wallet movement).
- Shoppers are approved drivers with `profiles.errands_enabled`; moves need a
  van/truck vehicle type. Photos live in the private `errand-photos` bucket
  under the errand's id (only its driver uploads; customer, driver and
  admins read). The driver needs the recipient's code to finish.
- Paid for someone else: the recipient's name and phone are stored; status
  changes queue French SMS in `channel_outbox` with the code and
  `/?errand=<token>` (`errand_public`, first names only, 30 days).
  `app_settings.errands.app_url` sets the link's address.
- `errand-assist` (signed-in users): `parse` (typed list → items with rules,
  photo → Claude), `transcribe` (voice note → STT_* service), `moving`
  (video frames taken in the browser → Claude furniture list and volume, or
  a volume from the bedroom count). The AI never sets prices: the database
  prices from the catalogue, usual market prices or a capped guess.
- WhatsApp/SMS: menu 4 (list), GAZ / EAU (catalogue), 5 (status), OK
  (approve the basket). WhatsApp voice notes and photos are downloaded from
  Meta, transcribed or read, then enter the same conversation.
- Tips: `add_errand_tip` (wallet: instant credit to the driver; cash:
  promised), once per errand, while delivering or up to 24 h after, same
  limits as trip tips (`app_settings.tips`); `errand_tips` table.
- Reminders: `queue_household_reminders()` (pg_cron, 08:00 UTC) messages
  households two days before gas or water usually runs out, once per cycle.

## Partner shops (supermarkets, bakeries, restaurants, bars…)

- Tables: `vendors` (status applied → contract_draft → contract_sent →
  active ⇄ paused, or rejected; commission, payout frequency, open/closed,
  featured, balance owed), `vendor_members` (owner | staff), `vendor_contracts`
  (versioned text, SHA-256 fingerprint, terms, draft → approved → accepted |
  declined | superseded, with the acceptance name, title, typed signature,
  time and browser), `vendor_products`, `vendor_ledger`, `vendor_payouts`.
  Settings in `app_settings.vendors` (default commission 15%, weekly payouts,
  minimum payout, contract clauses, company details); admins change them
  with `admin_vendor_settings`. Logos and product photos: public bucket
  `vendor-media`, under the vendor's id.
- Flow: `apply_vendor` (any signed-in user) → admin › Partners › **Draft with
  the assistant**: the `vendor-contract` function reads
  `vendor_contract_context`, asks Claude for a contract in the business's
  language (French or English) built on the template's articles (parties,
  services, commission and payouts, quality and hygiene, personal data under
  Law No. 2024/017, exclusivity and promotions, duration and termination,
  disputes in Douala), checks the commission figure is in the text, or falls
  back to the template; `save_vendor_contract` stores it as a draft → the
  admin edits (`update_vendor_contract`) and approves
  (`approve_vendor_contract`: reference `MBX-PART-YYYY-NNNNN`, offer valid
  `app_settings.vendors.offer_days` (30) days, SMS to the business) → the
  business reads the offer as a document (`contract_document`: letterhead
  with the company details, reference, key terms, the full agreement in 16
  articles, signature blocks, SHA-256 fingerprint; printable as PDF) and
  either approves and signs (`accept_vendor_contract` checks the fingerprint
  and the validity date, so it accepts exactly the text it read), which
  makes the vendor active with the contract's terms; or declines
  (`decline_vendor_contract`: ask for changes, which reopens the draft, or
  decline the partnership, which closes the application). `admin_set_vendor` pauses, reactivates, features or turns
  down; a vendor cannot be made active without an accepted contract.
- Orders are errands of kind `vendor` with `vendor_status` pending → accepted
  → ready (or rejected: full refund; or returned: not collected in time, see
  "Shelf hold"). `place_vendor_order` prices from the
  shop's products (never from the browser), holds goods + delivery from the
  wallet and gives the customer a delivery code. Drivers see the order only
  after the shop accepts; they can leave with it only once it is ready. At
  delivery the driver gets the delivery share; the shop's balance gets the
  goods minus its commission (`vendor_ledger`). Shops withdraw with
  `request_vendor_payout`; admins pay by mobile money and confirm with the
  transaction id (`admin_process_vendor_payout`; a refused payout returns to
  the balance).

### Business accounts and business profiles

- Account type `partner` (`profiles.role`), chosen at sign-up ("Business").
  After Google or Microsoft sign-up the choice is kept in the browser and
  applied with `set_account_type('partner')`, which only works on an unused
  personal account (no rides, errands, wallet activity or driver
  application) and never for drivers, owners or admins.
- `block_business_account` (BEFORE INSERT on ride_requests, errands, corides,
  coride_bookings, driver_applications, provider_applications,
  verification_cases) and `vendor_quote` refuse business accounts: they run
  their shop only. Their menu is My business (the partner hub) and Help.
- `vendors.profile`: questions that fit the kind of business
  (`web/src/lib/business-profiles.ts`): cuisine, services, halal and
  allergens for restaurants; specialties and custom cakes for bakeries; drinks
  licence for bars (required); pharmacist in charge and Order registration
  for pharmacies (required); departments for supermarkets… Cleaned by
  `clean_vendor_profile` (flat, short values), shown to customers as badges,
  passed to the contract assistant, and used by the template in a
  kind-specific paragraph 2.4 (allergens and cold chain; 18+ and ID check;
  prescription medicines excluded; expiry dates and substitutions).
- Products: `age_restricted` (18+: the quote says so, the customer must
  confirm through `place_vendor_order_checked`, the errand is marked
  `details.age_check` and the courier sees "check ID") and `prescription`
  (shown, refused by `vendor_quote`).

## Gifts: top up a loved one (also from abroad)

- `wallet_gifts`: sender, recipient phone (Cameroon), amount, message,
  funding wallet | payment, status awaiting_payment → delivered, or
  waiting_signup → delivered | refunded. Limits in `app_settings.gifts`
  (500–200 000 FCFA per gift, 500 000 a day, 90 days to claim).
- From the wallet: `send_wallet_gift` (instant, `GFS-…` debit, `GFT-…`
  credit). By card or mobile money: `prepare_gift`, then `payment-collect`
  with purpose `gift_topup` and the gift id; the webhook (`settle_payment`)
  delivers it. A card payer may use a non-Cameroonian phone, so family abroad
  can pay by card on the provider's hosted page.
- A number without an account gets an SMS; `claim_waiting_gifts` (trigger on
  sign-up or phone change) delivers waiting gifts; `expire_gifts` (pg_cron,
  03:20 UTC) refunds unclaimed ones to the sender (`GFR-…`).
- Wallet credit is closed-loop: it pays rides, errands, shop orders and tips
  inside MboaExpress and cannot be withdrawn as cash by customers.

## Account types at a glance

| Account | Menu | Notes |
| --- | --- | --- |
| Passenger (`customer`) | Home, Book a ride, Co-ride, Deluxe, Errands, Shops, WhatsApp/SMS, Current ride, Trip history, Wallet; More: Promotions, Safety, Help, Complaints, Become a driver | Summary emails switch in Settings |
| Driver (`driver`) | Requests, Current trip, Errands, Messages, Earnings (trips and errands), Driver plan, Tips, Wallet, Trip history, Finances & tax (trips and errands); More: vehicle, verification, ratings, quality, rates, extensions, safety, accident report, help, complaints | |
| Private owner (`owner`) | Dashboard, My co-rides, Create co-ride, Bookings; More: Safety (owner tools), Help | |
| Business (`partner`) | My business; More: Help (partner answers) | Database refuses rides, errands, orders and driver applications |
| Administrator (`admin`) | Dashboard (all-time counts, live map from driver positions, errands, shops, complaints) and the admin pages | |

Labels come from `web/src/lib/roles.ts`; the bell (`web/src/lib/notifications.ts`) shows only real items for each account type, each opening its page. Changing the terms or privacy notice bumps `PRIVACY_NOTICE_VERSION` (`web/src/lib/auth.tsx`), so everyone accepts the new version once.

## Summary pages and backup emails (trips and errands)

- `summary_links`: one token per trip or errand (64 characters), owned by
  the customer, valid `app_settings.summaries.link_days` (365) and extended
  each time it is used. `summary_link(kind, id)` gives it to the customer
  (or an admin). `public_summary(token)` is the page `/?summary=<token>`
  (no sign-in): status, route or address, times, first names, vehicle and
  plate, the receipt lines the customer paid (never the commission or the
  driver's earning), errand items with real prices, fees, tip, timeline,
  and the driver's position only while under way. No phone numbers, no
  delivery code.
- `email_outbox`: one row per trip or errand. A trigger queues it when a
  trip becomes completed or an errand delivered, if the account has a real
  email (accounts created from a phone number have a placeholder address)
  and `profiles.email_summaries` is on (Settings › Notifications).
  `request_summary_email` ("Email it to me") requeues it, at most 10 an
  hour. The `summary-mailer` function takes the queue
  (`email_outbox_take`, service role only), builds a French or English email
  (`profiles.language`) with a link to the summary page and sends it with
  Resend; failures retry with growing delays, then stop after 5 tries
  (`email_outbox_done`). Scheduled every minute, the same call also sends
  waiting SMS / WhatsApp messages (`channel_outbox`).
- Retention: `clean_summaries()` (pg_cron, 03:40 UTC) deletes email log rows
  after 90 days and expired links. `app_settings.summaries.email_enabled`
  switches the automatic emails off for everyone.

## Admin analytics: financial assessment

- `admin_finance(days)` (admins only) adds up, for the period, across rides,
  errands and partner shops: MboaExpress income by stream (trip commission,
  errand fees, shop commission, driver passes, Deluxe memberships), how
  customers' spending is split (drivers, couriers, shops, goods bought at
  markets, MboaExpress), spending by line of business, payment methods,
  tips (rides and errands, wallet and cash), money out (driver and partner
  payouts, refunds, discounts), balances held for others (customer and
  driver wallets, partner balances, waiting gifts) and top-ups by channel.
- Admin › Analytics shows these as rings (`DonutChart` in
  `web/src/components/Charts.tsx`): at most six parts (the rest folds into
  "Other"), colours fixed by position from a validated categorical palette,
  a 2px gap between parts, a legend with exact amounts and shares, the total
  in the centre and a table view; plus take rate, paid out and held KPIs.
- Admin › Complaint routing is a two-pane inbox (queue on the left, the
  selected complaint on the right) with a ring of open complaints by nature,
  "Accept suggestion", team tiles, authority referrals (now including
  MINSANTE and the data protection authority) and "Mark resolved" with a reply.

## Help & support: public offices and the legal team

- `web/src/components/PublicOffices.tsx`: the public offices relevant to each
  account type, by name, role and official website (no unconfirmed phone
  numbers): for businesses the DGI (impots.cm), the RCCM registry and CFCE,
  the CCIMA (ccima.cm), MINCOMMERCE, the commune, MINSANTE and the Order of
  pharmacists for food businesses and pharmacies, the CNPS and the personal
  data protection authority (APDP, Law No. 2024/017); for passengers and
  owners the consumer, transport and data offices. Businesses see emergency
  numbers as one compact line.
- The MboaExpress legal team and data protection officer: `app_settings.legal`,
  read with `legal_contacts()`, filled in by admins in Settings
  (`admin_legal_settings`); until then the card says the team is being set up
  and to write in the chat.

## Countries and devices

**Countries** (migration `20261219110000_rollout_devices.sql`, Admin › Countries): each country's record holds its data law, data authority, rule for storing data abroad, the authority's decision, database hosting and project ref, rollout wave, regulator, payment methods and emergency numbers. Gabon, Côte d'Ivoire, Senegal and Congo are prepared as planned (hidden from users) with country-specific launch tasks. Plan: one Supabase project per country, same migrations (see the rollout plan doc).

**Devices in the Security Center**: the app registers each session's device (`register_device`) with a random install ID (`lib/device.ts`, stored only as a SHA-256 hash), coarse details (platform, browser, form factor, installed app) and a position rounded to 0.1° only if location is already allowed. No IP address. Users see and sign out their devices in Settings › Your devices; admins see them in Security Center › Devices (`admin_devices`, each viewing logged) and can block a device on one account or on every account (`admin_block_device`): its sessions are deleted and `is_isolated` refuses guarded actions from its sessions. Detectors: one device on 3+ accounts, more than 3 new devices in 24 h, more than 500 km within 2 h. Retention: 180 days (`device_retention`, daily cron). Limit: a browser cannot prove its identity; resetting the app gives a new ID, so account isolation stays the tool for repeat cases.

## Handover PINs (rides, errands, shop orders, parcels)

One rule everywhere (migration `20261219090000_handover_pins.sql`):
1. **Issued on acceptance.** The trip PIN (`ride_pins`) and the delivery code (`errand_codes`, `parcel_codes`) are created when a driver or courier accepts, and renewed if another one takes over. Customers cannot read them while the request is still searching. WhatsApp/SMS/USSD replies say the PIN comes by SMS on acceptance.
2. **Arrival first.** The trip starts only from `arrived`: set by the geofence (120 m) or by `driver_arrived`, which is refused beyond 400 m when the phone shares a fresh position (`app_settings.handover`). Errands and parcels need `errand_at_door` / `parcel_at_door` before the code can be typed (offline handovers set the arrival time themselves).
3. **The customer is prompted** (full-screen prompt with the PIN and a vibration; the recipient's tracking page shows "at the door") and gets the PIN by SMS as a backup.
4. **The driver types it.** The customer says it out loud, so it works without the customer's data connection and for recipients without the app. Wrong attempts are counted (they were not, for errands, before), 5 lock entry for 10 minutes and alert the Security Center.

## Diaspora parcels, phase 1

Migration `20261219100000_diaspora_parcels.sql`, UI in `components/Parcels.tsx`. A freight forwarder is a partner business with category `forwarder` (apply, contract, activation as usual; the contract gets screening, customs broker and handover obligations).
- **Forwarder** (`forwarder_register_parcel`, `forwarder_register_parcels` for a pasted manifest): registers parcels that reached its Douala depot. Fees come from `app_settings.parcels` (base + per km from the depot + per kg above 5, plus a service fee). The recipient is texted the amount and a `?parcel=` tracking link. Actions: set duties, hold/release, paid at counter, return, hand over to the courier, counter pick-up with the recipient's code.
- **Recipient** (matched by phone; `claim_my_parcels` after sign-up): sees the parcel under Errands, pays from the wallet (`pay_parcel`), reads the code.
- **Courier** (approved, Errands on): `parcel_open_jobs` (no name or phone before accepting), `accept_parcel` (code issued and texted), handover at the depot confirmed by the forwarder, `parcel_at_door`, `deliver_parcel` with the code. Earnings go to the wallet and to Finances & tax.
- **Money**: duties paid in the app go to the forwarder's balance; the courier earns 85% of the delivery fee; service fee and commission stay with MboaExpress. Fees the forwarder collected itself (prepaid, paid at counter) are debited from its balance.
- **Booking from abroad (proof of concept, migration `20261220090000_parcel_bookings.sql`)**: forwarders that take bookings publish their €/kg rates and drop-off address in their profile (`parcel_forwarders`, `parcel_quote`). The sender books (`book_parcel`: contents confirmed, estimated freight paid to the forwarder at drop-off, Cameroon fees optionally paid from the wallet), can cancel before drop-off with a refund, and follows the parcel. The forwarder advances it (`forwarder_advance_booking`: received abroad with the real weight → shipped with the flight or vessel → arrived in Douala with duties), then phase 1 takes over. Statuses: booked, received_origin, in_transit before awaiting_payment/ready.
- Not yet: customs data link (CAMCIS), insurance, automatic return after a holding period, offline parcel handover, card payment by the sender.

## Phones

The web app is laid out for phones first: a bottom tab bar (`MobileTabBar.tsx`) with each role's four main places and "More" for the full menu (hidden on the booking screen, which has its own bar, and from large screens, which show the sidebar); a sticky header that respects the phone's notch (`viewport-fit=cover`, safe-area padding); 16 px fields so iPhones do not zoom; no double-tap delay; tables scroll inside their card.

## Power cuts and weak networks (resilience)

Phones and shop tablets go offline when the power goes. The server keeps the service honest without them, and the app keeps the essentials working.

**On the server** (migration `20261217090000_resilience.sql`, settings in `app_settings.resilience`):
- Shops send `vendor_heartbeat` every 2 minutes from the dashboard. After 20 minutes of silence they stop taking orders (`SHOP_UNREACHABLE`); after 30 minutes `resilience_sweep` closes them and texts the owner. Reopening clears it.
- `resilience_sweep` (cron `mboa-resilience-sweep`, every 5 minutes): drivers with no position for 10 minutes and no job go offline; shop orders not accepted within 15 minutes are refunded; errands with no courier after 45 minutes are refunded; rides with no driver after 20 minutes are cancelled and the customer is told by SMS.
- When a driver accepts an app booking, the customer also gets the driver, plate and PIN by SMS (`sms_backup_app_rides`), so a phone that loses data still has them.
- `complete_trip_offline` and `complete_errand_offline` accept an end of trip or a handover recorded without network, with the real time (`offline_time` clamps impossible times). Both are idempotent. A wrong delivery code recorded offline is not applied: it returns `failed` and logs `offline_handover_failed` for the team.

**In the app** (`lib/offline-core.ts`, `lib/offline.ts`, `lib/connectivity.ts`, `ConnectivityBanner.tsx`):
- A banner shows when the connection drops, with "What still works": emergency calls, SOS by SMS to the trusted contacts with the position, the saved trip PIN and driver, delivery codes, booking by USSD or SMS.
- Saved on the phone, per account, with an expiry, erased at sign-out: trip snapshot (12 h), delivery codes (72 h), emergency contacts (7 days), channel numbers. Nothing else.
- Outbox: only the two offline completions above can be queued. They are sent when the network returns; failures are shown to the user.
- Data saver (Settings → Data and battery; automatic on slow networks, when the phone asks to save data or below 20% battery): slower refreshes, smaller photos, driver position every 20 s instead of 10 s.
- The service worker (`mboaexpress-v2`) keeps the latest app shell so the app still opens offline, with a minimal emergency page as a last resort.

## App Store and Google Play readiness

Everything above runs in the web app, which already installs as an app (PWA).
The planned store route is a small Expo shell that opens the web app full
screen and adds what a browser cannot do well. Notes for that step:

- **Payments in the stores.** Apple and Google require their own in-app
  purchase only for digital content used in the app. Rides, deliveries, shop
  orders and wallet credit spent on them are physical goods and services, so
  mobile money and cards stay allowed (Apple App Review Guidelines 3.1.3(e)
  "Goods and Services Outside of the App"; Google Play Payments policy
  exemption for physical goods and services). Keep wallet credit spendable
  only on those.
- **Not "just a website".** Apple can refuse an app that only wraps a web
  page (guideline 4.2). The shell should add native push notifications (new
  orders for shops, offers for drivers), background location for drivers,
  the camera for basket photos, and deep links (`/?errand=…`).
- **Shops on phones.** The partner dashboard is the same screen; push
  notifications replace "keep this page open".
- **Money from abroad.** Card payments go through the payment provider's
  hosted page (no card data touches MboaExpress). Before launch, confirm with
  the provider that foreign cards are enabled and check with a lawyer whether
  the wallet and incoming gifts need an e-money or payment licence (COBAC /
  BEAC rules in CEMAC) or must run under a licensed partner's licence, and
  how foreign-exchange rules apply to transfers from abroad.


## Browsers

- Supported: Chrome, Edge and Samsung Internet from 2020 (Chrome 87+), Firefox 78+,
  Safari and iPhone/iPad from iOS 14. Set in `web/vite.config.ts` (build target) and
  `browserslist` in `web/package.json` (CSS prefixes).
- Older or "lite" browsers (Opera Mini, very old Android) get a short French/English
  page in `web/index.html` telling them which browser to use, instead of a blank screen.
- Copy and share go through `web/src/lib/clipboard.ts`, which falls back to the old
  copy method where the Clipboard or Share API is missing. Optional features
  (vibration, battery, voice notes, random IDs) are checked before use.

## Shelf hold (shop orders nobody collects)

Migration `20261223090000_shelf_hold.sql`, settings in `app_settings.shelf_hold`.
- When the shop marks an order ready, `vendor_hold_until` is set: the shop's own time (`vendors.hold_minutes`, 15–240, Shop › Shop details), else 30 min for restaurants and bakeries, 60 min for the others.
- `shelf_hold_sweep` (cron `mboa-shelf-hold`, every minute): at the deadline `return_to_shelf` cancels, refunds in full and texts the customer, the shop and the courier if any. `vendor_status` becomes `returned`; the shop confirms with `vendor_order_action(..., 'restocked')`.
- A courier who does not collect within 20 min loses the order to the others. One who accepts near the end gets up to 20 min, never past ready + hold + 20 min. A courier within 400 m of the shop gets up to 10 more minutes.
- An order still being prepared follows the general rule (no courier after 45 min, or the preparation time + 15 min if longer).

## What the customer sees from order to delivery

Migration `20261223100000_order_updates.sql`, settings in `app_settings.order_updates` (each message can be switched off).
- Slot (`slot_from`, `slot_to`), worked out by the trigger `order_slot` at every step, shown by `OrderTracker.tsx` in the app and on the tracking page (`/?o=` + 16 characters; old `/?errand=` links still work).
- Messages for orders placed in the app: confirmation (email, or SMS without a mailbox), on the way (slot + delivery code), cancelled by someone else, delivered with a rating link. Orders by WhatsApp or SMS keep `errand_notify`; rides keep their own messages.
- Rate later: `rate_later` (called by `summary-mailer`) emails `/?rate=<token>`; the page reads `rating_page` and answers with `rate_by_link`. One row per trip in `rating_links`, unreadable from the app, 14 days, one answer.
- Rating: `rate_errand` in the app, or `/?review=<token>` without an account. The token is in `errand_review_links`, which nobody can read, because the courier can see the tracking link. One rating per order, within 14 days, stored in `ride_reviews.errand_id` and counted in the courier's quality score.
- Texts and emails leave only if the every-minute `summary-mailer` job works (docs/TEST_DEPLOY.md); `Check Supabase` in GitHub Actions says whether it does.

## Finding a courier

Migration `20261224090000_dispatch.sql`, settings in `app_settings.dispatch`.
- `dispatch_on_open` starts the search when an order needs a courier (a shop order: at "ready", or 15 min before the end of the preparation; a scheduled one: 45 min before). `dispatch_sweep` (every minute) runs the next round.
- Rounds: 5 nearest free couriers within 3 km, then 15 within 6 km, then everyone within 15 km, plus couriers whose phone lost the connection but accepted notifications (6:00 to 22:00 Douala). "Go offline" is respected (`profiles.offline_by_choice`). The open list stays visible to all approved couriers.
- After 4 min: bonus of 150 FCFA, 300 at most, paid by MboaExpress (`errands.courier_bonus`, included in `driver_earning`). After 10 min: the team is notified; Admin › Errands shows waiting orders and can alert everyone again.
- Alerts: `courier_offers` (card with sound, `CourierAlerts.tsx`) and `push_outbox` (Web Push, `push-send`). Offers never contain the customer's name or phone.

**Calls from the database.** `call_function(name)` posts to our Edge Functions with a random key in `internal_config` (readable by the server only); the address is written there by the deploy workflow. The timer `mboa-send` replaces the job typed by hand in the dashboard. `ensure_timers()` creates every timer and runs at each deploy: add new timers there.

## Rides: the right vehicle, then the nearest driver

- **Refunds.** `refund_cancelled_ride` gives a paid ride's money back to the wallet on any cancellation (passenger, no driver, no-show, team, mobile money confirmed late). `wallet_refund_ride` never pays twice.
- **Vehicle space.** `vehicle_models` holds passengers and suitcases per model; `vehicle_space` links each driver and keeps their own figures. First answer: `vehicle_space_rule` (name patterns, careful when unknown). Then `vehicle-space` asks Claude about new models every 10 minutes: model names only, never a driver, plate or photo; an answer under 0.6 confidence changes nothing and stays "To check" for the team. The team's figure always wins. Without `ANTHROPIC_API_KEY` the rules work alone.
- **Matching** is a database rule (`driver_takes`, `job_driver_ok`), not an AI decision: vehicle type, room for passengers and luggage, approval, Deluxe, service, airport region. It decides who sees, is alerted about and can accept a ride.
- **Moto and luggage.** Never together, on any passenger trip (`check_ride_vehicle_rules`); the booking page greys the moto out and says why.
- **Alerts.** `job_dispatch` / `job_offers` do for rides and parcels what `errand_dispatch` / `courier_offers` do for orders (same `dispatch` settings; no bonus). The trigger is deferred to the end of the booking so luggage and pickup are known. Rides booked ahead alert drivers 90 minutes before.
- **Steps.** `accept_ride`, `release_ride` (driver cannot come: the others are asked at once), `passenger_no_show` (10 minutes after arrival, `dispatch.no_show_min`), `cancel_ride` (until the trip starts). `one_job_at_a_time` stops a second job.
- **Estimates shown to people** (`lib/predictions.ts`) are distance, time, usual traffic by hour and CO2. No live weather or traffic source is connected, so none is claimed.

## Courier shifts

- `courier_shifts` (zone, hours, places, guarantee per hour) are opened in Admin › Errands › Courier shifts; `shift_bookings` holds who booked and the result. Settings: `app_settings.shifts`.
- `shift_sweep` runs every minute: reminder an hour before, automatic start when the courier is online in the zone (or on a job), presence in minutes, "missed" after 20 minutes, and the end (after a job under way).
- Guarantee: `guarantee_hour × hours − earned` (deliveries, parcels and rides; never tips), paid once to the wallet. Needs 80% presence and at most 2 refusals; otherwise the reason is stored and shown. Capped by `max_guarantee_hour`.
- Dispatch: a courier on shift in the zone is asked with the first round, before nearer couriers; rides reach them only when nobody else is found.
- Shifts are optional and nobody loses work for not taking one. Have a labour lawyer check fixed hours with guaranteed pay before launch (risk of being treated as employment).

## Around a trip

- Ride for someone else: `set_ride_rider`; the driver sees and calls the traveller, who gets the PIN by text; the booker can also send it on WhatsApp.
- `give_change`: the driver keeps the cash and the change moves from their wallet to the passenger's, once per cash trip, within 3 hours.
- `passenger_ratings`: averages are shown only from 5 ratings; "I felt unsafe" alerts the Security Center.
- Pages are downloaded on first opening (`App.tsx`, `page()`); the essential ones are fetched in the background so they still open during a network cut.

## Loyalty, busy times, photos, relatives who pay

Migration `20261227090000_loyalty_busy_photo_family.sql`.

* **Loyalty.** `refresh_loyalty()` counts rides, errands and parcels of the last 30 days, the rating, the cancellations and serious incidents, and stores the tier in `driver_loyalty`. A tier is kept 30 days after it was last earned. `driver_commission_rate()` stays the only place that sets a trip's commission: the lowest of the normal rate, the rate minus the tier's points, and the pass. Couriers get the same points off the delivery fee. Settings: `app_settings.loyalty`.
* **Busy times.** `busy_fare()` prices every quote (app, WhatsApp, SMS, USSD). It raises a price only if the team switched it on **and** an official maximum percentage is in force in `fare_caps`; the lowest ceiling wins, and results are rounded down to 25 FCFA. A ceiling in francs also binds the normal price in town. The increase is on the quote, the ride and the receipt. A price asked for later is only valid for that time.
* **Driver's photo.** `driver_photos` + private bucket `profile-photos`. Required by `submit_verification()`; approved by a person. `can_see_photo()` decides who may open it: the driver, the team, and a customer from acceptance to 24 hours after the trip. Pictures are redrawn on the phone, which removes the place where they were taken.
* **Papers.** `my_start()` lists what each kind of account must send; `StartGuide.tsx` opens on it right after sign-up. Files go to `provider_documents`. Private owners have their own approval (`owner_files`), kept apart from `provider_status` so it never opens ride requests.
* **A relative pays.** `ride_pay_requests`: the link shows a first name, two areas and the price. The payment is a wallet gift to the traveller, who then books; the price asked is kept for 48 hours. A ride paid by card reaches drivers only once the payment is confirmed (`waits_for_card`).
* **From abroad.** `lib/abroad.ts`: times are always a clock in Cameroon. Being abroad is guessed from the phone's time zone; nothing is sent.

## French and English

- `web/src/i18n`: `jsx-runtime.ts` stands in for `react/jsx-runtime` (alias in `vite.config.ts`) and translates the text of screen elements; `fr.ts` holds the French, keyed by the English text, with `{0}` for values. A missing text stays in English; nothing breaks.
- To add or correct a text, edit `fr.ts` only. When an English text changes in a page, change its key too. `translate="no"` on an element leaves its text alone.
- Chosen on the sign-in page, in the account menu or in Settings; kept on the device and in `profiles.language`. The French terms and privacy policy must be checked by the lawyer before launch.
- Not translated yet: driver onboarding, accident report, partner application and the team's pages.

## Rules, driver tax and borders

Migration `20261228090000_rules_tax_borders.sql`, explained in `REGULATION.md`. Screens: `AdminRules.tsx` (team), `Borders.tsx` (passengers), the tax card in `DriverFinances.tsx`, `WorkNotice` in `StartGuide.tsx`. Timer `mboa-rules`. Tests: database group 55.

## Messages

- `ride_messages` holds the chat of a ride (`ride_id`) or an errand / shop order
  (`errand_id`). The table is read-only for the app: writing goes through
  `send_trip_message()`, reading marks through `read_trip_messages()`.
- `trip_conversation()` is the only place that says who may write and until when:
  from acceptance to 24 hours after the end, never after a cancellation. A
  customer who booked by WhatsApp or SMS is called instead, unless they wrote.
- A driver only reads what was written while the job was theirs (`driver_id`).
- `my_conversations()` feeds the page, `my_unread_messages()` the badges. The
  push notification names the sender, never the content.
- Ready-made messages (`QUICK` in `web/src/lib/messages.ts`) are stored in
  English and shown in each reader's language.

## Waiting and missed rides

- Settings: `app_settings.no_show` (Rules & licences page, `admin_set_no_show`).
  Free waiting: moto 5, car 10, intercity / private driver / Deluxe 15, airport
  pickup 45 minutes. The clock starts at arrival, never before the booked time
  or the landing (`wait_start`). `trip_wait()` feeds the countdown.
- `passenger_no_show` needs the time to be over, a call (`call_sessions`) or a
  message since arrival, and the driver near the pickup. A driver cannot cancel
  a ride directly (`guard_driver_cancel`).
- Fee, **off by default**: after the full refund, `no_show_settle` takes it from
  the wallet and gives all of it to the driver. Cash: no fee, but after
  `cash_limit` missed rides `guard_cash_after_no_shows` refuses cash for 30 days.
  `admin_waive_no_show` refunds the passenger; the driver keeps the money.
- `admin_complaint_chat` opens a trip chat only for an open complaint of someone
  on that trip, and writes it in the security log.

## Backend review, 25 December 2026 (`20270113090000_backend_review.sql`, test group 72)

- **Payments.** A refund returns everything paid for a ride (wallet, mobile money, extra hours), once. An operator that refuses, then confirms, is credited. One payment link: one payer; a second one gets the money back. When a provider's answer is lost, no other provider is asked. `payments_sweep()` (every 2 minutes) and the `payment-sweep` function finish payments whose app was closed.
- **Unpaid trips.** `my_unpaid_ride()` blocks the next booking until the last trip is paid; the driver can record cash with `take_cash_instead()`.
- **Trips.** Direct updates only move forward: route, time, hours and price change through functions. Trips are never deleted. One lock per driver when a job is accepted. Accepted but not started after 12 hours: cancelled and refunded.
- **Hourly bookings** ("taxi en course", By the hour on the home page): one hour at least, yellow cab (`countries.hourly_rate_taxi`, 2,500 FCFA) or private car with driver (`hourly_rate_car`, 2,500). The database sets the price; `request_extension()` / `answer_extension()` charge the extra hours.
- **Taxi en course, automated** (`20270218090000_taxi_en_course.sql`, `CourseCard.tsx`): `ride_courses` is the clock,
  started by the PIN. After the time booked each full minute adds a sixtieth of the hourly price, rounded
  down to 25 F (`course_minutes`, `course_sum`, `20270220090000_minute_by_minute.sql`; `course_sweep` every minute; `course_bill` has the last word when the trip ends, also offline). Both add stops
  (`ride_stops`, 30 km around the pickup, forgotten after 90 days). The driver can say "I cannot continue" (nothing more
  is added); the passenger ends the time, the driver confirms or contests, and without an answer it ends after 10
  minutes. One total at the end: cash, Mobile Money or wallet, no card. Settings: `app_settings.course`.
  Once the time booked is over, `CoursePopup.tsx` shows both phones the same timer and the total going up (`lib/course.ts`).
- **Gifts to a number without an account** open with a 6-digit code (10 tries), because a number typed at sign-up proves nothing.
- **Another city** (`20270126090000_long_trips_and_markets.sql`, `LongTrip.tsx`). Two services: `intercity` (car with driver, fuel and
  tolls included) and `own_car` (a driver for the passenger's car, by the day; also by the hour, `hourly_rate_driver`). One way, same
  day, or nights there (14 at most): `long_trip_price()` is the only formula, used by `quote_long_trip`, `book_long_trip` and
  `ask_stay`/`answer_stay` (a night more during the trip: the driver decides, the wallet is charged when he accepts).
  `ride_requests.long_trip` is written by the server only; such a trip does not end by itself on arrival.
- **Checks for `own_car`** (`20270127090000_own_car_checks.sql`, `OwnCar.tsx`). Driver: `own_car_drivers`, licence held for
  `app_settings.long_trips.licence_years` (3), date compared by the team with the licence; `driver_takes()` hides the requests until
  then. Owner: `declare_my_car()` just before each booking (plate, insurer, end date, sentence kept word for word), required by the
  trigger `guard_owner_car` and copied to `ride_owner_cars`. Pickup: `confirm_owner_car()` by the driver, or `start_trip_with_pin`
  answers `CAR_CHECK`. More nights cannot go past the insurance. The sentence should be read by a lawyer or an insurer.
- **Prices by market** (`trip_prices`, Countries > Prices). Same services everywhere, own prices: estimates (Cameroon x cost of living
  x exchange rate, our own guess) until confirmed; ride, shared taxi and long trips cannot open on an estimate.
  `country_database_setup` applies them to a new country database.
- **Shared taxi** (`20270125090000_shared_taxi.sql`, `SharedTaxi.tsx`, `AdminSharedTaxi.tsx`; service `coride`). One price per
  person: `seat_price()` (350 by day, 400 from 22:00) times the fares of the trip, `seat_fares()`: a named route first (Akwa -
  Bonamoussadi: 2), else one fare for each 6 km, 3 at most. Each passenger has an ordinary ride (PIN, payment, SOS);
  `taxi_seats` links it to the driver's open `taxi_runs`. `taxi_best_route()` compares every order of stops (2,520 at most);
  `taxi_fit()` refuses a pickup when no seat is left, when somebody would spend more than 10 minutes over the direct trip, or
  would pass the arrival promised (`due_at`). The trigger `one_job_at_a_time` applies it, whatever the app sends. People from
  the street are counted by the driver (`taxi_street`). Settings: `app_settings.shared_taxi`, page Pricing & commissions.
  Open in the test project only; closed elsewhere until the ministry answers in writing.
- **Shared seats.** `cancel_coride_seat()` gives seats back; an owner who cancels frees and tells every passenger; bookings are visible to that passenger and the owner only.
- **Foundations.** Balance never below zero, no table writes for visitors, an index on every link between tables.
- **Older phones.** `web/postcss.config.js` adds fallbacks for `dvh` and `inset` (Chrome before 108, Safari before 15.4, Firefox before 101).

## City fares (`20270114090000_city_fares.sql`)

- `service_fare(service, km, min)` is the only city price formula (app, WhatsApp, SMS, small deliveries). Rounded up to 50 FCFA; `busy_fare` then applies the official taxi ceiling.
- Moto 150 + 75/km + 12/min (minimum 350); shared ride 200 + 90 + 18 (500); car 300 + 130 + 25 (700); small delivery 300 + 90 + 12 (500), by car at the car price.
- Commission 10% on moto and car. Passes 500 a day, 2,500 a week (5%). Loyalty: 1, 2, 3 points.
- `ride_requests.price_rates` keeps the prices of the booking: receipts use them, never those of the day the trip ends. `driver_rates()` feeds Finance and tax.
- The shared ride is closed until the ministry says whether the official seat price (350 FCFA by day, 400 at night) applies. Open it in Admin, Countries & rollout.

## Discount codes and districts closed to motos (`20270115090000_promo_and_moto_zones.sql`)

- `ride_requests.fare` is what the passenger pays, `promo_amount` what MboaExpress adds. The driver's earning, commission, tax and receipt use both (`tripValue()` in the app).
- `apply_promo(quote, code)` puts the code on a price; `book_ride_from_quote` checks it again under a lock. Once per person and per phone, optionally first trip only, at least 100 FCFA left to pay. Cancelled: the code comes back (`promo_on_ride`). Cash trips: the discount is credited to the driver's wallet at the end. A driver cannot take a discounted ride booked on a phone they also use.
- City rides booked with a quote only: not airport, intercity, Deluxe, deliveries, WhatsApp or SMS.
- `moto_zones`: circles with optional hours, edited in Admin, Rules. `moto_closed(lat, lng, at)` looks 30 minutes ahead. Enforced for quotes, bookings, small deliveries, WhatsApp/SMS prices, couriers and parcels. Only the start and the end are checked, not the route in between.

## Pro mode

- `lib/mode.ts` keeps the choice on the phone (`mbx:mode`); `useWorkMode` for screens, `workMode()` elsewhere. Pages read it to hide family and household services: home, services, both menus, booking sheets, history, airport, wallet, help topics (`WORK_TOPICS`), Awa's suggestions.
- It changes what is shown, never what is allowed: the server rules are the same. A trip is a work trip through `set_trip_purpose`.
- My work day (`lib/work-day.ts`, `lib/day-plan.ts`): meetings in the phone's storage only, one list per account.

## The journey thread, the same on every booking

- `Thread.tsx` (`Point`, `BeadMark`): green diamond done, gold now, empty to come. Used by `RouteStops`, `LiveLine`, `OrderTracker`, `TripDetail` and the border relay. Pickup is green and destination gold everywhere, map included.
- `TripTools.tsx`: "Remind me to leave" (a calendar file with an alarm, `lib/calendar.ts`: works without network or notifications; hidden in the Android app for now) and "Share". On booked trips, carpool seats, guided visits, work meetings and border trips.
- Booking page: three wishes (cheapest, fastest, comfort) pick a ride in one tap.

## Border relay (prototype)

- One booking (`relay_book`), two ordinary trips tied by `border_relays`: `leg1` to the post, `leg2` from the other side. Everything a trip has (PIN, SOS, receipt, commission) works for each half. The tax of Cameroon is held only for drivers of Cameroon.
- `border_crossings.relay`: `off`, `test` (test project only), `open` (post confirmed in the last 30 days, licensed partner, both meeting points, a driver on each side). Drivers are chosen by the team for one side (`relay_drivers`); a half is seen and taken only on its side.
- Order (`guard_relay_ride`): half 1 cannot start before driver 2 has accepted; half 2 not before half 1 is over. Cancelled before the road: both. At the border the passenger uses `relay_refused`: half 2 is paid back, less `travel_pct` when driver 2 was seen there; `relay_back` gives the way back at `back_pct`, to driver 1 when he is still within `stay_min`.
- `relay_sweep` every minute: the hour of half 2 follows the position of driver 1, driver 2 is called `call_min` before, the passenger without news is asked, then the team.
- A service of its own: page `relay` (`RelayPage.tsx`), opened from Neighbouring countries and from Services. The ordinary booking page only shows a door to it (`RelayDoor`), with the addresses carried over. `relay_roads()` says which roads are offered today; when none is, the tile and the option are not shown.
- Driver 2's waiting starts after the time to cross (`wait_start`). Settings in `app_settings.border_relay`.
- Half 2 is always paid by wallet at booking. Only posts in the same currency.

## Who ends a trip

- `trip_end_state(ride)`: `near` (within 500 m, setting `early_radius_m`), `far`, `unseen` (no position for 3 minutes) or `exempt` (by the hour, parcels, another city, a driver for the day).
- "Complete trip" is refused when far (`guard_trip_end`); the driver gives a reason with `end_trip_early`. Unseen: the trip ends and the passenger is asked whether they arrived. An end sent later from a phone without network is asked, never refused.
- The passenger says "I get out here" (`ask_to_get_out`), the driver confirms. After 10 minutes still in the car, the team is told.
- Price: the passenger's choice is the full price. The driver stops: the smaller of the distance from the start and the progress towards the destination; nothing for a breakdown in the first 5 minutes. Paid in advance: the difference goes back to the wallet.
- Question to the passenger (`my_trip_end`, `answer_trip_end`). "No", or no answer in 3 minutes (`trip_end_sweep`): the team is told (page SOS alerts, `admin_trip_ends`), and SOS stays 10 minutes. The driver never sees the answer.
- `driver_drops.kind = 'ended_early'` counts in Drivers to watch, except when the passenger asked first.

## Paying the driver directly, and operators that do not answer

- Drivers give their own mobile money numbers (`driver_pay_numbers`, `save_pay_number`; refused during a trip, a change is pushed to the driver, a number shared by several drivers goes to the Security Center).
- `ride_pay_ways` gives the passenger of one ride the operators that are down, the driver's numbers (trip under way, or finished less than 7 days ago and unpaid) and the state of a direct payment. The app keeps it on the phone during the trip.
- `paid_driver_direct` (passenger: "I have sent it") → `answer_direct_payment` (driver: received or not). Two "not received" go to the team (`admin_settle_direct`). No answer: a reminder after 10 minutes, counted as received after 24 hours (`direct_pay_sweep`).
- The ride becomes `Cash · MTN MoMo` or `Cash · Orange Money`: MboaExpress never holds the money, every rule for cash applies, the commission is noted in `cash_dues` once.
- `pay_channel_stats`: an operator is down when 3 different people or more met no answer in 30 minutes and at least 60% of payments did. The team can force it (`admin_set_channel`, page "Ways to pay", view `apay`). A closed operator is refused by `start_payment`.
- To settle before real money: whether drivers may receive fares on a personal account (MTN, Orange, a lawyer).

## Commission on cash trips, and drivers to watch

- The driver keeps the cash. The commission is written in `cash_dues` and taken from the wallet, in parts if needed, whenever money arrives (`collect_driver_tax`, trigger `collect_on_credit`). The wallet itself never goes below zero.
- Warning at half the limit, cash offers paused at the limit (`cash_blocked`), 2 000 FCFA by default and 5 000 for a trusted driver (50 trips, rating 4.5). Trips paid in the app are never paused. Trips finished before this version are not charged.
- `driver_drops` keeps each trip given back or cancelled after acceptance. `driver_watch_sweep` runs every 5 minutes and sets `watch` or `alert`. Passengers who did not come are not counted.
- The app never punishes by itself: the team decides on the page "Drivers to watch" (`awatch`). Rules are in the settings `cash_commission` and `driver_watch`.
- The passenger's reason goes only to `driver_drops`; the ride keeps `customer_cancelled`, because the driver can read the ride.

## Guides, forecast and automatic discounts (`20270128090000_forecast_and_discounts.sql`)
- **Awa or Bato** (`lib/guide.ts`, `GuideChoice.tsx`): chosen on the phone, changes the drawing, the name, the voice of the tour (`/voice/bato/…`) and the name given to the AI. Chat answers follow the language of the question: `lib/spoken-language.ts` for the help articles (French or English), the AI itself for the others.
- **Forecast** (`city-forecast` function, `lib/forecast.ts`, `ForecastStrip.tsx`): MET Norway, free for commercial use, credited on screen, kept 3 hours in `city_weather`. Only the point of the city is sent. Roads: `city_roads()` from our own finished trips (30 per hour at least), else the usual rush hours; it is not live traffic. Shown 5:30-9:30, 15:30-19:30, and when rain is less than two hours away.
- **Discounts** (`auto_discount`, `app_settings.discounts`, Admin > Promotions): first trip 20 % (500 at most), back after 30 days 15 %, every tenth trip 20 %, quiet hours 5 %. Car and moto in town, 600 FCFA at least, one at a time, not added to a code, checked again at booking, stopped by the monthly budget. Same path as the codes (`promo_amount`): the driver earns the full price. Off outside the test project until the team turns them on.
- **Radar** (`20270129090000_radar.sql`, `lib/map-art.ts`, `LiveMap.tsx`): around the pickup, yellow taxis, black private cars (`deluxe_approved`) and motos, positions rounded to 100 m without a name (`nearby_drivers`; nothing where `hide_nearby` applies). While a driver is looked for, the circle is the one of `dispatch_job` (3, 6, then 15 km) and the count is the drivers really asked (`ride_search`, the passenger only). A vehicle lights up when the beam passes over it.
- **Prices with a discount** (`Deal.tsx`): tag and price to pay, the real price crossed out, everywhere a passenger reads a fare.

## The road of a trip (`20270130090000_trip_roads.sql`, `trip-route`, `lib/road.ts`)
- Once a driver accepts, the radar gives way to the streets: `useTripRoad` asks the `trip-route` function once for the way from the driver to the pickup, then once for the trip. The vehicle glides along that line from one GPS position to the next (5 s); the part done turns grey. More than 150 m away from it three times in a row, a new road is asked. Without a road (no network, limit reached) the vehicle moves in a straight line.
- Road service: any OSRM server in `ROUTING_URL`. Default: FOSSGIS (OpenStreetMap), one question a second at most, credited on the map; **for testing only**. Before the opening, use a paid or own OSRM server. Two rounded points are sent, nothing about the people. Limits: 8 questions per part of a trip, `app_settings.routing.daily_max` a day.
- Test project only: a `tester.…@mboa.test` driver whose phone sends no position drives along the road by himself (`trip_driver_position`, `simulated`), and the map says so.
- **The moving dot** (`LiveLine.tsx`, `RouteStops`): the green dot goes from Pickup to Destination with the share of the road really done (`useLegProgress`; never backwards), on the passenger's page, the driver's and the shared link. Arrival within 150 m of the destination ends the trip by itself (`trip_geofence`): the dot becomes a tick, "Arrived", then the payment opens. In the test project a simulated car arrives by the same rules (`simulated_step`).

## Trips booked ahead, the PIN and moto passengers (`20270201090000_booked_ahead.sql`)
- `scheduled_sweep` (every minute): tells up to 30 suitable drivers once about a trip booked ahead (`ride_plans.announced_at`), reminds both sides the day before (`day_for`) and an hour before (`reminded_for`), and tells the driver to set off from the position of the phone, the drive plus ten minutes (`leave_for`). A trip given back starts again. Two trips at the same hour are refused (`trip_hours`, error `PLANNED`).
- **A trip booked ahead is a request until a driver accepts it** (`20270206090000_confirmed_by_driver.sql`, `RideTime.tsx`). Before that `change_trip_time` moves the day and the time, five times at most; if the hour changes the price, the passenger accepts the new one (cash) or cancels and books again (already paid). Once accepted, only a cancellation is possible. If the driver gives it back, it is a request again.
- Intercity buses: `DayStrip` shows seven dated days and a calendar; `lib/company-colors.ts` gives each company its own colour (ours, not its brand), always with its name.
- **Who pays a cancellation** (`20270208090000_cancellation_fees.sql`, `CancelFee.tsx`): `cancel_call` is the one place that decides, on facts: minutes since acceptance, distance the driver really covered (`ride_approach` keeps a distance, never a position), lateness, and who is said to have asked. Any doubt is free. The passenger's fee goes to the driver, the driver's to the passenger, nothing to us. `cancel_preview` shows it first. In cash nothing is taken: it counts towards paying in advance. One switch, `no_show.enabled`: on in the test project, off elsewhere until the conditions are approved.
- **Older people and teenagers** (`20270207090000_carpool_and_care.sql`, `Care.tsx`): the app announces the kind of trip just before booking, a trigger applies the rules in the same transaction. Car only; teenagers 13 to 17 also inside the city, 5 am to 9 pm, agreement of a parent (Law No. 2024/017), driver rated 4.5 with 30 trips. The driver is told after accepting only. No age and no illness is stored; erased after 30 days.
- **Carpool** (`CoRidePage.tsx`): search by city and direction, alerts for 14 days, one booking per car, phone numbers only between people who travel together and until 6 hours after departure.
- **Pages by need**: `market`, `essentials`, `moving` (`ErrandPage`), `meals`, `bakery`, `groceries`, `pharmacy`, `drinks`, `shops` (`Shops`), `send` (`SendInCity`); `errands` is now "My orders". Cards on Services turn over (`FlipCard`).
- **Full scan of 27 December 2026** (`20270209090000_full_scan.sql`): a waiting or no-show fee needs the driver seen near the pickup (`seen_at_pickup`); a jump faster than a car proves nothing; WhatsApp and SMS follow the same cancellation rule as the app; refunds reach a frozen wallet, so a paid trip can always be cancelled; carpool offers take the owner's name, the seats and the status from the server, only coming departures are public, the plate and phone come with a confirmed seat (six bookings a day at most); reviews are read by their author, their driver and the team only; addresses are erased 90 days after the day of the trip, not of the booking; export and deletion cover the new tables. Removed: the unreachable "Top drivers" page (it merged drivers with the same first name). Questions of travellers are filed by topic (`TOPICS`, checked by a test).
- `planned_trips()` feeds the lists of both sides (`PlannedTrips.tsx`, `lib/planned.ts`). The page `journey` is "Scheduled trips"; a trip under way takes its place and is called "Your trip".
- `pin_watch()` returns the PIN only when the driver is two minutes away (20 km/h by road) or there. `PinPopup.tsx` shows it on every page until the trip starts. `near_pickup` sends one notification, never with the PIN in it.
- `moto_people(country)`: 1 unless the team says 2 (Rules and licences). The test project shows 2 in Cameroon. Article 13 of decree 2008/3447/PM asks for a seat for two, driver included, and two helmets: ask the ministry before the opening.
- The second passenger adds `moto_price.second_pct` (50 %) to the moto fare (`20270205090000_moto_second_passenger.sql`). A moto quote is made for the exact number of people: one cannot book two on a price for one.

## Company accounts (`20270202090000_company_contracts.sql`, `CompanyPage.tsx`, `AdminBusinesses.tsx`)
- Details, contract text written by the database (`business_contract_body`), signature (name, position, SHA-256 of the text), countersignature by an administrator, then a 10-character code for the staff. A signed text cannot change (`business_contract_fixed`). Outside the test project nobody can countersign before the RCCM of MboaExpress is entered in Partners.
- `business_statement(month)`: work trips only, by district. No credit and no company money: each trip is paid when it is taken. **A lawyer must read the text before the first real signature.**

## Addresses while typing (`20270203090000_place_search.sql`, `place-search`, `lib/places-search.ts`)
- Our own places at once, accents ignored, then OpenStreetMap through a Photon server: `PLACES_URL`, default the public server of komoot, **for testing and light use only**. One question a second, 150 a day per person, 2,000 a day in all, answers kept 30 days without any link to a person. Chosen places keep their position on the phone (`mbx:coords`).

## Parcels in the city (`20270204090000_parcel_size.sql`, `ParcelForm.tsx`, `lib/parcel-fit.ts`)
- Usual items give a size to start from; the same rule on the phone and in `parcel_fits()` chooses moto, car or Moving. It is a rule, not an AI: it answers without a network and can be explained. Limits in `app_settings.parcel_fit` (change `ROOM` with them).
- The recipient gets a code by SMS when the parcel leaves; `finish_delivery` is the only way to end it. Name and phone of the recipient are erased after 30 days.

## Moving between pages (`lib/history.ts`, `SwipePages.tsx`)
- Each page is an entry of the phone's history: the edge gesture of the iPhone, the Android button and our swipe (right: back, left: forward) all use it. The page does not zoom: fields are 16 px, `touch-action` stops two fingers outside the maps.

## Reviews, points, work mode and parcels by side (`20270210090000_reviews_points_parcels.sql`)
- **Reviews**: four points for a ride (on time, welcome, safe driving, clean vehicle), three for an order. `score_ride_review` works out the average on the server; `refresh_rating` puts the average of the last 50 on `profiles` (`rating`, `rating_count`, `rating_parts`), shown from the third review. Before this, `profiles.rating` stayed at 5.0 for ever.
- **Points** (`app_settings.points`, `lib/points.ts`): 2 points for 100 FCFA paid, 1 point = 1 FCFA, from 100 points, up to 50 % of a trip and 1,000 points, ended after 6 months without a trip. They use the promotion machinery (`auto_rule = 'points'`), so the driver is paid in full, receipts and finances agree, and a cancelled trip gives them back. They are not added to a discount, and are outside the monthly budget of the discounts. On in the test project only. Drivers have no points: their reward is the commission of their tier; `my_loyalty` says what it saved.
- **Work mode** (`lib/mode.ts`): kept on the phone; private car, Deluxe, airport and by the hour come first on the home page, Services and the booking page.
- **Parcels from abroad** (`lib/parcel-sides.ts`, `inDiaspora`): sending is shown to phones set far from Africa and the Caribbean (clock only, no position), or to somebody who already sent one. The recipient sees the page once a parcel is registered, with the code from that day: `parcel_code_ready` creates it, `parcel_issue_code` keeps it, and it changes only after a wrong try or a courier who gives up. Push messages never contain the code. **Before opening: check phone numbers by SMS**, because a parcel joins an account by its phone number.
- **Street passengers of a yellow taxi**: a number (`taxi_street`) or a place and a number (`taxi_street_riders`), no person, no commission, forgotten when they get out or after two hours.
- **Menu**: icons only or with names (`mbx:menu`); the version is in `lib/version.ts` and `web/package.json`, checked by a test.

## Near you, places and festivities, the airport (`20270211090000_near_you_and_places.sql`)
- **Private figures of the shops**: `vendors` was readable by any signed-in person (balance, tax number, contact, commission, team notes). It is now for the shop and the team; everybody else reads the view `shops`. A shop's phone goes to the two people of an order (`order_shop_phone`).
- **Near you** (`lib/near.ts`, `NearbyShops.tsx`): the distance is worked out on the phone, the position is never sent, and it is asked for only after a tap. Open shops first, then offers, then the closest within 12 km; otherwise the shops of the main city, with no distance.
- **Offers** (`set_vendor_offer`, `offer_price`): 5 to 50 % on the whole list, 60 days at most, paid by the shop; commission on the reduced price. No offer for pharmacies, none on alcohol or tobacco. `vendor_quote` has the last word.
- **Places and festivities** (`content_items` of kind `place` and `event`, `Discover.tsx`, `Scenes.tsx`): written per country with a source, changed in Admin > Content by country. `season_from`/`season_to` (month-day) come back every year. The drawings are ours and general: never the copy of a monument that is an artwork, nor a photo without rights.
- **Airport** (`AirportPage.tsx`, `AirportMoment.tsx`): both ways on one page; during the ride, a welcome or a goodbye, and the driver's phone becomes a board with the passenger's first name only.

## Other cities and guided visits (27 December 2026)

- **City to city:** `long_trip_estimate` measures between the two city centres (`city_at`, 20 km), so the district never changes the price. `ride_requests.long_trip` keeps `to_city`, `city_drop` and the drop-off agreed with `set_drop_place`. A trip whose destination is a whole city never ends by itself (`trip_geofence`).
- **One name per service:** `lib/page-name.ts` lets the booking page name itself in the top bar.
- **Guided visits:** `visit_agencies`, `visits`, `visit_departures`, `visit_bookings`, `visit_cars`, closed to the API and used only through functions. Nothing is sold unless the agency's licence, its insurance and the service `visits` are valid that day (`visit_sellable`). Largest group (`visit_largest`): seats of the cars free that day, less one car in reserve, less what other visits still need, less the guide, never above `guide_max`. `visit_sweep` (every ten minutes) confirms or refunds 24 hours before. Drivers are paid by `visit_pay_car`, tax withheld; the share of the agency (90 % less the cars) is paid by the team outside the app.
- The sample agency (`demo`) sells only where `demo_wallet_topups` is true: the test project.

## The right vehicle for the group

- One rule on the server, `size_for(people, suitcases)`: the smallest size that carries both. Settings in `app_settings.vehicle_sizes` (seats, suitcases, supplement in %), changed by the team in Prices (`AdminVehicleSizes.tsx`). Start values: car 4/2/0 %, large car 4/4/25 %, van 6/7/60 %, minibus 12/10/110 %. The supplements are ours to test, not a market survey.
- Prices with suitcases: `quote_trip_for`, `quote_long_trip_for`, `relay_quote_for`; by the hour in `guard_client_fare`. A yellow taxi stays a car; a bigger group gets a private vehicle. A moto or a shared taxi never takes a suitcase.
- `ride_quotes.size/bags` and `ride_requests.vehicle_size` (trigger `ride_size`): suitcases of the quote go with the trip from the start, and a trip cannot outgrow its price (`NEW_PRICE`). Who is asked: `vehicle_fits`, with the real room of each vehicle.
- `vehicle_advice` tells the page the size, and whether such a vehicle works with us; if not, two cars. Page side: `lib/vehicle-size.ts`, `components/VehicleAdvice.tsx` (`GroupPicker`, `VehicleAdvice`, `SecondCarCard`). Deluxe keeps its own classes; a driver for the passenger's own car has no size.

## Night colours

- `lib/theme.ts`: Automatic (default), Light or Dark, in Settings. Automatic follows the sun where the phone is: its position when already allowed (kept on the phone, rounded to 0.5 degree, never asked nor sent for this), else a town of its time zone. Checked each minute; printing stays light.
- `web/dark.js` works out the night twin of every colour rule at build time; `night-check.mjs` checks the result in CI. New screens need nothing special: use the usual classes. A colour written in `style` or in a drawing is not seen by it: use `var(--mbx-ink)`, `var(--mbx-grid)` or `useTheme()`.

## Stops on the way (ordinary trips)

`20270303090000_stops_on_the_way.sql`, `TripStopsCard.tsx`, `lib/stops.ts`. Up to three stops from the moment a driver
accepts until the end (taxi, moto, private car, airport, one way to another city; not shared taxis, parcels, relays, return trips).

- **Price**: the detour and five minutes there, at the kilometre and minute rates of the trip and with the vehicle size
  (`stop_price`, settings `stops`). Commission and tax follow, since they are counted on the final fare.
- **Who decides**: the passenger sees the price, then adds. What the driver writes is a question (`state = 'ask'`, ten
  minutes) and changes nothing until the passenger says yes. A trip already paid is completed from the wallet, or the stop is refused.
- **Order**: placed where the detour is the shortest. By the hour, stops keep the order in which they were added and cost nothing more.
- **Live**: the position marks a stop as reached, then made (`stop_geofence`). The street route, the thread, the arrival time
  and the shared link (`shared_trip.stops`) go to the next stop. The trip does not end by itself while a stop is to be made.
- A stop never reached is taken off the price at the end, and refunded if it was paid.

## Hailed in the street (yellow taxis)

`20270304090000_street_riders.sql`, `StreetPassenger.tsx`, `SharedTaxi.tsx`. A driver whose car is not a private car
(`yellow_taxi_only`: `deluxe_approved` is false) writes where somebody without the app gets out.

- **One seat**: a fare per person and part of the way (`street_way`), placed in the shared run by `taxi_items`. A place that makes
  someone already on board late is refused. **Whole taxi**: only when it is empty, at the taxi tariff, stops in the order asked.
- **Stops on the way** (`taxi_street_via`): one at a time in a shared taxi, five for a whole taxi. The fare is a suggestion, paid in cash.
- **App passengers on board** see the new time, the number of stops before theirs and the way to the next stop
  (`shared_taxi_ride.via`, about 100 m precise, no name or address). `trip_route_context` follows the first stop of the run.
- The place is deleted when they get out: a tap, or the position (a minute there, then gone).

## The car in the street, quick votes, Deluxe line

`20270305090000_car_and_quick_votes.sql`.

- **Plate first** (`VehicleLook.tsx`, `trip_vehicle`): plate, model and colour of the car that carries this plate. The colour comes from the
  papers, or from the driver (`set_my_vehicle_color`) until the team has checked it. Unknown colour: no drawing, since a wrong one misleads.
- **Votes during the ride** (`RideVote.tsx`, `ride_votes`): asked once, after about 40% of the time planned. The driver sees shares only
  (`my_ride_votes`): a day later, five by five, from three people at least. Words go to the team (`admin_ride_votes`). No effect on the rating. Kept one year.
- **Deluxe** (`DeluxeSameTrip.tsx`, `deluxe_same_trip`): after a well rated private car, airport or intercity trip, the true price of the same way,
  once in two weeks at most.

## Mboa Club

`20270306090000_mboa_club.sql`, `ClubPage.tsx`, `TripEndLine.tsx`, `AdminClub.tsx`. Settings `club` (admin, Pricing). A prepaid month
(`join_club`), never renewed by itself. A share of each ordinary ride returns to the wallet once it is finished **and** paid (`club_on_ride`, once per
trip, limit over 30 days). The fare, the driver's share, the commission and the tax do not move: the credit is our cost
(Finance: income `club`, money out `club_credit`).

- Rides: moto, taxi (shared and by the hour too), private car, airport. Not: a fare already reduced, another city, borders, deliveries, company trips.
- Deluxe includes it with its own shares; Club days already paid wait until Deluxe ends.
- The share cannot be set above our normal commission. With a driver on a pass (5%), it can take all the commission of that ride.
- A refund takes the credit back. The app shows people what their own rides would have returned, and says when it is not worth it.

## Birthday gift

`20270307090000_birthday_gift.sql`, `Birthday.tsx`, `AdminBirthday.tsx`. Settings `birthday` (admin, Promotions), with their own switch and monthly limit
(`birthday_spent`, apart from `discounts_spent`). `birthday_off` works out the gift; `auto_discount` compares it with the other discounts, never adds them.
Moto and taxi, once in 300 days per person and per phone. A free ride (fare 0) is always booked as "Cash": nothing to pay, settled when it ends, and the
driver gets the whole price in the wallet, as with any discount on a cash trip. `promotion_uses.once`: codes and the first trip once per person; points, quiet
hours and the other automatic discounts can come back.

## Faults, invitations, drivers kept

`20270309090000_faults_friends_drivers.sql`. **Faults** (`lib/faults.ts`, `AppFaults.tsx`): a page that fails sends its message, page and kind of phone
(`report_app_error`: cleaned of mails, numbers, keys and ids; 20 a day per person; kept 90 days). A new fault, or a repaired one that returns, is pushed to the team.
**Invitations** (`Invite.tsx`, settings `invites`): points for both after the friend's first paid ride; never on the same phone; own monthly limit.
**Drivers kept** (`MyDrivers.tsx`, `favourite_drivers`): after a trip together; `dispatch_job` asks them in the first wave up to the second distance, first in the list.
The driver only sees a number, from three people.

## The observatory of the team

`20270310090000_observatory.sql`. `admin_cube(subject, days)` returns figures already counted (dimensions, measures, twice the period to compare): never a name of a
person, a number, an address or an id; places become districts (`district()`). The page does the rest on the phone: `lib/cube.ts` (filters, comparison, files),
`cube-sets.ts` (the 16 subjects: measures, words, charts, made-up example), `cube-advice.ts` (recommendations, each with its proof), `cube-ask.ts` (questions in French
and English), `ObsCharts.tsx` (the instruments), `Observatory.tsx` (the screen). `App.tsx` `OBSERVED` places it under the title of each page (`UnderHeader`).
To add a subject: a branch in `admin_cube`, an entry in `SETS`, test group 123.
`AdminHome.tsx` + `ControlMap.tsx`: the control room. `admin_live` every 10 seconds while the page is seen (opening it is written in the log book once an hour);
`admin_heat`: usual demand by square of 1 km, day and hour, from three requests.
"Ask the AI" sends totals only (`brief()`) to `admin-insights` `{ summary }`; without `ANTHROPIC_API_KEY` the app's own rules remain.

## Case files: the exact moment, the device, the report

`20270311090000_case_files.sql`. `admin_case(kind, id)` (event, sos, complaint, driver, person) returns the moment, the facts around it (`trail_of`: never the words of a message nor a full address),
the devices of the account with a suspicion score (`devices_at`: named by the alarm +55, first seen in the 48 hours before +35, three accounts or more +25, 300 km from the usual one +20, last to sign in +15, two visits at most +5)
and is written in the audit log once a day per file and administrator. `lib/case.ts` groups the facts, writes the story and the printable report; `CaseFile.tsx` is the side window (`CaseDesk` + `useCase()` opens it from anywhere).
`auto_isolate` (app_settings, **off**) lets `auto_isolate_device()` block the first device when a high alarm rings and the score reaches 80; never an administrator, never during a trip or an SOS.
Failed pages keep the last 15 steps (`app_error_moments`: page, kind of button, network, refused function), 30 days, never a word typed or shown. `admin_find` is the search of the team space (Ctrl K, `AdminFrame.tsx`).
The scenes at the top of the pages are in `AdminScenes.tsx`; the complaints page aims for a first decision in 1, 4, 24 and 72 hours (urgent, high, normal, low), set in `ComplaintBoard.tsx`.
