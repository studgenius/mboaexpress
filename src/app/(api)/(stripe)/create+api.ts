import { authenticate } from "../../../../lib/server/auth";
import { getSql } from "../../../../lib/server/db";
import {
  handle,
  json,
  readJson,
  requirePositiveInt,
  requireString,
} from "../../../../lib/server/http";
import { createRidePayment } from "../../../../lib/server/payments";
import { getStripeLike } from "../../../../lib/server/stripe";

// Creates (or reuses) the Stripe PaymentIntent for one of the user's pending
// rides. The amount and currency come from the ride row, not the request.
export async function POST(request: Request) {
  return handle("create payment", async () => {
    const { userId } = await authenticate(request);
    const body = await readJson(request);

    const result = await createRidePayment({
      stripe: getStripeLike(),
      sql: getSql(),
      userId,
      rideId: requirePositiveInt(body, "ride_id"),
      email: requireString(body, "email", 254),
      name: requireString(body, "name", 120),
    });

    return json(result);
  });
}
