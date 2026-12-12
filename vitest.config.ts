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
      TEST_DATABASE_URL,
    },
  },
});
