// Stripe payment flow for a ride. The app never tells the server how much to
// charge or that a payment succeeded: the server reads both from its own
// database and from Stripe.
//
// Flow: ride/create (pending, server-priced) -> (stripe)/create (PaymentIntent
// for that ride) -> PaymentSheet confirms on the device -> (stripe)/pay asks
// Stripe for the real status -> ride marked paid. The webhook does the same
// marking if the app is closed before it can ask.

import { HttpError } from "./http";
import {
  attachPaymentIntent,
  getRideForUser,
  markRideFailed,
  markRidePaid,
  type Sql,
} from "./rides";

// Minimal structural types, so tests can pass fakes and so this file does not
// depend on a particular `stripe` package version's type names.
export interface PaymentIntentLike {
  id: string;
  status: string;
  amount: number;
  amount_received?: number;
  currency: string;
  client_secret: string | null;
  metadata: Record<string, string>;
}

export interface StripeLike {
  customers: {
    list(params: { email: string; limit: number }): Promise<{
      data: Array<{ id: string; metadata?: Record<string, string> }>;
    }>;
    create(params: {
      email: string;
      name: string;
      metadata: Record<string, string>;
    }): Promise<{ id: string }>;
  };
  paymentIntents: {
    create(
      params: Record<string, unknown>,
      options?: { idempotencyKey?: string },
    ): Promise<PaymentIntentLike>;
    retrieve(id: string): Promise<PaymentIntentLike>;
  };
}

const RETRYABLE = new Set([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
]);

export async function ensureCustomer(
  stripe: StripeLike,
  user: { userId: string; email: string; name: string },
) {
  // Reuse only a customer created for this Clerk user: an email address alone
  // is not proof of ownership.
  const existing = await stripe.customers.list({ email: user.email, limit: 10 });
  const mine = existing.data.find(
    (customer) => customer.metadata?.clerk_user_id === user.userId,
  );

  if (mine) return mine.id;

  const created = await stripe.customers.create({
    email: user.email,
    name: user.name,
    metadata: { clerk_user_id: user.userId },
  });
  return created.id;
}

export async function createRidePayment(deps: {
  stripe: StripeLike;
  sql: Sql;
  userId: string;
  rideId: number;
  email: string;
  name: string;
}) {
  const { stripe, sql, userId, rideId } = deps;
  const ride = await getRideForUser(sql, rideId, userId);

  if (!ride) throw new HttpError(404, "Ride not found.");
  if (ride.payment_status === "paid") {
    throw new HttpError(409, "This ride is already paid.");
  }
  if (!Number.isSafeInteger(ride.fare_price) || ride.fare_price <= 0) {
    throw new HttpError(409, "This ride has no valid fare.");
  }

  if (ride.payment_intent_id) {
    const intent = await stripe.paymentIntents.retrieve(ride.payment_intent_id);

    if (RETRYABLE.has(intent.status) && intent.client_secret) {
      return { paymentIntent: { id: intent.id, client_secret: intent.client_secret } };
    }
    throw new HttpError(
      409,
      "This booking's payment can no longer be changed. Please book again.",
    );
  }

  const customer = await ensureCustomer(stripe, {
    userId,
    email: deps.email,
    name: deps.name,
  });

  const intent = await stripe.paymentIntents.create(
    {
      amount: ride.fare_price,
      currency: ride.currency,
      customer,
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      description: `MboaExpress ride #${rideId}`,
      metadata: { ride_id: String(rideId), clerk_user_id: userId },
    },
    { idempotencyKey: `ride-${rideId}-payment` },
  );

  const linked = await attachPaymentIntent(sql, rideId, userId, intent.id);

  if (!linked) {
    // Another request linked a PaymentIntent first; only accept the same one.
    const again = await getRideForUser(sql, rideId, userId);
    if (again?.payment_intent_id !== intent.id) {
      throw new HttpError(409, "A payment is already in progress for this ride.");
    }
  }

  if (!intent.client_secret) {
    throw new Error(`PaymentIntent ${intent.id} has no client secret`);
  }

  return {
    paymentIntent: { id: intent.id, client_secret: intent.client_secret },
    customer,
  };
}

function intentMatchesRide(
  intent: PaymentIntentLike,
  ride: { ride_id: number; fare_price: number; currency: string },
  userId?: string,
) {
  return (
    intent.metadata?.ride_id === String(ride.ride_id) &&
    (userId === undefined || intent.metadata?.clerk_user_id === userId) &&
    intent.currency.toLowerCase() === ride.currency &&
    (intent.amount_received ?? intent.amount) === ride.fare_price
  );
}

/** Asks Stripe for the real status of a ride's payment and records it. */
export async function verifyRidePayment(deps: {
  stripe: StripeLike;
  sql: Sql;
  userId: string;
  rideId: number;
}) {
  const { stripe, sql, userId, rideId } = deps;
  const ride = await getRideForUser(sql, rideId, userId);

  if (!ride) throw new HttpError(404, "Ride not found.");
  if (ride.payment_status === "paid") {
    return { ride_id: rideId, payment_status: "paid" };
  }
  if (!ride.payment_intent_id) {
    throw new HttpError(409, "No payment has been started for this ride.");
  }

  const intent = await stripe.paymentIntents.retrieve(ride.payment_intent_id);

  if (intent.status === "succeeded") {
    if (!intentMatchesRide(intent, ride, userId)) {
      console.error(
        `[payments] PaymentIntent ${intent.id} does not match ride ${rideId}`,
      );
      throw new HttpError(409, "Payment details do not match this ride.");
    }

    await markRidePaid(sql, {
      rideId,
      paymentIntentId: intent.id,
      amountMinor: ride.fare_price,
      currency: ride.currency,
    });
    return { ride_id: rideId, payment_status: "paid" };
  }

  return {
    ride_id: rideId,
    payment_status: ride.payment_status,
    stripe_status: intent.status,
  };
}

export interface StripeEventLike {
  type: string;
  data: { object: PaymentIntentLike };
}

/** Applies a verified Stripe webhook event. Returns a short outcome label. */
export async function applyStripeEvent(sql: Sql, event: StripeEventLike) {
  if (
    event.type !== "payment_intent.succeeded" &&
    event.type !== "payment_intent.payment_failed"
  ) {
    return "ignored";
  }

  const intent = event.data.object;
  const rideId = Number(intent.metadata?.ride_id);

  if (!Number.isSafeInteger(rideId) || rideId <= 0) return "not-a-ride";

  if (event.type === "payment_intent.payment_failed") {
    return (await markRideFailed(sql, rideId, intent.id)) ? "failed" : "unchanged";
  }

  // markRidePaid re-checks the PaymentIntent id, amount and currency against
  // the row the server created, so a mismatched event changes nothing.
  const updated = await markRidePaid(sql, {
    rideId,
    paymentIntentId: intent.id,
    amountMinor: intent.amount_received ?? intent.amount,
    currency: intent.currency,
  });
  return updated ? "paid" : "unchanged";
}
