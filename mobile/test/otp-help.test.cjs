const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const load = (file) => {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, { exports, require: () => ({}) });
  return exports;
};
const { codeHelp } = load('otp-help.ts');
const en = (value) => value;
const bs = (_, value) => value;

test('while the first code is on its way, the code screen only says to check messages', () => {
  assert.equal(codeHelp({ purpose: 'register', resends: 0, waiting: true }, en).text, 'Check your messages for the verification code.');
});

test('after a minute without a code it says what to do, and that a sign-up is already saved', () => {
  const signUp = codeHelp({ purpose: 'register', resends: 0, waiting: false }, en);
  assert.equal(signUp.tone, 'info');
  assert.match(signUp.text, /Resend code/);
  assert.match(signUp.text, /sign-up is already saved/);
  assert.doesNotMatch(codeHelp({ purpose: 'login', resends: 1, waiting: false }, en).text, /sign-up/);
});

test('after two resends it warns that the office SMS phone may be offline, and how to finish later', () => {
  const signUp = codeHelp({ purpose: 'register', resends: 2, waiting: true }, en);
  assert.equal(signUp.tone, 'warning');
  assert.match(signUp.text, /SMS phone may be offline/);
  assert.match(signUp.text, /tap Log in with this number/);
  assert.match(codeHelp({ purpose: 'register', resends: 2, waiting: false }, bs).text, /offline karon ang SMS phone/);
  assert.doesNotMatch(codeHelp({ purpose: 'login', resends: 3, waiting: false }, en).text, /sign-up/);
});
