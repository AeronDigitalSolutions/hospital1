import { execSync } from 'child_process';
import path from 'path';

/**
 * Resets the TEST database (never the dev/prod one), applies all migrations and seeds
 * reference data plus demo fixtures. Point TEST_DATABASE_URL at a throwaway database.
 */
export default async function setup() {
  const url =
    process.env.TEST_DATABASE_URL || 'postgresql://chik:chik_test_pw@localhost:5432/chik_test?schema=public';
  if (!/test/i.test(url)) {
    throw new Error(`Refusing to reset a database whose URL does not contain "test": ${url.replace(/:[^:@]*@/, ':***@')}`);
  }
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = url;
  process.env.CHIKITSAALYE_SKIP_DOTENV = 'true';

  const dbPkg = path.resolve(__dirname, '../../../packages/database');
  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', {
    cwd: dbPkg,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });

  const { ensureCoreReferenceData, ensureMasterCatalogue, ensureDemoFixtures } = await import(
    '../src/bootstrap/reference-data.js'
  );
  const { prisma } = await import('@chikitsaalye/database');
  await ensureCoreReferenceData();
  await ensureMasterCatalogue();
  await ensureDemoFixtures();
  await prisma.$disconnect();
}
