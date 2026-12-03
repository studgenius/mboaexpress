import { authenticate } from "../../../lib/server/auth";
import { getSql } from "../../../lib/server/db";
import { handle, json } from "../../../lib/server/http";
import { listDrivers } from "../../../lib/server/rides";

export async function GET(request: Request) {
  return handle("list drivers", async () => {
    await authenticate(request);
    return json({ data: await listDrivers(getSql()) });
  });
}
