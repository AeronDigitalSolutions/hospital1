/**
 * Database seed.
 *
 *   node apps/api/dist/scripts/seed.js            # organisation, roles, master catalogue, first admin
 *   node apps/api/dist/scripts/seed.js --demo     # + demo staff/patient accounts (refused in production)
 *
 * The first Super Admin is created from INITIAL_ADMIN_USERNAME / INITIAL_ADMIN_EMAIL /
 * INITIAL_ADMIN_PASSWORD when no Super Admin exists yet.
 */
import { prisma } from '@chikitsaalye/database';
import {
  ensureCoreReferenceData,
  ensureMasterCatalogue,
  ensureInitialAdmin,
  ensureDemoFixtures,
} from '../bootstrap/reference-data.js';

async function main() {
  const withDemo = process.argv.includes('--demo');

  await ensureCoreReferenceData();
  console.log('[Seed] Organisation, permissions and system roles ready.');

  await ensureMasterCatalogue();
  console.log('[Seed] Master catalogue ready.');

  const admin = await ensureInitialAdmin();
  if (admin === 'created') console.log('[Seed] Initial Super Admin created from INITIAL_ADMIN_* variables.');
  if (admin === 'exists') console.log('[Seed] A Super Admin already exists; nothing to do.');
  if (admin === 'skipped') {
    console.warn(
      '[Seed] No Super Admin exists. Set INITIAL_ADMIN_USERNAME, INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD (12+ chars) and run the seed again.'
    );
  }

  if (withDemo) {
    await ensureDemoFixtures();
    console.log('[Seed] Demo accounts ready (development only).');
  }
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error('[Seed] Failed:', err instanceof Error ? err.message : err);
    await prisma.$disconnect();
    process.exit(1);
  });
