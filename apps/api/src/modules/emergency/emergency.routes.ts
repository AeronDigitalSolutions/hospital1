import { notImplementedModuleRouter } from '../not-implemented.js';

// Business logic for this module is not built yet (see docs/roadmap). Routes are
// authenticated and permission-checked, and respond 501 Not Implemented.
export const emergencyRouter = notImplementedModuleRouter({
  module: 'emergency',
  displayName: 'Emergency & Triage',
  readPermission: 'EMERGENCY.ACCESS',
  writePermission: 'EMERGENCY.ACCESS',
});
