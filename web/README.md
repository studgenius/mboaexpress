# MboaExpress web platform (Cmr'Up / Njanga)

Browser app generated with Bolt.new: passenger booking, driver and owner
dashboards, wallet, Njanga Circle (trusted contacts), complaints routing,
provider onboarding and compliance, and an admin console. All data goes
straight from the browser to Supabase and is protected by Row Level Security.

## Run it

```bash
cd web
npm install
cp .env.example .env.local   # Supabase URL + anon key
npm run dev
```

Requires Node 18+. `npm run build` type-checks and builds to `web/dist/`
(ignored by git; the old committed build is kept in `legacy-build/` for
reference only).

## Database

Migrations are in `../supabase/migrations` (Supabase). Two were added in this fix:

| Migration | What it does |
| --- | --- |
| `20261203100000_reconstruct_missing_objects.sql` | Creates the tables and functions the code uses but no migration created (`countries`, `cameroonian_locations`, `saved_places`, `wallet_transactions`, `ride_quotes`, `app_settings`, `quote_rides`, `book_ride_from_quote`, `cancel_ride`). Never overwrites existing objects. |
| `20261203110000_security_hardening.sql` | Closes the admin-escalation, wallet and ride-payment holes and tightens visibility (see the header of the file). Replaces `wallet_pay` / `wallet_topup`. |

**Apply both before deploying this version of the web app**: the wallet
payment call now sends `p_ride_id`. On the live project, export the schema
first (`supabase db dump --schema public`) and compare. The live project was
edited outside these files.

Test them on any Postgres 14+ (no Supabase needed):

```bash
PSQL_FLAGS="-h localhost -U postgres" ../tests/supabase/run.sh
```

## Wallet and mobile money

`wallet_topup` now records a **pending** top-up. A server-side integration
with the mobile-money provider (MTN MoMo / Orange Money, directly or through
an aggregator) must call `wallet_confirm_topup(reference)` with the
service-role key once the payment succeeds. For demos only, set
`app_settings.demo_wallet_topups` to `true` to credit instantly.

## Simulated features (demo only)

These look live but are computed in the browser with rules or random/hash
values, not real data or AI models:

- "AI" journey insights, predictions and trip classification
  (`src/lib/journey-ai.ts`, `src/lib/predictions.ts`)
- Weather / traffic chip (`src/components/WeatherTrafficChip.tsx`)
- AI photo review and government verification statuses in driver onboarding
  (stored as "queued")
- SOS "notified stations" and complaint routing to authorities (recorded,
  nothing is actually sent)

Treat them as product mock-ups until they are backed by real services.

## Known limits

- Fares for non-quote bookings (hourly, airport, delivery, channel booking)
  are still computed in the browser; only the daily ride flow uses
  server-side quotes. Route distance for quotes is also client-supplied.
- Every signed-in user can still read every profile (incl. phone numbers):
  the screens rely on it. Narrow it with a view of public fields next.
