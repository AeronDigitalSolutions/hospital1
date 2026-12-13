import { createApp } from './app.js';
import { env } from '@chikitsaalye/config';
import { prisma } from '@chikitsaalye/database';
import { ensureCoreReferenceData } from './bootstrap/reference-data.js';
import { startWorker, stopWorker } from './modules/integrations/index.js';
import { importEnvSettings, refreshAbdmDirectory } from './services/hospital-settings.js';

async function start() {
  // Fail fast if the database is unreachable or migrations have not been applied.
  try {
    await prisma.$queryRaw`SELECT 1`;
    await ensureCoreReferenceData();
    // Per-hospital settings: copy env values into the home hospital's empty fields, then load ABDM ids.
    await importEnvSettings();
    await refreshAbdmDirectory();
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
  // Hospitals added or edited on another instance are picked up within a minute.
  const directoryTimer = setInterval(() => refreshAbdmDirectory().catch((e) => console.warn('[settings] refresh failed:', e?.message ?? e)), 60_000);
  directoryTimer.unref();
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
