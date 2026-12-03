const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const format = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/format.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: format, Intl });

const claim = (distributionId, status) => ({ distributionId, status });
const accountState = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/account-state.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: accountState, require: () => ({}) });
const statusGuide = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/status-guide.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: statusGuide, require: () => ({}) });

test('an open QR pass learns it was scanned only from its own distribution claim record', () => {
  assert.equal(format.scannedClaim(null, 'd1'), undefined);
  assert.equal(format.scannedClaim({ currentClaim: claim('d1', 'not_claimed'), claims: [] }, 'd1'), undefined, 'scheduled is not scanned');
  assert.equal(format.scannedClaim({ currentClaim: claim('d1', 'pending'), claims: [] }, 'd1'), undefined, 'pending is not scanned');
  assert.equal(format.scannedClaim({ currentClaim: null, claims: [claim('d2', 'claimed')] }, 'd1'), undefined, 'another event does not count');
  assert.equal(format.scannedClaim({ currentClaim: claim('d1', 'verified'), claims: [] }, 'd1').status, 'verified');
  assert.equal(format.scannedClaim({ currentClaim: null, claims: [claim('d1', 'claimed')] }, 'd1').status, 'claimed');
  assert.equal(format.scannedClaim({ currentClaim: null, claims: [claim('d1', 'completed')] }, 'd1').status, 'completed');
  assert.equal(format.scannedClaim({ currentClaim: null, claims: [claim('d1', 'rejected')] }, 'd1'), undefined, 'a rejected claim keeps the pass');
});

test('the QR pass screen checks for the scan on a timer only while focused and in front, and links to claim status', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/screens/details.tsx'), 'utf8');
  const pass = source.slice(source.indexOf('function ClaimPass()'), source.indexOf('function Transactions()'));
  assert.match(pass, /useFocusEffect\(useCallback\(/);
  assert.match(pass, /AppState\.addEventListener\('change'/);
  assert.match(pass, /clearInterval\(timer\)/);
  assert.match(pass, /scannedClaim\(wallet, pass\.schedule\.distributionId\)/);
  assert.ok(pass.includes("(error.code === 'CLAIM_PASS_PROCESSED' || lastClaim) && <Button"));
  // The QR holds exactly the server-issued credential, which the web scanner trims and sends as `token`.
  assert.match(pass, /<QRCode value=\{pass\.claimCode\.trim\(\)\}[^>]*color="#000000" backgroundColor="#FFFFFF"/);
});

test('Home and the Wallet tab read claim records again when opened', () => {
  const main = fs.readFileSync(path.join(__dirname, '../src/screens/main.tsx'), 'utf8');
  const homeSource = fs.readFileSync(path.join(__dirname, '../src/screens/home.tsx'), 'utf8');
  const home = homeSource.slice(homeSource.indexOf('read.current = () =>'), homeSource.indexOf('useFocusEffect(useCallback(() => { read.current(); }'));
  assert.match(home, /refreshAll\(\)/);
  const wallet = main.slice(main.indexOf('export function WalletScreen'));
  assert.match(wallet.slice(0, 1600), /useFocusEffect\(useCallback\(/);
});

test('Home progress counts a released claim for the scheduled event even before the schedule is read again', () => {
  const stub = new Proxy({}, { get: (_, key) => String(key) });
  const exports = {};
  // The claim steps live in their own module (Home and Claim status share them).
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/claim-progress.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, { exports, require: (name) => ({
    './format': format, './account-state': accountState, './status-guide': statusGuide, './api': { IS_SHARED_BACKEND: true },
  })[name] ?? stub });
  const t = (en) => en;
  const overview = { enrollments: [{ status: 'approved', program: { name: 'Relief' } }],
    nextSchedule: { distributionId: 'event', date: '2026-12-01', slotStart: '2026-12-01T03:06:00Z', slotEnd: '2026-12-01T09:16:00Z', status: 'checked_in' } };
  const done = (wallet) => exports.claimProgress(t, { id: 'me', linkStatus: 'LINKED', identityStatus: 'APPROVED' }, overview, wallet).filter((step) => step.state === 'done').length;
  // Linked with a matched selfie: the link is done, and the identity step waits for the Admin (the Claim QR needs it).
  const linkedMatched = exports.claimProgress(t, { id: 'me', linkStatus: 'LINKED', identityStatus: 'MATCHED' }, overview, null);
  assert.deepEqual([linkedMatched[0].label, linkedMatched[0].state], ['Account linked', 'done']);
  const matched = linkedMatched[1];
  assert.deepEqual([matched.label, matched.state], ['ID and selfie sent · Waiting for Admin approval', 'current']);
  assert.deepEqual([...exports.claimProgress(t, { id: 'me', linkStatus: 'LINKED', identityStatus: 'APPROVED' }, overview, null).slice(0, 2).map((step) => step.label)],
    ['Account linked', 'Identity approved']);
  assert.match(matched.caption, /Next step: Admin/);
  // Before the barangay office links the account, the first step is that link, shown as needing a correction when sent back.
  const unlinked = exports.claimProgress(t, { id: 'me', linkStatus: 'REJECTED' }, { enrollments: [], nextSchedule: null }, null);
  assert.deepEqual([unlinked[0].label, unlinked[0].state], ['Correction requested', 'blocked']);
  assert.equal(exports.claimProgress(t, { id: 'me', linkStatus: 'PENDING' }, null, null)[0].state, 'current');
  // Before the link the identity and enrollment steps are not marked done or approved.
  assert.deepEqual([unlinked[1].label, unlinked[1].state], ['Verify your identity', 'todo']);
  assert.equal(unlinked[2].label, 'Apply for a program');
  assert.notEqual(unlinked[2].state, 'done');
  // A recovery referral says so, rather than asking for a correction.
  const recovery = exports.claimProgress(t, { id: 'me', linkStatus: 'REJECTED', linkNote: 'Contact the barangay office for assisted account recovery using your existing record.' }, null, null)[0];
  assert.equal(recovery.label, 'Your record is linked to another account');
  // Linked with no enrollment: never "approved".
  const empty = exports.claimProgress(t, { id: 'me', linkStatus: 'LINKED' }, { enrollments: [], nextSchedule: null }, null)[2];
  assert.deepEqual([empty.label, empty.caption], ['Apply for a program', 'You are not currently enrolled in an assistance program.']);
  assert.equal(done({ currentClaim: null, claims: [{ distributionId: 'event', status: 'claimed', claimedAt: '2026-12-01T03:29:00Z' }] }), 5);
  assert.equal(done({ currentClaim: null, claims: [{ distributionId: 'older', status: 'claimed', claimedAt: '2026-11-01T03:29:00Z' }] }), 4,
    'An earlier event does not complete the scheduled one');
  assert.equal(done({ currentClaim: { distributionId: 'event', status: 'verified' }, claims: [] }), 4, 'Scanned but not yet released');
});

test('no pass: the reason and next step follow the account and the schedule just read', () => {
  const stub = new Proxy({}, { get: (_, key) => String(key) });
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/screens/details.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText, { exports, require: (name) => ({ react: {}, 'react-native': {}, '../format': format })[name] ?? stub });
  const guide = (code, account, overview) => exports.noPassGuide(code, account, overview, (en) => en);
  const enrollment = (status) => ({ status, program: { name: 'Relief' } });
  assert.equal(guide('LINK_REQUIRED').action, 'registration');
  assert.equal(guide('IDENTITY_APPROVAL_REQUIRED', { identityStatus: 'MATCHED' }).action, undefined, 'Waiting for the office: nothing to do');
  assert.match(guide('IDENTITY_APPROVAL_REQUIRED', { identityStatus: 'MATCHED' }).message, /still has to approve/);
  assert.match(guide('IDENTITY_APPROVAL_REQUIRED', { identityStatus: 'CORRECTION', identityNote: 'Retake in daylight' }).message, /Retake in daylight/);
  assert.equal(guide('IDENTITY_APPROVAL_REQUIRED', { identityStatus: 'REQUIRED' }).action, 'identity');
  assert.equal(guide('CLAIM_PASS_UNAVAILABLE', null, { enrollments: [] }).action, 'apply');
  assert.match(guide('CLAIM_PASS_UNAVAILABLE', null, { enrollments: [enrollment('for_validation')] }).message, /still being reviewed/);
  assert.match(guide('CLAIM_PASS_UNAVAILABLE', null, { enrollments: [enrollment('needs_correction')] }).message, /correction/);
  const approved = guide('CLAIM_PASS_UNAVAILABLE', null, { enrollments: [enrollment('approved')], nextSchedule: null });
  assert.equal(approved.action, 'schedule');
  assert.match(approved.message, /not assigned you to an open distribution/);
  assert.match(guide('QR_NOT_REQUIRED', null, { enrollments: [], nextSchedule: { date: '2026-12-02', program: { name: 'Relief' } } }).message, /without a QR pass/);
  assert.equal(guide('CLAIM_PASS_REVOKED'), null, 'Other codes keep their own message');
});

