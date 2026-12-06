# Online test version (shareable link) and testing on a phone

This puts MboaExpress online with its own **test** database, so you can
share a link with testers and install it on phones. It uses the sample
accounts, so it is for testing only, never for real users.

You need: a free [Supabase](https://supabase.com) account, a free
[Vercel](https://vercel.com) account (sign in with GitHub), and about 30
minutes the first time.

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
   npx supabase db push --include-seed
   ```

   This creates every table and loads the sample accounts
   (`admin@mboa.test`, `amina@mboa.test`, `driver.eric@mboa.test`, …,
   password `MboaTest2026!`).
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
4. **Git branch**: Settings › Git › Production Branch = `feat/unified-app`
   (or merge it into `main`).
5. **Deploy**. You get an address like `https://mboaexpress.vercel.app`:
   that is the link to share. Every push to the branch updates it.
6. Back in Supabase: **Authentication › URL Configuration** › Site URL = that
   address; add it to Redirect URLs too. Update `APP_ORIGIN` and
   `PUBLIC_APP_URL` in the secrets and run `npx supabase secrets set
   --env-file supabase/functions/.env` again.

Before sharing, run `npm run typecheck` in `web/` once on your Mac. The
online build skips the type check so that a typing detail never blocks a
test; send any errors it prints so they can be fixed.

## 3. Install it on a phone (like an app)

The link works in the phone's browser, and it installs like an app (full
screen, its own icon, works offline for the app shell):

- **iPhone (Safari)**: open the link › Share › **Add to Home Screen**.
- **Android (Chrome)**: open the link › menu ⋮ › **Install app** (or Add to
  Home screen).

The phone asks for location the first time: allow it (it is needed for
pickup and the driver's position). Location only works on `https://`
addresses, which the Vercel link is.

To test a trip with two phones: sign in as Amina on one and as
`driver.eric@mboa.test` on the other. Testers in Cameroon need no fake
location. From outside Cameroon, use a laptop and set Douala as location
(Chrome DevTools › Sensors: 4.0511, 9.7679).

## 4. What about Expo Go?

Expo Go runs **React Native** apps. The Expo app at the root of the
repository is the **old** native app (Clerk, Neon, Stripe): it does not have
the unified app's features (verification, wallet, Deluxe, channels,
finances…). Everything built since lives in the web app in `web/`.

So for testing today, use the installed web app (section 3): it is the real,
complete app. For the App Store and Google Play later there are two routes:

| Route | What it is | Effort |
| --- | --- | --- |
| Native shell (Expo + WebView) | A small Expo app that opens the web app full screen, adds push notifications and background location, built with EAS for the stores | Days |
| Full native rewrite | Rebuild each screen in React Native | Months |

The shell route keeps one codebase and is what most teams do first.

## 5. Look after the test project

- Reset the test data: `npx supabase db reset --linked` (erases the online
  test database and reloads the sample accounts).
- Never put real users on this project. Production starts from a new
  Supabase project without `--include-seed` (see ARCHITECTURE.md › Deploy).
