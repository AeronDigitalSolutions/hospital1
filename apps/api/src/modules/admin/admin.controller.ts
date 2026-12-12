import { Request, Response, NextFunction } from 'express';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { auditService } from '../../services/audit.service.js';

export async function getAuditLogs(req: Request, res: Response, next: NextFunction) {
  try {
    const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);
    const date = (v: unknown) => {
      const s = str(v);
      const d = s ? new Date(s) : undefined;
      return d && !Number.isNaN(d.getTime()) ? d : undefined;
    };

    const events = await auditService.queryEvents({
      resource: str(req.query.resource),
      resourceId: str(req.query.resourceId),
      actorId: str(req.query.actorId),
      action: str(req.query.action),
      startDate: date(req.query.from),
      endDate: date(req.query.to),
      limit: Number(req.query.limit) || undefined,
    });
    return sendSuccess(req, res, events);
  } catch (err) {
    return next(err);
  }
}
