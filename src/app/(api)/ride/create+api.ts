import { authenticate } from "../../../../lib/server/auth";
import { getSql } from "../../../../lib/server/db";
import {
  handle,
  HttpError,
  json,
  readJson,
  requirePositiveInt,
  requireString,
} from "../../../../lib/server/http";
import { parseCoordinates, quoteTrip } from "../../../../lib/server/pricing";
import { createPendingRide, driverExists } from "../../../../lib/server/rides";

// Creates a ride in `pending` payment state. The fare is computed here; the
// user id comes from the session. Client-sent fare_price, payment_status and
// user_id (sent by older app builds) are ignored.
export async function POST(request: Request) {
  return handle("create ride", async () => {
    const { userId } = await authenticate(request);
    const body = await readJson(request);

    const origin = parseCoordinates(body, "origin");
    const destination = parseCoordinates(body, "destination");
    const originAddress = requireString(body, "origin_address", 300);
    const destinationAddress = requireString(body, "destination_address", 300);
    const driverId = requirePositiveInt(body, "driver_id");

    const rideTime = Number(body.ride_time);
    const rideTimeMin = Number.isFinite(rideTime)
      ? Math.min(1440, Math.max(1, Math.round(rideTime)))
      : 1;

    const quote = quoteTrip(origin, destination);

    // If the app showed a price, refuse to charge a different one silently.
    if (
      body.expected_amount !== undefined &&
      Number(body.expected_amount) !== quote.amount_minor
    ) {
      throw new HttpError(409, "The fare has changed. Please review it.", quote);
    }

    const sql = getSql();

    if (!(await driverExists(sql, driverId))) {
      throw new HttpError(404, "Driver not found.");
    }

    const ride = await createPendingRide(sql, {
      userId,
      driverId,
      originAddress,
      destinationAddress,
      originLatitude: origin.latitude,
      originLongitude: origin.longitude,
      destinationLatitude: destination.latitude,
      destinationLongitude: destination.longitude,
      rideTimeMin,
      fareMinor: quote.amount_minor,
      currency: quote.currency,
    });

    return json({ data: { ...ride, quote } }, 201);
  });
}
