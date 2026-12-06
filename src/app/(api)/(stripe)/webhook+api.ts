import { getSql } from "../../../../lib/server/db";
import { handle, HttpError, json } from "../../../../lib/server/http";
import {
  applyStripeEvent,
  type StripeEventLike,
} from "../../../../lib/server/payments";
import { getStripe } from "../../../../lib/server/stripe";

// Stripe webhook: point a Stripe endpoint at <origin>/webhook and subscribe it
// to payment_intent.succeeded and payment_intent.payment_failed. Marks rides
// paid even if the app closed before it could call /pay.
export async function POST(request: Request) {
  return handle("stripe webhook", async () => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!secret) {
      console.error("[stripe] STRIPE_WEBHOOK_SECRET is missing");
      throw new HttpError(500, "Webhook is not configured.");
    }

    const signature = request.headers.get("stripe-signature");
    if (!signature) throw new HttpError(400, "Missing Stripe signature.");

    // The signature covers the raw body, so read it as text, not JSON.
    const payload = await request.text();
    let event: StripeEventLike;

    try {
      event = (await getStripe().webhooks.constructEventAsync(
        payload,
        signature,
        secret,
      )) as unknown as StripeEventLike;
    } catch {
      throw new HttpError(400, "Invalid Stripe signature.");
    }

    const outcome = await applyStripeEvent(getSql(), event);
    return json({ received: true, outcome });
  });
}
