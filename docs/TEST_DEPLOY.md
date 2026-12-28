# Online test version (shareable link) and testing on a phone

> **Working straight from GitHub (no computer needed).** Every push to `main`
> deploys itself: changes under `web/` rebuild the site on Vercel
> (`.github/workflows/vercel-deploy.yml`), and changes under `supabase/`
> apply the new database migrations and redeploy every Edge Function
> (`.github/workflows/supabase-deploy.yml`). Set its three secrets once in
> GitHub › Settings › Secrets and variables › Actions: `SUPABASE_ACCESS_TOKEN`,
> `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`. Follow each run under the
> **Actions** tab. Test seeds (`testers.sql`, `parcels-sample.sql`…) and
> function secrets stay manual, in the Supabase dashboard. The terminal steps
> below are only for a first setup or working on a computer.


This puts MboaExpress online with its own **test** database, so you can
share a link with testers and install it on phones. It uses the sample
accounts, so it is for testing only, never for real users.

You need: a free [Supabase](https://supabase.com) account, a free
[Vercel](https://vercel.com) account (sign in with GitHub), and about 30
minutes the first time. Testing costs nothing:

- **Supabase Free**: 2 active projects, 500 MB database per project,
  50,000 monthly users, 500,000 function calls a month. A free project is
  **paused after a week without activity**: open the dashboard and press
  Restore if testers find the app not loading.
- **Vercel Hobby**: free, for personal, non-commercial use. A closed test
  with invited testers is fine to start; move to Pro ($20/month) before the
  public or paid launch.

## 1. Create the online test database (Supabase)

1. On supabase.com: **New project**. Name it `mboaexpress-test`, choose a
   strong database password (keep it), region **West EU (Paris)**.
2. When it is ready: **Project Settings › API**. Copy the **Project URL**
   and the **anon public** key. You also need the **Reference ID** (Project
   Settings › General).
3. In VS Code's terminal, in the project folder:

   ```bash
   npx supabase login
   npx supabase link --project-ref <reference-id>
   npx supabase db push --remote --include-seed
   ```

   Recent versions of the Supabase CLI target the local stack unless you
   add `--remote`: check that the first line says `Target: … mboaexpress-test`,
   not `127.0.0.1`. This creates every table and loads the sample accounts
   (`admin@mboa.test`, `amina@mboa.test`, `driver.eric@mboa.test`, …).
   Their password `MboaTest2026!` is written in the repository, so section
   3 replaces it before you share the link.
4. In the Supabase dashboard:
   - **Authentication › Sign In / Providers › Email**: turn off **Confirm
     email** for the test project (testers can sign up without an email
     server).
   - **Authentication › Multi-Factor**: turn on **TOTP** (two-step sign-in).
   - **Database › Extensions**: enable **pg_cron** (daily privacy clean-up).
5. Edge Functions (payments, assistant, booking by message, accident links):
   - Copy `supabase/functions/.env.example` to `supabase/functions/.env` and
     fill in what you have. Set `APP_ORIGIN` and `PUBLIC_APP_URL` to your
     Vercel address once you have it (step 2). Empty provider keys simply
     switch those features to their demo/log mode.
   - `npx supabase secrets set --env-file supabase/functions/.env`
   - Run the VS Code task **MboaExpress: Deploy functions to the online
     project** (or `bash scripts/deploy-functions.sh`).

## 2. Put the web app online (Vercel)

1. On vercel.com: **Add New › Project**, import `studgenius/mboaexpress`.
2. **Root Directory**: `web`. Framework: Vite (detected). The build settings
   come from `web/vercel.json`.
3. **Environment Variables**:
   - `VITE_SUPABASE_URL` = the Project URL from step 1
   - `VITE_SUPABASE_ANON_KEY` = the anon public key
   - `VITE_GOOGLE_MAPS_API_KEY` = optional (maps use OpenStreetMap without it)
4. **Git branch**: `main` (the default). Every push to `main` updates the link.
5. **Deploy**. You get an address like `https://mboaexpress.vercel.app`:
   that is the link to share. Every push to the branch updates it.
6. Back in Supabase: **Authentication › URL Configuration** › Site URL = that
   address; add it to Redirect URLs too. Update `APP_ORIGIN` and
   `PUBLIC_APP_URL` in the secrets and run `npx supabase secrets set
   --env-file supabase/functions/.env` again.

Before sharing, run `npm run typecheck` in `web/` once on your Mac. The
online build skips the type check so that a typing detail never blocks a
test; send any errors it prints so they can be fixed.

## 3. Tester accounts (do this before sharing the link)

1. Supabase dashboard › **SQL Editor** › **New query**.
2. Paste the whole of `supabase/testers.sql` › **Run**.
3. The result lists 23 accounts with new passwords. Copy them into your
   private tester list (never into the repository or a public chat):

   | Accounts | For | Ready with |
   | --- | --- | --- |
   | `tester.rider01` … `tester.rider10@mboa.test` | Passenger testers | 20,000 FCFA in the wallet |
   | `tester.driver01` … `04@mboa.test` | Driver testers (car) | Approved, can go online |
   | `tester.driver05`, `06@mboa.test` | Driver testers (moto) | Approved, can go online |
   | `admin@mboa.test`, `owner.serge@mboa.test` | You only | Admin console, fleet owner |
   | `amina`, `paul`, `driver.eric`, `driver.joel`, `driver.nadia` | Demos | Sample history |

The script only runs on a project seeded as a test project, and it gives
the sample accounts new passwords so nobody can use `MboaTest2026!`.
Run it again whenever you want to cut off past testers: every password
changes and everyone is signed out. Run it again after a reset (section 6),
which brings the old passwords back.

Testers can also create their own account with any email (Confirm email is
off on the test project). A driver who signs up goes through onboarding and
waits for you to approve them in the admin console.

Message to send each tester (fill in the link, email and password):

> Bonjour ! Merci de tester MboaExpress (version test, aucun vrai paiement).
> 1. Ouvrez <lien> sur votre téléphone (Safari sur iPhone, Chrome sur Android).
> 2. Installez-la : iPhone › Partager › « Sur l'écran d'accueil » ;
>    Android › menu ⋮ › « Installer l'application ».
> 3. Connectez-vous : <email> / <mot de passe>, et autorisez la localisation.
> 4. Signalez tout problème avec le robot d'aide dans l'application
>    ou en répondant à ce message (capture d'écran bienvenue).

### Errands on the test project

After pulling a new version: `npx supabase db push --remote` (new tables),
then run the VS Code task **Deploy functions to the online project** (adds
`errand-assist`). Then, as admin › Errands:

- **Fees & settings**: set "Address of the app" to your Vercel link (it is
  used in the SMS sent to people receiving a gift).
- **Gas & water** and **Market prices**: add your products and usual prices.
  For sample figures, paste `supabase/errands-sample.sql` in the SQL Editor
  and Run (test project only; it also switches Errands on for the sample and
  tester drivers; change the app address in its last UPDATE if needed).

Drivers switch on **Errands** in their menu. Moves are offered only to
drivers whose vehicle type says van or truck.

### Partner shops and gifts on the test project

After pulling: `npx supabase db push --remote`, then **Deploy functions to the
online project** (adds `vendor-contract` and updates `payment-collect`).

- Sample shops: paste `supabase/partners-sample.sql` in the SQL Editor and
  Run (test project only). It opens a bakery run by `paul@mboa.test` and a
  restaurant run by `owner.serge@mboa.test` (their passwords are the ones
  `testers.sql` printed), each with six products.
- Admin › **Partners** › Contract details: fill in the company's RCCM, NIU
  and signatory before sending real contracts.
- Business test accounts: paste `supabase/business-testers.sql` in the SQL
  Editor and Run (after `partners-sample.sql`). It creates
  `boulangerie.akwa@mboa.test` and `chez.ngono@mboa.test`, which take over
  the two sample shops (Paul and Serge go back to being a passenger and an
  owner), and `tester.business01-03@mboa.test` to try a new business from
  set-up to contract to shop. The passwords are shown once in the results:
  copy them. Running it again gives new passwords.
- Diaspora parcels: paste `supabase/parcels-sample.sql` in the SQL Editor and
  Run (test project only, after `testers.sql`). It creates the forwarder
  account `fret.douala@mboa.test` (password shown once) running "Fret Express
  Douala (exemple)", and three sample parcels for `tester.rider01` and
  `tester.rider02`: one to pay in the app, one prepaid (offered to couriers at
  once), one to collect at the depot with a code. Couriers see parcels under
  Errands when Errands is switched on. Any tester can also play the sender
  abroad: Errands › Send a parcel to Cameroon books with the sample forwarder.
- Testers who want to try the business side create a **Business** account
  at sign-up (a separate account from their personal one). You draft and
  approve the contract in admin › Partners, they accept it in the app.
- Gifts: Wallet › **Top up a loved one**. In demo mode card and mobile money
  gifts are credited at once without a real payment.

### Summary pages and emails on the test project

After pulling: `npx supabase db push --remote` and **Deploy functions to the
online project** (adds `summary-mailer`). Summary pages work straight away
(Trip history or an errand › Summary page). For the emails:

1. Create a free account at https://resend.com (3,000 emails a month, at most
   100 a day). To send to anyone, add and verify a domain you own
   (Resend › Domains: add the DNS records it shows). Without a domain,
   Resend only delivers to your own address, which is enough to try it.
2. Resend › API Keys › Create. Then in a terminal, in the project folder:
   `npx supabase secrets set RESEND_API_KEY=re_... MAIL_FROM="MboaExpress <recus@your-domain>"`
   (before a domain is verified: `MAIL_FROM="MboaExpress <onboarding@resend.dev>"`).
   Also set `CHANNEL_WEBHOOK_SECRET` to a long random text if it is not set yet:
   `npx supabase secrets set CHANNEL_WEBHOOK_SECRET=$(openssl rand -hex 24)`.
   `npx supabase secrets list` shows which secrets are set (not their values).
3. (No longer needed: the timer `mboa-send` does it. Delete a job made by hand earlier.) Old way: Supabase dashboard › **Integrations › Cron**
   (enable it if asked) › **Create job**: name `summary-mailer`, schedule
   `* * * * *`, type **HTTP request**, method POST, URL
   `https://<project-ref>.supabase.co/functions/v1/summary-mailer?key=<CHANNEL_WEBHOOK_SECRET>`.
   This job also sends waiting SMS and WhatsApp messages.

"Email it to me" works as soon as steps 1–2 are done, even without the job.
Testers who signed up with a phone number have no email; Google and
Microsoft accounts do.

## 4. Install it on a phone (like an app)

The link works in the phone's browser, and it installs like an app (full
screen, its own icon, works offline for the app shell):

- **iPhone (Safari)**: open the link › Share › **Add to Home Screen**.
- **Android (Chrome)**: open the link › menu ⋮ › **Install app** (or Add to
  Home screen).

The phone asks for location the first time: allow it (it is needed for
pickup and the driver's position). Location only works on `https://`
addresses, which the Vercel link is.

To test a trip with two phones: sign in as a rider tester on one and as a
driver tester on the other (the driver goes online first). Testers in Cameroon need no fake
location. From outside Cameroon, use a laptop and set Douala as location
(Chrome DevTools › Sensors: 4.0511, 9.7043, Akwa).

## 5. What about Expo Go?

Expo Go runs **React Native** apps. The Expo app at the root of the
repository is the **old** native app (Clerk, Neon, Stripe): it does not have
the unified app's features (verification, wallet, Deluxe, channels,
finances…). Everything built since lives in the web app in `web/`.

So for testing today, use the installed web app (section 4): it is the real,
complete app. For the App Store and Google Play later there are two routes:

| Route | What it is | Effort |
| --- | --- | --- |
| Native shell (Expo + WebView) | A small Expo app that opens the web app full screen, adds push notifications and background location, built with EAS for the stores | Days |
| Full native rewrite | Rebuild each screen in React Native | Months |

The shell route keeps one codebase and is what most teams do first. Shops, gifts
and card payments from abroad already work inside it; see "App Store and
Google Play readiness" in `docs/ARCHITECTURE.md` for the store payment
rules and what the shell must add.

## 6. Look after the test project

- Reset the test data: `npx supabase db reset --linked` (erases the online
  test database and reloads the sample accounts). Run `supabase/testers.sql`
  again afterwards.
- Never put real users on this project. Production starts from a new
  Supabase project without `--include-seed` (see ARCHITECTURE.md › Deploy).

## 7. Sign in with Google or Microsoft (optional)

The sign-in page shows a button for each provider listed in the Vercel
variable `VITE_SOCIAL_LOGINS` (for example `google,azure`). With it empty,
no buttons show. "azure" is Microsoft: Outlook, Hotmail, Live and Office 365
accounts. Accounts created this way are passengers; the app then asks for a
phone number and for acceptance of the terms. To drive, they use **Become a
driver** in their account.

Both providers send people back to the same Supabase address (your
**callback URL**):
`https://<reference-id>.supabase.co/auth/v1/callback`

### Google (Gmail)

1. [console.cloud.google.com](https://console.cloud.google.com) › create a
   project named `MboaExpress`.
2. **Google Auth Platform** (or APIs & Services › OAuth consent screen):
   - Branding: app name `MboaExpress`, your support email.
   - Audience: **External**. While it is in **Testing**, only the Gmail
     addresses added under **Test users** can sign in (up to 100): add your
     testers, or press **Publish app** to open it to everyone (name, email
     and photo need no Google review).
3. **Clients › Create client** › type **Web application**:
   - Authorized JavaScript origins: your Vercel link.
   - Authorized redirect URIs: the callback URL above.
   - Create, then copy the **Client ID** and **Client secret**.
4. Supabase › **Authentication › Sign In / Providers › Google**: enable,
   paste both, Save.

### Microsoft (Outlook, Hotmail, Office 365)

1. [portal.azure.com](https://portal.azure.com) (sign in with any Microsoft
   account) › **Microsoft Entra ID › App registrations › New registration**:
   - Name: `MboaExpress`.
   - Supported account types: **Accounts in any organizational directory
     and personal Microsoft accounts**.
   - Redirect URI: platform **Web**, the callback URL above. Register.
2. On the app's **Overview**, copy the **Application (client) ID**.
3. **Certificates & secrets › New client secret** (24 months) › copy the
   **Value** column straight away (it is shown once; not the "Secret ID").
4. Supabase › **Authentication › Sign In / Providers › Azure**: enable, paste
   the client ID and the secret value, leave **Azure Tenant URL** empty (or
   `https://login.microsoftonline.com/common`), Save.

If Microsoft says `unauthorized_client: The client does not exist or is
not enabled for consumers`: the ID in Supabase is usually the Directory
(tenant) ID or Object ID instead of the **Application (client) ID**, or the
Azure Tenant URL is filled in. Also check Supported accounts = "Any Entra ID
Tenant + Personal Microsoft accounts".

The Microsoft client secret expires (24 months): before then, create a new
one in Certificates & secrets and paste its Value into Supabase.

A personal Microsoft account needs a directory to register apps: create a
free Azure account (a card is asked for identity only; app registrations
stay free).

### Show the buttons

Vercel › Settings › Environment Variables › add `VITE_SOCIAL_LOGINS` =
`google,azure` (only the ones you switched on) › Deployments › Redeploy.
Supabase › URL Configuration must already list the Vercel link (section 2).

Apple needs the Apple Developer Program ($99/year) and Facebook a Meta
business app: add them later the same way (`apple`, `facebook`).

## Forgotten password

The sign-in page sends the link (`components/PasswordReset.tsx`, `lib/recovery.ts`). Three settings in Supabase:

1. **Authentication › URL Configuration**: Site URL = the address of the site, also listed in Redirect URLs.
2. **Authentication › Emails › SMTP Settings**: a mail service of our own. Without it Supabase sends 2 emails an hour, and only to members of the project's organisation: sign-up confirmations have the same limit.
3. **Authentication › Emails › Templates › Reset password**: the French text, once the mail service is on. Keep `{{ .ConfirmationURL }}`.
