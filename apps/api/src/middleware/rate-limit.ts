import { Request, Response, NextFunction } from 'express';
import { TooManyRequestsError } from './errors.js';

/**
 * Small fixed-window rate limiter keyed by client IP (and optionally the login
 * identifier). It is per process: with N API processes the effective limit is
 * N x max. That is acceptable as brute-force protection; for strict global limits,
 * move the counters to Redis.
 */
export function rateLimit(options: {
  windowMs: number;
  max: number;
  keyPrefix: string;
  keyFromBody?: string;
  /**
   * Separate, usually higher, limit per IP when a body key is used. Many users can share one
   * public IP (mobile carrier NAT, hospital Wi-Fi), so the per-identity limit is the strict one.
   */
  maxPerIp?: number;
  message?: string;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 50_000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }

    const bodyKey =
      options.keyFromBody && typeof req.body?.[options.keyFromBody] === 'string'
        ? String(req.body[options.keyFromBody]).trim().toLowerCase().slice(0, 200)
        : '';
    const keys: Array<[string, number]> = [[`${options.keyPrefix}:ip:${req.ip}`, options.maxPerIp ?? options.max]];
    if (bodyKey) keys.push([`${options.keyPrefix}:id:${bodyKey}`, options.max]);

    for (const [key, max] of keys) {
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + options.windowMs });
        continue;
      }
      entry.count += 1;
      if (entry.count > max) {
        res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
        return next(new TooManyRequestsError(options.message));
      }
    }
    return next();
  };
}
