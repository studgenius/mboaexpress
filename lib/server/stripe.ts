import Stripe from "stripe";

import { HttpError } from "./http";
import type { StripeLike } from "./payments";

export function getStripe(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY;

  if (!secretKey) {
    console.error("[stripe] STRIPE_SECRET_KEY is missing");
    throw new HttpError(500, "Payments are not configured.");
  }

  return new Stripe(secretKey);
}

/** The real client, typed as the narrow interface payments.ts uses. */
export function getStripeLike(): StripeLike {
  return getStripe() as unknown as StripeLike;
}
