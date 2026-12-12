import { Request, Response, NextFunction } from 'express';
import { ConflictError } from './errors.js';

/**
 * Idempotency for retried POST/PUT/PATCH/DELETE requests.
 *
 * Cached responses are keyed by (user, method, path, key) so one user can never
 * receive another user's response. The cache is per process and short-lived; it
 * protects against double-submits from the same browser, not as a cross-server
 * guarantee. Database unique constraints remain the real duplicate protection.
 */
const processedKeys = new Map<string, { timestamp: number; statusCode: number; response: unknown }>();
const IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 10_000;

function sweep(now: number) {
  for (const [key, data] of processedKeys) {
    if (now - data.timestamp > IDEMPOTENCY_TTL_MS) processedKeys.delete(key);
  }
  while (processedKeys.size > MAX_ENTRIES) {
    const oldest = processedKeys.keys().next().value;
    if (oldest === undefined) break;
    processedKeys.delete(oldest);
  }
}

export function idempotencyMiddleware(required = false) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

    const idempotencyKey = req.header('x-idempotency-key');
    if (!idempotencyKey) {
      if (required) {
        return next(new ConflictError('Header x-idempotency-key is required for this critical clinical transaction'));
      }
      return next();
    }
    if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(idempotencyKey)) {
      return next(new ConflictError('x-idempotency-key must be 8-128 characters of [A-Za-z0-9_.:-]'));
    }

    const owner = req.auth?.userId;
    if (!owner) return next(); // never cache responses for unauthenticated callers

    const cacheKey = `${owner}|${req.method}|${req.baseUrl}${req.path}|${idempotencyKey}`;
    const now = Date.now();
    sweep(now);

    const cached = processedKeys.get(cacheKey);
    if (cached) {
      res.setHeader('X-Idempotent-Replay', 'true');
      return res.status(cached.statusCode).json(cached.response);
    }

    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        processedKeys.set(cacheKey, { timestamp: Date.now(), statusCode: res.statusCode, response: body });
      }
      return originalJson(body);
    };

    return next();
  };
}
