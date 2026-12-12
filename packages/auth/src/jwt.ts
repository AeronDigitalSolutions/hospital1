import crypto from 'crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '@chikitsaalye/config';
import type { AuthTokens } from '@chikitsaalye/types';

const ALGORITHM = 'HS256' as const;
const ISSUER = 'chikitsaalye-api';

/**
 * Access tokens carry identity only. Roles and permissions are loaded from the
 * database on every request, so revoking a role or suspending a user takes
 * effect immediately instead of after the token expires.
 */
export interface JwtTokenPayload {
  sub: string; // userId
  sessionId: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  sessionId: string;
  jti: string;
  type: 'refresh';
}

/** Converts "15m" / "7d" / "3600" into seconds. */
export function durationToSeconds(value: string): number {
  const match = /^(\d+)\s*([smhd]?)$/.exec(value.trim());
  if (!match) throw new Error(`Invalid duration '${value}'. Use e.g. 900, 15m, 12h, 7d.`);
  const n = Number(match[1]);
  const unit = match[2] || 's';
  const factor = { s: 1, m: 60, h: 3600, d: 86400 }[unit as 's' | 'm' | 'h' | 'd'];
  return n * factor;
}

export const ACCESS_TOKEN_TTL_SECONDS = durationToSeconds(env.JWT_ACCESS_EXPIRES_IN);
export const REFRESH_TOKEN_TTL_SECONDS = durationToSeconds(env.JWT_REFRESH_EXPIRES_IN);

export function generateAuthTokens(userId: string, sessionId: string): AuthTokens & { refreshJti: string } {
  const refreshJti = crypto.randomUUID();

  const accessOptions: SignOptions = { algorithm: ALGORITHM, expiresIn: ACCESS_TOKEN_TTL_SECONDS, issuer: ISSUER };
  const refreshOptions: SignOptions = { algorithm: ALGORITHM, expiresIn: REFRESH_TOKEN_TTL_SECONDS, issuer: ISSUER };

  const accessToken = jwt.sign({ sub: userId, sessionId, type: 'access' }, env.JWT_ACCESS_SECRET, accessOptions);
  const refreshToken = jwt.sign(
    { sub: userId, sessionId, jti: refreshJti, type: 'refresh' },
    env.JWT_REFRESH_SECRET,
    refreshOptions
  );

  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    refreshJti,
  };
}

export function verifyAccessToken(token: string): JwtTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: [ALGORITHM], issuer: ISSUER }) as JwtTokenPayload;
  if (decoded.type !== 'access' || !decoded.sub || !decoded.sessionId) {
    throw new Error('Invalid token: expected an access token bound to a session');
  }
  return decoded;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, { algorithms: [ALGORITHM], issuer: ISSUER }) as RefreshTokenPayload;
  if (decoded.type !== 'refresh' || !decoded.sub || !decoded.sessionId || !decoded.jti) {
    throw new Error('Invalid token: expected a refresh token');
  }
  return decoded;
}

/**
 * Short-lived proof that a phone number was verified by OTP, used to finish patient
 * self-registration or account linking. Signed with the access secret, audience-bound.
 */
export interface PhoneVerifiedPayload {
  phone: string;
  type: 'phone-verified';
}

const PHONE_VERIFIED_AUDIENCE = 'chikitsaalye-patient-registration';

export function signPhoneVerifiedToken(phone: string): string {
  return jwt.sign({ phone, type: 'phone-verified' }, env.JWT_ACCESS_SECRET, {
    algorithm: ALGORITHM,
    expiresIn: 15 * 60,
    issuer: ISSUER,
    audience: PHONE_VERIFIED_AUDIENCE,
  });
}

export function verifyPhoneVerifiedToken(token: string): PhoneVerifiedPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: [ALGORITHM],
    issuer: ISSUER,
    audience: PHONE_VERIFIED_AUDIENCE,
  }) as PhoneVerifiedPayload;
  if (decoded.type !== 'phone-verified' || !decoded.phone) throw new Error('Invalid registration token');
  return decoded;
}
