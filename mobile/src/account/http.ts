/**
 * One small helper for talking JSON over HTTPS, shared by the real backend
 * adapters (Supabase, Firebase, Adagio's own server).
 *
 * `fetch` is always passed in, never used directly, so tests can hand in a
 * fake and no test ever touches the network.
 */
import { accountError } from './types';
import { DEFAULT_ERROR_MESSAGES } from './validation';

/** The small part of `fetch` we use. The real global `fetch` fits this. */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type HttpRequest = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  /** Sent as a JSON body. */
  json?: unknown;
  /** Sent as a form body (a=1&b=2). Used by one Firebase endpoint. */
  form?: Record<string, string>;
  /** Adds "Authorization: Bearer …". */
  bearer?: string;
  timeoutMs?: number;
};

export type HttpResponse = {
  status: number;
  ok: boolean;
  /** The parsed JSON body, or null when the body was empty or not JSON. */
  body: unknown;
};

export const DEFAULT_TIMEOUT_MS = 15000;

export function formEncode(fields: Record<string, string>): string {
  return Object.keys(fields)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(fields[key])}`)
    .join('&');
}

/** Join a base URL and a path without doubling or dropping the slash. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/**
 * Send one request. Resolves for ANY HTTP status (the adapter decides what a
 * 400 means for its service). Throws a `network` AccountError only when the
 * request could not be made at all, or took too long.
 */
export async function httpRequest(fetchFn: FetchLike, url: string, request: HttpRequest = {}): Promise<HttpResponse> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(request.headers ?? {}) };
  let body: string | undefined;
  if (request.form !== undefined) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = formEncode(request.form);
  } else if (request.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(request.json);
  }
  if (request.bearer) headers.Authorization = `Bearer ${request.bearer}`;

  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), timeoutMs);
    });
    const response = await Promise.race([fetchFn(url, { method: request.method ?? 'GET', headers, body }), timeout]);
    const text = await Promise.race([response.text(), timeout]);
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    return { status: response.status, ok: response.ok, body: parsed };
  } catch {
    throw accountError('network', DEFAULT_ERROR_MESSAGES.network);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Safe property read on an unknown JSON value. */
export function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

export function stringField(value: unknown, key: string): string | null {
  const v = field(value, key);
  return typeof v === 'string' && v.length > 0 ? v : null;
}

export function numberField(value: unknown, key: string): number | null {
  const v = field(value, key);
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}
