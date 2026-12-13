import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env, API_VERSION_PREFIX } from '@chikitsaalye/config';
import { requestIdMiddleware } from './middleware/request-id.js';
import { compressionMiddleware } from './middleware/compression.js';
import { auditLoggerMiddleware } from './middleware/audit-logger.js';
import { errorHandler } from './middleware/error-handler.js';
import { NotFoundError, ForbiddenError } from './middleware/errors.js';
import { v1Router } from './routes/v1.js';
import { abdmDataPushRouter } from './modules/integrations/index.js';
import { paymentsGatewayRouter } from './modules/payments/payments.routes.js';

export function createApp(): Express {
  const app = express();

  // Behind nginx: trust exactly the configured number of proxy hops so req.ip is the
  // real client address (used for audit logs and rate limiting) and cannot be spoofed.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');

  // Security Headers
  app.use(helmet());

  // CORS: exact-origin allowlist only. '*' is rejected in production by config validation,
  // and is never combined with credentials.
  const allowedOrigins = env.CORS_ALLOWED_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowAny = allowedOrigins.includes('*');
  app.use(
    cors({
      origin: (origin, callback) => {
        // Same-origin requests through nginx and server-to-server calls send no Origin header.
        if (!origin || allowedOrigins.includes(origin) || allowAny) {
          return callback(null, true);
        }
        return callback(new ForbiddenError('Origin not permitted by CORS policy'));
      },
      credentials: !allowAny,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Idempotency-Key', 'X-ABHA-Token', 'If-None-Match', 'X-Hospital-Id'],
      exposedHeaders: ['ETag', 'X-Request-Id', 'X-Hospital-Id'],
      maxAge: 600,
    })
  );

  // Payment gateway webhooks need the raw request body for signature checks, so they are
  // mounted before the JSON parser. They authenticate by signature, not by user login.
  app.use(requestIdMiddleware);
  // Small responses matter on 2G: compress JSON (brotli or gzip). ETags (Express default) let
  // the app re-check a list it already has for a few hundred bytes (304 Not Modified).
  app.use(compressionMiddleware());
  app.set('etag', 'strong');
  app.use(`${API_VERSION_PREFIX}/payments`, paymentsGatewayRouter);
  // ABDM health-record pushes can exceed the general 1 MB body limit.
  app.use(`${API_VERSION_PREFIX}/abdm/hiu/data-push`, abdmDataPushRouter);

  // Parsing Middleware (clinical JSON payloads are small; uploads will use a dedicated endpoint)
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Audit
  app.use(auditLoggerMiddleware);

  // Never let browsers or proxies cache API responses that may contain patient data.
  app.use(API_VERSION_PREFIX, (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // API v1 Routes
  app.use(API_VERSION_PREFIX, v1Router);

  // Root status
  app.get('/', (req, res) => {
    res.json({
      name: 'Chikitsaalye Enterprise Digital Healthcare OS API',
      version: '0.1.0',
      apiPrefix: API_VERSION_PREFIX,
      health: `${API_VERSION_PREFIX}/health`,
    });
  });

  // Catch-all 404 Route Handler
  app.use((req, res, next) => {
    next(new NotFoundError(`Route ${req.method} ${req.path} not found on this server.`));
  });

  // Global Centralized Error Handler
  app.use(errorHandler);

  return app;
}
