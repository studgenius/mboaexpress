import { neon } from "@neondatabase/serverless";

import { HttpError } from "./http";
import type { Sql } from "./rides";

export function getSql(): Sql {
  const url = process.env.DATABASE_URL;

  if (!url) {
    console.error("[db] DATABASE_URL is missing");
    throw new HttpError(500, "Database is not configured.");
  }

  return neon(url) as unknown as Sql;
}
