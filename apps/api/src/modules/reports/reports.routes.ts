import { Router, Request, Response, NextFunction } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { sendSuccess } from '../../middleware/response-envelope.js';
import { ValidationError } from '../../middleware/errors.js';
import { parseRange, reportsService, toCsv } from './reports.service.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export const reportsRouter = Router();
reportsRouter.use(authenticate(), requirePermission('REPORTS.VIEW'));

reportsRouter.get('/', wrap(async (req, res) => sendSuccess(req, res, reportsService.catalogue(req.auth!))));

reportsRouter.get(
  '/:code',
  wrap(async (req, res) => {
    const format = str(req.query.format) ?? 'json';
    if (format !== 'json' && format !== 'csv') throw new ValidationError('Format is json or csv');
    const range = parseRange(req.query);
    const variant = str(req.query.variant);
    if (format === 'json') {
      sendSuccess(req, res, await reportsService.run(req.auth!, req.params.code, range, variant, 'REPORT_VIEWED', req.requestId));
      return;
    }
    const out = await reportsService.run(req.auth!, req.params.code, range, variant, 'REPORT_EXPORTED', req.requestId);
    const stamp = out.snapshot ? out.generatedAt.slice(0, 10) : range.from === range.to ? range.from : `${range.from}_to_${range.to}`;
    const file = `${out.code}${out.variant && out.variant !== 'all' ? `-${out.variant}` : ''}_${stamp}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Report-Rows', String(out.rows.length));
    res.setHeader('X-Report-Truncated', String(out.truncated));
    res.send(toCsv(out.columns, out.rows));
  })
);
