import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalDemoAllowed } from './localDemoAccess.js';

test('allows local demo mode during Vite development', () => {
  assert.equal(isLocalDemoAllowed({ DEV: true }), true);
});

test('allows production demo mode only with an explicit build flag', () => {
  assert.equal(isLocalDemoAllowed({ DEV: false, VITE_ENABLE_LOCAL_DEMO: 'true' }), true);
});

test('disables local demo mode in production by default', () => {
  assert.equal(isLocalDemoAllowed({ DEV: false }), false);
});

test('does not accept truthy strings or booleans as the production opt-in', () => {
  assert.equal(isLocalDemoAllowed({ DEV: false, VITE_ENABLE_LOCAL_DEMO: '1' }), false);
  assert.equal(isLocalDemoAllowed({ DEV: false, VITE_ENABLE_LOCAL_DEMO: 'false' }), false);
  assert.equal(isLocalDemoAllowed({ DEV: false, VITE_ENABLE_LOCAL_DEMO: true }), false);
});
