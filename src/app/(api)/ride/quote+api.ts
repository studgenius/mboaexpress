import { authenticate } from "../../../../lib/server/auth";
import { handle, json, readJson } from "../../../../lib/server/http";
import { parseCoordinates, quoteTrip } from "../../../../lib/server/pricing";

// Returns the fare the server will charge for a trip, so the app can show it.
export async function POST(request: Request) {
  return handle("quote ride", async () => {
    await authenticate(request);
    const body = await readJson(request);

    const quote = quoteTrip(
      parseCoordinates(body, "origin"),
      parseCoordinates(body, "destination"),
    );

    return json({ data: quote });
  });
}
