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
git checkout feat/unified-app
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
