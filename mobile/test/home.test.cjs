const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Home, rendered outside navigation with the real account rules and controlled records.
function loadSource(file, mocks) {
  const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, { exports, Intl, require: (name) => {
    if (name === '../records-notice' && !(name in mocks)) return { RecordsNotice: () => null }; if (name === '../idle-logout' && !(name in mocks)) return { useIdleHold: () => {} }; if (name === '../signed-out-notice' && !(name in mocks)) return { SignedOutNotice: () => null }; if (name === './records-cache' && !(name in mocks)) return { loadConfirmedRecords: async () => null, saveConfirmedRecords: async () => {}, clearConfirmedRecords: async () => {} }; assert.ok(name in mocks, `Unexpected import: ${name}`);
    return mocks[name];
  } });
  return exports;
}
const stub = new Proxy({}, { get: (_, key) => String(key) });
const accountRules = loadSource('account-state.ts', {});

function home(state, { shared = true } = {}) {
  const focus = [];
  const source = loadSource('screens/home.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useCallback: (fn) => fn, useEffect: () => {}, useRef: (current) => ({ current }) },
    'react-native': { StyleSheet: { create: (styles) => styles }, AppState: { addEventListener: () => ({ remove() {} }) }, Pressable: 'Pressable', View: 'View' },
    'expo-router': { router: { push: () => {}, navigate: () => {} }, useFocusEffect: (effect) => focus.push(effect) },
    'lucide-react-native': stub, '../components': new Proxy({ usePullRefresh: () => {} }, { get: (target, key) => target[key] ?? String(key) }),
    '../state': {
      useDemo: () => state,
      useAccountStatus: () => accountRules.accountStatus({ shared, beneficiary: state.beneficiary, linkRequest: state.linkRequest, statusError: state.accountStatusError }),
    },
    '../api': { IS_SHARED_BACKEND: shared, rateLimitWait: () => 0 },
    '../account-state': accountRules,
    '../assistance': loadSource('assistance.ts', {}),
    './pickup': { PickupCard: 'PickupCard' },
    '../format': loadSource('format.ts', {}),
    '../programs': loadSource('programs.ts', {}),
    '../theme': { colors: {}, fonts: {}, radius: {} },
    '../status-guide': loadSource('status-guide.ts', {}),
    '../claim-progress': loadSource('claim-progress.ts', { './api': { IS_SHARED_BACKEND: shared }, './account-state': accountRules,
      './format': loadSource('format.ts', {}), './status-guide': loadSource('status-guide.ts', {}) }),
  });
  // Inner components (the account card) are functions; render them too.
  const expand = (node) => Array.isArray(node) ? node.map(expand) : node && typeof node === 'object'
    ? typeof node.type === 'function' ? expand(node.type(node.props)) : { ...node, children: expand(node.children) } : node;
  return { text: JSON.stringify(expand(source.HomeScreen())), focus };
}

const baseState = (extra = {}) => ({
  name: 'Maria Santos', accessToken: 'session', t: (en) => en, notifications: [], wallet: null,
  overview: { enrollments: [], nextSchedule: null }, overviewLoading: false, overviewError: false,
  linkRequest: null, accountStatusError: false,
  refreshOverview: async () => {}, refreshWallet: async () => {}, refreshNotifications: async () => {},
  refreshAccountStatus: async () => {}, refreshAll: async () => {},
  ...extra,
});
const person = (extra) => ({ id: 'owner', isVerified: false, status: 'active', ...extra });

test('Home names the one account state and its single action, and hides record features before the link', () => {
  const notLinked = home(baseState({ beneficiary: person({ linkStatus: 'PENDING' }), linkRequest: null })).text;
  assert.ok(notLinked.includes('Link your beneficiary account'));
  assert.ok(notLinked.includes('Link my account'));
  assert.ok(!notLinked.includes('Next pickup') && !notLinked.includes('Claim QR') && !notLinked.includes('My assistance'));

  const pending = home(baseState({ beneficiary: person({ linkStatus: 'PENDING' }), linkRequest: { kind: 'REGISTRATION', status: 'SUBMITTED' } })).text;
  assert.ok(pending.includes('Waiting for barangay review'));
  assert.ok(!pending.includes('Link my account'), 'no second linking request while one is under review');

  const returned = { kind: 'REGISTRATION', status: 'CORRECTION', correction: { note: 'Upload a clearer ID photo.', targets: ['VALID_ID'] } };
  const correction = home(baseState({ beneficiary: person({ linkStatus: 'REJECTED', linkNote: 'Upload a clearer ID photo.' }), linkRequest: returned })).text;
  assert.ok(correction.includes('Correction requested') && correction.includes('Upload a clearer ID photo.') && correction.includes('Fix and resubmit'));

  const recovery = home(baseState({ beneficiary: person({ linkStatus: 'REJECTED', linkNote: 'Contact the barangay office for assisted account recovery using your existing record.' }) })).text;
  assert.ok(recovery.includes('Your record is linked to another account') && recovery.includes('Get account help'));

  const unavailable = home(baseState({ beneficiary: person({ linkStatus: 'PENDING' }), linkRequest: undefined, accountStatusError: true })).text;
  assert.ok(unavailable.includes('We could not check your account') && unavailable.includes('Try again'));
  assert.ok(!unavailable.includes('Link my account'), 'an unread status is never shown as "not linked"');
});

test('a linked account with no enrollment says so, and never shows an approved enrollment', () => {
  const linked = person({ linkStatus: 'LINKED', identityStatus: 'APPROVED', isVerified: true });
  const none = home(baseState({ beneficiary: linked })).text;
  assert.ok(none.includes('Account linked') && none.includes('Identity verified'), 'the hero shows the separate saved staff decisions');
  assert.ok(none.includes('You are not currently enrolled in an assistance program.') && none.includes('Browse programs'));
  assert.ok(!none.includes('Enrollment approved') && !none.includes('Application approved') && !none.includes('Link my account'));
  const unavailable = home(baseState({ beneficiary: linked, overview: null, overviewError: true })).text;
  assert.ok(unavailable.includes('Program status unavailable') && !unavailable.includes('You are not currently enrolled'));

  const enrollments = [
    { id: 'a', status: 'approved', program: { id: 'p1', code: '4PS', name: 'Pantawid Pamilyang Pilipino Program' } },
    { id: 'b', status: 'for_validation', program: { id: 'p2', code: 'TUPAD', name: 'TUPAD' } },
  ];
  const some = home(baseState({ beneficiary: linked, overview: { enrollments, nextSchedule: null } })).text;
  assert.ok(some.includes('Approved') && some.includes('Program review in progress'));
  assert.ok(!some.includes('You are not currently enrolled'));

  const verify = home(baseState({ beneficiary: person({ linkStatus: 'LINKED', identityStatus: 'REQUIRED' }) })).text;
  assert.ok(verify.includes('Verify your identity') && verify.includes('Next step: you'), 'the To do list names the identity step and who does it');
});

test('Home shows the schedule states honestly and the unread count', () => {
  const linked = person({ linkStatus: 'LINKED', identityStatus: 'APPROVED', isVerified: true });
  assert.ok(home(baseState({ beneficiary: linked, overview: null, overviewLoading: true })).text.includes('Loading your schedule'));
  const failed = home(baseState({ beneficiary: linked, overview: null, overviewError: true })).text;
  assert.ok(failed.includes('Your schedule could not be loaded.') && !failed.includes('No pickup scheduled'));
  assert.ok(home(baseState({ beneficiary: linked })).text.includes('No pickup scheduled'));
  const schedule = { id: 's', distributionId: 'd', status: 'scheduled', date: '2026-11-10', slotStart: '2026-11-09T16:15:00Z', slotEnd: '2026-11-09T16:45:00Z',
    queueNumber: 47, location: 'Assigned session venue', program: { name: 'Saved program' } };
  const scheduled = home(baseState({ beneficiary: linked, overview: { enrollments: [], nextSchedule: schedule } })).text;
  assert.ok(scheduled.includes('Assigned session venue') && scheduled.includes('#047') && scheduled.includes('Show Claim QR'));
  const unread = home(baseState({ beneficiary: linked, notifications: [{ id: 'n', title: 'T', message: 'M', notificationType: 'account', readAt: null, sentAt: '2026-12-01T00:00:00Z' }] })).text;
  assert.ok(unread.includes('Notifications, 1 unread'));
});

test('the Home hero names a program beneficiary only for an approved enrollment, and To do says who acts next', () => {
  const matched = person({ linkStatus: 'LINKED', identityStatus: 'MATCHED' });
  const enrollments = [
    { id: 'a', status: 'approved', program: { id: 'p1', code: 'TUPAD', name: 'TUPAD' } },
    { id: 'b', status: 'pending', program: { id: 'p2', code: 'SOCPEN', name: 'Social Pension' } },
  ];
  const text = home(baseState({ beneficiary: matched, overview: { enrollments, nextSchedule: null } })).text;
  assert.ok(text.includes('TUPAD beneficiary') && text.includes('Approved'));
  assert.ok(!text.includes('Social Pension beneficiary'), 'a pending application is not shown as membership');
  assert.ok(text.includes('Pending program review'));
  assert.ok(text.includes('YOUR NEXT STEP') && /\d of \d done/.test(text));
  assert.ok(text.includes('ID and selfie sent · Waiting for Admin approval') && text.includes('Next step: Admin'));
});
