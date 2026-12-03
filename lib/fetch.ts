import { useState, useEffect, useCallback } from "react";

type TokenGetter = () => Promise<string | null | undefined>;

let getAuthToken: TokenGetter | null = null;

/**
 * Registered once by the root layout (inside ClerkProvider). Every call to this
 * app's own API routes (relative URLs) then carries the Clerk session token as
 * `Authorization: Bearer ...`, which the routes verify server-side.
 */
export const setAuthTokenGetter = (getter: TokenGetter | null) => {
  getAuthToken = getter;
};

export class ApiError extends Error {
  status: number;
  data?: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

export const fetchAPI = async (url: string, options?: RequestInit) => {
  const headers: Record<string, string> = {
    ...(options?.headers as Record<string, string> | undefined),
  };

  // Only our own API (relative URLs) gets the token, never third parties.
  if (url.startsWith("/") && getAuthToken && !headers.Authorization) {
    const token = await getAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(url, { ...options, headers });

  if (!response.ok) {
    let body: { error?: unknown; data?: unknown } | undefined;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    throw new ApiError(
      response.status,
      typeof body?.error === "string"
        ? body.error
        : `HTTP error! status: ${response.status}`,
      body?.data,
    );
  }

  return response.json();
};

export const useFetch = <T>(url: string | null, options?: RequestInit) => {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!url) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await fetchAPI(url, options);
      setData(result.data ?? result);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "An unexpected error occurred.",
      );
    } finally {
      setLoading(false);
    }
  }, [url, options]);

  useEffect(() => {
    let cancelled = false;

    if (!url) {
      return () => {
        cancelled = true;
      };
    }

    const load = async () => {
      try {
        const result = await fetchAPI(url, options);

        if (!cancelled) {
          setData(result.data ?? result);
          setError(null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "An unexpected error occurred.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    const start = async () => {
      await Promise.resolve();

      if (!cancelled) {
        setLoading(true);
        void load();
      }
    };

    void start();

    return () => {
      cancelled = true;
    };
  }, [url, options]);

  return { data, loading, error, refetch: fetchData };
};
