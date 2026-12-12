import type { OtpVerifyResult } from './types';

/** In-memory hand-off between sign-in screens (never persisted). */
export const pending: {
  phone: string | null;
  registration: Extract<OtpVerifyResult, { status: 'REGISTRATION_REQUIRED' }> | null;
} = { phone: null, registration: null };
