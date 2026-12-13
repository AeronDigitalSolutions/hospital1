import { Router, Request, Response, NextFunction } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { parseRange } from '../reports/reports.service.js';
import { analyticsService } from './analytics.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

export const analyticsRouter = Router();
analyticsRouter.use(authenticate(), requirePermission('ANALYTICS.VIEW'));

analyticsRouter.get('/kpis', wrap(async (req, res) => sendSuccess(req, res, analyticsService.kpis())));
analyticsRouter.get('/departments', wrap(async (req, res) => sendSuccess(req, res, await analyticsService.departments())));
analyticsRouter.get('/overview', wrap(async (req, res) => sendSuccess(req, res, await analyticsService.overview(req.auth!, parseRange(req.query)))));
analyticsRouter.get('/trends', wrap(async (req, res) => sendSuccess(req, res, await analyticsService.trends(req.auth!, parseRange(req.query)))));
analyticsRouter.get(
  '/drilldown/:code',
  wrap(async (req, res) => sendSuccess(req, res, await analyticsService.drilldown(req.auth!, req.params.code, parseRange(req.query), req.requestId)))
);
