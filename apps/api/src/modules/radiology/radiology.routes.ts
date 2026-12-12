import { notImplementedModuleRouter } from '../not-implemented.js';

// Business logic for this module is not built yet (see docs/roadmap). Routes are
// authenticated and permission-checked, and respond 501 Not Implemented.
export const radiologyRouter = notImplementedModuleRouter({
  module: 'radiology',
  displayName: 'Radiology',
  readPermission: 'RADIOLOGY.READ',
  writePermission: 'RADIOLOGY.WRITE',
});
