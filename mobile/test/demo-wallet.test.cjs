const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const loadApi = (env) => {
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: api, require: () => ({ Platform: { OS: 'android' } }), process: { env }, AbortController, setTimeout, clearTimeout, FormData, Blob, fetch: async () => ({}) });
  return api;
};

test('the wallet shows in every build unless a build turns it off, under the title "Wallet"', () => {
  const office = 'https://api-production-7b41.up.railway.app/api/v1/mobile';
  assert.equal(loadApi({ EXPO_PUBLIC_API_URL: office }).DEMO_WALLET, true, 'Office APK: wallet, transfer and wallet QR');
  assert.equal(loadApi({ EXPO_PUBLIC_API_URL: office, EXPO_PUBLIC_DEMO_WALLET: '0' }).DEMO_WALLET, false, 'A build can still hide it');
  assert.equal(loadApi({ EXPO_PUBLIC_API_URL: 'https://backend-production-9a4c012a.up.railway.app' }).DEMO_WALLET, true, 'Standalone demo server');

  const main = fs.readFileSync(path.join(__dirname, '../src/screens/main.tsx'), 'utf8');
  assert.match(main, /const canTransfer = DEMO_WALLET && /);
  assert.match(main, /const canCreateWallet = DEMO_WALLET && /);
  assert.match(main, /aid\.supported && DEMO_WALLET && \(canTransfer \|\| entries\.length > 0\)/, 'The wallet section follows the setting');
  assert.match(main, /<SectionHeader title=\{t\('Wallet', 'Wallet'\)\} \/>/);
  assert.doesNotMatch(main, /'Demo wallet'/);
  assert.match(fs.readFileSync(path.join(__dirname, '../src/screens/wallet-actions.tsx'), 'utf8'), /if \(!DEMO_WALLET\) \{/, 'Wallet actions refuse old links');
  assert.match(fs.readFileSync(path.join(__dirname, '../src/screens/scanner.tsx'), 'utf8'), /IS_SHARED_BACKEND && \(!BARCODE_SCANNER \|\| !DEMO_WALLET\)/, 'No wallet QR scanning');
});
