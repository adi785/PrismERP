/**
 * Decide whether browser-local demo mode is allowed in this build.
 * @param {{ DEV?: boolean; VITE_ENABLE_LOCAL_DEMO?: string } | undefined} environment
 * @returns {boolean}
 */
export function isLocalDemoAllowed(environment) {
  return environment?.DEV === true || environment?.VITE_ENABLE_LOCAL_DEMO === 'true';
}
