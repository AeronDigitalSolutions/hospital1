import { createApp } from './app.js';
import { env } from '@chikitsaalye/config';
import { prisma } from '@chikitsaalye/database';
import { ensureCoreReferenceData } from './bootstrap/reference-data.js';
import { startWorker, stopWorker } from './modules/integrations/index.js';

async function start() {
  // Fail fast if the database is unreachable or migrations have not been applied.
  try {
    await prisma.$queryRaw`SELECT 1`;
    await ensureCoreReferenceData();
  } catch (err) {
    console.error(
      '[Chikitsaalye API] Cannot start: database unavailable or not migrated. Run `pnpm db:deploy` first.',
      err instanceof Error ? err.message : err
    );
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(env.PORT, env.HOST, () => {
    console.log(`[Chikitsaalye API] ${env.HOSPITAL_NAME} (${env.HOSPITAL_CODE}) listening on ${env.HOST}:${env.PORT} [${env.NODE_ENV}]`);
  });
  // Sends queued ABDM / PACS work. Safe to run on several instances (rows are claimed with row locks).
  if (env.INTEGRATION_WORKER) {
    startWorker();
    console.log(`[Chikitsaalye API] Integration worker on (ABDM: ${env.ABDM_MODE}, PACS: ${env.PACS_MODE})`);
  }

  async function shutdown(signal: string) {
    console.log(`[Chikitsaalye API] Received ${signal}. Shutting down gracefully...`);
    stopWorker();
    const force = setTimeout(() => process.exit(1), 15000);
    force.unref();
    server.close(async () => {
      try {
        await prisma.$disconnect();
        process.exit(0);
      } catch (err) {
        console.error('[Chikitsaalye API] Error during teardown:', err);
        process.exit(1);
      }
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('[Chikitsaalye API] Unhandled promise rejection:', reason instanceof Error ? reason.message : reason);
});

start();
