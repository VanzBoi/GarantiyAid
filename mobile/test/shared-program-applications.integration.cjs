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
// disposable database: a program chosen at registration waits for the link and its missing document, then becomes an
// enrollment staff review; a linked beneficiary applies for a second program from Documents.
test('programs chosen in the app become enrollments for staff review once linked and complete', async (t) => {
  const shared = path.resolve(__dirname, '../../shared-backend');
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

  // Staff side: a barangay facilitator who links accounts, a DSWD reviewer, and three programs.
  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Program fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role, prefix) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${prefix}${suffix}`, employeeId: `${prefix}${suffix}`,
      fullName: `Synthetic ${prefix}`, email: `${prefix}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN', 'adm'), facilitator = await staff('BARANGAY_FACILITATOR', 'fac'), dswd = await staff('DSWD_STAFF', 'dsw');
  const program = (name, data) => prisma.program.create({ data: { programName: `${name} ${suffix}`, programCode: `${name.slice(0, 3)}${suffix}`.toUpperCase(),
    programType: 'CASH_ASSISTANCE', status: 'ACTIVE', createdById: admin.id,
    criteria: { create: { criterionName: 'Adult beneficiary', fieldName: 'AGE', operator: 'GREATER_THAN_OR_EQUAL', expectedValue: 18, isRequired: true } }, ...data } });
  const cash = await program('Cash aid', { requiredDocumentTypes: ['VALID_ID', 'BARANGAY_CERTIFICATE'] });
  const medical = await program('Medical aid', { requiredDocumentTypes: ['OTHER'], otherRequiredDocumentNames: ['Certificate of indigency'] });
  const draft = await program('Draft aid', { status: 'DRAFT' });
  const ended = await program('Ended aid', { applicationEndDate: new Date('2020-01-01') });

  // Phone: sign up, then see only programs accepting applications, with what each requires.
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const person = { firstName: 'Lita', middleName: '', lastName: 'Fixture', birthDate: '1960-04-05', sex: 'female', address: '3 Fixture Street', barangayId };
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  const open = await api.getOpenPrograms(token);
  const listed = (id) => open.find((item) => item.id === id);
  assert.deepEqual(listed(cash.programId).requirements, [{ docType: 'valid_id', documentName: null }, { docType: 'barangay_certificate', documentName: null }]);
  assert.deepEqual(listed(medical.programId).requirements, [{ docType: 'other', documentName: 'Certificate of indigency' }]);
  assert.equal(listed(draft.programId), undefined);
  assert.equal(listed(ended.programId), undefined);
  await assert.rejects(api.applyForProgram(token, ended.programId), (error) => error.code === 'PROGRAM_NOT_ACCEPTING_APPLICATIONS');

  // The registration request names the cash program and brings only the photo ID.
  const jpeg = (fill) => { const bytes = Buffer.alloc(1024, fill); bytes.set([0xff, 0xd8, 0xff]); return new Blob([bytes], { type: 'image/jpeg' }); };
  const photo = (name, fill) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: jpeg(fill) });
  const details = { firstName: 'Lita', middleName: null, lastName: 'Fixture', birthDate: '1960-04-05', sex: 'FEMALE', address: '3 Fixture Street', sitioPurok: null, barangayId };
  const sent = await api.submitIntake(token, { kind: 'REGISTRATION', details, photoIdIndex: 0, selfie: photo('selfie.jpg', 9), programId: cash.programId,
    documents: [{ documentType: 'VALID_ID', file: photo('id-front.jpg', 1) }] });
  let [application] = await api.getProgramApplications(token);
  assert.equal(application.status, 'WAITING_LINK');
  assert.equal(application.program.id, cash.programId);
  assert.equal(application.missing.length, 2, 'Before the link every requirement is still listed.');

  // Staff see the chosen program on the request, then check the face and link the person.
  const request = await staffCall(`/mobile-account-requests/${sent.intakeId}`, facilitator.token);
  assert.deepEqual(request.account.programApplications.map((item) => [item.program.programId, item.status]), [[cash.programId, 'WAITING_LINK']]);
  const reviewed = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}`, facilitator.token);
  assert.equal(reviewed.intake.account.programApplications[0].program.programName, cash.programName);
  const check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, facilitator.token, { revision: sent.revision });
  assert.equal(check.result, 'MATCHED');
  await staffCall(`/mobile-account-requests/${sent.intakeId}/decision`, facilitator.token, { decision: 'REGISTER_AND_LINK', revision: request.account.revision,
    intakeRevision: check.revision, confirmedIdentity: true, note: 'Checked the fixture evidence.',
    beneficiary: { firstName: 'Lita', lastName: 'Fixture', birthDate: '1960-04-05', sex: 'FEMALE', address: '3 Fixture Street' } });

  // Linked without the certificate: the link completes, the app lists only the missing document, no enrollment yet.
  const { id: beneficiaryId } = await api.getCurrentBeneficiary(token);
  [application] = await api.getProgramApplications(token);
  assert.equal(application.status, 'WAITING_DOCUMENTS');
  assert.deepEqual(application.missing, [{ docType: 'barangay_certificate', documentName: null }]);
  assert.equal(await prisma.enrollment.count({ where: { programId: cash.programId } }), 0);

  // Sending the certificate from the app puts the application in Enrollments for review, marked as from the app.
  const file = (name, fill) => ({ name, size: 1024, uri: `blob:${name}`, file: jpeg(fill) });
  await api.uploadDocument(token, file('certificate.jpg', 2), 'barangay_certificate');
  [application] = await api.getProgramApplications(token);
  assert.equal(application.status, 'SUBMITTED');
  assert.deepEqual(application.enrollment, { status: 'pending', reviewNotes: null });
  const enrollment = await prisma.enrollment.findFirstOrThrow({ where: { programId: cash.programId }, select: { enrollmentId: true, beneficiaryId: true, source: true, submittedById: true, status: true } });
  assert.deepEqual({ ...enrollment, enrollmentId: undefined }, { enrollmentId: undefined, beneficiaryId, source: 'MOBILE', submittedById: null, status: 'PENDING' });
  assert.equal(await prisma.staffNotification.count({ where: { userId: dswd.id, notificationType: 'MOBILE_ENROLLMENT_SUBMITTED' } }), 1);

  // Staff open it with the submitted files, and any reviewer may start the review (no staff member submitted it).
  const opened = (await staffCall(`/enrollments/${enrollment.enrollmentId}`, dswd.token)).enrollment ?? (await staffCall(`/enrollments/${enrollment.enrollmentId}`, dswd.token));
  assert.equal(opened.source, 'MOBILE');
  assert.equal(opened.submittedBy, null);
  assert.deepEqual(opened.beneficiary.documents.map((item) => item.documentType).sort(), ['BARANGAY_CERTIFICATE', 'VALID_ID']);
  const started = await staffCall(`/enrollments/${enrollment.enrollmentId}/start-review`, admin.token, {});
  assert.equal((started.enrollment ?? started).status, 'FOR_VALIDATION');

  // Linked: Documents → Choose a program and apply. It waits for the named document, which the app then sends.
  let applications = await api.applyForProgram(token, medical.programId);
  const waiting = applications.find((item) => item.program.id === medical.programId);
  assert.equal(waiting.status, 'WAITING_DOCUMENTS');
  assert.deepEqual(waiting.missing, [{ docType: 'other', documentName: 'Certificate of indigency' }]);
  await api.uploadDocument(token, file('indigency.jpg', 3), 'other', undefined, 'Certificate of indigency');
  applications = await api.getProgramApplications(token);
  assert.equal(applications.find((item) => item.program.id === medical.programId).status, 'SUBMITTED');

  // Applying again changes nothing and creates no second enrollment.
  applications = await api.applyForProgram(token, cash.programId);
  assert.equal(applications.length, 2);
  assert.equal(await prisma.enrollment.count({ where: { beneficiaryId } }), 2);
});
