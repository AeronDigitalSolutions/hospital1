import { defineConfig } from 'vitest/config';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL || 'postgresql://chik:chik_test_pw@localhost:5432/chik_test?schema=public';

export default defineConfig({
  test: {
    include: ['apps/**/test/**/*.test.ts'],
    globalSetup: ['./apps/api/test/global-setup.ts'],
    // All suites share one database; run files one at a time.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      CHIKITSAALYE_SKIP_DOTENV: 'true',
      LOGIN_RATE_LIMIT_PER_15_MIN: '1000',
      PAYMENT_PROVIDER: 'mock',
      RAZORPAY_KEY_SECRET: 'test_key_secret_do_not_use',
      RAZORPAY_WEBHOOK_SECRET: 'test_webhook_secret_do_not_use',
      PUBLIC_BASE_URL: 'http://localhost:4000',
      // Integrations talk to local mock servers started by the Phase 8 suite; the worker is driven by the tests.
      INTEGRATION_WORKER: 'false',
      ABDM_MODE: 'sandbox',
      ABDM_GATEWAY_URL: 'http://127.0.0.1:4620/gateway',
      ABDM_ABHA_URL: 'http://127.0.0.1:4620/abha',
      ABDM_FACILITY_URL: 'http://127.0.0.1:4620/hfr',
      ABDM_CLIENT_ID: 'test-client',
      ABDM_CLIENT_SECRET: 'test-secret-do-not-use',
      ABDM_HIP_ID: 'UPUMS-TEST-HIP',
      ABDM_HIP_NAME: 'UPUMS Test HIP',
      PACS_MODE: 'dicomweb',
      PACS_DICOMWEB_URL: 'http://127.0.0.1:4621/dicom-web',
      PACS_VIEWER_URL: 'http://viewer.test/ohif/viewer?StudyInstanceUIDs={studyUid}',
      TEST_DATABASE_URL,
    },
  },
});
