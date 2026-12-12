import { Router, Request, Response, NextFunction } from 'express';
import { HTTP_STATUS } from '@chikitsaalye/config';
import { authenticate, requirePermission } from '../middleware/auth.js';

/**
 * Router for clinical/operational modules whose business logic has not been built yet.
 *
 * - Every route requires authentication and the module's permission, so the endpoint
 *   is already protected the day real logic is added.
 * - Every route answers 501 Not Implemented. The previous placeholders returned
 *   200/201 "ACCEPTED" responses, which a client could mistake for a saved record.
 */
export function notImplementedModuleRouter(options: {
  module: string;
  displayName: string;
  readPermission: string;
  writePermission: string;
}): Router {
  const router = Router();

  const reply = (req: Request, res: Response, _next: NextFunction) => {
    res.status(HTTP_STATUS.NOT_IMPLEMENTED).json({
      success: false,
      error: {
        code: 'NOT_IMPLEMENTED',
        message: `${options.displayName} is not implemented yet. No data was read or saved.`,
        requestId: req.requestId || 'req_unknown',
      },
    });
  };

  router.get('/', authenticate(), requirePermission(options.readPermission), reply);
  router.get('/:id', authenticate(), requirePermission(options.readPermission), reply);
  router.post('/', authenticate(), requirePermission(options.writePermission), reply);
  router.put('/:id', authenticate(), requirePermission(options.writePermission), reply);
  router.patch('/:id', authenticate(), requirePermission(options.writePermission), reply);
  router.delete('/:id', authenticate(), requirePermission(options.writePermission), reply);

  return router;
}
