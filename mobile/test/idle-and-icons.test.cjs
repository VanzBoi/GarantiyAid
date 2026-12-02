const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');

test('the app asks after 1 minute without use and logs out after 2 minutes', () => {
  const exports = {};
  const code = ts.transpileModule(source('idle-logout.tsx'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { exports, require: () => ({}) });
  assert.equal(exports.IDLE_WARNING_MS, 60_000);
  assert.equal(exports.IDLE_LOGOUT_MS, 120_000);
  assert.equal(exports.idleStep(0), 'active');
  assert.equal(exports.idleStep(59_999), 'active');
  assert.equal(exports.idleStep(60_000), 'warn');
  assert.equal(exports.idleStep(119_999), 'warn');
  assert.equal(exports.idleStep(120_000), 'logout');
  // Time in the background counts: coming back after 5 minutes logs out at once.
  assert.equal(exports.idleStep(300_000), 'logout');
});

test('an upload counts as use while it runs, and the inactivity notice is cleared at the next sign-in', async () => {
  const api = {};
  let finish;
  vm.runInNewContext(ts.transpileModule(source('api.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } },
    AbortController, setTimeout, clearTimeout, FormData, Blob,
    fetch: () => new Promise((resolve) => { finish = () => resolve({ status: 200, ok: true, json: async () => ({ data: { verifiedAt: 'now' } }) }); }),
  });
  assert.equal(api.uploadInProgress(), false);
  const upload = api.verifyEnrolledFace('token', { uri: 'blob:x', name: 'selfie.jpg', type: 'image/jpeg', blob: new Blob(['x'], { type: 'image/jpeg' }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(api.uploadInProgress(), true, 'a selfie being checked is not inactivity');
  finish();
  await upload;
  assert.equal(api.uploadInProgress(), false);
  api.markIdleSignOut();
  assert.equal(api.signedOutForInactivity(), true);
  api.clearSessionEnded();
  assert.equal(api.signedOutForInactivity(), false);
});

test('no screen uses the receipt icon that draws a dollar sign', () => {
  const files = [];
  const walk = (dir) => { for (const name of fs.readdirSync(dir)) { const full = path.join(dir, name); if (fs.statSync(full).isDirectory()) walk(full); else if (/\.tsx?$/.test(name)) files.push(full); } };
  walk(path.join(__dirname, '../src')); walk(path.join(__dirname, '../app'));
  // Lucide icons whose drawing contains a dollar sign.
  const dollar = /^(Receipt|DollarSign|CircleDollarSign|BadgeDollarSign|BanknoteDollar)$/;
  for (const file of files) {
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/import\s*\{([^}]+)\}\s*from\s*'lucide-react-native'/g)) {
      const icons = match[1].split(',').map((name) => name.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      assert.deepEqual(icons.filter((name) => dollar.test(name)), [], path.relative(path.join(__dirname, '..'), file));
    }
  }
});
