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

test('My Assistance shows the aid and its next step from QR verification through a completed simulated payout', () => {
  const aid = loadPure('assistance.ts');
  const t = (en) => en;
  const program = { id: 'p', code: 'AICS', name: 'AICS cash aid' };
  const claim = { id: 'c1', distributionId: 'd1', scheduleId: 's1', date: '2026-12-02', amount: 1000, program, deliveryMode: 'simulated_wallet', needsReview: false };
  const credit = { id: 't1', claimId: 'c1', type: 'benefit_credit', status: 'completed', amount: 1000 };
  const overview = (state) => ({ capabilities: undefined, ...state });

  // Before verification: the QR claim pass is the next step.
  let summary = aid.assistanceSummary(overview({ wallet: null, currentClaim: { ...claim, id: null, status: 'not_claimed', queueNumber: 1, location: 'Hall' }, claims: [], transactions: [] }));
  assert.equal(summary.next.kind, 'qr-pass');
  assert.equal(summary.approvedAmount, 1000);
  assert.equal(summary.available, null);

  // Credit posted: ₱1,000 available and a payout can be requested.
  summary = aid.assistanceSummary(overview({ wallet: { balance: 1000, availableBalance: 1000, reservedPayoutAmount: 0 }, currentClaim: null,
    claims: [{ ...claim, status: 'claimed', payout: null }], transactions: [credit] }));
  assert.deepEqual({ ...summary.next }, { kind: 'request-payout', claimId: 'c1' });
  assert.equal(summary.available, 1000);
  assert.equal(summary.program, 'AICS cash aid');

  // Requested: the same request is followed, and nothing is left available.
  const payout = { claimId: 'c1', referenceNo: 'GYA-SIM-PAYOUT-1', status: 'PENDING', amount: '1000.00', maskedDestination: '09•• ••• 4321', requestedAt: '2026-12-02T01:00:00Z', completedAt: null };
  summary = aid.assistanceSummary(overview({ wallet: { balance: 1000, availableBalance: 0, reservedPayoutAmount: 1000 }, currentClaim: null,
    claims: [{ ...claim, status: 'claimed', payout }], transactions: [credit] }));
  assert.deepEqual({ ...summary.next }, { kind: 'payout-status', claimId: 'c1' });
  assert.equal(summary.available, 0);
  assert.equal(aid.payoutStateLabel(aid.payoutState(payout), t), 'Awaiting DSWD approval');

  // Completed: ₱0 available and the receipt is the next thing to see; the notice reference finds it.
  const done = { ...payout, status: 'COMPLETED', completedAt: '2026-12-02T02:00:00Z' };
  const completed = overview({ wallet: { balance: 0, availableBalance: 0, reservedPayoutAmount: 0 }, currentClaim: null,
    claims: [{ ...claim, status: 'claimed', payout: done }], transactions: [credit, { id: 't2', claimId: 'c1', type: 'simulated_gcash_payout', status: 'completed', amount: -1000 }] });
  summary = aid.assistanceSummary(completed);
  assert.deepEqual({ ...summary.next }, { kind: 'payout-receipt', claimId: 'c1' });
  assert.equal(summary.available, 0);
  assert.equal(aid.findPayoutClaim(completed, { reference: 'GYA-SIM-PAYOUT-1' }).id, 'c1');
  assert.equal(aid.findPayoutClaim(completed, { reference: 'other' }), null);
  assert.equal(aid.payoutStateLabel(aid.payoutState(done), t), 'Completed (simulated)');
  assert.equal(aid.payoutStateLabel(aid.payoutState({ status: 'FAILED' }), t), 'Failed');
  assert.equal(aid.payoutStateLabel(aid.payoutState({ status: 'PROCESSING' }), t), 'Processing');

  // A server without payouts (no availableBalance) never offers one; physical goods never become payouts.
  summary = aid.assistanceSummary(overview({ wallet: { balance: 1000 }, currentClaim: null, claims: [{ ...claim, status: 'claimed' }], transactions: [credit] }));
  assert.equal(summary.payoutsSupported, false);
  assert.notEqual(summary.next.kind, 'request-payout');
  summary = aid.assistanceSummary(overview({ wallet: { balance: 1000, availableBalance: 1000 }, currentClaim: null,
    claims: [{ ...claim, status: 'claimed', deliveryMode: 'physical_goods' }], transactions: [credit] }));
  assert.notEqual(summary.next.kind, 'request-payout');
});

test('GCash numbers are typed in any common form, checked, and shown masked', () => {
  const aid = loadPure('assistance.ts');
  assert.equal(aid.normalizeGcashInput('+63 917 123 4321'), '09171234321');
  assert.equal(aid.normalizeGcashInput('9171234321'), '09171234321');
  assert.equal(aid.normalizeGcashInput('0917-123-4321'), '09171234321');
  assert.equal(aid.isGcashNumber('09171234321'), true);
  for (const value of ['0917123432', '08171234321', '091712343210', '']) assert.equal(aid.isGcashNumber(value), false);
  assert.equal(aid.maskGcashNumber('09171234321'), '09•• ••• 4321');
});
