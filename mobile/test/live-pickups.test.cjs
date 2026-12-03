const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const loadRealtime = (features, options = {}) => {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/realtime.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  const mocks = {
    react: {}, 'react-native': { AppState: {} }, 'socket.io-client': { io: () => null }, './state': {},
    './api': { hasServerFeature: (name) => features.has(name), isLinked: () => true, rateLimitWait: () => 0, REALTIME_URL: 'x' },
    ...options,
  };
  vm.runInNewContext(code, { exports, require: (name) => { assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; } });
  return exports;
};

test('pickup steps count as live only when the server says so or one actually arrives; until then the timer stays', () => {
  // Staff backend ef75d45 (deployed): realtime, but no cash authorization or handover updates.
  const deployed = loadRealtime(new Set(['notifications', 'push_device', 'realtime']));
  assert.equal(deployed.livePickupUpdates(), false);
  deployed.notePickupUpdate('CLAIM_VERIFIED');
  assert.equal(deployed.livePickupUpdates(), false, 'a QR check is live on every server; it proves nothing about cash steps');
  deployed.notePickupUpdate('CASH_PICKUP_CREDITED');
  assert.equal(deployed.livePickupUpdates(), true, 'the first cash update proves the server sends them');

  // With the pickup update patch the profile says so from the start.
  assert.equal(loadRealtime(new Set(['realtime', 'pickup_updates'])).livePickupUpdates(), true);
  assert.equal(loadRealtime(new Set(['pickup_updates'])).livePickupUpdates(), false, 'no live connection, no live pickups');
});

test('foreground and the shared socket decision both refresh the open account', () => {
  const handlers = {};
  const appStateListeners = [];
  const calls = [];
  const socket = { on: (event, callback) => { handlers[event] = callback; } };
  const source = loadRealtime(new Set(['realtime', 'account_updates']), {
    react: { useRef: (current) => ({ current }), useEffect: (effect) => effect() },
    'react-native': { AppState: { currentState: 'active', addEventListener: (_event, callback) => appStateListeners.push(callback) } },
    'socket.io-client': { io: () => socket },
    './state': { useDemo: () => ({ accessToken: 'token', beneficiary: { identityStatus: 'APPROVED' }, liveUpdates: true,
      setLiveUpdates: () => {}, refreshAll: (afterDecision) => { calls.push(afterDecision ? 'decision' : 'refresh'); },
      refreshAccountStatus: () => calls.push('check session'),
    }) },
  });
  source.RealtimeBridge();
  for (const listener of appStateListeners) listener('active');
  handlers['beneficiary.updated']({ data: { type: 'MOBILE_ACCOUNT_UPDATED' } });
  handlers.disconnect('io server disconnect');
  assert.deepEqual(calls, ['refresh', 'decision', 'check session']);
});

test('each pickup update reads the records it changes: assistance, schedule and notices', () => {
  const realtime = loadRealtime(new Set(['realtime']));
  for (const type of ['CASH_PICKUP_CREDITED', 'CASH_PICKUP_COMPLETED', 'PICKUP_RESCHEDULED', 'PICKUP_CANCELLED', 'SCHEDULE_CHANGED', 'SCHEDULE_CANCELLED']) {
    assert.deepEqual({ ...realtime.recordsForUpdate(type) }, { account: false, wallet: true, overview: true, notifications: true }, type);
  }
  // An enrollment decision or a program change moves the Program and Distribution Location on My Assistance:
  // pickups are listed only for approved enrollments in active programs.
  for (const type of ['ENROLLMENT_APPROVED', 'ENROLLMENT_SUSPENDED', 'PROGRAM_UPDATED'])
    assert.deepEqual({ ...realtime.recordsForUpdate(type) }, { account: false, wallet: true, overview: true, notifications: true }, type);
  // Decisions on the account itself read the profile again.
  assert.equal(realtime.recordsForUpdate('IDENTITY_APPROVED').account, true);
  assert.equal(realtime.recordsForUpdate('ACCOUNT_LINKED').account, true);
  assert.equal(realtime.recordsForUpdate('MOBILE_ACCOUNT_UPDATED').account, true);
});
