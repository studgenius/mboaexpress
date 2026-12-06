// All SQL for users, drivers and rides lives here. Every function takes the
// `sql` tagged-template function (Neon's `neon(url)`), so it can be tested
// against any Postgres. Values are always bound parameters, never concatenated.
//
// Requires db/neon/001_ride_payments.sql to have been applied (adds
// rides.currency and rides.payment_intent_id).

export type Sql = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Record<string, unknown>[]>;

export interface DriverRow {
  id: number;
  first_name: string;
  last_name: string;
  profile_image_url: string | null;
  car_image_url: string | null;
  car_seats: number;
  rating: number | string | null;
}

export async function listDrivers(sql: Sql) {
  // Explicit columns: never expose whatever else the drivers table holds.
  return (await sql`
    SELECT id, first_name, last_name, profile_image_url, car_image_url,
           car_seats, rating
    FROM drivers
    ORDER BY id
  `) as unknown as DriverRow[];
}

export async function driverExists(sql: Sql, driverId: number) {
  const rows = await sql`SELECT id FROM drivers WHERE id = ${driverId} LIMIT 1`;
  return rows.length > 0;
}

export async function insertUserIfMissing(
  sql: Sql,
  user: { clerkId: string; name: string; email: string },
) {
  const rows = await sql`
    INSERT INTO users (name, email, clerk_id)
    SELECT ${user.name}::text, ${user.email}::text, ${user.clerkId}::text
    WHERE NOT EXISTS (
      SELECT 1 FROM users WHERE clerk_id = ${user.clerkId}::text
    )
    RETURNING id, name, email, clerk_id
  `;
  return { created: rows.length > 0, user: rows[0] ?? null };
}

export interface NewRide {
  userId: string;
  driverId: number;
  originAddress: string;
  destinationAddress: string;
  originLatitude: number;
  originLongitude: number;
  destinationLatitude: number;
  destinationLongitude: number;
  rideTimeMin: number;
  fareMinor: number;
  currency: string;
}

export async function createPendingRide(sql: Sql, ride: NewRide) {
  const rows = await sql`
    INSERT INTO rides (
      origin_address, destination_address,
      origin_latitude, origin_longitude,
      destination_latitude, destination_longitude,
      ride_time, fare_price, currency, payment_status, driver_id, user_id
    ) VALUES (
      ${ride.originAddress}, ${ride.destinationAddress},
      ${ride.originLatitude}, ${ride.originLongitude},
      ${ride.destinationLatitude}, ${ride.destinationLongitude},
      ${ride.rideTimeMin}, ${ride.fareMinor}, ${ride.currency}, 'pending',
      ${ride.driverId}, ${ride.userId}
    )
    RETURNING ride_id, fare_price, currency, payment_status, created_at
  `;
  return rows[0];
}

export async function listRidesForUser(sql: Sql, userId: string) {
  return sql`
    SELECT
      rides.ride_id,
      rides.origin_address,
      rides.destination_address,
      rides.origin_latitude,
      rides.origin_longitude,
      rides.destination_latitude,
      rides.destination_longitude,
      rides.ride_time,
      rides.fare_price,
      rides.currency,
      rides.payment_status,
      rides.created_at,
      json_build_object(
        'driver_id', drivers.id,
        'first_name', drivers.first_name,
        'last_name', drivers.last_name,
        'profile_image_url', drivers.profile_image_url,
        'car_image_url', drivers.car_image_url,
        'car_seats', drivers.car_seats,
        'rating', drivers.rating
      ) AS driver
    FROM rides
    INNER JOIN drivers ON rides.driver_id = drivers.id
    WHERE rides.user_id = ${userId}
    ORDER BY rides.created_at DESC
  `;
}

export interface RidePaymentRow {
  ride_id: number;
  fare_price: number;
  currency: string;
  payment_status: string;
  payment_intent_id: string | null;
}

export async function getRideForUser(
  sql: Sql,
  rideId: number,
  userId: string,
): Promise<RidePaymentRow | null> {
  const rows = await sql`
    SELECT ride_id, fare_price, currency, payment_status, payment_intent_id
    FROM rides
    WHERE ride_id = ${rideId} AND user_id = ${userId}
  `;
  const row = rows[0];
  if (!row) return null;

  // Neon returns NUMERIC columns as strings; normalise.
  return {
    ride_id: Number(row.ride_id),
    fare_price: Number(row.fare_price),
    currency: String(row.currency ?? "eur").toLowerCase(),
    payment_status: String(row.payment_status),
    payment_intent_id: (row.payment_intent_id as string | null) ?? null,
  };
}

/** Links a PaymentIntent to a pending ride. False if already linked. */
export async function attachPaymentIntent(
  sql: Sql,
  rideId: number,
  userId: string,
  paymentIntentId: string,
) {
  const rows = await sql`
    UPDATE rides SET payment_intent_id = ${paymentIntentId}
    WHERE ride_id = ${rideId} AND user_id = ${userId}
      AND payment_status = 'pending' AND payment_intent_id IS NULL
    RETURNING ride_id
  `;
  return rows.length > 0;
}

/**
 * Marks a ride paid only if the PaymentIntent, amount and currency all match
 * what the server stored. Safe to call repeatedly (webhook + app).
 */
export async function markRidePaid(
  sql: Sql,
  payment: {
    rideId: number;
    paymentIntentId: string;
    amountMinor: number;
    currency: string;
  },
) {
  const rows = await sql`
    UPDATE rides SET payment_status = 'paid'
    WHERE ride_id = ${payment.rideId}
      AND payment_intent_id = ${payment.paymentIntentId}
      AND fare_price = ${payment.amountMinor}
      AND lower(currency) = ${payment.currency.toLowerCase()}
      AND payment_status <> 'paid'
    RETURNING ride_id
  `;
  return rows.length > 0;
}

export async function markRideFailed(
  sql: Sql,
  rideId: number,
  paymentIntentId: string,
) {
  const rows = await sql`
    UPDATE rides SET payment_status = 'failed'
    WHERE ride_id = ${rideId}
      AND payment_intent_id = ${paymentIntentId}
      AND payment_status = 'pending'
    RETURNING ride_id
  `;
  return rows.length > 0;
}
