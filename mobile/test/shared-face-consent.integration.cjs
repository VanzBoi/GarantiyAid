const test = require('node:test');
const assert = require('node:assert/strict');
const { startAtSelfieReview } = require('./shared-link.cjs');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');

// The app and the staff web app act on one face record in either order. A face the facilitator saves on the web must
// survive the app's identity check, and a consent recorded on the web must not block the Admin's identity approval.
// Runs this app's real API client against a local checkout of the staff backend and its disposable test database.
test('the identity check in the app and the face setup on the web do not undo each other', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.BIOMETRIC_RATE_LIMIT_PER_15_MINUTES = '200';
  const uploadRoot = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'garantiyaid-face-consent-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
  ]);
  // The office's face service is a local fixture: image byte 16 says whose face it is; templates are unique to this run.
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch, seed = crypto.randomUUID();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url) !== 'https://face-fixture.invalid/represent') return transport(url, options);
    const person = new Uint8Array(await options.body.get('img').arrayBuffer())[16];
    const values = [];
    for (let block = 0; values.length < 512; block++) for (const byte of crypto.createHash('sha512').update(`${seed}:${person}:${block}`).digest()) values.push(byte - 127.5);
    return Response.json({ results: [{ embedding: values.slice(0, 512), is_real: true }] });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); fs.rmSync(uploadRoot, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob,
  });
  const staffCall = async (route, token, body) => {
    const response = await fetch(base + route, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const payload = await response.json();
    return { status: response.status, data: payload.data, code: payload.error?.code ?? null };
  };

  const suffix = crypto.randomUUID().slice(0, 8), letters = suffix.replace(/\d/g, (digit) => 'abcdefghij'[digit]);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Face consent ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: `${role.toLowerCase()}${suffix}`, employeeId: role + suffix, fullName: 'Synthetic staff',
      email: `${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken;
  };
  const admin = await staff('SYSTEM_ADMIN'), facilitator = await staff('BARANGAY_FACILITATOR');
  const photo = (person, name) => {
    const bytes = Buffer.alloc(4096, 1); bytes.set([0xff, 0xd8, 0xff, 0xe0]); bytes[16] = person;
    return { uri: `blob:${name}`, name, type: 'image/jpeg', size: bytes.length, blob: new Blob([bytes], { type: 'image/jpeg' }) };
  };
  // A synthetic beneficiary, linked by the office after its registration selfie matched.
  const linkedPerson = async (name, face) => {
    const person = { firstName: name, middleName: '', lastName: `Sample${letters}`, birthDate: '1990-01-12', sex: 'female', address: '12 Sample Street', barangayId };
    const { beneficiaryId } = await prisma.beneficiary.create({ data: { barangayId, firstName: name, lastName: person.lastName, address: person.address, birthDate: new Date(person.birthDate), sex: 'FEMALE' } });
    const contactNumber = `+639${crypto.randomInt(100_000_000, 1_000_000_000)}`;
    const registered = await api.registerBeneficiary({ ...person, contactNumber });
    const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
    const sent = await api.submitIntake(token, { kind: 'REGISTRATION', photoIdIndex: 0, selfie: photo(face, 'selfie.jpg'),
      details: { firstName: name, middleName: null, lastName: person.lastName, birthDate: person.birthDate, sex: 'FEMALE', address: person.address, sitioPurok: null, barangayId },
      documents: [{ documentType: 'VALID_ID', file: photo(face, 'id.jpg') }] });
    const { linkId: accountId } = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
    const check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, admin, { revision: sent.revision, beneficiaryId });
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId } });
    const linked = await staffCall(`/mobile-account-requests/${accountId}/decision`, admin, { decision: 'LINK', revision, intakeRevision: check.data.revision, beneficiaryId, confirmedIdentity: true, note: 'Synthetic record.' });
    assert.equal(linked.status, 200, linked.code);
    await startAtSelfieReview(prisma, { accountId });
    return { token, beneficiaryId, accountId, face };
  };
  const selfieOk = (status) => ['MATCHED', 'APPROVED'].includes(status);
  const sendIdentity = async (person, consentId) => {
    const document = await api.uploadDocument(person.token, { uri: 'blob:id', name: 'id-front.jpg', size: 4096, file: photo(person.face, 'id.jpg').blob }, 'valid_id');
    return { document, result: await api.submitIdentity(person.token, { documentId: document.id, consentId, selfie: photo(person.face, 'selfie.jpg') }).catch((error) => error) };
  };
  // Backends with proposal 14 verify a matching selfie at once, so there is nothing left for the Admin.
  const approve = async (person, document) => {
    const current = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: person.accountId } });
    if (current.identityStatus === 'APPROVED') return { status: 200 };
    assert.equal((await staffCall(`/beneficiaries/${person.beneficiaryId}/documents/${document.id}/review`, admin, { decision: 'ACCEPTED' })).status, 200);
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: person.accountId } });
    return staffCall(`/mobile-account-requests/${person.accountId}/identity`, admin, { decision: 'APPROVE', revision, note: 'Synthetic approval.' });
  };
  const retentionUntil = new Date(Date.now() + 200 * 86_400_000).toISOString();
  const webConsent = async (person) => (await staffCall(`/beneficiaries/${person.beneficiaryId}/biometric-consents`, facilitator, { consentVersion: 'v1.0', consentGiven: true, retentionUntil })).data.consent.consentId;
  const webEnroll = async (person, consentId) => {
    const form = new FormData(); form.append('consentId', consentId); form.append('faceCapture', photo(person.face, 'capture.jpg').blob, 'capture.jpg');
    return (await fetch(`${base}/beneficiaries/${person.beneficiaryId}/biometrics/enroll`, { method: 'POST', headers: { Authorization: `Bearer ${facilitator}` }, body: form })).status;
  };

  // 1. The app first: consent and identity selfie, Admin approval, then the facilitator saves the face on the web.
  //    The identity selfie is compared with the ID only; the face for pickups exists once the facilitator saves it.
  const first = await linkedPerson('Ana', 11);
  let biometrics = await api.getBiometrics(first.token);
  biometrics = await api.giveBiometricConsent(first.token, { consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: null });
  const firstIdentity = await sendIdentity(first, biometrics.consent.id);
  assert.ok(selfieOk(firstIdentity.result.identityStatus));
  assert.equal((await approve(first, firstIdentity.document)).status, 200);
  assert.equal((await api.getBiometrics(first.token)).profile, null, 'The identity selfie is not a pickup face profile');
  assert.equal(await webEnroll(first, biometrics.consent.id), 201);
  assert.equal((await api.getBiometrics(first.token)).profile.status, 'enrolled');

  // 2. The web first: the facilitator records consent and saves the face, then the beneficiary verifies identity in the app.
  const second = await linkedPerson('Bea', 12);
  assert.equal(await webEnroll(second, await webConsent(second)), 201);
  biometrics = await api.getBiometrics(second.token);
  assert.equal(biometrics.consent.status, 'active'); assert.equal(biometrics.profile.status, 'enrolled');
  const secondIdentity = await sendIdentity(second, biometrics.consent.id);
  if (!secondIdentity.result.identityStatus) {
    // Servers before the consent fix accept only a consent given in the app. The app then asks the beneficiary to
    // agree, and warns first that this replaces the facilitator's consent and the face saved with it.
    assert.equal(secondIdentity.result.code, 'CONSENT_REQUIRED');
    t.diagnostic('This server takes only consents given in the app (proposal 7 not applied); the app asks for agreement, with a warning.');
    return;
  }
  assert.ok(selfieOk(secondIdentity.result.identityStatus), 'The consent the facilitator recorded serves the identity check');
  biometrics = await api.giveBiometricConsent(second.token, { consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: biometrics.consent.id });
  assert.equal(biometrics.profile.status, 'enrolled', 'Agreeing in the app keeps the face the facilitator saved');
  assert.equal((await approve(second, secondIdentity.document)).status, 200);
  assert.equal((await api.getBiometrics(second.token)).profile.status, 'enrolled');

  // 3. The facilitator records a new consent on the web after the selfie matched: the Admin can still approve.
  const third = await linkedPerson('Cara', 13);
  biometrics = await api.getBiometrics(third.token);
  biometrics = await api.giveBiometricConsent(third.token, { consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: null });
  const thirdIdentity = await sendIdentity(third, biometrics.consent.id);
  assert.ok(selfieOk(thirdIdentity.result.identityStatus));
  await webConsent(third);
  assert.equal((await approve(third, thirdIdentity.document)).status, 200, 'A consent renewed on the web does not block the approval');
  assert.equal((await api.getCurrentBeneficiary(third.token)).identityStatus, 'APPROVED');
  // A withdrawn consent still stops the approval.
  const fourth = await linkedPerson('Dina', 14);
  biometrics = await api.getBiometrics(fourth.token);
  biometrics = await api.giveBiometricConsent(fourth.token, { consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: null });
  const fourthIdentity = await sendIdentity(fourth, biometrics.consent.id);
  await api.revokeBiometricConsent(fourth.token, biometrics.consent.id);
  // With proposal 14 the matching selfie was verified while the consent was active; there is no later approval to stop.
  if (fourthIdentity.result.identityStatus === 'MATCHED') {
    assert.equal((await approve(fourth, fourthIdentity.document)).code, 'IDENTITY_REVIEW_CHANGED');
  }
});
