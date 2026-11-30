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
  const home = main.slice(main.indexOf('const refreshDecisions'), main.indexOf('useFocusEffect(useCallback(refreshDecisions'));
  assert.match(home, /refreshWallet\(\)/);
  assert.match(home, /refreshNotifications\(\)/);
  const wallet = main.slice(main.indexOf('export function WalletScreen'));
  assert.match(wallet.slice(0, 900), /useFocusEffect\(useCallback\(/);
});

test('Home progress counts a released claim for the scheduled event even before the schedule is read again', () => {
  const stub = new Proxy({}, { get: (_, key) => String(key) });
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/screens/main.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText, { exports, require: (name) => ({
    react: {}, 'react-native': { StyleSheet: { create: (s) => s } }, '../format': format, '../theme': { colors: {}, fonts: {} },
    '../programs': { enrollmentState: () => ({}), programByCode: () => null, programShortName: () => '' },
  })[name] ?? stub });
  const t = (en) => en;
  const overview = { enrollments: [{ status: 'approved', program: { name: 'Relief' } }],
    nextSchedule: { distributionId: 'event', date: '2026-12-01', slotStart: '2026-12-01T03:06:00Z', slotEnd: '2026-12-01T09:16:00Z', status: 'checked_in' } };
  const done = (wallet) => exports.claimProgress(t, { id: 'me' }, overview, wallet).filter((step) => step.state === 'done').length;
  assert.equal(done({ currentClaim: null, claims: [{ distributionId: 'event', status: 'claimed', claimedAt: '2026-12-01T03:29:00Z' }] }), 4);
  assert.equal(done({ currentClaim: null, claims: [{ distributionId: 'older', status: 'claimed', claimedAt: '2026-11-01T03:29:00Z' }] }), 3,
    'An earlier event does not complete the scheduled one');
  assert.equal(done({ currentClaim: { distributionId: 'event', status: 'verified' }, claims: [] }), 3, 'Scanned but not yet released');
});
