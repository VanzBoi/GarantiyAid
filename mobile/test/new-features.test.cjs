const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Loads a screen module with every import replaced by inert stand-ins, to test its pure helpers.
function loadPure(file, overrides = {}) {
  const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const inert = new Proxy({}, { get: (_, key) => (key === '__esModule' ? false : key === 'StyleSheet' ? { create: (value) => value, absoluteFill: {} } : String(key)) });
  const exports = {};
  vm.runInNewContext(output, { exports, require: (name) => overrides[name] ?? inert });
  return exports;
}

test('scanner accepts GarantiyAid wallet codes, flags claim passes, and rejects other codes', () => {
  const { classifyScan } = loadPure('screens/scanner.tsx', { './wallet-actions': { WALLET_QR_PREFIX: 'GARANTIYAID-WALLET:' } });
  assert.deepEqual({ ...classifyScan('GARANTIYAID-WALLET:GA-1a2b3c4d') }, { kind: 'wallet', walletNumber: 'GA-1A2B3C4D' });
  assert.equal(classifyScan('GARANTIYAID-WALLET:GA-XYZ').kind, 'unknown');
  assert.equal(classifyScan(`GAI1.${'a'.repeat(43)}`).kind, 'claim-pass');
  assert.equal(classifyScan(`gya1_${'a'.repeat(43)}`).kind, 'claim-pass');
  assert.equal(classifyScan('gya1_short').kind, 'unknown');
  for (const value of ['https://example.com', '', 'GA-1A2B3C4D']) assert.equal(classifyScan(value).kind, 'unknown');
});

test('wallet amounts accept peso formatting with at most two decimals', () => {
  const { parseAmountInput } = loadPure('screens/wallet-actions.tsx');
  assert.equal(parseAmountInput('₱1,250.50'), 1250.5);
  assert.equal(parseAmountInput(' 500 '), 500);
  for (const value of ['', 'abc', '1.234', '-5', '1e3']) assert.equal(parseAmountInput(value), null);
});

test('password rules match the server and strength rises with length and variety', () => {
  const { meetsPasswordRules, passwordStrength } = loadPure('password.tsx');
  assert.equal(meetsPasswordRules('Garantiy2026'), true);
  for (const value of ['short1', 'onlyletters', '1234567890', 'x'.repeat(127) + '1a']) assert.equal(meetsPasswordRules(value), false);
  assert.ok(passwordStrength('Garantiy2026!') > passwordStrength('abc12345'));
  assert.equal(passwordStrength(''), 0);
});

test('chat history groups messages into conversations, newest first', () => {
  const { groupConversations } = loadPure('screens/chat-history.tsx');
  const at = (minutes) => new Date(Date.UTC(2026, 10, 17, 0, minutes)).toISOString();
  const messages = [
    { id: '1', role: 'user', text: 'a', createdAt: at(0) },
    { id: '2', role: 'assistant', text: 'b', createdAt: at(1) },
    { id: '3', role: 'user', text: 'c', createdAt: at(90) },
    { id: '4', role: 'assistant', text: 'd', createdAt: at(91) },
  ];
  const groups = groupConversations(messages);
  assert.equal(JSON.stringify(groups.map((group) => group.map((item) => item.id))), JSON.stringify([['3', '4'], ['1', '2']]));
});

test('pull to refresh reloads the account and the focused screen only, and only when signed in', async () => {
  const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', 'src', 'components.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const slots = [];
  let cursor = 0;
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = value; }];
  };
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState, useRef: (initial) => useState({ current: initial })[0], useEffect: () => {}, useCallback: (fn) => fn,
  };
  const focusEffects = [];
  let accountReloads = 0;
  const state = { accessToken: '', t: (en) => en, refreshAll: async () => { accountReloads++; } };
  const inert = new Proxy({}, { get: (_, key) => (key === '__esModule' ? false : key === 'StyleSheet' ? { create: (value) => value, absoluteFill: {} } : String(key)) });
  const exports = {};
  vm.runInNewContext(output, { exports, setTimeout, Promise, require: (name) => ({
    react, './state': { useDemo: () => state },
    'expo-router': { router: {}, useFocusEffect: (effect) => focusEffects.push(effect) },
  })[name] ?? inert });
  const { Page, usePullRefresh } = exports;
  const find = (node, type) => !node || typeof node !== 'object' ? null
    : node.type === type ? node : [...Object.values(node.props ?? {}), ...(node.children ?? [])].map((child) => find(child, type)).find(Boolean) ?? null;
  const render = () => { cursor = 0; return Page({ children: 'content' }); };

  assert.equal(find(render(), 'RefreshControl'), null);

  let focused = 0, behind = 0;
  usePullRefresh(() => { focused++; });
  usePullRefresh(() => { behind++; });
  focusEffects[0]();
  const leave = focusEffects[1]();
  leave(); // The screen behind lost focus, so its handler is removed.

  state.accessToken = 'owner';
  const control = find(render(), 'RefreshControl');
  assert.ok(control);
  assert.equal(control.props.refreshing, false);
  const started = Date.now();
  const pending = control.props.onRefresh();
  assert.equal(find(render(), 'RefreshControl').props.refreshing, true);
  await new Promise((resolve) => setTimeout(resolve, 700));
  await pending;
  assert.ok(Date.now() - started >= 600, 'the spinner stays long enough to be seen');
  assert.deepEqual([accountReloads, focused, behind], [1, 1, 0]);
  assert.equal(find(render(), 'RefreshControl').props.refreshing, false);
});

test('My Assistance totals cash pickups and lists goods separately; the total drops only after a cash handover', () => {
  const aid = loadPure('assistance.ts');
  const program = (name) => ({ id: name, code: name, name });
  const slot = { slotStart: '2026-12-03T09:00:00+08:00', slotEnd: '2026-12-03T10:00:00+08:00', location: 'Barangay Hall' };
  const pickup = (id, mode, status, extra = {}) => ({ scheduleId: `s-${id}`, distributionId: `d-${id}`, title: `Event ${id}`, program: program(`P${id}`),
    status, mode, amount: mode === 'cash' ? 1000 : null, package: mode === 'cash' ? null : { name: 'Food pack', unit: 'pack', quantity: 1 },
    ...slot, queueNumber: 3, canShowQr: status === 'scheduled', ...extra });
  const records = (pickups, claims = [], transactions = []) => ({ wallet: null, currentClaim: null, claims, transactions, pickups,
    cashRemaining: pickups.reduce((sum, item) => sum + (item.amount ?? 0), 0) });

  // Two cash pickups (one scheduled, one verified and authorized) and two goods pickups on one account.
  const a = pickup('a', 'cash', 'scheduled'), b = pickup('b', 'cash', 'ready_for_handover', { amount: 1500 });
  const g1 = pickup('g1', 'goods', 'scheduled'), g2 = pickup('g2', 'goods', 'scheduled', { package: { name: 'Hygiene kit', unit: 'kit', quantity: 2 } });
  let summary = aid.assistanceSummary(records([a, b, g1, g2]));
  assert.equal(summary.supported, true);
  assert.equal(summary.cashRemaining, 2500);
  assert.equal(summary.scheduledCash, 1000);
  assert.equal(summary.readyCash, 1500);
  assert.deepEqual(summary.cash.map((item) => item.scheduleId), ['s-a', 's-b']);
  assert.deepEqual(summary.goods.map((item) => item.scheduleId), ['s-g1', 's-g2']);
  assert.equal(aid.pickupWhat(g1, (en) => en), '1 food pack');
  assert.equal(aid.pickupWhat(g2, (en) => en), '2 hygiene kits');
  assert.equal(aid.formatPackage({ name: 'Rice', unit: 'sack', quantity: 3 }), '3 sacks rice');
  assert.equal(aid.formatPackage({ name: 'Rice', unit: 'kg', quantity: 5 }), '5 kg rice');
  assert.equal(aid.formatPackage({ name: 'Rice', unit: 'kg', quantity: 5 }), '5 kg rice');
  assert.equal(aid.formatPackage({ name: 'NFA rice', unit: 'sack', quantity: 1 }), '1 sack NFA rice');
  assert.equal(aid.pickupWhat(a, (en) => en), '₱1,000 cash');
  assert.equal(aid.pesoShort(1250.5), '₱1,250.50');
  assert.equal(aid.pickupDate('2026-12-02T23:30:00Z'), '2026-12-03', 'dates are read in Philippine time');
  assert.equal(aid.pickupStateLabel(a, (en) => en), 'Scheduled for pickup');
  assert.equal(aid.pickupStateLabel(b, (en) => en), 'Ready for cash pickup');

  // Staff verify pickup A and DSWD authorizes it: it moves to ready, and the total stays the same.
  summary = aid.assistanceSummary(records([{ ...a, status: 'ready_for_handover', canShowQr: false }, b, g1, g2]));
  assert.equal(summary.cashRemaining, 2500);
  assert.equal(summary.readyCash, 2500);

  // Staff confirm the handover of B: only B leaves the list, gets its receipt, and the total drops by its amount.
  const received = { id: 'claim-b', distributionId: 'd-b', scheduleId: 's-b', status: 'claimed', deliveryMode: 'physical_cash', amount: 1500,
    program: program('Pb'), date: '2026-12-03', releasedAt: '2026-12-03T01:30:00Z', receipt: { number: 'RCPT-1', issuedAt: '2026-12-03T01:30:00Z' } };
  const handover = { id: 'tx', claimId: 'claim-b', type: 'cash_handover', reference: 'GYA-CASH-1', amount: -1500 };
  const after = records([a, g1, g2], [received], [handover]);
  summary = aid.assistanceSummary(after);
  assert.equal(summary.cashRemaining, 1000);
  assert.deepEqual(summary.cash.map((item) => item.scheduleId), ['s-a']);
  assert.equal(summary.goods.length, 2);
  assert.deepEqual(summary.received.map((claim) => claim.id), ['claim-b']);
  assert.equal(aid.handoverEntry(after, 'claim-b').reference, 'GYA-CASH-1');

  // A staff backend without pickups keeps the older layout.
  assert.equal(aid.assistanceSummary({ wallet: null, currentClaim: null, claims: [], transactions: [] }).supported, false);
});

test('Pickup notices name the aid and open the matching pickup, or the receipt once it is handed over', () => {
  const aid = loadPure('assistance.ts');
  const t = (en) => en;
  const base = { slotStart: '2026-12-03T09:00:00+08:00', slotEnd: '2026-12-03T10:00:00+08:00', location: 'Hall', queueNumber: 1, title: 'Event' };
  const cash = { ...base, scheduleId: 's-cash', distributionId: 'd-cash', program: { name: 'AICS' }, status: 'scheduled', mode: 'cash', amount: 1000, package: null, canShowQr: true };
  const food = { ...base, scheduleId: 's-food', distributionId: 'd-food', program: { name: 'Food aid' }, status: 'scheduled', mode: 'goods', amount: null,
    package: { name: 'Food pack', unit: 'pack', quantity: 1 }, canShowQr: true };
  const records = { wallet: null, currentClaim: null, transactions: [], pickups: [cash, food], cashRemaining: 1000, claims: [] };

  let notice = aid.pickupNotice({ title: 'Claiming schedule available', scheduleId: 's-cash', distributionId: 'd-cash' }, records, t);
  assert.equal(notice.title, '₱1,000 cash pickup scheduled');
  // The text is written from the pickup, in Philippine time, never the server's raw timestamps.
  assert.equal(notice.message, 'AICS · Event. Hall · Thu, Dec 3 · 9:00 AM–10:00 AM · Queue #001.');
  assert.deepEqual({ ...notice.target }, { kind: 'pickup', scheduleId: 's-cash' });
  notice = aid.pickupNotice({ title: 'Claiming schedule available', scheduleId: 's-food', distributionId: 'd-food' }, records, t);
  assert.equal(notice.title, '1 food pack ready for pickup');
  assert.deepEqual({ ...notice.target }, { kind: 'pickup', scheduleId: 's-food' });
  // The credit notice carries only the event; it still finds the pickup.
  notice = aid.pickupNotice({ title: 'Cash pickup ready', scheduleId: null, distributionId: 'd-cash' }, records, t);
  assert.equal(notice.title, '₱1,000 cash ready for handover');
  assert.deepEqual({ ...notice.target }, { kind: 'pickup', scheduleId: 's-cash' });

  // After the handovers: the received notices open the receipts, and the old scheduled notice opens the receipt too.
  const claimed = (id, scheduleId, distributionId, deliveryMode, extra) => ({ id, scheduleId, distributionId, status: 'claimed', deliveryMode,
    program: { name: id }, date: '2026-12-03', amount: 1000, ...extra });
  const done = { ...records, pickups: [], cashRemaining: 0, claims: [
    claimed('claim-cash', 's-cash', 'd-cash', 'physical_cash', { package: null }),
    claimed('claim-food', 's-food', 'd-food', 'physical_goods', { package: { name: 'Food pack', unit: 'pack', quantity: 1 } }),
  ] };
  notice = aid.pickupNotice({ title: 'Cash handover recorded', scheduleId: 's-cash', distributionId: 'd-cash' }, done, t);
  assert.equal(notice.title, 'Cash received');
  assert.equal(notice.message, '₱1,000 cash handed over for claim-cash.');
  assert.deepEqual({ ...notice.target }, { kind: 'receipt', claimId: 'claim-cash' });
  notice = aid.pickupNotice({ title: 'Assistance release recorded', scheduleId: 's-food', distributionId: 'd-food' }, done, t);
  assert.equal(notice.title, 'Goods received');
  assert.deepEqual({ ...notice.target }, { kind: 'receipt', claimId: 'claim-food' });
  notice = aid.pickupNotice({ title: 'Claiming schedule available', scheduleId: 's-food', distributionId: 'd-food' }, done, t);
  assert.equal(notice.title, '1 food pack ready for pickup');
  assert.deepEqual({ ...notice.target }, { kind: 'receipt', claimId: 'claim-food' });

  assert.equal(aid.pickupNotice({ title: 'Claim identity verified', scheduleId: 's-food', distributionId: 'd-food' }, done, t).title, 'Claim verified · 1 food pack');
  // A cancelled pickup has nothing to open; other notices and older servers keep their own text.
  assert.equal(aid.pickupNotice({ title: 'Pickup cancelled', scheduleId: 's-cash', distributionId: 'd-cash' }, records, t).target, null);
  assert.equal(aid.pickupNotice({ title: 'Enrollment approved', scheduleId: null, distributionId: null }, records, t), null);
  assert.equal(aid.pickupNotice({ title: 'Claiming schedule available', scheduleId: 's-other', distributionId: 'd-other' }, records, t), null);
  assert.equal(aid.pickupNotice({ title: 'Claiming schedule available', scheduleId: 's-cash' }, { ...records, pickups: undefined }, t), null);
});

test('account status keeps registration, link, identity and errors apart, and never guesses when it cannot read', () => {
  const s = loadPure('account-state.ts');
  const state = (beneficiary, linkRequest, statusError = false) => s.accountStatus({ shared: true, beneficiary, linkRequest, statusError }).kind;
  const person = (extra) => ({ isVerified: false, status: 'active', ...extra });
  assert.equal(state(null, undefined), 'loading');
  assert.equal(state(null, undefined, true), 'unavailable');
  // Not linked: the registration request tells "not sent", "under review", "returned" and "recovery" apart.
  assert.equal(state(person({ linkStatus: 'PENDING' }), null), 'not_linked');
  assert.equal(state(person({ linkStatus: 'PENDING' }), { kind: 'REGISTRATION', status: 'SUBMITTED' }), 'pending');
  assert.equal(state(person({ linkStatus: 'PENDING' }), undefined), 'loading');
  const returned = { kind: 'REGISTRATION', status: 'CORRECTION', correction: { note: 'Upload a clearer ID.', targets: ['VALID_ID'] } };
  const corrected = s.accountStatus({ shared: true, beneficiary: person({ linkStatus: 'REJECTED', linkNote: 'Upload a clearer ID.' }), linkRequest: returned, statusError: false });
  assert.equal(corrected.kind, 'correction');
  assert.equal(corrected.note, 'Upload a clearer ID.');
  const referral = { kind: 'REGISTRATION', status: 'CORRECTION', correction: { note: 'Contact the barangay office for account recovery.', targets: [] } };
  assert.equal(state(person({ linkStatus: 'REJECTED', linkNote: 'Contact the barangay office for assisted account recovery using your existing record.' }), referral), 'recovery');
  // A failed read is "unavailable", never "not linked".
  assert.equal(state(person({ linkStatus: 'PENDING' }), undefined, true), 'unavailable');
  // Linked: the identity check is a separate state.
  const linked = (identityStatus) => s.accountStatus({ shared: true, beneficiary: person({ linkStatus: 'LINKED', identityStatus }), linkRequest: null, statusError: false });
  assert.equal(linked('APPROVED').identity, 'approved');
  assert.equal(linked('MATCHED').identity, 'review');
  assert.equal(linked('REQUIRED').identity, 'required');
  assert.equal(s.canUseRecord(linked('REQUIRED')), true);
  assert.equal(s.canUseQrPass(linked('REQUIRED')), false);
  assert.equal(s.canUseQrPass(linked('APPROVED')), true);
  assert.equal(s.canUseRecord(s.accountStatus({ shared: true, beneficiary: person({ linkStatus: 'PENDING' }), linkRequest: null, statusError: false })), false);
  assert.equal(s.accountStatusText(linked('APPROVED'), (en) => en).title, 'Account linked');
  assert.equal(state(person({ linkStatus: 'REJECTED' }), returned, true), 'correction', 'A refresh failure preserves a confirmed correction');
  assert.equal(s.accountStatusText({ kind: 'pending' }, (en) => en).title, 'Waiting for barangay review');
  assert.equal(s.accountStatusText({ kind: 'not_linked' }, (en) => en).title, 'Link your beneficiary account');
});

test('program applications map the saved enrollment status to one action, with no invented states', () => {
  const s = loadPure('account-state.ts');
  const action = (status, open = true, submitting = false) => s.applicationAction(status ? { status } : null, { open, submitting }).kind;
  assert.equal(action(null), 'apply');
  assert.equal(action(null, false), 'closed');
  assert.equal(action(null, true, true), 'submitting');
  assert.equal(action('pending'), 'pending');
  assert.equal(action('for_validation'), 'review');
  assert.equal(action('needs_correction'), 'resubmit');
  assert.equal(action('needs_correction', false), 'resubmit', 'a returned application stays visible while its program is paused');
  assert.equal(action('approved', false), 'approved');
  assert.equal(action('rejected'), 'rejected');
  assert.equal(action('suspended'), 'inactive');
  assert.equal(s.applicationActionLabel({ kind: 'review' }, (en) => en).label, 'Program review in progress');
  assert.equal(s.enrollmentSummary({ enrollments: [] }).kind, 'none');
  const some = s.enrollmentSummary({ enrollments: [{ status: 'approved' }, { status: 'for_validation' }, { status: 'needs_correction' }] });
  assert.deepEqual([some.approved.length, some.reviewing.length, some.returned.length], [1, 1, 1]);
});
