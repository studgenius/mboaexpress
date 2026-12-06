// Server-side fare calculation. The client may *display* a quote, but the
// amount charged is always recomputed here from the trip coordinates.

import { toMajorString, toMinorUnits } from "../money";
import { HttpError } from "./http";

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface Tariff {
  currency: string;
  base: number; // major units
  perKm: number;
  perMinute: number;
  minimum: number;
  /** Straight-line distance x this factor ~ road distance. */
  roadFactor: number;
  avgSpeedKmh: number;
  minDistanceKm: number;
  maxDistanceKm: number;
}

// Placeholder tariff: tune per market with the FARE_* environment variables.
export const DEFAULT_TARIFF: Tariff = {
  currency: "eur",
  base: 1,
  perKm: 0.6,
  perMinute: 0.15,
  minimum: 2,
  roadFactor: 1.35,
  avgSpeedKmh: 22,
  minDistanceKm: 0.05,
  maxDistanceKm: 200,
};

function positive(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function tariffFromEnv(
  env: Record<string, string | undefined> = process.env,
): Tariff {
  const currency = (env.FARE_CURRENCY ?? "").trim().toLowerCase();
  const d = DEFAULT_TARIFF;

  return {
    currency: /^[a-z]{3}$/.test(currency) ? currency : d.currency,
    base: positive(env.FARE_BASE, d.base),
    perKm: positive(env.FARE_PER_KM, d.perKm),
    perMinute: positive(env.FARE_PER_MINUTE, d.perMinute),
    minimum: positive(env.FARE_MINIMUM, d.minimum),
    roadFactor: positive(env.FARE_ROAD_FACTOR, d.roadFactor) || d.roadFactor,
    avgSpeedKmh: positive(env.FARE_AVG_SPEED_KMH, d.avgSpeedKmh) || d.avgSpeedKmh,
    minDistanceKm: d.minDistanceKm,
    maxDistanceKm: positive(env.FARE_MAX_DISTANCE_KM, d.maxDistanceKm),
  };
}

export function haversineKm(a: Coordinates, b: Coordinates): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function parseCoordinates(
  body: Record<string, unknown>,
  prefix: "origin" | "destination",
): Coordinates {
  const latitude = body[`${prefix}_latitude`];
  const longitude = body[`${prefix}_longitude`];

  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    throw new HttpError(400, `Missing or invalid ${prefix} coordinates.`);
  }

  return { latitude, longitude };
}

export interface Quote {
  distance_km: number;
  duration_min: number;
  amount_minor: number;
  amount: string; // major units, for display
  currency: string;
}

export function quoteTrip(
  origin: Coordinates,
  destination: Coordinates,
  tariff: Tariff = tariffFromEnv(),
): Quote {
  const straight = haversineKm(origin, destination);

  if (straight < tariff.minDistanceKm) {
    throw new HttpError(422, "Pickup and destination are too close together.");
  }

  const roadKm = straight * tariff.roadFactor;

  if (roadKm > tariff.maxDistanceKm) {
    throw new HttpError(422, "This trip is outside the service area.");
  }

  const durationMin = Math.max(1, Math.ceil((roadKm / tariff.avgSpeedKmh) * 60));
  const major = Math.max(
    tariff.minimum,
    tariff.base + tariff.perKm * roadKm + tariff.perMinute * durationMin,
  );
  const amountMinor = toMinorUnits(major, tariff.currency);

  return {
    distance_km: Math.round(roadKm * 100) / 100,
    duration_min: durationMin,
    amount_minor: amountMinor,
    amount: toMajorString(amountMinor, tariff.currency),
    currency: tariff.currency,
  };
}
