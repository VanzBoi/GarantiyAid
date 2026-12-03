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
const { startAtSelfieReview } = require('./shared-link.cjs');

// Runs this app's real API client against a local checkout of the staff backend (../../shared-backend) and its own
// disposable database, following a beneficiary from sign-up to a QR pass that the staff web app scans.
test('a phone sign-up becomes a linked, identity-approved beneficiary whose QR pass the staff scanner accepts', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const uploadRoot = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-shared-claims-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
  ]);
  assert.equal(env.mobileAuthMode, 'DEVELOPMENT');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); fs.rmSync(uploadRoot, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  // The app's API client exactly as the phone runs it, pointed at the shared mobile API.
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }),
    process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob,
  });
  assert.equal(api.IS_SHARED_BACKEND, true);
  const staffCall = async (route, token, body, key) => {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const payload = await response.json();
    assert.ok(response.status < 300, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };

  // Staff side: an existing beneficiary record with an approved program and an open QR distribution.
  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `App fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}${suffix}`, employeeId: role + suffix,
      fullName: 'Synthetic reviewer', email: `${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF');
  const person = { firstName: 'Maria', middleName: '', lastName: 'Sample', birthDate: '1990-01-12', sex: 'female', address: '12 Sample Street', barangayId };
  const { beneficiaryId } = await prisma.beneficiary.create({ data: { barangayId, firstName: 'Maria', lastName: 'Sample', address: person.address, birthDate: new Date(person.birthDate), sex: 'FEMALE' } });
  const program = await prisma.program.create({ data: { programName: `App test ${suffix}`, programCode: suffix, programType: 'CASH_ASSISTANCE',
    grantAmount: 1000, budgetAmount: 10000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.id, reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const date = new Date();
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'App test event', distributionDate: date,
    startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T09:00Z'), slotDurationMinutes: 60, location: 'Test hall', barangayId,
    status: 'OPEN', deliveryMode: 'SIMULATED_WALLET' } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: 'Fixture', location: 'Test hall',
    slotStart: date, slotEnd: new Date(+date + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount: 1000, allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: 1 } });

  // Phone: the sign-up barangay list, registration and SMS code, exactly as the sign-up screens call them.
  assert.ok((await api.getBarangays()).some((item) => item.id === barangayId));
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const session = await api.verifyOtp(contactNumber, 'register', registered.developmentOtp);
  const token = session.accessToken;
  assert.equal(session.beneficiary.linkStatus, 'PENDING');
  assert.equal(api.isLinked(session.beneficiary), false);
  let link = await api.getOfficeLink(token);
  assert.equal(link.status, 'pending', 'Verifying the code sent the registration to the office.');
  await assert.rejects(api.getBeneficiaryOverview(token), (error) => error.status === 409 && error.code === 'LINK_REQUIRED');

  // Office staff send it back, the person corrects the address, and staff then link it.
  const account = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
  const review = `/mobile-account-requests/${account.linkId}`;
  await staffCall(`${review}/decision`, admin.token, { decision: 'REJECT', revision: 1, note: 'Please write your full street address.' });
  link = await api.getOfficeLink(token);
  assert.equal(link.status, 'rejected');
  assert.equal(link.reviewNote, 'Please write your full street address.');
  const corrected = await api.updateProfile(token, { firstName: 'Maria', middleName: null, lastName: 'Sample', address: '12 Sample Street, Purok 3', barangayId });
  assert.equal(corrected.linkStatus, 'PENDING', 'A correction resends the same request.');
  // The office links only after the registration request brings the photo ID and a live selfie, and the selfie
  // matches. The face service is a local fixture that reports a live match.
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://face-fixture.invalid/represent') return transport(url, options);
    return Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] });
  });
  const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
  const photo = (name) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) });
  const sent = await api.submitIntake(token, { kind: 'REGISTRATION', photoIdIndex: 0, selfie: photo('selfie.jpg'),
    details: { firstName: 'Maria', middleName: null, lastName: 'Sample', birthDate: '1990-01-12', sex: 'FEMALE', address: '12 Sample Street, Purok 3', sitioPurok: null, barangayId },
    documents: [{ documentType: 'VALID_ID', file: photo('id-front.jpg') }] });
  const check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, admin.token, { revision: sent.revision, beneficiaryId });
  assert.equal(check.result, 'MATCHED');
  const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
  await staffCall(`${review}/decision`, admin.token, { decision: 'LINK', revision, intakeRevision: check.revision, beneficiaryId, confirmedIdentity: true, note: 'Compared the fixture record.' });
  await startAtSelfieReview(prisma, { accountId: account.linkId });
  link = await api.getOfficeLink(token);
  assert.equal(link.status, 'linked');
  assert.equal(link.profile.id, beneficiaryId);
  assert.equal(link.profile.identityStatus, 'REQUIRED');
  assert.equal((await api.getBeneficiaryOverview(token)).nextSchedule.distributionId, distributionId);
  await assert.rejects(api.issueClaimPass(token), (error) => error.status === 403 && error.code === 'IDENTITY_APPROVAL_REQUIRED');

  // Identity: photo ID, consent, selfie.
  const idPhoto = new Blob([jpeg], { type: 'image/jpeg' });
  const document = await api.uploadDocument(token, { uri: 'blob:id', name: 'id-front.jpg', size: jpeg.length, file: idPhoto }, 'valid_id');
  const biometrics = await api.getBiometrics(token);
  const consented = await api.giveBiometricConsent(token, { consentVersion: biometrics.policy.version, retentionUntil: biometrics.policy.retentionUntil, expectedConsentId: null });
  const identity = await api.submitIdentity(token, { documentId: document.id, consentId: consented.consent.id,
    selfie: { uri: 'blob:selfie', name: 'selfie.jpg', type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) } });
  assert.ok(['MATCHED', 'APPROVED'].includes(identity.identityStatus), identity.identityStatus);
  assert.equal((await api.getCurrentBeneficiary(token)).identityStatus, identity.identityStatus);

  // Older backends: staff accept the ID and an administrator approves the identity. With proposal 14 the
  // matching selfie has already verified it.
  if (identity.identityStatus === 'MATCHED') {
    await staffCall(`/beneficiaries/${beneficiaryId}/documents/${document.id}/review`, admin.token, { decision: 'ACCEPTED' });
    const approved = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
    await staffCall(`${review}/identity`, admin.token, { decision: 'APPROVE', revision: approved.revision, note: 'Reviewed the matching fixture ID.' });
  }
  const me = await api.getCurrentBeneficiary(token);
  assert.equal(me.identityStatus, 'APPROVED');
  assert.equal(me.isVerified, true);

  // The QR pass the phone shows is the one the staff web app's scanner previews and verifies.
  const pass = await api.issueClaimPass(token);
  assert.match(pass.claimCode, /^gya1_/);
  assert.equal(pass.schedule.distributionId, distributionId);
  const claims = `/distributions/${distributionId}/claims/`;
  const preview = await staffCall(`${claims}preview-qr`, dswd.token, { token: pass.claimCode });
  assert.equal(Number(preview.amount), 1000);
  const verified = await staffCall(`${claims}verify-qr`, dswd.token, { token: pass.claimCode }, randomUUID());
  assert.equal(verified.walletTransactionCreated, true);
  const wallet = await api.getWalletOverview(token);
  assert.equal(wallet.wallet.balance, 1000);
  assert.equal(wallet.transactions[0].reference, verified.ledgerReference);

  // The open pass screen learns of the scan from the claim record (format.scannedClaim), and the used pass is not
  // offered again.
  const format = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/format.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: format, Intl });
  const cashClaim = format.scannedClaim(wallet, distributionId);
  assert.equal(cashClaim.status, 'claimed');
  assert.equal(format.formatClaimStatus(cashClaim.status, (en) => en, cashClaim.deliveryMode), 'Claimed');
  await assert.rejects(api.issueClaimPass(token), (error) => error.code === 'CLAIM_PASS_UNAVAILABLE', 'A released allocation leaves no schedule for a pass');
  // Staff side sees the same claim on the event.
  assert.equal((await prisma.claim.findUniqueOrThrow({ where: { beneficiaryId_distributionId: { beneficiaryId, distributionId } } })).claimStatus, 'CLAIMED');

  // A relief-goods event later the same day: the scan only verifies the claim; a facilitator then records the release.
  const later = new Date(+date + 2 * 3_600_000);
  const goods = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'App goods event',
    distributionDate: later, startTime: new Date('1970-01-01T10:00Z'), endTime: new Date('1970-01-01T11:00Z'), slotDurationMinutes: 60,
    location: 'Goods hall', barangayId, status: 'OPEN', deliveryMode: 'PHYSICAL_GOODS', packageName: 'Relief pack', packageUnit: 'pack', packageQuantity: 1 } });
  const goodsSlot = await prisma.distributionSlot.create({ data: { distributionId: goods.distributionId, sessionId: randomUUID(), sessionLabel: 'Fixture',
    location: 'Goods hall', slotStart: later, slotEnd: new Date(+later + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId: goods.distributionId, enrollmentId, beneficiaryId, amount: 500,
    allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId: goods.distributionId, beneficiaryId, slotId: goodsSlot.slotId, queueNumber: 1 } });
  const goodsPass = await api.issueClaimPass(token);
  assert.equal(goodsPass.schedule.distributionId, goods.distributionId, 'The next pass is for the next event, not the claimed one');
  assert.notEqual(goodsPass.claimCode, pass.claimCode);
  const goodsClaims = `/distributions/${goods.distributionId}/claims/`;
  await staffCall(`${goodsClaims}preview-qr`, dswd.token, { token: goodsPass.claimCode });
  // The web scanner sends the decoded text as it is, after trimming; the pass is one line of text.
  assert.equal(goodsPass.claimCode, goodsPass.claimCode.trim());
  const goodsVerified = await staffCall(`${goodsClaims}verify-qr`, dswd.token, { token: goodsPass.claimCode }, randomUUID());
  let records = await api.getWalletOverview(token);
  const verifiedGoods = format.scannedClaim(records, goods.distributionId);
  assert.equal(verifiedGoods.status, 'verified', 'Scanned, waiting for release');
  assert.equal(verifiedGoods.releasedAt, null);
  assert.equal(format.formatClaimStatus(verifiedGoods.status, (en) => en, verifiedGoods.deliveryMode), 'Verified · awaiting release');
  const facilitator = await staff('BARANGAY_FACILITATOR');
  await staffCall(`${goodsClaims}${goodsVerified.claim.claimId}/release`, facilitator.token, { evidenceType: 'OTHER', evidenceReference: 'SYNTHETIC-1',
    notes: 'Synthetic app test; nothing was handed over.', beneficiaryAcknowledged: true, releasedQuantity: 1 }, randomUUID());
  records = await api.getWalletOverview(token);
  const released = format.scannedClaim(records, goods.distributionId);
  assert.equal(released.status, 'claimed');
  assert.equal(released.deliveryMode, 'physical_goods');
  assert.deepEqual({ ...released.package }, { name: 'Relief pack', unit: 'pack', quantity: 1 });
  assert.ok(released.releasedAt);
  assert.equal(format.formatClaimStatus(released.status, (en) => en, released.deliveryMode), 'Received');
  assert.deepEqual(records.claims.map((claim) => claim.distributionId).sort(), [distributionId, goods.distributionId].sort(), 'History lists both events');
  assert.equal(records.wallet.balance, 1000, 'Goods never become wallet credit');
  assert.ok(Array.isArray(await api.getNotifications(token)));

  // Logging out ends the session on the server too.
  await api.logout(token);
  await assert.rejects(api.getWalletOverview(token), (error) => error.status === 401);
});
