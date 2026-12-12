import { notImplementedModuleRouter } from '../not-implemented.js';

// Business logic for this module is not built yet (see docs/roadmap). Routes are
// authenticated and permission-checked, and respond 501 Not Implemented.
export const integrationsRouter = notImplementedModuleRouter({
  module: 'integrations',
  displayName: 'Integrations (ABDM/FHIR/PACS)',
  readPermission: 'ADMIN.ACCESS',
  writePermission: 'ADMIN.ACCESS',
});
