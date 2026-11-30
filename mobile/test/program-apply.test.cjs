const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const load = (file, mocks, globals = {}) => {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(code, { ...globals, exports, require: (name) => { assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; } });
  return exports;
};
const stub = new Proxy({}, { get: (_, key) => String(key) });
const screen = load('screens/program-apply.tsx', {
  react: {}, 'react-native': { StyleSheet: { create: (styles) => styles } }, 'expo-document-picker': {}, 'lucide-react-native': stub,
  '../components': stub, '../api': {}, '../format': load('format.ts', {}), '../state': {}, '../theme': { colors: {} },
});
const en = (value) => value;
const bs = (_, value) => value;

test('program applications read as what the beneficiary must do next, in EN and BS', () => {
  const label = (status, enrollment = null, t = en) => JSON.parse(JSON.stringify(screen.applicationStatus({ status, enrollment }, t)));
  assert.deepEqual(label('WAITING_LINK'), { label: 'Waiting for your account link', tone: 'warning' });
  assert.deepEqual(label('WAITING_DOCUMENTS'), { label: 'Send the missing documents', tone: 'error' });
  assert.deepEqual(label('CLOSED'), { label: 'Program closed', tone: 'neutral' });
  assert.equal(label('SUBMITTED', { status: 'pending' }).label, 'Sent for review');
  assert.equal(label('SUBMITTED', { status: 'for_validation' }).label, 'Under review');
  assert.deepEqual(label('SUBMITTED', { status: 'approved' }), { label: 'Approved', tone: 'success' });
  assert.equal(label('SUBMITTED', { status: 'needs_correction' }).tone, 'error');
  assert.equal(label('WAITING_DOCUMENTS', null, bs).label, 'Ipadala ang kulang nga dokumento');
});

test('a requirement counts as sent only when a received or accepted document of that type, and name, is on the record', () => {
  const documents = [
    { docType: 'valid_id', documentName: null, status: 'accepted' },
    { docType: 'barangay_certificate', documentName: null, status: 'rejected' },
    { docType: 'other', documentName: ' Certificate of  INDIGENCY ', status: 'received' },
  ];
  assert.equal(screen.onRecord({ docType: 'valid_id', documentName: null }, documents), true);
  assert.equal(screen.onRecord({ docType: 'barangay_certificate', documentName: null }, documents), false, 'A rejected file must be sent again.');
  assert.equal(screen.onRecord({ docType: 'other', documentName: 'Certificate of indigency' }, documents), true);
  assert.equal(screen.onRecord({ docType: 'other', documentName: 'Medical abstract' }, documents), false);
  assert.equal(screen.requirementLabel({ docType: 'other', documentName: 'Medical abstract' }, en), 'Medical abstract');
});

test('the office system serves program lists and applications, so the app sends them', async () => {
  const requests = [];
  const api = load('api.ts', { 'react-native': { Platform: { OS: 'android' } } }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => { requests.push(`${init.method ?? 'GET'} ${url.replace('https://office.example/api/v1/mobile', '')} ${init.body ?? ''}`.trim());
      return { status: 200, ok: true, json: async () => ({ data: { programs: [], applications: [] } }) }; },
  });
  await api.getOpenPrograms('s');
  await api.getProgramApplications('s');
  await api.applyForProgram('s', 'program-1');
  assert.deepEqual(requests, ['GET /programs', 'GET /program-applications', 'POST /program-applications {"programId":"program-1"}']);
});
