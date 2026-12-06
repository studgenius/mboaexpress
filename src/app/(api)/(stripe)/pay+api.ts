import { authenticate } from "../../../../lib/server/auth";
import { getSql } from "../../../../lib/server/db";
import {
  handle,
  json,
  readJson,
  requirePositiveInt,
} from "../../../../lib/server/http";
import { verifyRidePayment } from "../../../../lib/server/payments";
import { getStripeLike } from "../../../../lib/server/stripe";

// Called by the app after the PaymentSheet finishes. The server asks Stripe
// whether the ride's PaymentIntent really succeeded (and for the right amount)
// before marking the ride paid. Payment confirmation itself now happens in the
// PaymentSheet on the device, which also handles 3-D Secure.
export async function POST(request: Request) {
  return handle("verify payment", async () => {
    const { userId } = await authenticate(request);
    const body = await readJson(request);

    const result = await verifyRidePayment({
      stripe: getStripeLike(),
      sql: getSql(),
      userId,
      rideId: requirePositiveInt(body, "ride_id"),
    });

    return json({ data: result });
  });
}
