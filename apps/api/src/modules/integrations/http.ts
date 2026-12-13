/**
 * Outbound HTTP for integrations: timeouts, and errors that say whether a retry can help.
 */

export class IntegrationError extends Error {
  constructor(
    message: string,
    /** true: network trouble, timeout, 408/429/5xx; false: the request itself is wrong (4xx) */
    public readonly retryable: boolean,
    public readonly httpStatus?: number
  ) {
    super(message);
    this.name = 'IntegrationError';
  }
}

export interface HttpResult<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
}

/** Strips anything that looks like a secret or an OTP before an error is stored or logged. */
export function redact(text: string) {
  return text
    .replace(/("?(?:clientSecret|accessToken|token|linkToken|otpValue|otp|loginId|password|authorization)"?\s*[:=]\s*)"[^"]*"/gi, '$1"***"')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer ***')
    .slice(0, 500);
}

export async function httpJson<T = unknown>(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number; accept?: string } = {}
): Promise<HttpResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        Accept: init.accept ?? 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'timed out' : (e as Error).message;
    throw new IntegrationError(`${new URL(url).host}: ${msg}`, true);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) {
    const detail = typeof body === 'string' ? body : JSON.stringify(body);
    const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    throw new IntegrationError(`${new URL(url).host} answered ${res.status}: ${redact(detail ?? '')}`, retryable, res.status);
  }
  return { status: res.status, body: body as T, headers: res.headers };
}
