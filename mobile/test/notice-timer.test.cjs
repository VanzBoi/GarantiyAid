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
  vm.runInNewContext(code, { exports, require: () => ({}), Array, Math, String, Map });
  return exports;
};

test('an info notice shows for 5 seconds, keeps its deadline across refreshes, and shows again on the next visit', () => {
  const { NOTICE_MS, noticeStart, noticeExpired, noticeForget } = load('notice-timer.ts');
  assert.equal(NOTICE_MS, 5000);
  const key = 'No cash pickup is assigned to you right now.';
  assert.equal(noticeExpired(key, 0), false, 'Never seen: it shows.');
  assert.equal(noticeStart(key, 1000), 5000);
  // The list reloads 3 seconds later and the notice mounts again: it keeps the 2 seconds it had left.
  assert.equal(noticeStart(key, 4000), 2000);
  assert.equal(noticeExpired(key, 4000), false);
  // After its time it stays hidden through further refreshes.
  assert.equal(noticeExpired(key, 6000), true);
  assert.equal(noticeStart(key, 9000), 0);
  // Leaving the screen and coming back shows it for a full 5 seconds again.
  noticeForget(key);
  assert.equal(noticeExpired(key, 20000), false);
  assert.equal(noticeStart(key, 20000), 5000);
});

test('a notice is identified by its text, including translated and nested text', () => {
  const { noticeText } = load('notice-timer.ts');
  assert.equal(noticeText('Plain'), 'Plain');
  assert.equal(noticeText(['Correcting: ', 'id.jpg', null, false, 3]), 'Correcting: id.jpg3');
  assert.equal(noticeText({ props: { children: ['Bold ', { props: { children: 'part' } }] } }), 'Bold part');
  assert.equal(noticeText(undefined), '');
});
