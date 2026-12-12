import { Router } from 'express';
import { getAuditLogs } from './admin.controller.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { masterDataRouter } from '../master-data/index.js';

export const adminRouter = Router();

// Durable audit trail (audit_events table)
adminRouter.get('/audit', authenticate(), requirePermission('AUDIT.READ'), getAuditLogs);

// Master data is also reachable under /admin/master-data
adminRouter.use('/master-data', masterDataRouter);
