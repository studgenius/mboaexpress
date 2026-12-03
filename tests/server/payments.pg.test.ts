// Integration test: runs the real SQL in lib/server/rides.ts and the payment
// rules in lib/server/payments.ts against a local Postgres, with a fake Stripe.
//
// Skipped unless TEST_PSQL is set to psql connection flags, e.g.
//   TEST_PSQL="-h /var/tmp/pgtest -p 54329 -U postgres" npx tsx --test tests/server/*.test.ts
// It creates and drops its own database (mboa_payments_test).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";

import { HttpError } from "../../lib/server/http";
import {
  applyStripeEvent,
  createRidePayment,
  verifyRidePayment,
  type PaymentIntentLike,
  type StripeLike,
} from "../../lib/server/payments";
import {
  createPendingRide,
  insertUserIfMissing,
  listDrivers,
  listRidesForUser,
  type Sql,
} from "../../lib/server/rides";

const flags = process.env.TEST_PSQL?.split(/\s+/).filter(Boolean);
const DB = "mboa_payments_test";

function psql(db: string, input: string) {
  return execFileSync("psql", [...flags!, "-d", db, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-f", "-"], {
    input,
    encoding: "utf8",
  });
}

// Mimics Neon: every value is sent as an untyped text parameter. The statement
// is first PREPAREd with $n placeholders (catching type-inference errors such
// as "inconsistent types deduced for parameter"), then run with literals.
const sql: Sql = async (strings, ...values) => {
  let prepared = strings[0];
  let literal = strings[0];
  values.forEach((value, i) => {
    prepared += `$${i + 1}${strings[i + 1]}`;
    literal +=
      (value === null || value === undefined ? "NULL" : `'${String(value).replace(/'/g, "''")}'`) + strings[i + 1];
  });
  const out = psql(
    DB,
    `PREPARE q AS ${prepared};\nDEALLOCATE q;\nWITH r AS (${literal}) SELECT coalesce(json_agg(r), '[]'::json) FROM r;`,
  );
  return JSON.parse(out.trim().split("\n").pop()!);
};

// Real Stripe ids are globally unique, so the fake's are too (the unique index
// on rides.payment_intent_id would otherwise reject a reused id).
let n = 0;

function fakeStripe() {
  const intents = new Map<string, PaymentIntentLike>();
  const customers: Array<{ id: string; email: string; metadata: Record<string, string> }> = [];
  const stripe: StripeLike = {
    customers: {
      list: async ({ email }) => ({ data: customers.filter((c) => c.email === email) }),
      create: async ({ email, metadata }) => {
        const c = { id: `cus_${++n}`, email, metadata };
        customers.push(c);
        return c;
      },
    },
    paymentIntents: {
      create: async (params) => {
        const pi: PaymentIntentLike = {
          id: `pi_${++n}`,
          status: "requires_payment_method",
          amount: params.amount as number,
          currency: params.currency as string,
          client_secret: `secret_${n}`,
          metadata: params.metadata as Record<string, string>,
        };
        intents.set(pi.id, pi);
        return pi;
      },
      retrieve: async (id) => {
        const pi = intents.get(id);
        if (!pi) throw new Error("no such intent");
        return pi;
      },
    },
  };
  return { stripe, intents, customers };
}

const status = (code: number) => (e: unknown) => e instanceof HttpError && e.status === code;

async function newRide(userId: string, fareMinor = 1250) {
  const ride = await createPendingRide(sql, {
    userId,
    driverId: 1,
    originAddress: "Akwa, Douala",
    destinationAddress: "Bonanjo, Douala",
    originLatitude: 4.0511,
    originLongitude: 9.7043,
    destinationLatitude: 4.0429,
    destinationLongitude: 9.6895,
    rideTimeMin: 12,
    fareMinor,
    currency: "eur",
  });
  return Number(ride.ride_id);
}

test("payments against Postgres", { skip: !flags && "set TEST_PSQL to run" }, async (t) => {
  before(() => {
    psql("postgres", `DROP DATABASE IF EXISTS ${DB};\nCREATE DATABASE ${DB};`);
    psql(DB, readFileSync("db/neon/000_reference_schema.sql", "utf8"));
    psql(DB, readFileSync("db/neon/001_ride_payments.sql", "utf8"));
    psql(DB, readFileSync("db/neon/001_ride_payments.sql", "utf8")); // re-runnable
    psql(DB, "INSERT INTO drivers (first_name, last_name, car_seats, rating) VALUES ('Ama', 'Ngo', 4, 4.8);");
  });
  after(() => psql("postgres", `DROP DATABASE IF EXISTS ${DB};`));

  await t.test("drivers list exposes only public columns", async () => {
    const [d] = await listDrivers(sql);
    assert.deepEqual(Object.keys(d).sort(), ["car_image_url", "car_seats", "first_name", "id", "last_name", "profile_image_url", "rating"]);
  });

  await t.test("user insert is idempotent per Clerk id", async () => {
    const a = await insertUserIfMissing(sql, { clerkId: "user_A", name: "Ama", email: "ama@example.com" });
    const b = await insertUserIfMissing(sql, { clerkId: "user_A", name: "Ama", email: "ama@example.com" });
    assert.equal(a.created, true);
    assert.equal(b.created, false);
  });

  await t.test("happy path: pending -> intent -> verified paid", async () => {
    const { stripe, intents } = fakeStripe();
    const rideId = await newRide("user_A");
    const created = await createRidePayment({ stripe, sql, userId: "user_A", rideId, email: "ama@example.com", name: "Ama" });
    const pi = intents.get(created.paymentIntent.id)!;
    assert.equal(pi.amount, 1250, "amount comes from the ride row");
    assert.equal(pi.metadata.ride_id, String(rideId));

    // Not paid yet: verify must not mark it.
    const before = await verifyRidePayment({ stripe, sql, userId: "user_A", rideId });
    assert.equal(before.payment_status, "pending");

    pi.status = "succeeded";
    pi.amount_received = 1250;
    const afterPay = await verifyRidePayment({ stripe, sql, userId: "user_A", rideId });
    assert.equal(afterPay.payment_status, "paid");

    const rides = await listRidesForUser(sql, "user_A");
    const row = rides.find((r) => Number(r.ride_id) === rideId)!;
    assert.equal(row.payment_status, "paid");
    assert.equal((row.driver as { first_name: string }).first_name, "Ama");
    assert.ok(!("?column?" in row), "stray 'driver' literal column is gone");

    await assert.rejects(
      createRidePayment({ stripe, sql, userId: "user_A", rideId, email: "ama@example.com", name: "Ama" }),
      status(409),
    );
  });

  await t.test("another user cannot pay for or verify my ride", async () => {
    const { stripe } = fakeStripe();
    const rideId = await newRide("user_A");
    await assert.rejects(createRidePayment({ stripe, sql, userId: "user_B", rideId, email: "b@example.com", name: "B" }), status(404));
    await assert.rejects(verifyRidePayment({ stripe, sql, userId: "user_B", rideId }), status(404));
  });

  await t.test("a succeeded intent for the wrong amount is not accepted", async () => {
    const { stripe, intents } = fakeStripe();
    const rideId = await newRide("user_A", 5000);
    const created = await createRidePayment({ stripe, sql, userId: "user_A", rideId, email: "ama@example.com", name: "Ama" });
    const pi = intents.get(created.paymentIntent.id)!;
    pi.status = "succeeded";
    pi.amount_received = 100; // someone tampered with the intent
    await assert.rejects(verifyRidePayment({ stripe, sql, userId: "user_A", rideId }), status(409));
    assert.equal(await applyStripeEvent(sql, { type: "payment_intent.succeeded", data: { object: pi } }), "unchanged");
  });

  await t.test("retrying create reuses the same open intent", async () => {
    const { stripe } = fakeStripe();
    const rideId = await newRide("user_A");
    const a = await createRidePayment({ stripe, sql, userId: "user_A", rideId, email: "ama@example.com", name: "Ama" });
    const b = await createRidePayment({ stripe, sql, userId: "user_A", rideId, email: "ama@example.com", name: "Ama" });
    assert.equal(a.paymentIntent.id, b.paymentIntent.id);
  });

  await t.test("webhook: failed then succeeded, replays are harmless", async () => {
    const { stripe, intents } = fakeStripe();
    const rideId = await newRide("user_A");
    const created = await createRidePayment({ stripe, sql, userId: "user_A", rideId, email: "ama@example.com", name: "Ama" });
    const pi = intents.get(created.paymentIntent.id)!;

    assert.equal(await applyStripeEvent(sql, { type: "payment_intent.payment_failed", data: { object: pi } }), "failed");
    pi.status = "succeeded";
    pi.amount_received = 1250;
    assert.equal(await applyStripeEvent(sql, { type: "payment_intent.succeeded", data: { object: pi } }), "paid");
    assert.equal(await applyStripeEvent(sql, { type: "payment_intent.succeeded", data: { object: pi } }), "unchanged");
    assert.equal(await applyStripeEvent(sql, { type: "charge.refunded", data: { object: pi } }), "ignored");
  });

  await t.test("an intent from one ride cannot mark a different ride paid", async () => {
    const { stripe, intents } = fakeStripe();
    const paidRide = await newRide("user_A");
    const created = await createRidePayment({ stripe, sql, userId: "user_A", rideId: paidRide, email: "ama@example.com", name: "Ama" });
    const pi = intents.get(created.paymentIntent.id)!;
    pi.status = "succeeded";
    pi.amount_received = 1250;

    const otherRide = await newRide("user_A");
    const replay = { ...pi, metadata: { ...pi.metadata, ride_id: String(otherRide) } };
    assert.equal(await applyStripeEvent(sql, { type: "payment_intent.succeeded", data: { object: replay } }), "unchanged");
  });
});
