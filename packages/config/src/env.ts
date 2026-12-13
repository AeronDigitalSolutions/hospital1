import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

/**
 * Load the nearest .env file, searching from the current working directory up to
 * the filesystem root. PM2/Docker may start the process from a sub-directory
 * (e.g. apps/api), so relying on `dotenv.config()` alone would silently skip the
 * root .env and fall back to defaults.
 *
 * Variables that are already set in the real environment always win.
 */
function loadDotEnv(): void {
  if (process.env.CHIKITSAALYE_SKIP_DOTENV === 'true') return;
  let dir = process.cwd();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const candidate = path.join(dir, '.env');
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      return;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

loadDotEnv();

const NODE_ENV = (process.env.NODE_ENV || 'development') as 'development' | 'test' | 'production';
const IS_PROD = NODE_ENV === 'production';

/**
 * Development-only fallbacks. They are NEVER applied in production: a missing
 * value in production is a startup error, not a silent default.
 */
const DEV_DEFAULTS = {
  DATABASE_URL: 'postgresql://chikitsaalye_user:chikitsaalye_password@localhost:5432/chikitsaalye_db?schema=public',
  JWT_ACCESS_SECRET: 'dev-only-access-secret-not-for-production-use-000000',
  JWT_REFRESH_SECRET: 'dev-only-refresh-secret-not-for-production-use-00000',
  CORS_ALLOWED_ORIGINS: 'http://localhost:3000,http://localhost:3001',
};

/** Secrets that have ever been committed to this repository. Refuse them in production. */
const KNOWN_PUBLIC_SECRETS = new Set([
  DEV_DEFAULTS.JWT_ACCESS_SECRET,
  DEV_DEFAULTS.JWT_REFRESH_SECRET,
  'chikitsaalye-dev-access-secret-replace-in-production-min-32-chars-long',
  'chikitsaalye-dev-refresh-secret-replace-in-production-min-32-chars-long',
  'chikitsaalye-prod-secret-access-token-key-2024',
  'chikitsaalye-prod-secret-refresh-token-key-2024',
]);

const devDefault = (key: keyof typeof DEV_DEFAULTS) => (IS_PROD ? undefined : DEV_DEFAULTS[key]);

const secret = (name: string) =>
  z
    .string({ required_error: `${name} is required` })
    .min(32, `${name} must be at least 32 characters (generate one with: openssl rand -base64 48)`)
    .refine((v) => !IS_PROD || !KNOWN_PUBLIC_SECRETS.has(v), `${name} is a publicly known default; generate a new secret`);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(4000),
    /** Interface to listen on. Use 127.0.0.1 when nginx runs on the same host (PM2). */
    HOST: z.string().default('0.0.0.0'),

    // URLs
    API_URL: z.string().url().default('http://localhost:4000'),
    WEB_APP_URL: z.string().url().default('http://localhost:3000'),
    PATIENT_APP_URL: z.string().url().default('http://localhost:3001'),

    // Hospital Context
    HOSPITAL_CODE: z.string().default('UPUMS-MAIN'),
    HOSPITAL_NAME: z.string().default('Uttar Pradesh University of Medical Sciences Hospital'),
    FACILITY_TIMEZONE: z.string().default('Asia/Kolkata'),
    UHID_PREFIX: z.string().default('UPUMS'),

    // Database
    DATABASE_URL: z.string({ required_error: 'DATABASE_URL is required' }).min(1).default(devDefault('DATABASE_URL') as string),
    DATABASE_DIRECT_URL: z.string().optional(),
    DATABASE_POOL_MIN: z.coerce.number().default(2),
    DATABASE_POOL_MAX: z.coerce.number().default(10),

    // Redis
    REDIS_URL: z.string().default('redis://localhost:6379'),
    REDIS_KEY_PREFIX: z.string().default('chikitsaalye:'),

    // Security
    JWT_ACCESS_SECRET: secret('JWT_ACCESS_SECRET').default(devDefault('JWT_ACCESS_SECRET') as string),
    JWT_REFRESH_SECRET: secret('JWT_REFRESH_SECRET').default(devDefault('JWT_REFRESH_SECRET') as string),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    CORS_ALLOWED_ORIGINS: z
      .string({ required_error: 'CORS_ALLOWED_ORIGINS is required (comma-separated list of exact origins)' })
      .min(1)
      .default(devDefault('CORS_ALLOWED_ORIGINS') as string),
    /** Number of reverse proxies in front of the API (nginx = 1). Needed for correct client IPs. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
    LOGIN_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(1).default(20),

    // Patient app sign-in by SMS one-time password
    /** 'console' prints codes to the server log (development/test only); 'msg91' sends real SMS. */
    SMS_PROVIDER: z.enum(['console', 'msg91']).default('console'),
    MSG91_AUTH_KEY: z.string().optional(),
    /** DLT-approved MSG91 OTP template id containing the ##OTP## variable. */
    MSG91_OTP_TEMPLATE_ID: z.string().optional(),
    /** Allow new patients to create a health record from the app (otherwise registration desk only). */
    PATIENT_SELF_REGISTRATION: z
      .string()
      .transform((v) => v === 'true')
      .default('true'),
    /**
     * App-store review account: this one phone number accepts this fixed code, so Apple/Google
     * reviewers can sign in. Leave empty to disable. Use a number you own; never a real patient's.
     */
    APP_REVIEW_PHONE: z.string().optional(),
    APP_REVIEW_OTP: z.string().regex(/^\d{6}$/).optional(),

    // Push notifications to the patient app
    /** 'expo' sends through Expo's push service; 'console' logs (dev); 'none' stores in-app only. */
    PUSH_PROVIDER: z.enum(['none', 'console', 'expo']).default('console'),
    /** Optional: Expo access token if "enhanced push security" is enabled for the project. */
    EXPO_ACCESS_TOKEN: z.string().optional(),
    // Online payments (patient app)
    /** 'none' disables online payment; 'razorpay' is live; 'mock' simulates payment (development/test only). */
    PAYMENT_PROVIDER: z.enum(['none', 'mock', 'razorpay']).default('none'),
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
    /**
     * Key for secrets stored in the database (each hospital's payment and SMS keys), AES-256-GCM.
     * 32 bytes as 64 hex characters or base64. Required in production once any hospital stores a secret.
     * Generate: openssl rand -hex 32. Keep it out of the database backups' reach; losing it means re-entering the keys.
     */
    SETTINGS_ENCRYPTION_KEY: z.string().optional(),
    /** Public HTTPS address of this server, used for payment return URLs (e.g. https://hms.example.org). */
    PUBLIC_BASE_URL: z.string().url().optional(),

    /** Discounts above this percentage of a bill need BILLING.APPROVE. */
    BILLING_DISCOUNT_LIMIT_PERCENT: z.coerce.number().min(0).max(100).default(10),

    /** Allow the same lab user to enter and verify a result (default: a second person must verify). */
    LAB_ALLOW_SELF_VERIFY: z
      .string()
      .transform((v) => v === 'true')
      .default('false'),

    // Integrations ------------------------------------------------------------
    /** Background sender for the integration outbox (ABDM, PACS). Off in tests, which drive it directly. */
    INTEGRATION_WORKER: z
      .string()
      .transform((v) => v === 'true')
      .default('true'),
    /** ABDM (Ayushman Bharat Digital Mission). 'off' hides ABHA features; 'sandbox' uses the ABDM sandbox. */
    ABDM_MODE: z.enum(['off', 'sandbox', 'production']).default('off'),
    /** Health Information Exchange gateway base, e.g. https://dev.abdm.gov.in/api/hiecm (sandbox). */
    ABDM_GATEWAY_URL: z.string().url().default('https://dev.abdm.gov.in/api/hiecm'),
    /** ABHA (health ID) service base, e.g. https://abhasbx.abdm.gov.in/abha/api (sandbox). */
    ABDM_ABHA_URL: z.string().url().default('https://abhasbx.abdm.gov.in/abha/api'),
    ABDM_CLIENT_ID: z.string().optional(),
    ABDM_CLIENT_SECRET: z.string().optional(),
    /** This hospital's facility (HIP) id from the Health Facility Registry. */
    ABDM_HIP_ID: z.string().optional(),
    ABDM_HIP_NAME: z.string().optional(),
    /** Id used when this hospital requests records as a Health Information User (HIU). Defaults to ABDM_HIP_ID. */
    ABDM_HIU_ID: z.string().optional(),
    /** Health Facility / Professional Registry API base (sandbox by default). */
    /** Health locker id (P4, X-LOCKER-ID) when the patient app sets up this hospital as their locker. Defaults to ABDM_HIU_ID. */
    ABDM_LOCKER_ID: z.string().optional(),
    ABDM_FACILITY_URL: z.string().url().default('https://apihspsbx.abdm.gov.in/v4/int'),
    /**
     * Set to true only on a separate, internet-facing test server used for ABDM sandbox
     * certification (no real patients). Lets ABDM_MODE=sandbox run with NODE_ENV=production.
     */
    ABDM_SANDBOX_TEST_SERVER: z
      .string()
      .transform((v) => v === 'true')
      .default('false'),
    /** Consent manager id: 'sbx' in the sandbox, 'abdm' in production. */
    ABDM_CM_ID: z.string().default('sbx'),
    /** PACS image archive. 'dicomweb' looks studies up by accession number (QIDO-RS). */
    PACS_MODE: z.enum(['off', 'dicomweb']).default('off'),
    PACS_DICOMWEB_URL: z.string().url().optional(),
    PACS_USERNAME: z.string().optional(),
    PACS_PASSWORD: z.string().optional(),
    /** Viewer link with {studyUid} placeholder, e.g. https://pacs.example.org/ohif/viewer?StudyInstanceUIDs={studyUid} */
    PACS_VIEWER_URL: z.string().optional(),

    // Storage
    STORAGE_DRIVER: z.enum(['local', 's3', 'minio']).default('local'),
    STORAGE_LOCAL_PATH: z.string().default('./storage'),

    // Logging
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    AUDIT_LOG_ENABLED: z
      .string()
      .transform((val) => val === 'true')
      .default('true'),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.ABDM_MODE !== 'off' && (!cfg.ABDM_CLIENT_ID || !cfg.ABDM_CLIENT_SECRET || !cfg.ABDM_HIP_ID)) {
      ctx.addIssue({ code: 'custom', path: ['ABDM_CLIENT_ID'], message: 'ABDM_CLIENT_ID, ABDM_CLIENT_SECRET and ABDM_HIP_ID are required when ABDM_MODE is not off' });
    }
    if (cfg.PACS_MODE === 'dicomweb' && !cfg.PACS_DICOMWEB_URL) {
      ctx.addIssue({ code: 'custom', path: ['PACS_DICOMWEB_URL'], message: 'PACS_DICOMWEB_URL is required for PACS_MODE=dicomweb' });
    }
    if (cfg.PACS_VIEWER_URL && !cfg.PACS_VIEWER_URL.includes('{studyUid}')) {
      ctx.addIssue({ code: 'custom', path: ['PACS_VIEWER_URL'], message: 'PACS_VIEWER_URL must contain {studyUid}' });
    }
    if (cfg.JWT_ACCESS_SECRET === cfg.JWT_REFRESH_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'must differ from JWT_ACCESS_SECRET' });
    }
    if (cfg.NODE_ENV === 'production') {
      if (cfg.SMS_PROVIDER === 'console') {
        ctx.addIssue({ code: 'custom', path: ['SMS_PROVIDER'], message: "'console' only prints OTPs to the log; set SMS_PROVIDER=msg91 in production" });
      }
      if (cfg.SMS_PROVIDER === 'msg91' && (!cfg.MSG91_AUTH_KEY || !cfg.MSG91_OTP_TEMPLATE_ID)) {
        ctx.addIssue({ code: 'custom', path: ['MSG91_AUTH_KEY'], message: 'MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required for SMS_PROVIDER=msg91' });
      }
      if (cfg.PAYMENT_PROVIDER === 'mock') {
        ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: "'mock' payments are not allowed in production" });
      }
      if (cfg.PAYMENT_PROVIDER === 'razorpay' && (!cfg.RAZORPAY_KEY_ID || !cfg.RAZORPAY_KEY_SECRET || !cfg.RAZORPAY_WEBHOOK_SECRET || !cfg.PUBLIC_BASE_URL)) {
        ctx.addIssue({ code: 'custom', path: ['RAZORPAY_KEY_ID'], message: 'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and PUBLIC_BASE_URL are required for PAYMENT_PROVIDER=razorpay' });
      }
      if (cfg.ABDM_MODE === 'sandbox' && !cfg.ABDM_SANDBOX_TEST_SERVER) {
        ctx.addIssue({ code: 'custom', path: ['ABDM_MODE'], message: "the ABDM sandbox must not be used with real patients; set ABDM_MODE=production (after ABDM certification) or off" });
      }
      if (cfg.ABDM_MODE !== 'off' && !cfg.PUBLIC_BASE_URL) {
        ctx.addIssue({ code: 'custom', path: ['PUBLIC_BASE_URL'], message: 'PUBLIC_BASE_URL is required with ABDM on (health records are pushed to it)' });
      }
      if (cfg.ABDM_MODE === 'production' && /dev\.abdm|abhasbx|sbx/.test(cfg.ABDM_GATEWAY_URL + cfg.ABDM_ABHA_URL + cfg.ABDM_FACILITY_URL)) {
        ctx.addIssue({ code: 'custom', path: ['ABDM_GATEWAY_URL'], message: 'ABDM_MODE=production needs the production gateway and ABHA URLs' });
      }
      if (cfg.APP_REVIEW_PHONE && !cfg.APP_REVIEW_OTP) {
        ctx.addIssue({ code: 'custom', path: ['APP_REVIEW_OTP'], message: 'APP_REVIEW_OTP is required when APP_REVIEW_PHONE is set' });
      }
      const origins = cfg.CORS_ALLOWED_ORIGINS.split(',').map((o) => o.trim());
      if (origins.includes('*')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ALLOWED_ORIGINS'],
          message: "wildcard '*' is not allowed in production; list exact origins such as https://hospital.example.org",
        });
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export function loadEnv(): EnvConfig {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const errorDetails = result.error.errors.map((e) => `  - ${e.path.join('.')}: ${e.message}`).join('\n');
    // Always fail: running a hospital system on half-valid configuration is never safe.
    throw new Error(`[Chikitsaalye Config] Invalid environment configuration:\n${errorDetails}`);
  }
  const config = result.data;
  if (!process.env.DATABASE_URL) {
    // Prisma reads DATABASE_URL directly from process.env.
    process.env.DATABASE_URL = config.DATABASE_URL;
  }
  return config;
}

export const env = loadEnv();
