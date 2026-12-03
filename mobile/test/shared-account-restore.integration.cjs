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
const { io: connectSocket } = require('socket.io-client');

// A beneficiary who reinstalls the app, or moves to a new number, gets back the same record and the same saved staff
// decisions: approved identity, saved face, programs, documents and claim history. Runs this app's real API client
// against a local checkout of the staff backend and its disposable test database, with synthetic records only.
test('reinstalling or moving to a new number restores the same record and saved decisions', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.BIOMETRIC_RATE_LIMIT_PER_15_MINUTES = '200';
  const uploadRoot = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'garantiyaid-restore-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }, { attachRealtimeServer }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'), load('src/realtime/socket.js'),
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
  const realtime = attachRealtimeServer(server), sockets = [];
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
    await new Promise((resolve) => realtime.close(() => resolve()));
    await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); fs.rmSync(uploadRoot, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  // The app's live connection: the kinds of update it receives.
  const live = (session) => new Promise((resolve, reject) => {
    const socket = connectSocket(`http://127.0.0.1:${server.address().port}/mobile`, { transports: ['websocket'], auth: { token: session }, reconnection: false, forceNew: true });
    sockets.push(socket);
    const types = [];
    socket.on('beneficiary.updated', (envelope) => types.push(envelope.data.type));
    socket.on('realtime.ready', () => resolve(types));
    socket.on('connect_error', reject);
  });
  const accountUpdated = async (types) => {
    for (let i = 0; i < 40 && !types.includes('MOBILE_ACCOUNT_UPDATED'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(types.includes('MOBILE_ACCOUNT_UPDATED'), 'The shared API invalidates the open app’s account records');
    types.length = 0;
  };
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob,
  });
  const staffCall = async (route, token, body, key) => {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const payload = await response.json();
    return { status: response.status, data: payload.data, code: payload.error?.code ?? null };
  };
  const ok = async (...args) => { const result = await staffCall(...args); assert.ok(result.status < 300, `${args[0]}: ${result.code}`); return result.data; };

  // Staff side: a barangay, staff, an approved program and a cash pickup.
  const suffix = crypto.randomUUID().slice(0, 8), letters = suffix.replace(/\d/g, (digit) => 'abcdefghij'[digit]);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Restore ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}${suffix}`, employeeId: role + suffix,
      fullName: 'Synthetic staff', email: `${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF'), facilitator = await staff('BARANGAY_FACILITATOR');
  const person = { firstName: 'Rosa', middleName: '', lastName: `Restore${letters}`, birthDate: '1988-05-06', sex: 'female', address: '5 Sample Street', barangayId };
  const { beneficiaryId } = await prisma.beneficiary.create({ data: { barangayId, firstName: person.firstName, lastName: person.lastName,
    address: person.address, birthDate: new Date(person.birthDate), sex: 'FEMALE' } });
  const program = await prisma.program.create({ data: { programName: `Restore aid ${suffix}`, programCode: `RST${suffix}`.toUpperCase(), programType: 'CASH_ASSISTANCE',
    grantAmount: 1000, budgetAmount: 10000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.id, reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const date = new Date();
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'Restore event', distributionDate: date,
    startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T09:00Z'), slotDurationMinutes: 60, location: 'Test hall', barangayId, status: 'OPEN', deliveryMode: 'PHYSICAL_CASH', verificationRequirement: 'QR' } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: crypto.randomUUID(), sessionLabel: 'Fixture', location: 'Test hall',
    slotStart: date, slotEnd: new Date(+date + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount: 1000, allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: 1 } });

  const photo = (face, name) => {
    const bytes = Buffer.alloc(4096, 1); bytes.set([0xff, 0xd8, 0xff, 0xe0]); bytes[16] = face;
    return { uri: `blob:${name}`, name, type: 'image/jpeg', size: bytes.length, blob: new Blob([bytes], { type: 'image/jpeg' }), file: new Blob([bytes], { type: 'image/jpeg' }) };
  };
  const details = { firstName: person.firstName, middleName: null, lastName: person.lastName, birthDate: person.birthDate, sex: 'FEMALE', address: person.address, sitioPurok: null, barangayId };
  const password = `Restore-${suffix}`;

  // 1. First install: register, the office sends the request back once, then links it after the resubmission.
  const firstNumber = `+639${crypto.randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber: firstNumber });
  let token = (await api.verifyOtp(firstNumber, 'register', registered.developmentOtp)).accessToken;
  await api.changePassword(token, { newPassword: password });
  let sent = await api.submitIntake(token, { kind: 'REGISTRATION', photoIdIndex: 0, selfie: photo(7, 'selfie.jpg'), details,
    documents: [{ documentType: 'VALID_ID', file: photo(7, 'id-front.jpg') }] });
  const { linkId } = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber: firstNumber } });
  let link = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: linkId } });
  const waitingPhone = await live(token);
  await ok(`/mobile-account-requests/${linkId}/decision`, admin.token, { decision: 'REJECT', revision: link.revision, intakeRevision: sent.revision,
    note: 'Please send a clearer photo of your ID.', targets: [] });
  await accountUpdated(waitingPhone);
  const returned = (await api.getIntakes(token)).find((item) => item.kind === 'REGISTRATION');
  assert.equal(returned.status, 'CORRECTION');
  sent = await api.submitIntake(token, { kind: 'REGISTRATION', revision: returned.revision, photoIdIndex: 0, selfie: photo(7, 'selfie.jpg'), details,
    documents: [{ documentType: 'VALID_ID', file: photo(7, 'id-front.jpg') }] });
  const check = await ok(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, admin.token, { revision: sent.revision, beneficiaryId });
  link = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: linkId } });
  await ok(`/mobile-account-requests/${linkId}/decision`, admin.token, { decision: 'LINK', revision: link.revision, intakeRevision: check.revision, beneficiaryId, confirmedIdentity: true, note: 'Synthetic record.' });
  await startAtSelfieReview(prisma, { accountId: linkId });
  await accountUpdated(waitingPhone);
  assert.equal((await api.getCurrentBeneficiary(token)).linkStatus, 'LINKED');
  assert.equal((await api.getIntakes(token)).find((item) => item.kind === 'REGISTRATION').status, 'COMPLETED');
  const linkedPhone = await live(token);
  // Identity: photo ID, consent, live selfie; staff accept the ID and the Admin approves.
  const idDocument = await api.uploadDocument(token, { uri: 'blob:id', name: 'id-front.jpg', size: 4096, file: photo(7, 'id.jpg').blob }, 'valid_id');
  let biometrics = await api.getBiometrics(token);
  biometrics = await api.giveBiometricConsent(token, { consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: null });
  // Backends with proposal 14 verify a matching selfie at once; older ones wait for the Admin.
  const selfieResult = (await api.submitIdentity(token, { documentId: idDocument.id, consentId: biometrics.consent.id, selfie: photo(7, 'selfie.jpg') })).identityStatus;
  assert.ok(['MATCHED', 'APPROVED'].includes(selfieResult), selfieResult);
  if (selfieResult === 'MATCHED') {
    await ok(`/beneficiaries/${beneficiaryId}/documents/${idDocument.id}/review`, admin.token, { decision: 'ACCEPTED' });
    link = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: linkId } });
    const decided = await staffCall(`/mobile-account-requests/${linkId}/identity`, admin.token, { decision: 'APPROVE', revision: link.revision, note: 'Synthetic approval.' });
    assert.equal(decided.status, 200, decided.code);
  }
  await accountUpdated(linkedPhone);
  assert.equal((await api.getCurrentBeneficiary(token)).identityStatus, 'APPROVED');
  // The facilitator saves the pickup face profile. Staff release cash and issue a receipt.
  const form = new FormData(); form.append('consentId', biometrics.consent.id); form.append('faceCapture', photo(7, 'capture.jpg').blob, 'capture.jpg');
  assert.equal((await fetch(`${base}/beneficiaries/${beneficiaryId}/biometrics/enroll`, { method: 'POST', headers: { Authorization: `Bearer ${facilitator.token}` }, body: form })).status, 201);
  const pass = await api.issueClaimPass(token, distributionId);
  const verified = await ok(`/distributions/${distributionId}/claims/verify-qr`, facilitator.token, { token: pass.claimCode }, crypto.randomUUID());
  const claimRoute = `/distributions/${distributionId}/claims/${verified.claim.claimId}`;
  await ok(`${claimRoute}/credit`, dswd.token, {}, crypto.randomUUID());
  const released = await ok(`${claimRoute}/release`, facilitator.token, {
    evidenceType: 'SIGNED_ACKNOWLEDGEMENT', evidenceReference: `ACK-${suffix}`, beneficiaryAcknowledged: true,
  }, crypto.randomUUID());
  assert.ok(released.receipt.receiptNo);

  const nextDate = new Date(+date + 86_400_000);
  const upcoming = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id,
    title: 'Next restore event', distributionDate: nextDate, startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T09:00Z'),
    slotDurationMinutes: 60, location: 'Second hall', barangayId, status: 'OPEN', deliveryMode: 'PHYSICAL_CASH', verificationRequirement: 'QR_AND_BIOMETRIC' } });
  const nextSlot = await prisma.distributionSlot.create({ data: { distributionId: upcoming.distributionId, sessionId: crypto.randomUUID(),
    sessionLabel: 'Next', location: 'Second hall', slotStart: nextDate, slotEnd: new Date(+nextDate + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId: upcoming.distributionId, enrollmentId, beneficiaryId,
    amount: 1000, allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  const nextAppointment = await prisma.schedule.create({ data: { distributionId: upcoming.distributionId, beneficiaryId, slotId: nextSlot.slotId, queueNumber: 1 } });

  // What the first phone sees; a reinstall must show the same.
  const snapshot = async (session) => {
    // One request at a time: the local test database has a single connection.
    const profile = await api.getCurrentBeneficiary(session), faces = await api.getBiometrics(session), overview = await api.getBeneficiaryOverview(session);
    const wallet = await api.getWalletOverview(session), documents = await api.getDocuments(session);
    const intakes = await api.getIntakes(session).catch((error) => { throw new Error(`GET /intakes failed: ${error.status} ${error.code}`); });
    return {
      beneficiaryId: profile.id, linkStatus: profile.linkStatus, identityStatus: profile.identityStatus,
      face: faces.profile?.status ?? null, consent: faces.consent?.status ?? null,
      programs: overview.enrollments.map((item) => `${item.program.name}=${item.status}`),
      schedule: overview.nextSchedule?.id ?? null,
      verification: wallet.pickups?.find((pickup) => pickup.scheduleId === nextAppointment.scheduleId)?.verificationRequirement,
      claims: wallet.claims.map((claim) => `${claim.distributionId}=${claim.status}`), balance: wallet.wallet?.balance ?? null,
      receipts: wallet.claims.map((claim) => claim.receipt?.number).filter(Boolean).sort(),
      ledger: wallet.transactions.map((item) => item.reference).sort(),
      documents: documents.map((item) => `${item.docType}=${item.status}`).sort(),
      registration: intakes.find((item) => item.kind === 'REGISTRATION')?.status ?? null,
    };
  };
  const before = await snapshot(token);
  assert.equal(before.identityStatus, 'APPROVED'); assert.equal(before.face, 'enrolled');
  assert.equal(before.schedule, nextAppointment.scheduleId);
  assert.equal(before.verification, 'QR_AND_BIOMETRIC');
  assert.deepEqual(before.claims, [`${distributionId}=claimed`]);
  assert.deepEqual(before.receipts, [released.receipt.receiptNo]);
  assert.equal(before.ledger.length, 2, 'Both the cash authorization and handover appear in history');
  assert.notEqual(before.registration, 'CORRECTION', 'The resolved correction is not shown as open once the office linked the request');

  // 2. Reinstall: the app has no saved session. Registering again says the number is taken and verified,
  //    so the app offers Log in; password and SMS-code sign-in both restore the same record and decisions.
  await assert.rejects(api.registerBeneficiary({ ...person, contactNumber: firstNumber }), (error) => error.code === 'PHONE_ALREADY_REGISTERED');
  await assert.rejects(api.requestOtp(firstNumber, 'register'), (error) => error.code === 'ACCOUNT_ALREADY_VERIFIED');
  const reinstalled = await api.passwordLogin(firstNumber, password);
  assert.deepEqual(await snapshot(reinstalled.accessToken), before, 'Password sign-in after a reinstall shows the same saved records');
  // The office allows one code a minute per number; the registration code was sent moments ago in this test.
  await prisma.beneficiaryMobileOtp.updateMany({ where: { account: { contactNumber: firstNumber } }, data: { createdAt: new Date(Date.now() - 120_000) } });
  const code = await api.requestOtp(firstNumber, 'login');
  const byCode = await api.verifyOtp(firstNumber, 'login', code.developmentOtp);
  assert.deepEqual(await snapshot(byCode.accessToken), before, 'Code sign-in after a reinstall shows the same saved records');

  // 3. Move to a verified new number: the new login opens the same record and decisions; the old login loses access.
  const newNumber = `+639${crypto.randomInt(100_000_000, 1_000_000_000)}`;
  const second = await api.registerBeneficiary({ ...person, contactNumber: newNumber });
  const newToken = (await api.verifyOtp(newNumber, 'register', second.developmentOtp)).accessToken;
  await api.changePassword(newToken, { newPassword: password });
  const recoveryEvidence = { kind: 'REGISTRATION', photoIdIndex: 0, selfie: photo(7, 'selfie.jpg'), details,
    documents: [{ documentType: 'VALID_ID', file: photo(7, 'id-front.jpg') }] };
  let recovery = await api.submitIntake(newToken, recoveryEvidence);
  const { linkId: requestId } = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber: newNumber } });
  const pending = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: requestId } });
  const recoveringPhone = await live(newToken);
  await ok(`/mobile-account-requests/${requestId}/decision`, admin.token, { decision: 'RECOVERY', revision: pending.revision,
    intakeRevision: recovery.revision, beneficiaryId, note: 'Refer the verified new number for assisted recovery.' });
  await accountUpdated(recoveringPhone);
  const referred = (await api.getIntakes(newToken)).find((item) => item.kind === 'REGISTRATION');
  assert.equal(referred.status, 'CORRECTION');
  recovery = await api.submitIntake(newToken, { ...recoveryEvidence, revision: referred.revision });
  const recoveryCheck = await ok(`/mobile-account-requests/intakes/${recovery.intakeId}/face-check`, admin.token, { revision: recovery.revision, beneficiaryId });
  const request = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: requestId } });
  const transfer = { decision: 'TRANSFER', revision: request.revision, intakeRevision: recoveryCheck.revision, beneficiaryId, confirmedIdentity: true, note: 'Lost the old SIM; synthetic.' };
  assert.equal((await staffCall(`/mobile-account-requests/${requestId}/decision`, dswd.token, transfer)).status, 403, 'Only a System Administrator moves a record');
  await ok(`/mobile-account-requests/${requestId}/decision`, admin.token, transfer);
  await accountUpdated(recoveringPhone);
  const retried = await staffCall(`/mobile-account-requests/${requestId}/decision`, admin.token, transfer);
  assert.equal(retried.status, 409, 'A repeated decision changes nothing');
  assert.equal(await prisma.mobileBeneficiaryAccount.count({ where: { beneficiaryId, status: 'LINKED' } }), 1, 'One linked login for the record');
  assert.equal(await prisma.beneficiary.count({ where: { lastName: person.lastName } }), 1, 'No second beneficiary record');
  const moved = await snapshot(newToken);
  assert.notEqual(moved.registration, 'CORRECTION');
  assert.deepEqual({ ...moved, registration: null }, { ...before, registration: null }, 'The new number shows the same record and saved decisions');
  const newLogin = await api.passwordLogin(newNumber, password);
  assert.deepEqual(await snapshot(newLogin.accessToken), moved);
  for (const session of [token, reinstalled.accessToken, byCode.accessToken]) {
    await assert.rejects(api.getCurrentBeneficiary(session), (error) => error.status === 401 && error.code === 'SESSION_EXPIRED');
  }
  const oldLogin = await api.passwordLogin(firstNumber, password);
  assert.notEqual(oldLogin.beneficiary.linkStatus, 'LINKED', 'The old number no longer opens the record');
  await assert.rejects(api.getBeneficiaryOverview(oldLogin.accessToken), (error) => error.code === 'LINK_REQUIRED');
  assert.equal(await prisma.auditLog.count({ where: { action: 'MOBILE_ACCOUNT_TRANSFERRED', recordId: link.accountId } }), 1, 'The move is audited once');

  // 4. The new number sees the same claim notices.
  const notices = (await api.getNotifications(newToken)).map((item) => item.title);
  assert.ok(notices.includes('Claim identity verified'));

  // 5. An expired face profile asks for pickup face setup again, while the identity approval stays.
  await prisma.biometricConsent.updateMany({ where: { beneficiaryId, revokedAt: null }, data: { retentionUntil: new Date(Date.now() - 1000) } });
  const expired = await snapshot(newToken);
  assert.equal(expired.face, 'expired'); assert.equal(expired.identityStatus, 'APPROVED');
});
