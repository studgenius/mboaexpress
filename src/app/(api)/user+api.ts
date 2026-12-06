import { authenticate } from "../../../lib/server/auth";
import { getSql } from "../../../lib/server/db";
import {
  handle,
  HttpError,
  json,
  readJson,
  requireString,
} from "../../../lib/server/http";
import { insertUserIfMissing } from "../../../lib/server/rides";

// Creates the app's user row for the signed-in Clerk user. Idempotent.
// The Clerk user id always comes from the verified session token, never the
// request body (the old `clerk_Id` field is accepted only if it matches).
export async function POST(request: Request) {
  return handle("create user", async () => {
    const { userId } = await authenticate(request);
    const body = await readJson(request);

    const claimedId = body.clerk_Id ?? body.clerkId;
    if (claimedId !== undefined && claimedId !== userId) {
      throw new HttpError(403, "You can only create your own user record.");
    }

    const name = requireString(body, "name", 120);
    const email = requireString(body, "email", 254);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, "Invalid email address.");
    }

    const { created, user } = await insertUserIfMissing(getSql(), {
      clerkId: userId,
      name,
      email,
    });

    return json({ data: user }, created ? 201 : 200);
  });
}
