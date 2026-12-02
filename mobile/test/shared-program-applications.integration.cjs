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
// disposable database. A program chosen at registration with every document becomes an enrollment for review when the
// office links the account; one with a missing document links anyway, and the app sends the document and applies.
test('programs chosen in the app reach enrollment review at the link, or after the app sends what was missing', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const uploadRoot = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-shared-programs-'));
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
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Program fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staffUser = await prisma.user.create({ data: { role: 'BARANGAY_FACILITATOR', username: `fac${suffix}`, employeeId: `F${suffix}`,
    fullName: 'Synthetic facilitator', email: `fac${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
  const facilitator = (await issueAccessToken(staffUser, { ipAddress: '127.0.0.1' })).accessToken;
  const program = (name, data) => prisma.program.create({ data: { programName: `${name} ${suffix}`, programCode: `${name.slice(0, 3)}${suffix}`.toUpperCase(),
    programType: 'CASH_ASSISTANCE', status: 'ACTIVE', createdById: staffUser.userId,
    criteria: { create: { criterionName: 'Adult beneficiary', fieldName: 'AGE', operator: 'GREATER_THAN_OR_EQUAL', expectedValue: 18, isRequired: true } }, ...data } });
  const cash = await program('Cash aid', { requiredDocumentTypes: ['VALID_ID', 'BARANGAY_CERTIFICATE'] });
  const medical = await program('Medical aid', { requiredDocumentTypes: ['VALID_ID', 'OTHER'], otherRequiredDocumentNames: ['Certificate of indigency'] });
  const draft = await program('Draft aid', { status: 'DRAFT' });

  const jpeg = (fill) => { const bytes = Buffer.alloc(1024, fill); bytes.set([0xff, 0xd8, 0xff]); return new Blob([bytes], { type: 'image/jpeg' }); };
  const photo = (name, fill) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: jpeg(fill) });
  // A phone signs up and sends its registration request with the chosen program; staff check the face and register them.
  const signUp = async (firstName, programId, documents) => {
    const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
    const person = { firstName, middleName: '', lastName: 'Fixture', birthDate: '1960-04-05', sex: 'female', address: '3 Fixture Street', barangayId };
    const registered = await api.registerBeneficiary({ ...person, contactNumber });
    const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
    // Before the link: open programs with their requirements, for the registration's Program step.
    const open = await api.getOpenPrograms(token);
    assert.deepEqual(open.find((item) => item.id === cash.programId)?.requirements, [{ docType: 'valid_id', documentName: null }, { docType: 'barangay_certificate', documentName: null }]);
    assert.deepEqual(open.find((item) => item.id === medical.programId)?.requirements, [{ docType: 'valid_id', documentName: null }, { docType: 'other', documentName: 'Certificate of indigency' }]);
    assert.equal(open.find((item) => item.id === draft.programId), undefined);
    const details = { firstName, middleName: null, lastName: 'Fixture', birthDate: '1960-04-05', sex: 'FEMALE', address: '3 Fixture Street', sitioPurok: null, barangayId };
    const sent = await api.submitIntake(token, { kind: 'REGISTRATION', details, photoIdIndex: 0, selfie: photo('selfie.jpg', 9), programId, documents });
    assert.equal(api.intakeProgram(sent).programId, programId);
    const request = await staffCall(`/mobile-account-requests/${sent.intakeId}`, facilitator);
    const check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, facilitator, { revision: sent.revision });
    await staffCall(`/mobile-account-requests/${sent.intakeId}/decision`, facilitator, { decision: 'REGISTER_AND_LINK', revision: request.account.revision,
      intakeRevision: check.revision, confirmedIdentity: true, note: 'Checked the fixture evidence.',
      beneficiary: { firstName, lastName: 'Fixture', birthDate: '1960-04-05', sex: 'FEMALE', address: '3 Fixture Street' } });
    const [intake] = await api.getIntakes(token);
    assert.equal(intake.status, 'COMPLETED');
    return { token, intake };
  };

  // Every document in the request: linking sends the program to Enrollments for review, marked as from the app.
  const complete = await signUp('Ana', medical.programId, [{ documentType: 'VALID_ID', file: photo('id.jpg', 1) },
    { documentType: 'OTHER', documentName: 'Certificate of indigency', file: photo('indigency.jpg', 2) }]);
  assert.equal(api.intakeProgram(complete.intake).application.status, 'PENDING');
  let [enrollment] = (await api.getBeneficiaryOverview(complete.token)).enrollments;
  assert.deepEqual([enrollment.program.id, enrollment.status], [medical.programId, 'pending']);
  const row = await prisma.enrollment.findUniqueOrThrow({ where: { enrollmentId: enrollment.id }, select: { submittedById: true, submittedFromMobile: true } });
  assert.deepEqual({ ...row }, { submittedById: null, submittedFromMobile: true });

  // Missing the barangay certificate: the link still completes and the request names what is missing.
  const partial = await signUp('Lita', cash.programId, [{ documentType: 'VALID_ID', file: photo('id-2.jpg', 3) }]);
  assert.equal(api.intakeProgram(partial.intake).application.status, 'MISSING_REQUIRED_DOCUMENTS');
  assert.equal((await api.getBeneficiaryOverview(partial.token)).enrollments.length, 0);
  await assert.rejects(api.submitProgramEnrollment(partial.token, cash.programId), (error) => error.code === 'MISSING_REQUIRED_DOCUMENTS'
    && JSON.stringify(error.details.missingDocumentTypes) === '["BARANGAY_CERTIFICATE"]');

  // Documents → Choose a program and apply: the app sends the certificate, then applies; staff now review it.
  const file = (name, fill) => ({ name, size: 1024, uri: `blob:${name}`, file: jpeg(fill) });
  await api.uploadDocument(partial.token, file('certificate.jpg', 4), 'barangay_certificate');
  const applied = await api.submitProgramEnrollment(partial.token, cash.programId);
  assert.equal(applied.status, 'PENDING');
  [enrollment] = (await api.getBeneficiaryOverview(partial.token)).enrollments;
  assert.deepEqual([enrollment.id, enrollment.program.id, enrollment.status], [applied.enrollmentId, cash.programId, 'pending']);
  // Applying again returns the same enrollment instead of a second one.
  assert.equal((await api.submitProgramEnrollment(partial.token, cash.programId)).enrollmentId, applied.enrollmentId);
  assert.equal(await prisma.enrollment.count({ where: { programId: cash.programId } }), 1);
  await assert.rejects(api.submitProgramEnrollment(partial.token, draft.programId), (error) => error.code.startsWith('PROGRAM_'));

  // DSWD staff review the applications on the web app's routes; the app shows each decision with one label.
  const rules = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/account-state.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: rules, require: () => ({}) });
  const reviewerUser = await prisma.user.create({ data: { role: 'DSWD_STAFF', employeeId: `D${suffix}`, fullName: 'Synthetic reviewer',
    email: `dswd${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
  const reviewer = (await issueAccessToken(reviewerUser, { ipAddress: '127.0.0.1' })).accessToken;
  const label = async (token, enrollmentId) => {
    const saved = (await api.getBeneficiaryOverview(token)).enrollments.find((item) => item.id === enrollmentId);
    return { saved, label: rules.applicationActionLabel(rules.applicationAction(saved, { open: true, submitting: false }), (en) => en).label };
  };
  await staffCall(`/enrollments/${applied.enrollmentId}/start-review`, reviewer, {});
  assert.equal((await label(partial.token, applied.enrollmentId)).label, 'Under review');
  // As on the web: DSWD accept the required documents, then approve.
  const partialId = (await api.getCurrentBeneficiary(partial.token)).id;
  for (const document of await prisma.beneficiaryDocument.findMany({ where: { beneficiaryId: partialId, reviewStatus: 'SUBMITTED' } })) {
    await staffCall(`/beneficiaries/${partialId}/documents/${document.documentId}/review`, reviewer, { decision: 'ACCEPTED' });
  }
  await staffCall(`/enrollments/${applied.enrollmentId}/approve`, reviewer, { remarks: 'Synthetic approval.' });
  assert.equal((await label(partial.token, applied.enrollmentId)).label, 'Application approved');
  const medicalEnrollment = (await api.getBeneficiaryOverview(complete.token)).enrollments[0];
  await staffCall(`/enrollments/${medicalEnrollment.id}/start-review`, reviewer, {});
  await staffCall(`/enrollments/${medicalEnrollment.id}/reject`, reviewer, { reason: 'Synthetic: income above the program limit.' });
  const rejected = await label(complete.token, medicalEnrollment.id);
  assert.equal(rejected.label, 'Application not approved');
  assert.equal(rejected.saved.reviewNotes, 'Synthetic: income above the program limit.', 'the staff reason reaches the app');
});
