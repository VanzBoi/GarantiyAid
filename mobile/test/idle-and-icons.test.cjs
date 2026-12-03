const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');

test('the app asks after 19 minutes without use and logs out after 20 minutes', () => {
  const exports = {};
  const code = ts.transpileModule(source('idle-logout.tsx'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { exports, require: () => ({}) });
  const minute = 60_000;
  assert.equal(exports.IDLE_WARNING_MS, 19 * minute);
  assert.equal(exports.IDLE_LOGOUT_MS, 20 * minute);
  assert.equal(exports.idleStep(0), 'active');
  assert.equal(exports.idleStep(2 * minute), 'active', 'Two minutes of reading no longer ask anything');
  assert.equal(exports.idleStep(19 * minute - 1), 'active');
  assert.equal(exports.idleStep(19 * minute), 'warn', 'One minute of countdown before the logout');
  assert.equal(exports.idleStep(20 * minute - 1), 'warn');
  assert.equal(exports.idleStep(20 * minute), 'logout');
  // Time in the background counts: coming back after an hour logs out at once.
  assert.equal(exports.idleStep(60 * minute), 'logout');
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
  api.setServerFeatures(['face_verification']);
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

test('after a sign-out only one reason is shown, the inactivity logout first, for 5 seconds, and then cleared', () => {
  const flags = { idle: true, ended: true, cleared: 0 };
  const exports = {};
  const code = ts.transpileModule(source('signed-out-notice.tsx'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => ({
    react: { createElement: (type, props, ...children) => ({ type, props: { ...props, children } }) },
    './components': { TimedNotice: 'TimedNotice' },
    './api': { signedOutForInactivity: () => flags.idle, sessionEndedByServer: () => flags.ended, clearSessionEnded: () => { flags.cleared += 1; } },
  })[name] });
  const t = (en) => en;
  let notice = exports.SignedOutNotice({ t });
  assert.equal(notice.props.when, 'idle');
  assert.equal(notice.props.tone, 'info');
  assert.equal(notice.props.ms, undefined, 'The default 5 seconds');
  assert.match(String(notice.props.children), /2 minutes without activity/);
  assert.doesNotMatch(String(notice.props.children), /session ended on the server/);
  notice.props.onHidden();
  assert.equal(flags.cleared, 1, 'Once hidden, it is not shown again');
  flags.idle = false;
  notice = exports.SignedOutNotice({ t });
  assert.equal(notice.props.when, 'ended');
  flags.ended = false;
  assert.equal(exports.SignedOutNotice({ t }).props.when, null);
  // TimedNotice hides after 5 seconds by default.
  assert.match(source('components.tsx'), /export function TimedNotice\(\{ when, tone = 'info', ms = 5000/);
});
