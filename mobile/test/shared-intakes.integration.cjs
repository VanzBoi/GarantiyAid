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

// Runs this app's real API client against a local checkout of the staff backend (../../shared-backend) and its own
// disposable database: a registration request with documents and a live selfie, a staff return naming the exact
// field and file, the corrected resubmission, approval, and a separate burial assistance request.
test('registration and burial requests are submitted, returned with exact targets, corrected and approved', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const uploadRoot = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-shared-intakes-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
  ]);
  // The office's face service is a local fixture that reports a live match.
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url) !== 'https://face-fixture.invalid/represent') return transport(url, options);
    return Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); fs.rmSync(uploadRoot, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }),
    process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob,
  });
  const staffCall = async (route, token, body) => {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const payload = await response.json();
    assert.ok(response.status < 300, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };
  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Intake fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const user = await prisma.user.create({ data: { role: 'SYSTEM_ADMIN', username: `admin${suffix}`, employeeId: `A${suffix}`, fullName: 'Synthetic admin',
    email: `admin${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
  const admin = (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken;
  // Burial referrals are prepared by the barangay's facilitator.
  const worker = await prisma.user.create({ data: { role: 'BARANGAY_FACILITATOR', username: `worker${suffix}`, employeeId: `F${suffix}`, fullName: 'Synthetic facilitator',
    email: `worker${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
  const facilitator = (await issueAccessToken(worker, { ipAddress: '127.0.0.1' })).accessToken;

  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const person = { firstName: 'Ana', middleName: '', lastName: 'Fixture', birthDate: '1991-02-03', sex: 'female', address: '1 Fixture Street', barangayId };
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  assert.deepEqual(await api.getIntakes(token), [], 'Nothing is sent before the guided submission.');

  const jpeg = (fill) => { const bytes = Buffer.alloc(1024, fill); bytes.set([0xff, 0xd8, 0xff]); return new Blob([bytes], { type: 'image/jpeg' }); };
  const photo = (name, fill) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: jpeg(fill) });
  const details = { firstName: 'Ana', middleName: null, lastName: 'Fixture', birthDate: '1991-02-03', sex: 'FEMALE', address: '1 Fixture Street', sitioPurok: null, barangayId };
  const progress = [];
  const sent = await api.submitIntake(token, {
    kind: 'REGISTRATION', details, photoIdIndex: 0, selfie: photo('selfie.jpg', 9),
    documents: [{ documentType: 'VALID_ID', file: photo('id-front.jpg', 1) }, { documentType: 'BARANGAY_CERTIFICATE', file: photo('certificate.jpg', 2) }],
  }, (value) => progress.push(value));
  assert.equal(sent.status, 'SUBMITTED');
  assert.equal(sent.files.length, 2);
  assert.equal(sent.files[0].isPhotoId, true);
  assert.equal(progress.at(-1), 1);

  // Staff return it, naming the address field and the certificate file.
  const account = await staffCall(`/mobile-account-requests/${sent.intakeId}`, admin);
  const certificate = sent.files[1].fileId;
  await staffCall(`/mobile-account-requests/${sent.intakeId}/decision`, admin, { decision: 'REJECT', revision: account.account.revision, intakeRevision: sent.revision,
    note: 'Write your full address and send a clearer certificate.', targets: ['address', certificate] });
  let [request] = await api.getIntakes(token);
  assert.equal(request.status, 'CORRECTION');
  assert.deepEqual(request.correction.targets, ['address', certificate]);
  assert.equal(request.correction.note, 'Write your full address and send a clearer certificate.');

  // The same request is corrected and resent with its revision.
  const resent = await api.submitIntake(token, {
    kind: 'REGISTRATION', revision: request.revision, details: { ...details, address: '1 Fixture Street, Purok 2' }, photoIdIndex: 0, selfie: photo('selfie.jpg', 8),
    documents: [{ documentType: 'VALID_ID', file: photo('id-front.jpg', 1) }, { documentType: 'BARANGAY_CERTIFICATE', file: photo('certificate-clear.jpg', 3) }],
  });
  assert.equal(resent.intakeId, sent.intakeId);
  assert.equal(resent.status, 'SUBMITTED');
  assert.equal(resent.details.address, '1 Fixture Street, Purok 2');

  // Staff check the selfie against the ID and register the person; the request shows as approved.
  const check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, admin, { revision: resent.revision });
  assert.equal(check.result, 'MATCHED');
  const current = await staffCall(`/mobile-account-requests/${sent.intakeId}`, admin);
  await staffCall(`/mobile-account-requests/${sent.intakeId}/decision`, admin, { decision: 'REGISTER_AND_LINK', revision: current.account.revision, intakeRevision: check.revision,
    confirmedIdentity: true, note: 'Checked the fixture evidence.', beneficiary: { firstName: 'Ana', lastName: 'Fixture', birthDate: '1991-02-03', sex: 'FEMALE', address: '1 Fixture Street, Purok 2' } });
  [request] = await api.getIntakes(token);
  assert.equal(request.status, 'COMPLETED');
  const me = await api.getCurrentBeneficiary(token);
  assert.equal(me.linkStatus, 'LINKED');
  assert.ok((await api.getDocuments(token)).some((item) => item.docType === 'valid_id'), 'The submitted ID is on the record for the identity check.');

  // A separate burial assistance request: returned for one file, corrected, then filed as a referral.
  const burialId = randomUUID();
  const burialDetails = { deceasedName: 'Pedro Fixture', deathDate: '2026-11-01', relationship: 'Son', purpose: 'Burial assistance for my father.' };
  const burial = await api.submitIntake(token, { kind: 'BURIAL', intakeId: burialId, details: burialDetails,
    documents: [{ documentType: 'OTHER', documentName: 'Death certificate', file: photo('death.jpg', 4) }] });
  assert.equal(burial.kind, 'BURIAL');
  await staffCall(`/mobile-account-requests/intakes/${burialId}/burial-review`, admin, { decision: 'RETURN', revision: burial.revision,
    note: 'The death certificate is unreadable.', targets: [burial.files[0].fileId] });
  const returned = (await api.getIntakes(token)).find((item) => item.intakeId === burialId);
  assert.equal(returned.status, 'CORRECTION');
  assert.deepEqual(returned.correction.targets, [burial.files[0].fileId]);
  const fixed = await api.submitIntake(token, { kind: 'BURIAL', intakeId: burialId, revision: returned.revision, details: burialDetails,
    documents: [{ documentType: 'OTHER', documentName: 'Death certificate', file: photo('death-clear.jpg', 5) }] });
  assert.equal(fixed.status, 'SUBMITTED');
  await staffCall(`/mobile-account-requests/intakes/${burialId}/burial-review`, facilitator, { decision: 'CREATE', revision: fixed.revision,
    office: { receivingOffice: 'Fixture office', receivingAddress: 'Fixture address', sendingOffice: 'Fixture office', signatoryName: 'Fixture', signatoryPosition: 'Fixture' } });
  const filed = (await api.getIntakes(token)).find((item) => item.intakeId === burialId);
  assert.equal(filed.status, 'COMPLETED');
  assert.ok(filed.referralId);

  // Referral tracking (backends with "burial_referrals"): the app follows the referral the request became, and can
  // download the applicant copy once the letter is issued, never before.
  const linkedProfile = await api.getCurrentBeneficiary(token);
  api.setServerFeatures(linkedProfile.serverFeatures);
  if (!linkedProfile.serverFeatures?.includes('burial_referrals')) { t.diagnostic('This backend has no burial referral tracking.'); return; }
  assert.deepEqual({ ...filed.referral }, { referralId: filed.referralId, status: 'DRAFT', letterAvailable: false });
  const referralAction = async (token, action, body) => {
    const response = await fetch(`${base}/burial-referrals/${filed.referralId}/actions`, { method: 'POST', body: JSON.stringify({ action, ...body }),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() } });
    const payload = await response.json();
    assert.ok(response.ok, `${action}: ${JSON.stringify(payload.error)}`);
    return payload.data.referral;
  };
  let referral = (await staffCall(`/burial-referrals/${filed.referralId}`, facilitator)).referral;
  for (const attachment of referral.attachments) {
    await staffCall(`/beneficiaries/${referral.beneficiaryId}/documents/${attachment.documentId}/review`, admin, { decision: 'ACCEPTED' });
  }
  referral = await referralAction(facilitator, 'submit', { version: referral.version });
  const reviewerUser = await prisma.user.create({ data: { role: 'DSWD_STAFF', employeeId: `D${suffix}`, fullName: 'Synthetic DSWD reviewer',
    email: `dswd${suffix}@example.invalid`, passwordHash: 'fixture-only' } });
  const reviewer = (await issueAccessToken(reviewerUser, { ipAddress: '127.0.0.1' })).accessToken;
  referral = await referralAction(reviewer, 'prepare', { version: referral.version, confirmed: true });
  const ready = (await api.getBurialReferrals(token)).find((item) => item.referralId === filed.referralId);
  assert.equal(ready.status, 'READY');
  assert.equal(ready.letterAvailable, false, 'An unsigned letter is never offered.');
  await assert.rejects(api.downloadBurialLetter(token, ready), (error) => error.status === 409);
  referral = await referralAction(facilitator, 'issue', { version: referral.version, confirmed: true, reference: 'Signed original 001' });
  const issued = (await api.getBurialReferrals(token)).find((item) => item.referralId === filed.referralId);
  assert.equal(issued.status, 'ISSUED');
  assert.equal(issued.letterAvailable, true);
  assert.equal(issued.intakeId, burialId);
  assert.match(issued.letterReference, /^BR-/);
  assert.equal(issued.reviewNote, undefined, 'Staff notes stay internal.');
  assert.equal((await api.getIntakes(token)).find((item) => item.intakeId === burialId).referral.letterAvailable, true);
  const letter = await api.downloadBurialLetter(token, issued);
  assert.equal(letter.mimeType, 'application/pdf');
  assert.equal(Buffer.from(letter.bytes.slice(0, 5)).toString(), '%PDF-');
  assert.equal(letter.name, `garantiyaid-${issued.letterReference}.pdf`);
  // The issued letter's notice reaches the app's inbox.
  assert.ok((await api.getNotifications(token)).some((notice) => notice.notificationType === 'burial_referral'));

  // Request again: the finished request offers a new one with the same four details and a new id; the server takes
  // it as a separate request, and the earlier request and its letter stay listed.
  const myRequests = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/my-requests.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: myRequests, require: () => ({}), Intl, Date, Number });
  assert.equal(myRequests.canRequestBurialAgain(issued), true);
  const listedBefore = (await api.getIntakes(token)).find((item) => item.intakeId === burialId);
  const again = { ...myRequests.burialPrefill(listedBefore.details) };
  assert.deepEqual(again, burialDetails);
  const againId = randomUUID();
  const second = await api.submitIntake(token, { kind: 'BURIAL', intakeId: againId, details: again,
    documents: [{ documentType: 'OTHER', documentName: 'Death certificate', file: photo('death-again.jpg', 6) }] });
  assert.equal(second.status, 'SUBMITTED');
  const afterAgain = await api.getIntakes(token);
  assert.equal(afterAgain.filter((item) => item.kind === 'BURIAL').length, 2);
  assert.equal(afterAgain.find((item) => item.intakeId === burialId).referral.letterAvailable, true, 'The earlier letter stays');
  assert.equal(myRequests.burialGroup(second.status, null), 'progress');
});
