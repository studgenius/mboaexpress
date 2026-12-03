import { authenticate } from "../../../../lib/server/auth";
import { getSql } from "../../../../lib/server/db";
import { handle, HttpError, json } from "../../../../lib/server/http";
import { listRidesForUser } from "../../../../lib/server/rides";

// GET /ride/<clerk user id>: a user may only read their own rides.
export async function GET(request: Request, { id }: { id: string }) {
  return handle("list rides", async () => {
    const { userId } = await authenticate(request);

    if (!id) throw new HttpError(400, "Missing user id.");
    if (id !== userId) throw new HttpError(403, "You can only view your own rides.");

    return json({ data: await listRidesForUser(getSql(), userId) });
  });
}
