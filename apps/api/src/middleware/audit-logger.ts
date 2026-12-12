import { Request, Response, NextFunction } from 'express';
import { auditService } from '../services/audit.service.js';

/**
 * Request-level audit trail: records every mutating request and every access to
 * patient records, with the outcome status code. Query strings are NOT stored
 * because they can contain patient names and phone numbers.
 */
export function auditLoggerMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.on('finish', () => {
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    const isPatientAccess = req.originalUrl.includes('/patients');
    if (!isMutation && !isPatientAccess) return;

    // /api/v1/<resource>/<id>/...
    const segments = req.originalUrl.split('?')[0].split('/').filter(Boolean);
    const resource = segments[2] || 'root';
    const resourceId = segments[3];

    auditService
      .logEvent({
        actor: {
          id: req.auth?.userId || 'anonymous',
          type: req.auth ? 'USER' : 'SYSTEM',
          department: req.auth?.department || undefined,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
        action: `HTTP_${req.method}_${resource.toUpperCase().replace(/-/g, '_')}`,
        resource,
        resourceId,
        requestId: req.requestId || 'req_unknown',
        metadata: { statusCode: res.statusCode, path: req.originalUrl.split('?')[0] },
      })
      .catch(() => {
        /* logged inside auditService */
      });
  });

  next();
}
