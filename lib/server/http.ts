// Small helpers for Expo Router API routes (+api.ts). Server-only: import this
// only from files under src/app/(api) or other server modules.

export class HttpError extends Error {
  readonly status: number;
  readonly data?: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.data = data;
  }
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      // API responses are per-user; never let a cache share them.
      "Cache-Control": "no-store",
    },
  });
}

/** Parses a JSON object body or throws a 400. */
export async function readJson(
  request: Request,
): Promise<Record<string, unknown>> {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "Request body must be a JSON object.");
  }

  return body as Record<string, unknown>;
}

/**
 * Runs a route body and turns thrown errors into JSON responses.
 * HttpError messages are written to be shown to users; anything else becomes a
 * generic 500 so internals (SQL, stack traces, keys) never leak to clients.
 */
export async function handle(
  label: string,
  run: () => Promise<Response>,
): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HttpError) {
      return json(
        error.data === undefined
          ? { error: error.message }
          : { error: error.message, data: error.data },
        error.status,
      );
    }

    console.error(`[api] ${label} failed:`, error);
    return json({ error: "Internal Server Error" }, 500);
  }
}

export function requireString(
  body: Record<string, unknown>,
  key: string,
  maxLength: number,
): string {
  const value = body[key];

  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpError(400, `Missing or invalid field: ${key}.`);
  }

  const trimmed = value.trim();

  if (trimmed.length > maxLength) {
    throw new HttpError(400, `Field ${key} is too long.`);
  }

  return trimmed;
}

export function requirePositiveInt(
  body: Record<string, unknown>,
  key: string,
): number {
  const value = body[key];
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value)
        : NaN;

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, `Missing or invalid field: ${key}.`);
  }

  return parsed;
}
