import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      startTime: number;
    }
  }
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  // Accept a caller-supplied id only if it is short and safe (it is echoed into logs and headers).
  const requestId =
    incoming && /^[A-Za-z0-9_.:-]{1,100}$/.test(incoming) ? incoming : `req_${crypto.randomUUID().replace(/-/g, '')}`;

  req.requestId = requestId;
  req.startTime = Date.now();
  res.setHeader('X-Request-Id', requestId);

  next();
}
