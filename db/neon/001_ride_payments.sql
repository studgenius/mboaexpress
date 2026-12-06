-- Native app (Neon): columns and indexes needed by the payment fixes.
-- Run this ONCE on the Neon database BEFORE deploying the new API routes.
-- Safe to re-run (every statement is IF NOT EXISTS).
--
--   psql "$DATABASE_URL" -f db/neon/001_ride_payments.sql

BEGIN;

-- Currency of fare_price. fare_price holds MINOR units (cents for EUR,
-- francs for XAF), as the app has always sent it.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'eur';

-- The Stripe PaymentIntent paying for the ride. One PaymentIntent can pay for
-- one ride only, which blocks replaying a payment for a second ride.
ALTER TABLE rides ADD COLUMN IF NOT EXISTS payment_intent_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS rides_payment_intent_id_key
  ON rides (payment_intent_id) WHERE payment_intent_id IS NOT NULL;

-- Ride history is always read per user, newest first.
CREATE INDEX IF NOT EXISTS rides_user_id_created_at_idx
  ON rides (user_id, created_at DESC);

COMMIT;

-- One app user row per Clerk user. This fails if duplicates already exist;
-- find them first with:
--   SELECT clerk_id, count(*) FROM users GROUP BY clerk_id HAVING count(*) > 1;
-- (kept outside the transaction so the ride changes above still apply).
CREATE UNIQUE INDEX IF NOT EXISTS users_clerk_id_key ON users (clerk_id);
