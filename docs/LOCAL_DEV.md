# Run MboaExpress locally with sample data

Everything runs on your computer: a local Supabase (database, login, Edge
Functions) and the web app. No real payment accounts are needed: demo mode
credits wallet top-ups instantly.

## 1. Install once

- **Node.js 20+**: https://nodejs.org
- **Docker Desktop** (the local Supabase runs in containers): https://www.docker.com/products/docker-desktop
- **Supabase CLI**: no separate install needed: run it with `npx supabase ...`
  (as below). Or install it: macOS `brew install supabase/tap/supabase`,
  Windows `scoop bucket add supabase https://github.com/supabase/scoop-bucket.git`
  then `scoop install supabase`. A global `npm install -g supabase` is not supported.
- **VS Code** (optional): a convenient editor; use its built-in terminal
  (Terminal > New Terminal) to run the commands below.
- **Git**, then get the code:

```bash
git clone https://github.com/studgenius/mboaexpress.git
cd mboaexpress
git checkout main
```

## 2. Start the backend with sample data

```bash
npx supabase init            # first time only; answer "N" to the IDE questions
npx supabase start           # first run downloads the containers (a few minutes)
npx supabase db reset        # applies every migration, then supabase/seed.sql
```

`npx supabase start` prints the local URLs and keys. Keep the **API URL**
(`http://127.0.0.1:54321`) and the **anon key** for the next step. Studio,
the database browser, is at http://127.0.0.1:54323.

Run `npx supabase db reset` again at any time to go back to a clean sample state.

## 3. Start the payment functions

```bash
cp supabase/functions/.env.example supabase/functions/.env
# set APP_ORIGIN=http://localhost:5173 in that file; leave provider keys empty
npx supabase functions serve --env-file supabase/functions/.env --no-verify-jwt
```

Leave it running in its own terminal. With demo mode on, wallet top-ups
succeed without any provider.

## 4. Start the web app

```bash
cd web
cp .env.example .env.local
# VITE_SUPABASE_URL=http://127.0.0.1:54321
# VITE_SUPABASE_ANON_KEY=<anon key from step 2>
# VITE_GOOGLE_MAPS_API_KEY=  (optional; landmark suggestions work without it)
npm install
npm run dev
```

Open http://localhost:5173.

## Update from VS Code (no more ZIP downloads)

Do this once, instead of downloading a ZIP:

1. Install **Git**: https://git-scm.com/downloads (keep the default options),
   then close and reopen VS Code.
2. In VS Code: **File > New Window**, then **Clone Git Repository...** (or
   open the Source Control panel and click **Clone Repository**). Paste
   `https://github.com/studgenius/mboaexpress` and choose a folder. If VS Code
   asks you to sign in to GitHub, accept. Open the cloned folder when asked.
3. Click the branch name at the bottom-left of the window (it says `main`)
   and pick **origin/main**.
4. Copy your two settings files from the old ZIP folder into the same places
   in the new one: `web/.env.local` and `supabase/functions/.env`. Git never
   uploads them.
5. Run **Terminal > Run Task... > MboaExpress: Start backend**, then
   **MboaExpress: Update**.

From then on, every update is: **Terminal > Run Task... > MboaExpress: Update**.
It downloads the latest code, applies new database changes **without wiping
your data** (`supabase migration up`), and installs new packages. Then restart
the web app and the functions (stop them with the trash-can icon in the
terminal panel and start them again with the tasks below).

Other tasks in the same menu: **Start everything**, **Start web app**,
**Start functions**, and **Reset database with sample data** (wipes the local
database and reloads the test accounts).

## Test accounts

Password for all: **MboaTest2026!**

| Email | Role | What is set up |
| --- | --- | --- |
| amina@mboa.test | Passenger | 25 000 FCFA in wallet, 2 past rides, 1 open request |
| paul@mboa.test | Passenger | Empty wallet, no rides |
| driver.eric@mboa.test | Driver | Approved, online, car |
| driver.joel@mboa.test | Driver | Approved, online, moto |
| driver.nadia@mboa.test | Driver | Onboarding, under review |
| owner.serge@mboa.test | Fleet owner | |
| admin@mboa.test | Admin | Admin console |

Use a second browser (or a private window) to be a passenger and a driver at
the same time.

## Things to try

1. **Book and pay.** As Amina: Book a ride, type "Akwa" for pickup and
   "Bonapriso" for destination and pick the suggestions. Quotes appear
   (priced by the server from the coordinates). Choose a ride, pay with
   MboaExpress Wallet: the balance goes down.
2. **Accept as a driver.** As Eric in the other window: the open requests show
   Amina's rides. Accept one, then complete it. Amina's journey screen
   follows.
3. **Top up.** As Paul: Wallet, Add money, MTN MoMo, any 9-digit number
   starting with 6. Demo mode credits it at once.
4. **Security.** As Paul, try to see Amina's rides: there are none to see.
   Nadia (under review) cannot approve herself.
5. **Privacy.** Profile: switch location consent, Download my data, request
   deletion and cancel it.
6. **Admin.** As admin: service prices, complaints, users.
7. **Security Center.** As admin, open **Security Center**. Click **Run scan**:
   it reports that demo top-ups are on and that drivers have no verified
   documents (both true in the sample data). Then try the detectors:
   - as Amina, in a trip chat, type `please send me the code secret` or a test
     card number such as `4111 1111 1111 1111` (it is masked before saving);
   - as Paul, book 6 rides in a row;
   - type `' OR '1'='1` as a pickup address.
   Each appears in the Security Center within seconds. **Isolate** Paul from
   an event: he can no longer book or pay until you **Release** him in
   **Scans & isolation**. **AI briefing** gives a plain-language summary
   (rule-based, or written by Claude if `ANTHROPIC_API_KEY` is set in
   `supabase/functions/.env`). **Report** opens a printable report: choose
   "Save as PDF" in the print window.

8. **Live map.** As Paul, open **Book a ride**: the map shows Douala with
   Eric's car and Joël's moto (approximate positions), and "Drivers near you"
   below the map gives counts and the nearest time. Type a pickup such as
   "Akwa": the map moves there. As Amina, **Book again** fills in a past trip.
   After Eric accepts a ride, the rider's **Current ride** screen shows his car
   on the map with "Driver ~N min away". On a real phone in Cameroon, a driver
   who goes online shares GPS every 10 seconds; from abroad the position is
   ignored and the sample position stays.

9. **Trip PIN.** As Amina, book a ride; as Eric (private window), accept it.
   Amina's **Current ride** now shows a 4-digit PIN. Eric opens **Current
   trip**: **Complete trip** stays disabled until he types Amina's PIN and
   presses **Start**. Five wrong PINs lock starting for 2 minutes and appear in
   the admin Security Center.
10. **SOS texts.** As Amina, press **SOS** in Safety or in the top bar during a trip. Her Ubuntu Circle
   (Maman Ngo, in the sample data) is "texted": with `SMS_PROVIDER=log` the
   message is printed in the functions terminal instead of being sent. To send
   real texts set `SMS_PROVIDER=orange` (or `twilio`, or `orange,twilio` for a
   fallback) and the matching keys in `supabase/functions/.env`.

11. **Airport transfer.** As Amina, open **Book a ride**, tap **Airport**, enter
   an address, tap **I am landing**, choose **Airport transfer**, then enter
   flight `AF 946`, a landing time, and press **Use … as pickup
   time**. The price comes from the server. As Eric, accept: the request shows
   ✈ AF946 and the bag count, and **Current trip** opens a flight pop-up with
   when to be at arrivals (live status if `FLIGHT_API=aviationstack` and a key
   are set; written by Claude if `ANTHROPIC_API_KEY` is set).
12. **Intercity.** Tap **Another city**, then **Yaoundé**, pick a date and
   time: a fixed server price appears. Two addresses in the same city are
   refused with a link to book a normal ride.
13. **Deluxe (premium).** As Amina, open **Deluxe** in the sidebar: no prices
   are shown until she joins. Choose Monthly (15,000 XAF) and **Join**: her
   wallet goes from 25,000 to 10,000 XAF. Now book: occasion, pickup and
   destination, a time at least 45 minutes ahead, an extra stop (+3,000 XAF),
   amenities. Eric (an approved Deluxe chauffeur) sees the request with a gold
   Deluxe box; Joël does not. As admin, **Drivers > Approve Deluxe** adds a
   chauffeur. Booking Deluxe again needs a reset (her wallet is lower).
14. **A whole trip, hands-free.** Amina books Akwa → Carrefour Ndokoti; Eric
   accepts and opens **Current trip** (Test drive on). His car drives to the
   pickup; within ~120 m the ride switches to "at the pickup" and an automatic
   "I'm here" message appears in the chat. Eric types Amina's PIN; the car
   drives on and, within ~150 m of the drop-off, the trip completes by itself.
   Amina sees "You have arrived": pay (cash: Eric taps **Cash received**), then
   rate. The progress bar follows the real distance all the way.
15. **Call and Share.** **Call** opens your phone's dialler (masked calls once
   a voice provider is set, see `VOICE_PROVIDER` in `supabase/functions/.env`).
   **Share** creates a link; open it in another browser without signing in to
   follow the trip live.
16. **Verification, step by step.** As Nadia: **Verification** shows her case
   with the compliance team; **My vehicle** is locked. As admin: **Driver
   verification > Needs action**, open Nadia, **Approve & send to authority**
   (without a mail provider the dossier is "ready to deliver": click **Mark as
   delivered by hand**), then enter a reference such as `DRT-LT/2026/0500` and
   **Approved by the authority**. Nadia becomes active and gets a certificate.
   As Eric: **My vehicle** is locked with his certificate; **Dossier** and
   **Certificate** open printable pages (Save as PDF). A new driver goes
   through Verification (identity & licence), My vehicle (details + 6 photos),
   then submits: the photo check runs at once.
17. **Driver plan.** As Eric: **Driver plan** compares pay-as-you-go with a day
   or week pass on his last 7 days. Buying tops up the wallet by mobile money
   first if needed (instant in demo mode); the next trip is charged 5%.
18. **Driver pages.** Safety, Help & support and Complaints show driver content
   when signed in as a driver; Quality score is calculated live.
19. **No current ride.** As Amina after a trip: Current ride shows "Where to
   next?", her last trip (Book again, Return trip, Rate) and recent trips.
20. **Tips.** During a trip, when the car is under ~1.2 km from the drop-off,
   Amina sees "Almost there. Add a tip?" (suggested amounts, 10% of the fare,
   or her own; wallet or cash). After the trip, a 4–5★ rating offers the tip
   again (3★: "Add a tip anyway"; 1–2★: no tip). As Eric: **Tips & savings**
   shows tips, cash tips to confirm, and three uses: a day pass, a savings
   goal, and the (non-binding) ownership-programme interest register.
21. **Driver pages.** Eric's **Current trip** without a trip shows requests
   waiting, today's numbers, cash to confirm and readiness. **Earnings**: tap
   a trip for the full detail and a downloadable statement.
22. **Admin.** **Drivers**: security watch, then a driver to suspend, restrict
   or reactivate (reason required, logged). **Passengers**: tap one for the
   contact card (call, WhatsApp, email). **Pricing**: edit a service or **New
   service** (it appears in quotes). **Promotions**: ticket-style codes with a
   live preview. **Analytics**: 7/30/90 days, charts, and **Analyse** for
   insights (AI with an Anthropic key, rules otherwise).
23. **First sign-in after this update.** Each account is asked once to
   accept the terms of use and privacy policy (version 2026-12). Both are
   readable from the sign-in page and from Settings.
24. **Two-step verification.** Settings › Sign-in security › Turn on: scan
   the QR code with Google/Microsoft Authenticator, type the code. Sign out
   and back in: the code screen appears after the password. For an admin
   with it on, admin tools only work after the code. First run the VS Code
   task **MboaExpress: Turn on two-step sign-in**: it finds (or creates)
   your local Supabase settings (`supabase/config.jsonc` on newer Supabase
   versions, `supabase/config.toml` on older ones), sets `auth.mfa.totp`
   `enroll_enabled` and `verify_enabled` to `true`, and restarts Supabase.
25. **Trip history (Amina).** Tap a trip: a side panel with the journey,
   receipt and actions. Archive it, or see **Archives** (trips older than 180
   days move there automatically). Export as CSV.
26. **Complaints.** Read "How we handle your complaint", send one: it is sorted
   by nature and urgency (AI with an Anthropic key, rules otherwise). As
   admin, **Complaint routing** assigns it to a team or records a referral.
27. **Wallet.** Hover (or tap) a payment method: the card turns over to show
   how it works. **Card (Visa / Mastercard)** top-ups open Notch Pay's secure
   page (needs `NOTCHPAY_PUBLIC_KEY`; nothing is stored on our side).
28. **Help & support.** Hover over the black robot: Mboa starts a chat
   (answers from the help articles; Claude with an Anthropic key). "Talk to
   a person" turns the chat into a complaint. Below it: the 1-minute survey.
   As admin, **Surveys & feedback** shows the score, ratings, comment themes
   and **Analyse** for improvement ideas.
29. **Become a driver.** Choose one service or several: the page explains
   what each needs, blocks moto + car together (one vehicle per account) and
   the vehicle step follows the choice.
30. **Book by WhatsApp, SMS, USSD or phone (Amina).** The page runs the
   real conversation for her number: "Hi", then 1, a place (e.g. Akwa),
   a destination, then 1 Moto or 2 Car, or one line: "moto from Akwa to
   Bonamoussadi". Prices come from the server; the reply gives the trip
   PIN. Needs the functions running. Places need coordinates in
   `cameroonian_locations` (or `GOOGLE_MAPS_API_KEY`). Channel numbers are
   set per country in admin › Countries & rollout › Channels & safety.
31. **Countries & rollout (admin).** Gabon is being prepared, Côte d'Ivoire
   and Senegal are planned. Open one: tick the checklist, fill settings,
   channels and emergency numbers, then Launch › Open a pilot (only once
   every required task is done).
32. **Driver wallet (Eric).** Digital fares (wallet, MoMo, card) reach his
   wallet after commission once the trip is paid; cash stays with him.
   **Withdraw to mobile money**, then as admin › Payouts & training › Payouts
   enter the transaction reference and **Mark paid** (or reject: the money
   returns to his wallet).
33. **Trip history and ratings (Eric).** Tap a trip for the journey, earning
   and statement. Ratings show the weekly trend chart and review filters.
34. **Training (Eric).** Quality score › Training & certificates: read the
   lesson, take the quiz, download the certificate; each one adds a point.
   As admin, add a video link per module in Payouts & training › Training.
35. **Accident report (Eric).** Safety › Had a road accident? (or the
   sidebar): emergency numbers, the report with his insurance and vehicle,
   then send the link to the insurer (needs the insurer's claims contact in
   admin › Payouts & training › Insurers), by SMS/email to any number, or
   by WhatsApp. The link opens a printable report without signing in.
36. **Receipts and Finances (Eric).** Trip history › tap a trip: "How it was
   calculated" (base, distance, time, minimum, adjustments, commission,
   tip). Finances & tax: income by period, receipts, statement PDF, CSV,
   and "Create a verifiable statement" (the code/link opens a public page).
37. **Errands (Amina, then Joël or Eric).** Amina › Errands › Market basket:
   type "2 kg de riz, 1 L huile, 3 tas de tomates" › Read my list, pick
   Marché Central, deliver to Bonapriso › See the price › Place. Her wallet
   holds the estimate + 15%. Joël › Errands › Switch errands on › Accept ›
   I am at the shop › photo and price per line (try 900 for tomatoes: it is
   flagged as above the usual 500) › Send the basket. Amina approves (only
   the real total is charged; the rest comes back). Joël › Bought: on the
   way › types Amina's 4-digit delivery code › Delivered: the goods and his
   share are credited to his wallet.
   Also try: **Gas & water** (cash allowed; a reminder is learnt from each
   delivery), **For someone else** (the recipient gets an SMS with the code
   and a tracking link `/?errand=…`; with SMS_PROVIDER=log it appears in the
   functions terminal), **Moving** (film the rooms; moves go to drivers with
   a van or truck as vehicle type), and by WhatsApp/SMS in the
   "WhatsApp / SMS" page: send "4" then a list, or "GAZ". Admin › Errands
   sets the fees, the gas/water catalogue and the usual market prices.
   Photo lists and moving videos need ANTHROPIC_API_KEY; voice notes need
   STT_API_KEY (see `supabase/functions/.env.example`).

38. **Partner shops and gifts.** Amina › **Shops** › Boulangerie Akwa ›
   add 4 croissants › deliver to Bonapriso › See the total › Order now (the
   wallet holds goods + delivery). Paul (who runs the bakery) › **My shop** (in
   the Account menu) opens his shop: Orders › Accept › Ready for pick-up. Eric ›
   Errands › Accept › Picked up: on the way › types Amina's code ›
   Delivered: Eric gets the delivery share, Paul's shop balance gets the
   goods minus 15% (Money tab, then Request payout; admin › Partners marks
   it paid with the mobile money transaction id).
   A new business: sign in as any customer › Become a partner › fill in and
   send. Admin › Partners › the business › Draft with the assistant (needs
   ANTHROPIC_API_KEY; without it the standard template is used) › edit if
   needed › Approve and send. The business › Become a partner › reads the
   contract (Become a partner, in the Account menu) › types its signature › Accept: the shop is live and appears in
   Shops once it adds products and opens. Fill in admin › Partners ›
   Contract details (RCCM, NIU, signatory) before real contracts.
   Gifts: Wallet › **Top up a loved one** › a phone number › My wallet
   (instant) or Bank card / mobile money (from abroad: a card; in demo mode it
   is credited at once). A number with no account receives an SMS and gets
   the credit when it signs up; unclaimed gifts return after 90 days.

39. **Summary pages and backup emails.** Open any trip in Trip history (or
   an errand) › **Summary page**: a page anyone with the link can open
   (`/?summary=…`). It follows the trip or errand live while it is under way
   (map, status, timeline), then shows the full receipt, with Print / PDF.
   **Share link** copies it; **Email it to me** sends the summary by email.
   A completed trip or a delivered errand queues an email automatically
   (Settings › Notifications › Summary emails turns them off). Seed accounts
   use `@mboa.test` addresses, which never receive email: sign up with a real
   address, or with Google, to see one. Locally, with `MAIL_PROVIDER=log`,
   the email is printed in the functions terminal when you press Email it
   to me, or after
   `curl -X POST "http://127.0.0.1:54321/functions/v1/summary-mailer?key=$CHANNEL_WEBHOOK_SECRET"`.

40. **Business accounts.** Sign out › Create an account › **Business**
   (or choose Business, then continue with Google). The app opens on **Set up
   your business**: pick the kind (restaurant, bakery, bar, pharmacy,
   supermarket, grocery, other) and answer the questions that fit it (a bar's
   drinks licence, a pharmacy's pharmacist and Order number, a restaurant's
   cuisine and halal…). The menu has only **My business** and Help: no rides,
   errands, seat sharing or "Become a driver" (the database refuses them
   too). After admin › Partners drafts and approves the contract, the business
   accepts it and runs its shop. In Products, a bar ticks **18+** on drinks
   (customers then confirm their age and the courier checks ID), a pharmacy
   ticks **Rx** on prescription medicines (shown, never sold in the app).
   Paul and Serge keep their personal accounts and see **My shop** in the
   Account menu.

Mobile-money ride payments (MTN MoMo / Orange Money) need a provider. To try
one for real in test mode, create a free Campay demo app at
https://demo.campay.net, put its credentials in `supabase/functions/.env`
with `CAMPAY_BASE_URL=https://demo.campay.net/api`, restart the functions, and
pay with Campay's sandbox number 237677777777 (succeeds) or 237677777770
(fails).

## Automated tests

From the repo root (no Supabase needed):

```bash
npm run test:server
```

With a local PostgreSQL (for example the one Supabase starts on port 54322):

```bash
TEST_PSQL="-h 127.0.0.1 -p 54322 -U postgres" npm run test:server
PSQL_FLAGS="-h 127.0.0.1 -p 54322 -U postgres" tests/supabase/run.sh
```

(Password for the local Supabase database: `postgres`; set `PGPASSWORD=postgres`.)

## Never in production

`supabase/seed.sql` creates accounts with a known password and switches on
demo top-ups. It only runs on `npx supabase db reset` locally; `supabase db push`
to a hosted project does not run it.
