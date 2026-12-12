import { createApp } from './app.js';
import { env } from '@chikitsaalye/config';
import { prisma } from '@chikitsaalye/database';
import { ensureCoreReferenceData } from './bootstrap/reference-data.js';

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

  async function shutdown(signal: string) {
    console.log(`[Chikitsaalye API] Received ${signal}. Shutting down gracefully...`);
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
