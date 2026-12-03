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

// One signed-in phone session, kept from before the office links it until staff scan its QR. The pass must follow the
// server each time it is asked for, and with several appointments it must be for the one that uses QR.
test('the same session gets its QR pass after staff link, approve and open the event, for the QR appointment', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.UPLOAD_ROOT = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-test-uploads-'));
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'),
  ]);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const staffCall = async (route, token, body, key) => {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) } });
    const payload = await response.json();
    assert.ok(response.ok, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Refresh fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const admin = await prisma.user.create({ data: { role: 'SYSTEM_ADMIN', username: `refresh${suffix}`, employeeId: `RF${suffix}`, fullName: 'Synthetic reviewer',
    email: `refresh${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
  const adminToken = (await issueAccessToken(admin, { ipAddress: '127.0.0.1' })).accessToken;
  const person = { firstName: 'Rosa', middleName: '', lastName: 'Refresh', birthDate: '1988-05-06', sex: 'female', address: '3 Test Lane', barangayId };

  // The phone signs up and keeps this one session throughout.
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  await assert.rejects(api.issueClaimPass(token), (error) => error.code === 'LINK_REQUIRED', 'Before the link');

  // Staff link it (registration request, face check, LINK). The same session now reads as linked, and the pass waits
  // for identity approval.
  const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person });
  assert.equal((await api.getCurrentBeneficiary(token)).linkStatus, 'LINKED');
  await assert.rejects(api.issueClaimPass(token), (error) => error.code === 'IDENTITY_APPROVAL_REQUIRED', 'Linked, identity not approved');

  // Identity: the phone sends ID, consent and selfie; staff accept the ID and approve. (Face fixture as in linkPhone.)
  const { env } = await load('src/config/env.js');
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => url === 'https://face-fixture.invalid/represent'
    ? Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] }) : transport(url, options));
  const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
  const document = await api.uploadDocument(token, { uri: 'blob:id', name: 'id.jpg', size: jpeg.length, file: new Blob([jpeg], { type: 'image/jpeg' }) }, 'valid_id');
  const policy = (await api.getBiometrics(token)).policy;
  const consent = await api.giveBiometricConsent(token, { consentVersion: policy.version, retentionUntil: policy.retentionUntil, expectedConsentId: null });
  // Backends with proposal 14 verify a matching selfie at once; older ones wait for the Admin.
  const selfie = await api.submitIdentity(token, { documentId: document.id, consentId: consent.consent.id,
    selfie: { uri: 'blob:selfie', name: 'selfie.jpg', type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) } });
  if (selfie.identityStatus === 'MATCHED') {
    await staffCall(`/beneficiaries/${beneficiaryId}/documents/${document.id}/review`, adminToken, { decision: 'ACCEPTED' });
    const account = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
    await staffCall(`/mobile-account-requests/${account.linkId}/identity`, adminToken, { decision: 'APPROVE', revision, note: 'Synthetic.' });
  }
  assert.equal((await api.getCurrentBeneficiary(token)).identityStatus, 'APPROVED');
  await assert.rejects(api.issueClaimPass(token), (error) => error.code === 'CLAIM_PASS_UNAVAILABLE', 'Approved, no event yet');

  // Two appointments: an earlier one checked by face only, and a later QR event, both still in draft.
  const program = await prisma.program.create({ data: { programName: `Refresh program ${suffix}`, programCode: `RF${suffix}`, programType: 'RELIEF',
    status: 'ACTIVE', createdById: admin.userId } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.userId,
    reviewedById: admin.userId, reviewedAt: new Date(), status: 'APPROVED' } });
  const event = async (title, hoursFromNow, verificationRequirement) => {
    const start = new Date(Date.now() + hoursFromNow * 3_600_000);
    const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.userId, title,
      distributionDate: start, startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
      location: `${title} hall`, barangayId, status: 'DRAFT', deliveryMode: 'PHYSICAL_GOODS', verificationRequirement,
      packageName: 'Pack', packageUnit: 'pack', packageQuantity: 1 } });
    const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: title, location: `${title} hall`,
      slotStart: start, slotEnd: new Date(+start + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
    await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount: 500, allocationStatus: 'ALLOCATED',
      allocatedById: admin.userId, allocatedAt: new Date() } });
    const { scheduleId } = await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: hoursFromNow + 1 } });
    return { distributionId, scheduleId };
  };
  const faceOnly = await event('Face-check event', 1, 'BIOMETRIC');
  const qrEvent = await event('QR event', 3, 'QR');
  await assert.rejects(api.issueClaimPass(token), (error) => error.code === 'CLAIM_PASS_UNAVAILABLE', 'Draft events give no pass');
  assert.equal((await api.getBeneficiaryOverview(token)).nextSchedule, null);

  // Staff open both events. The overview's next appointment is the face-only one; the pass is for the QR event.
  await prisma.distribution.updateMany({ where: { distributionId: { in: [faceOnly.distributionId, qrEvent.distributionId] } }, data: { status: 'OPEN' } });
  const overview = await api.getBeneficiaryOverview(token);
  assert.equal(overview.nextSchedule.id, faceOnly.scheduleId);
  assert.equal(overview.nextQrSchedule.id, qrEvent.scheduleId);
  const pass = await api.issueClaimPass(token);
  assert.match(pass.claimCode, /^gya1_[A-Za-z0-9_-]{43}$/);
  assert.equal(pass.schedule.id, qrEvent.scheduleId, 'The pass carries the appointment it belongs to');
  assert.equal(pass.schedule.distributionId, qrEvent.distributionId);
  assert.equal((await api.issueClaimPass(token)).claimCode, pass.claimCode, 'Asking again gives the same credential');

  // Staff on the QR event accept it; the face-only event would not.
  const dswd = await prisma.user.create({ data: { role: 'DSWD_STAFF', employeeId: `RD${suffix}`, fullName: 'Synthetic scanner',
    email: `scan${suffix}@example.invalid`, passwordHash: 'fixture-only' } });
  const scanner = (await issueAccessToken(dswd, { ipAddress: '127.0.0.1' })).accessToken;
  const wrongEvent = await fetch(`${base}/distributions/${faceOnly.distributionId}/claims/preview-qr`, { method: 'POST',
    headers: { Authorization: `Bearer ${scanner}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: pass.claimCode }) });
  assert.ok(wrongEvent.status >= 400, 'The pass does not open another event');
  const preview = await staffCall(`/distributions/${qrEvent.distributionId}/claims/preview-qr`, scanner, { token: pass.claimCode });
  assert.equal(preview.beneficiary.beneficiaryId, beneficiaryId);
  const verified = await staffCall(`/distributions/${qrEvent.distributionId}/claims/verify-qr`, scanner, { token: pass.claimCode }, randomUUID());
  assert.equal(verified.claim.claimStatus, 'VERIFIED');
});
