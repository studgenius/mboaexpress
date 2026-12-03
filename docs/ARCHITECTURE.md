# MboaExpress — unified architecture

This branch (`feat/unified-app`) merges the two former apps into one product:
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
| Roles (passenger, driver, owner, admin), provider onboarding & compliance, admin console, Njanga Circle, complaints routing, Cameroon country config (XAF, MoMo, Orange Money) | Web platform (Bolt) | `web/`, `supabase/migrations/` |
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

## Deploy order (production)

1. **Back up** the live Supabase project and export its schema
   (`supabase db dump --schema public`). The live project was edited outside
   the migration files; compare before applying.
2. Apply, in order:
   `20261203100000_reconstruct_missing_objects.sql`,
   `20261203110000_security_hardening.sql`,
   `20261203120000_unified_trip_pricing.sql`.
3. Deploy the web app from this branch **at the same time** (it calls
   `quote_trip` and `wallet_pay(p_ride_id)`; older builds call functions that
   step 2 locks down).
4. Set `VITE_GOOGLE_MAPS_API_KEY` (restricted to your domain), and add
   coordinates to `cameroonian_locations` for popular landmarks.
5. Choose the mobile-money aggregator, adapt
   `supabase/functions/payment-webhook/verify.ts` to its signature format,
   deploy the function, and register its URL with the provider.
6. Keep `app_settings.demo_wallet_topups = false` in production.

Tests to run before each deploy:

```bash
npm run test:server                                    # native server logic
TEST_PSQL="-h localhost -U postgres" npm run test:server   # + real SQL
PSQL_FLAGS="-h localhost -U postgres" tests/supabase/run.sh # schema security
```

## Native app data (Neon → Supabase)

The native app's users, drivers and rides live in Neon with Clerk ids. To
consolidate:

1. Export Neon `users`, `drivers`, `rides` to CSV.
2. Invite each user to Supabase Auth by email (no passwords are migrated);
   on first sign-in their profile is created by `handle_new_user`.
3. Import `drivers` as driver profiles (role `driver`, `provider_status`
   `pending` so they go through compliance).
4. Import ride history into `ride_requests` with status `completed` and a
   mapping table from Clerk id to Supabase user id.

## Roadmap after the merge

| Phase | Work |
| --- | --- |
| 1 (this branch) | One backend, fixed security, server pricing, verified wallet, PWA |
| 2 | Native driver app on Supabase (Expo): background GPS, live driver locations, push notifications; dispatch by distance using `ride_requests.pickup_lat/lng` |
| 3 | Road distances (Google Routes or self-hosted OSRM) in an Edge Function; server-side quotes for hourly, airport and delivery bookings |
| 4 | Multi-country: one `countries` row + one payment adapter per market |
