# MboaExpress

Ride-hailing for Cameroon, built to scale across Africa.

**One app, one backend.** The product is the web app in `web/` (installable
on phones as a PWA) running on a single Supabase backend. The native app's
server-side pricing and verified-payment model were ported into it. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design, deploy order
and roadmap (see also `docs/ROADMAP.md`).

**Try it locally with sample data:** see [`docs/LOCAL_DEV.md`](docs/LOCAL_DEV.md).

| Folder | What it is | Stack |
| --- | --- | --- |
| `web/` | **The app**: passengers, drivers, owners, admins  | Vite + React, Supabase (auth, Postgres + RLS, storage, Edge Functions) |
| `supabase/migrations/` | Supabase schema, security, pricing | SQL, tested by `tests/supabase/run.sh` |
| `supabase/functions/` | Mobile money: collect, provider callbacks, status (Campay, Notch Pay, MTN, Orange, CamooPay) | Supabase Edge Functions |
| `/` (root) | **Native app** (kept; future native driver app) | Expo 57, Expo Router API routes, Clerk, Neon, Stripe, Google Maps |

## Native app (root)

### Run it

```bash
npm install
cp .env.example .env      # fill in the keys
npx expo start
```

Before deploying the API routes, apply the database migration once:

```bash
psql "$DATABASE_URL" -f db/neon/001_ride_payments.sql
```

### How a booking works

1. **Home → Find ride.** The user picks a destination (Google Places). The map
   lists drivers from `GET /driver` and asks `POST /ride/quote` for the fare.
2. **Book ride.** The screen shows the server's quote. *Confirm Ride* opens the
   Stripe PaymentSheet.
3. **Pay.** When the user pays, the app calls `POST /ride/create` (the server
   prices the trip and stores a *pending* ride), then `POST /create` for a
   Stripe PaymentIntent for exactly that ride. The PaymentSheet confirms it on
   the device, including 3-D Secure.
4. **Confirm.** The app calls `POST /pay`; the server asks Stripe whether the
   PaymentIntent really succeeded for the right amount, then marks the ride
   `paid`. The Stripe webhook (`POST /webhook`) does the same if the app was
   closed.

### API routes (`src/app/(api)`)

Every route except the webhook requires `Authorization: Bearer <Clerk session
token>`; `lib/fetch.ts` adds it automatically. The user id always comes from
the verified token, never from the request body.

| Route | Purpose |
| --- | --- |
| `POST /user` | Create the app user row for the signed-in user (idempotent) |
| `GET /driver` | Driver list (public profile fields only) |
| `POST /ride/quote` | Server fare quote for a trip |
| `POST /ride/create` | Create a pending ride, priced on the server |
| `GET /ride/:userId` | The signed-in user's rides (own rides only) |
| `POST /create` | Stripe PaymentIntent for one of the user's pending rides |
| `POST /pay` | Verify the ride's payment with Stripe and record it |
| `POST /webhook` | Stripe webhook (signature-verified) |

Server code lives in `lib/server/` (never imported by screens):
`auth.ts` + `clerk-session.ts` (token verification), `pricing.ts` (tariff),
`rides.ts` (all SQL), `payments.ts` (Stripe rules).

### Tests

```bash
npm run test:server
# also run the SQL against a throwaway local Postgres:
TEST_PSQL="-h localhost -U postgres" npm run test:server
```

## Web platform (`web/`)

See `web/README.md`.

## Repository notes

- `db/neon/` — native app database (Neon). `000_reference_schema.sql` is a
  reconstruction for local testing only.
- `supabase/migrations/` — web platform database (Supabase).
- `web/legacy-build/` — the old committed Bolt build output, kept for reference.
- Unused Expo-template components remain in `src/components/` (e.g.
  `animated-icon`, `app-tabs`, `web-badge`); they reference images that are not
  in the repo and no screen imports them.
