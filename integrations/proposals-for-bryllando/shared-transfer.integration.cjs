const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID, randomInt } = require('node:crypto');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const { linkPhone } = require('./shared-link.cjs');

// Assisted account recovery (integrations/shared-backend/mobile-account-transfer.patch): a person whose record is
// already linked to an old number registers again from a new number. Staff first refer them to recovery; the person
// sends the registration again; an administrator moves the record to the new number.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const transferOnBackend = fs.readFileSync(path.join(shared, 'src/modules/beneficiaries/mobileAccount.routes.js'), 'utf8').includes('"TRANSFER"');

test('a record linked to an old number moves to the new number after recovery, and the old number opens nothing', {
  skip: !transferOnBackend && 'The staff backend has no account transfer (mobile-account-transfer.patch not applied).',
}, async (t) => {
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.UPLOAD_ROOT = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-test-uploads-'));
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
  ]);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const compile = (file, exports, sandbox = {}) => vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText, { exports, require: () => ({ Platform: { OS: 'web' } }), ...sandbox });
  const api = {};
  compile('api.ts', api, { process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const staffRequest = async (route, token, body) => {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    const payload = await response.json();
    return { ok: response.ok, status: response.status, data: payload.data, error: payload.error };
  };
  const staffCall = async (...args) => {
    const result = await staffRequest(...args);
    assert.ok(result.ok, `${args[0]}: ${JSON.stringify(result.error)}`);
    return result.data;
  };

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Transfer fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}t${suffix}`, employeeId: `T${role}${suffix}`,
      fullName: 'Synthetic transfer staff', email: `t${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), facilitator = await staff('BARANGAY_FACILITATOR');
  const person = { firstName: 'Tess', middleName: '', lastName: 'Transfer', birthDate: '1985-06-07', sex: 'female', address: '3 Moving Street', barangayId };
  const signUp = async () => {
    const number = `+639${randomInt(100_000_000, 1_000_000_000)}`;
    const registered = await api.registerBeneficiary({ ...person, contactNumber: number });
    return { number, token: (await api.verifyOtp(number, 'register', registered.developmentOtp)).accessToken };
  };

  // The old number: linked to the record, as before.
  const old = await signUp();
  const beneficiaryId = await linkPhone({ t, base, api, token: old.token, contactNumber: old.number, person });
  await api.changePassword(old.token, { newPassword: 'OldNumber2026' });
  const before = await api.getCurrentBeneficiary(old.token);
  assert.equal(before.linkStatus, 'LINKED');

  // The new number registers the same person; the face check matches the record, which is already linked.
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => url === 'https://face-fixture.invalid/represent'
    ? Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] }) : transport(url, options));
  const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
  const photo = (name) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) });
  const registration = (revision) => ({ kind: 'REGISTRATION', ...(revision ? { revision } : {}), photoIdIndex: 0, selfie: photo('selfie.jpg'),
    details: { firstName: person.firstName, middleName: null, lastName: person.lastName, birthDate: person.birthDate, sex: 'FEMALE',
      address: person.address, sitioPurok: null, barangayId }, documents: [{ documentType: 'VALID_ID', file: photo('id.jpg') }] });
  const fresh = await signUp();
  let sent = await api.submitIntake(fresh.token, registration());
  const request = async () => {
    const login = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber: fresh.number } });
    return prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: login.linkId } });
  };
  let check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, admin.token, { revision: sent.revision, beneficiaryId });
  assert.equal(check.result, 'MATCHED');
  const first = await request();
  // Before the patch, staff could only refer the person to recovery; that remains.
  await staffCall(`/mobile-account-requests/${first.accountId}/decision`, admin.token, { decision: 'RECOVERY', revision: first.revision,
    intakeRevision: check.revision, beneficiaryId, note: 'Record already linked to an older number.' });
  const referred = (await api.getIntakes(fresh.token)).find((item) => item.kind === 'REGISTRATION');
  assert.equal(referred.status, 'CORRECTION');

  // The person sends the registration again from the new number; an administrator moves the record to it.
  sent = await api.submitIntake(fresh.token, registration(referred.revision));
  check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, admin.token, { revision: sent.revision, beneficiaryId });
  const second = await request();
  assert.equal(second.status, 'PENDING');
  const transfer = { decision: 'TRANSFER', revision: second.revision, intakeRevision: check.revision, beneficiaryId, confirmedIdentity: true,
    note: 'Lost the old SIM; identity checked in person.' };
  const refused = await staffRequest(`/mobile-account-requests/${second.accountId}/decision`, facilitator.token, transfer);
  assert.equal(refused.status, 403, 'only a System Administrator moves a record');
  await staffCall(`/mobile-account-requests/${second.accountId}/decision`, admin.token, transfer);

  // The new number now opens the record, with its identity approval, and reads its assistance.
  const profile = await api.getCurrentBeneficiary(fresh.token);
  assert.equal(profile.linkStatus, 'LINKED');
  assert.equal(profile.id, beneficiaryId);
  assert.equal(profile.identityStatus, before.identityStatus, 'the identity status stays with the record');
  assert.ok(await api.getWalletOverview(fresh.token));

  // The old number is signed out, and after signing in again it opens nothing and says why.
  await assert.rejects(api.getCurrentBeneficiary(old.token), (error) => error.status === 401);
  const oldToken = (await api.passwordLogin(old.number, 'OldNumber2026')).accessToken;
  const oldProfile = await api.getCurrentBeneficiary(oldToken);
  assert.notEqual(oldProfile.linkStatus, 'LINKED');
  assert.match(oldProfile.linkNote, /now opens with another mobile number/);
  const audit = await prisma.auditLog.findFirst({ where: { action: 'MOBILE_ACCOUNT_TRANSFERRED', details: { path: ['beneficiaryId'], equals: beneficiaryId } } });
  assert.ok(audit, 'the transfer is audited');
});
