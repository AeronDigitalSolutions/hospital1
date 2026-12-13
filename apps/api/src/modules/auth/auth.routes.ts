import { Router } from 'express';
import {
  login,
  logout,
  getCurrentUser,
  refreshToken,
  changePassword,
  listHospitals,
  switchHospital,
} from './auth.controller.js';
import { validateBody } from '../../middleware/validate.js';
import {
  loginSchema,
  refreshTokenSchema,
  changePasswordSchema,
} from '@chikitsaalye/validation';
import { authenticate } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { env } from '@chikitsaalye/config';

const FIFTEEN_MIN = 15 * 60 * 1000;
const loginLimiter = rateLimit({
  windowMs: FIFTEEN_MIN,
  max: env.LOGIN_RATE_LIMIT_PER_15_MIN,
  keyPrefix: 'login',
  keyFromBody: 'usernameOrEmail',
  message: 'Too many login attempts. Please wait 15 minutes and try again.',
});
const refreshLimiter = rateLimit({ windowMs: FIFTEEN_MIN, max: 120, keyPrefix: 'refresh' });

export const authRouter = Router();

// Public Authentication Endpoints
authRouter.post('/login', validateBody(loginSchema), loginLimiter, login);
authRouter.post('/refresh', refreshLimiter, validateBody(refreshTokenSchema), refreshToken);

// Protected Authentication Endpoints
authRouter.get('/me', authenticate(), getCurrentUser);
authRouter.post('/logout', authenticate(), logout);
// Hospitals this account works in, and moving the current session to another one.
authRouter.get('/hospitals', authenticate(), listHospitals);
authRouter.post('/switch-hospital', authenticate(), switchHospital);
authRouter.post('/change-password', authenticate(), validateBody(changePasswordSchema), changePassword);
