# Data protection (Cameroon Law No. 2024/017)

The full proposal (obligations, governance, data inventory, hosting choice,
checklist, questions for counsel) is the "MboaExpress — data protection
proposal" document. This file maps it to the code.

| Requirement | Where it is handled |
| --- | --- |
| Consent recorded | `consents` table; sign-up sends `accepted_terms_version` (web `Login.tsx`), stored by `handle_new_user`; switches in Profile (`PrivacyControls.tsx`) call `record_consent` |
| Access (copy of my data) | `export_my_data()`; "Download my data" in Profile |
| Erasure | `request_account_deletion()` / `cancel_account_deletion()`; `process_due_deletions()` anonymises after 7 days (`anonymize_user`), keeping ride and payment records without identity |
| Retention limits | `purge_expired_personal_data()`; periods in `app_settings.retention`; scheduled daily with `pg_cron` |
| Breach register | `security_incidents` (admins only) |
| Access control | Row Level Security policies in `supabase/migrations/` |
| Minimisation | Exact trip coordinates removed after 90 days; payer phone numbers after 90 days |

All in `supabase/migrations/20261204110000_privacy_compliance.sql`, tested in
`tests/supabase/security_test.sql` (groups 13 and 14).

Still to do before launch: limit which profile fields other users can read
(phone numbers are currently visible to any signed-in user), log admin access
to driver documents, and complete the governance steps in the proposal.

After `process_due_deletions` completes a request, its `follow_up` column
lists the steps outside the database: ban the login and replace its email
through the Supabase Auth admin API, and delete the person's files in the
`driver-documents` storage bucket.

## Portraits, papers and payment links (December 2026)

* Portrait: ordinary photo, no face recognition, never sent to an AI service. Legal basis: safety of passengers and checks before driving. Seen by the driver, the team, and the customer of a trip until 24 hours after it. Deleted with the account.
* Papers (ID, licence, registration, insurance, RCCM, NIU): private bucket `driver-documents`, opened only by the person and administrators.
* When an account is deleted, the files of `driver-documents/<id>` and `profile-photos/<id>` must be removed by hand in Supabase Storage; the data request says so.
* Trips that ended before the destination (`trip_early_ends`): the reason given by the driver, the distance left, the passenger's answer. Read by the team only; the driver never sees the answer. In the data export of each person, without the other's words.
* Border trips (`border_relays`): the two trips, the times of the crossing or the refusal, ready-made messages. Never the reason of a refusal, nor a copy of the travel papers. The other driver sees a first name and a plate. Before a real driver of another country is used, the transfer rule of that country applies.
* Meetings of "My work day": on the phone only, never sent to our servers. The places typed are looked up on the map to work out the time to leave.
* Driver's payment numbers (`driver_pay_numbers`): read only by the driver, and by the passenger of a trip under way or not yet paid (7 days). Erased with the account; the number and reference kept in `direct_payments` too.
* Payment link: 64 random characters, open 48 hours, no phone number and no street.

### Driver tax (December 2026)

Per ride: fare, tax and state, seen by the driver and the team. The monthly list for the tax office holds name, taxpayer number, rides, fares and tax: legal obligation of the platform. Opening the list is written to the security log. Kept as accounting records. Border requests are counted per country and day, without any person.


## Waiting list of the "coming soon" page (/bientot, /soon)

- **Kept:** one contact (WhatsApp number or email), country, interests, language, source of the visit (`?s=fb`), version of the consent text. Purpose: telling people about the opening. Nothing else may be sent without a new agreement.
- **Who sees it:** nobody in the app. Admins there see counts only; the list is opened in the Supabase dashboard (Table Editor > waitlist).
- **How long:** 12 months, then erased by the daily privacy task. People delete their contact themselves at the bottom of the page.
- **Abuse:** 100 requests a day per connection and 120 a minute in total, with a coded count erased the next day.
- Before the launch: move the list to the project of the country, then empty it here.
- **Responsible:** Mouandjo Liberte Louison, named on the page with contact.mboaexpress@gmail.com. Replace with the company in `web/bientot.html` (French and English) once it is registered.

## Monitoring of cancelled trips

- Purpose: find trips done outside the app. Data: trip, kind, reason, and whether the driver was seen near the destination within 90 minutes, from the position already shared while online. No route is stored, only yes or no.
- Kept 12 months, included in the driver's data export (without what a passenger said), read only by administrators. No automatic decision: a person contacts the driver first.

## Added on 27 December 2026

- **Ride for a relative** (`ride_private`): the name, the phone and the note for the driver are kept apart until a driver accepts. Drivers who only look at open requests never see them. Erased when the request is cancelled.
- **SOS**: position followed until the person says they are safe, the team closes the alert, or 12 hours pass; details hidden from the team's list once closed. A police station is told only with a written agreement.
- **People hailed in the street** (`taxi_street_riders`): a place and a number of people, no name or phone; deleted when they get out, two hours later at most when the driver opens the page again.
- **Votes during a ride** (`ride_votes`): three thumbs and an optional comment, read by the team only; the driver sees shares over several trips. Deleted after one year.
- **Stops of a trip** (`ride_stops`; also shown on the link the passenger shares): forgotten after 90 days, like the positions of the trip; included in the export of a person's data.
* Birthday (`birthdays`): optional, day and month only, never the year. For one gift a year. Read by the person alone; the team sees counts. Removed by the person at any time, and with the account.
* Pages that failed (`app_errors`): message, page, kind of phone, cleaned of names, numbers and keys; 90 days. Who met them is kept for the count only (`app_error_people`), never shown.
* Invitations (`invites`): who invited whom, to pay the points once. The inviter sees counts, never the name of the friend.
* Drivers kept (`favourite_drivers`): seen by the passenger alone; the driver sees a number from three people.
* Case files: administrators only, every opening recorded; facts and districts, never the words of a message. The suspicion score of a device is a help: a person decides, and the automatic isolation is off by default. Steps before a failed page are kept 30 days, without any typed or displayed word.
* Observatory: the files taken away hold counted figures only. The live map shows drivers on duty (first name, plate) and the start of trips under way; opening it is recorded.
