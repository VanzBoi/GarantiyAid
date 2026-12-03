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
  vm.runInNewContext(code, { ...globals, exports, require: (name) => { if (name === '../records-notice' && !(name in mocks)) return { RecordsNotice: () => null }; if (name === '../idle-logout' && !(name in mocks)) return { useIdleHold: () => {} }; if (name === '../signed-out-notice' && !(name in mocks)) return { SignedOutNotice: () => null }; if (name === './records-cache' && !(name in mocks)) return { loadConfirmedRecords: async () => null, saveConfirmedRecords: async () => {}, clearConfirmedRecords: async () => {} }; assert.ok(name in mocks, `Unexpected import: ${name}`); return mocks[name]; } });
  return exports;
};
const stub = new Proxy({}, { get: (_, key) => String(key) });
const screen = load('screens/program-apply.tsx', {
  react: {}, 'react-native': { StyleSheet: { create: (styles) => styles } }, 'expo-document-picker': {}, 'lucide-react-native': stub,
  '../components': stub, '../api': {}, '../format': load('format.ts', {}), '../state': {}, '../theme': { colors: {} },
  'expo-router': {}, '../account-state': load('account-state.ts', {}), '../errors': load('errors.ts', { './api': { ApiRequestError: class extends Error {} } }),
  './home': { AccountStatusCard: 'AccountStatusCard' }, '../status-guide': load('status-guide.ts', {}),
});
const en = (value) => value;
const bs = (_, value) => value;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('enrollment review statuses read as plain progress, in EN and BS', () => {
  assert.deepEqual(plain(screen.enrollmentStatus('pending', en)), { label: 'Pending program review', tone: 'info' });
  assert.equal(screen.enrollmentStatus('for_validation', en).label, 'Program review in progress');
  assert.deepEqual(plain(screen.enrollmentStatus('approved', en)), { label: 'Approved', tone: 'success' });
  assert.equal(screen.enrollmentStatus('needs_correction', en).tone, 'error');
  assert.equal(screen.enrollmentStatus('rejected', bs).label, 'Wala naaprobahi');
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

test('the app lists open programs from every page of requirements and applies through the office enrollment route', async () => {
  const requests = [];
  const pages = {
    1: { programs: [{ id: 'p1', code: 'A', name: 'Cash', status: 'active', requirements: [] }, { id: 'p2', code: 'B', name: 'Old', status: 'closed', requirements: [] }],
      pagination: { page: 1, pageSize: 2, total: 3, totalPages: 2 } },
    2: { programs: [{ id: 'p3', code: 'C', name: 'Medical', status: 'active', requirements: [{ docType: 'valid_id', documentName: null }] }],
      pagination: { page: 2, pageSize: 2, total: 3, totalPages: 2 } },
  };
  const api = load('api.ts', { 'react-native': { Platform: { OS: 'android' } } }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      const route = url.replace('https://office.example/api/v1/mobile', '');
      requests.push(`${init.method ?? 'GET'} ${route} ${init.body ?? ''}`.trim());
      if (route.startsWith('/beneficiaries/me/document-requirements')) return { status: 200, ok: true, json: async () => ({ data: pages[/page=(\d+)/.exec(route)[1]] }) };
      return { status: 409, ok: false, json: async () => ({ error: { code: 'MISSING_REQUIRED_DOCUMENTS', message: 'Upload documents',
        details: { missingDocumentTypes: ['BARANGAY_CERTIFICATE'] } } }) };
    },
  });
  assert.deepEqual(plain(await api.getOpenPrograms('s')).map((program) => program.id), ['p1', 'p3']);
  await assert.rejects(api.submitProgramEnrollment('s', 'p1'), (error) => error.code === 'MISSING_REQUIRED_DOCUMENTS'
    && error.details.missingDocumentTypes[0] === 'BARANGAY_CERTIFICATE');
  assert.deepEqual(requests, ['GET /beneficiaries/me/document-requirements?page=1&pageSize=20', 'GET /beneficiaries/me/document-requirements?page=2&pageSize=20',
    'POST /beneficiaries/me/enrollments {"programId":"p1"}']);
  // The program a registration request was sent with, and what the link did with it.
  assert.equal(api.intakeProgram({ details: { program: { programId: 'p1', programCode: 'A', programName: 'Cash', application: { status: 'MISSING_REQUIRED_DOCUMENTS', message: '' } } } }).programName, 'Cash');
  assert.equal(api.intakeProgram({ details: { firstName: 'Ana' } }), null);
});

test('when the office refuses an application it names each missing document, so the beneficiary knows what to send', () => {
  class ApiRequestError extends Error { constructor(code, message, status, fields, details) { super(message); Object.assign(this, { code, status, fields, details }); } }
  const local = load('screens/program-apply.tsx', {
    react: {}, 'react-native': { StyleSheet: { create: (styles) => styles } }, 'expo-document-picker': {}, 'lucide-react-native': stub,
    '../components': stub, '../api': { ApiRequestError }, '../format': load('format.ts', {}), '../state': {}, '../theme': { colors: {} },
    'expo-router': {}, '../account-state': load('account-state.ts', {}), '../errors': load('errors.ts', { './api': { ApiRequestError } }),
    './home': { AccountStatusCard: 'AccountStatusCard' }, '../status-guide': load('status-guide.ts', {}), '../status-guide': load('status-guide.ts', {}),
  });
  const missing = (details) => local.errorText(new ApiRequestError('MISSING_REQUIRED_DOCUMENTS', 'x', 409, undefined, details), en);
  assert.match(missing({ missingDocumentTypes: ['BARANGAY_CERTIFICATE', 'OTHER'], missingOtherDocumentNames: ['Certificate of indigency'] }),
    /^The office still needs: .+, Certificate of indigency\. Send them, then apply again\.$/);
  assert.doesNotMatch(missing({ missingDocumentTypes: ['BARANGAY_CERTIFICATE', 'OTHER'], missingOtherDocumentNames: ['Certificate of indigency'] }), /Other/i);
  assert.match(missing(undefined), /Send the missing ones, then apply again\./);
});

test('a paused, closed or not-yet-open program says so plainly instead of "changed at the office" (staff backend ef75d45)', () => {
  class ApiRequestError extends Error { constructor(code, message, status) { super(message); Object.assign(this, { code, status }); } }
  const errors = load('errors.ts', { './api': { ApiRequestError } });
  const text = (code) => errors.friendlyError(new ApiRequestError(code, 'server wording', 409), en);
  assert.match(text('PROGRAM_APPLICATIONS_PAUSED'), /not taking applications right now/);
  assert.equal(text('PROGRAM_APPLICATION_CLOSED'), 'Applications for this program are closed.');
  assert.equal(text('PROGRAM_NOT_ACCEPTING_ENROLLMENTS'), 'Applications for this program are closed.');
  assert.match(text('PROGRAM_APPLICATION_NOT_STARTED'), /not opened yet/);
  assert.match(errors.friendlyError(new ApiRequestError('PROGRAM_APPLICATIONS_PAUSED', 'x', 409), bs), /Dili pa modawat/);
  assert.match(text('ENROLLMENT_CONCURRENT_CHANGE'), /changed at the barangay office/);
});
