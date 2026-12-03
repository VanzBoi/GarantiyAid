const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const loaded = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/contact.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: loaded, require: () => ({}) });
const { verifiedMobile, displayMobile, registrationContact } = loaded;

test('the verified number is sent in the office format and shown as people write it', () => {
  for (const value of ['+639213753150', '09213753150', '9213753150', '0921 375 3150']) assert.equal(verifiedMobile(value), '+639213753150', value);
  for (const value of ['', null, undefined, '12345', '+15551234567']) assert.equal(verifiedMobile(value), null, String(value));
  assert.equal(displayMobile('+639213753150'), '0921 375 3150');
  assert.equal(displayMobile('not a number'), 'not a number');
});

test('a registration sends the verified number and only a verified email', () => {
  assert.deepEqual({ ...registrationContact({ contactNumber: '+639213753150', email: null }) }, { contactNumber: '+639213753150' });
  assert.deepEqual({ ...registrationContact({ contactNumber: '+639213753150', email: 'ana@example.com' }) },
    { contactNumber: '+639213753150', email: 'ana@example.com' }, 'The app has an email only once it is verified');
  assert.deepEqual({ ...registrationContact(null) }, {});
  const screen = fs.readFileSync(path.join(__dirname, '../src/screens/requests.tsx'), 'utf8');
  assert.match(screen, /\.\.\.registrationContact\(beneficiary\) \}/, 'The number comes from the signed-in account, never a typed field');
});

test('the server\'s error details (such as the next allowed date) reach the screen from an upload', () => {
  const api = fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8');
  assert.match(api, /reply\?\.error\?\.details \?\? undefined\);/);
});
