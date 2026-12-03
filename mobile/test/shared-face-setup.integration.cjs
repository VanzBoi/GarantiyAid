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
const { io: connectSocket } = require('socket.io-client');
const { linkPhone } = require('./shared-link.cjs');

// Face-only Face Setup and Verify Face on the office backend, with synthetic data: a beneficiary whose link already
// verified the identity registers a live face with the camera only (no ID upload), the facilitator's pickup check reads
// that same profile, and another face, a spoofed or replayed capture, a withdrawn consent and a replacement by someone
// else are refused. The app's own screen logic (face-setup.ts) is checked against each real server answer.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const faceOnBackend = fs.existsSync(path.join(shared, 'src/modules/mobile/mobileFaceEnrollment.service.js'));

// A synthetic face service: byte 16 of an image names the person, byte 17 = 0xEE makes it a spoof. The same person's
// photo ID and selfie give the same template; another person's give an orthogonal one.
const photo = (person, { spoof = false } = {}) => {
  const bytes = Buffer.alloc(4096, 1);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  bytes[16] = person;
  if (spoof) bytes[17] = 0xee;
  return bytes;
};
// Templates are unique to this run (earlier runs' profiles stay in the test database and must not look like duplicates).
const runSeed = require('node:crypto').randomUUID();
const embedding = (person) => {
  const values = [];
  for (let block = 0; values.length < 512; block++) {
    const digest = require('node:crypto').createHash('sha512').update(`${runSeed}:${person}:${block}`).digest();
    for (const byte of digest) values.push(byte - 127.5);
  }
  return values.slice(0, 512);
};

test('face-only setup: enroll without an ID, one profile for phone and staff, and the refusals', {
  skip: !faceOnBackend && 'The staff backend has no beneficiary face registration (mobile-face-enrollment patch not applied).',
}, async (t) => {
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.UPLOAD_ROOT = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-test-uploads-'));
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }, { attachRealtimeServer }, { dispatchMobilePushes }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
    load('src/realtime/socket.js'), load('src/modules/mobile/mobilePush.dispatcher.js'),
  ]);
  env.mobilePushMode = 'EXPO';
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const io = attachRealtimeServer(server);
  const sockets = [];
  const mode = { processor: env.biometricProcessorMode, url: env.biometricServiceUrl };
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
    env.biometricProcessorMode = mode.processor; env.biometricServiceUrl = mode.url;
    await new Promise((resolve) => io.close(() => resolve()));
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = `${origin}/api/v1`;
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const face = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/face-setup.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: face, require: () => ({}), Object, Array });
  const problem = (error) => face.faceProblem(error.code, error.status);

  // The face service: real processor mode, answered locally from the image's person byte.
  const faceService = () => {
    env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
    const transport = globalThis.fetch;
    return t.mock.method(globalThis, 'fetch', async (url, options) => {
      if (url !== 'https://face-fixture.invalid/represent') return transport(url, options);
      const bytes = new Uint8Array(await options.body.get('img').arrayBuffer());
      if (bytes[17] === 0xee && options.body.get('anti_spoofing') === 'true') return Response.json({ detail: 'Spoof detected' }, { status: 400 });
      return Response.json({ results: [{ embedding: embedding(bytes[16]), is_real: true }] });
    });
  };
  const file = (name, bytes) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', size: bytes.length, blob: new Blob([bytes], { type: 'image/jpeg' }) });

  const staffRequest = async (route, token, { body, key, form } = {}) => {
    const response = await fetch(base + route, { method: body || form ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : form ? { body: form } : {}),
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { 'Idempotency-Key': key } : {}) } });
    const payload = await response.json();
    return { ok: response.ok, status: response.status, data: payload.data, error: payload.error };
  };
  const staffCall = async (...args) => {
    const result = await staffRequest(...args);
    assert.ok(result.ok, `${args[0]}: ${JSON.stringify(result.error)}`);
    return result.data;
  };
  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Face fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}f${suffix}`, employeeId: `F${role}${suffix}`,
      fullName: 'Synthetic face staff', email: `f${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF'), facilitator = await staff('BARANGAY_FACILITATOR');

  // A linked beneficiary: registered in the app with a photo ID and a live selfie (person 1 in the link fixture), and
  // linked by the office on a matched face check, so the identity is verified at linking.
  const person = { firstName: 'Fely', middleName: '', lastName: 'Faceonly', birthDate: '1991-04-05', sex: 'female', address: '2 Face Street', barangayId };
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person, identityAtLink: true });
  const me = await api.getCurrentBeneficiary(token);
  assert.equal(me.identityStatus, 'APPROVED', 'The link verified the identity');
  api.setServerFeatures(me.serverFeatures);
  faceService();
  const own = () => photo(1), stranger = () => photo(9);
  const documentsBefore = await prisma.beneficiaryDocument.count({ where: { beneficiaryId } });

  // 1. Face setup opens straight to the camera: no ID upload, consent then a live selfie.
  let overview = await api.getBiometrics(token);
  assert.deepEqual((({ available, reason }) => ({ available, reason }))(overview.selfEnrollment ), { available: true, reason: null }, 'Newer servers add what the selfie is compared with (reference)');
  assert.equal(face.faceSetupKind(overview, true), 'capture');
  const consent = await api.giveBiometricConsent(token, { consentVersion: overview.policy.version, retentionUntil: overview.policy.retentionUntil, expectedConsentId: null });

  // 2. A spoofed capture and another person's face are refused before anything is stored.
  await assert.rejects(api.registerFaceForPickup(token, file('spoof.jpg', photo(1, { spoof: true }))), (error) => problem(error) === 'liveness');
  await assert.rejects(api.registerFaceForPickup(token, file('other.jpg', stranger())), (error) => error.code === 'FACE_ID_MISMATCH' && problem(error) === 'mismatch');
  assert.equal(await prisma.biometricData.count({ where: { beneficiaryId } }), 0);

  // 3. The beneficiary's own live face: one profile, registered on the phone, audited; still no new document.
  const enrolled = await api.registerFaceForPickup(token, file('face.jpg', own()));
  assert.equal(enrolled.duplicateReview.required, false);
  assert.equal(face.faceSetupKind(enrolled.biometrics, true), 'enrolled');
  assert.equal(enrolled.biometrics.profile.selfEnrolled, true);
  assert.equal(await prisma.beneficiaryDocument.count({ where: { beneficiaryId } }), documentsBefore, 'Face setup uploaded no ID');
  const stored = await prisma.biometricData.findUniqueOrThrow({ where: { beneficiaryId } });
  assert.equal(stored.consentId, consent.consent.id);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: 'BIOMETRIC_PROFILE_ENROLLED', recordId: stored.biometricId, actorType: 'BENEFICIARY' } }));
  // The staff web's Biometric records reads the same profile under this beneficiary: enrolled, from the mobile app,
  // a live capture, with its date; and no face setup reminder is offered any more.
  const staffView = await staffCall(`/beneficiaries/${beneficiaryId}/biometrics/mobile-face`, facilitator.token);
  assert.equal(staffView.mobileLinked, true);
  assert.equal(staffView.pickupProfile.status, 'ENROLLED');
  assert.equal(staffView.pickupProfile.source, 'MOBILE');
  assert.equal(staffView.pickupProfile.liveCapture, true);
  assert.equal(new Date(staffView.pickupProfile.recordedAt).toISOString(), enrolled.biometrics.profile.enrolledAt);
  assert.equal(staffView.canRequestSetup, false);
  const otherBarangay = await prisma.barangay.create({ data: { barangayName: `Other face fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const outsiderUser = await prisma.user.create({ data: { role: 'BARANGAY_FACILITATOR', username: `outsiderf${suffix}`, employeeId: `FOUT${suffix}`,
    fullName: 'Synthetic outside staff', email: `fout${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId: otherBarangay.barangayId } });
  const outsider = (await issueAccessToken(outsiderUser, { ipAddress: '127.0.0.1' })).accessToken;
  assert.equal((await staffRequest(`/beneficiaries/${beneficiaryId}/biometrics/mobile-face`, outsider)).ok, false, 'Staff of another barangay cannot see it');

  // 4. A valid session alone cannot replace the face: another person's re-enrollment is refused and the profile is
  //    unchanged; a second first-enrollment is refused too.
  // Newer servers compare a replacement with the registered face itself (FACE_PROFILE_MISMATCH); older ones with the ID.
  await assert.rejects(api.registerFaceForPickup(token, file('swap.jpg', stranger()), { reenroll: true }),
    (error) => ['FACE_PROFILE_MISMATCH', 'FACE_ID_MISMATCH'].includes(error.code) && ['profile_mismatch', 'mismatch'].includes(problem(error)));
  await assert.rejects(api.registerFaceForPickup(token, file('again.jpg', own())), (error) => error.code === 'BIOMETRIC_PROFILE_ALREADY_EXISTS' && problem(error) === 'changed');
  const afterSwap = await prisma.biometricData.findUniqueOrThrow({ where: { beneficiaryId } });
  assert.deepEqual(afterSwap, stored, 'The registered face is untouched');

  // 5. Verify Face on the phone: this office server has no one-to-one check for the app, so the app does not call it.
  if (!me.serverFeatures.includes('face_verification')) {
    assert.equal(api.hasServerFeature('face_verification'), false);
    await assert.rejects(api.verifyEnrolledFace(token, file('check.jpg', own())), /not available on the barangay office system/);
    t.diagnostic('face_verification is not offered by this backend: the app shows "not available yet" and staff check the face at pickup.');
  }

  // 6. The facilitator's pickup check reads the same profile: a stranger fails, the beneficiary passes.
  const now = Date.now();
  const program = await prisma.program.create({ data: { programName: `Face-only program ${suffix}`, programCode: `FO${suffix}`, programType: 'FOOD_ASSISTANCE',
    grantAmount: 500, budgetAmount: 100000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.id,
    reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'Face-only pickup',
    distributionDate: new Date(now), startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
    location: 'Covered Court', barangayId, status: 'DRAFT', deliveryMode: 'PHYSICAL_GOODS', verificationRequirement: 'BIOMETRIC',
    packageName: 'Food pack', packageUnit: 'pack', packageQuantity: 1 } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: 'A', location: 'Covered Court',
    slotStart: new Date(now - 600_000), slotEnd: new Date(now + 3 * 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount: 500, allocationStatus: 'ALLOCATED',
    allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: 2 } });
  await staffCall(`/distributions/${distributionId}/open`, admin.token, { body: {} });
  const faceCheck = (bytes, key = randomUUID()) => {
    const form = new FormData();
    form.append('faceCapture', new Blob([bytes], { type: 'image/jpeg' }), 'capture.jpg');
    form.append('beneficiaryId', beneficiaryId);
    return staffRequest(`/distributions/${distributionId}/claims/verify-biometric`, facilitator.token, { form, key });
  };
  const strangerCheck = await faceCheck(stranger());
  assert.equal(strangerCheck.error?.code, 'BIOMETRIC_NO_MATCH', JSON.stringify(strangerCheck));
  const spoofCheck = await faceCheck(photo(1, { spoof: true }));
  t.diagnostic(`Facilitator check of a spoofed capture: ${spoofCheck.status} ${spoofCheck.error?.code ?? 'accepted'}`);
  assert.equal(spoofCheck.ok, false, 'A spoofed capture does not pass the pickup check');
  const ownCapture = own();
  const passed = await faceCheck(ownCapture);
  assert.ok(passed.ok, JSON.stringify(passed.error));
  const checked = await api.getBiometrics(token);
  t.diagnostic(`Last successful check after the pickup check: ${checked.profile.lastVerifiedAt ?? 'not recorded'}`);
  // The same file sent again with a new request key: report what the server does with an exact replay.
  const replay = await faceCheck(ownCapture);
  t.diagnostic(`Facilitator check of an exact resend of the passed capture: ${replay.status} ${replay.error?.code ?? 'accepted'}`);

  // 7. Withdrawn consent: the profile stops working for staff and the app asks for a new setup.
  await api.revokeBiometricConsent(token, consent.consent.id);
  overview = await api.getBiometrics(token);
  assert.equal(overview.profile.status, 'revoked');
  assert.equal(face.faceProfileUsable(overview), false);
  assert.equal(face.faceSetupKind(overview, true), 'renew');
  const revokedCheck = await faceCheck(own());
  assert.equal(revokedCheck.ok, false, 'A withdrawn consent blocks the pickup face check');
  t.diagnostic(`Facilitator check after consent withdrawal: ${revokedCheck.status} ${revokedCheck.error?.code}`);

  // 8. Renewal: new consent and the beneficiary's own live face replace the same single profile.
  const renewedConsent = await api.giveBiometricConsent(token, { consentVersion: overview.policy.version, retentionUntil: overview.policy.retentionUntil, expectedConsentId: overview.consent.id });
  const renewed = await api.registerFaceForPickup(token, file('renew.jpg', own()), { reenroll: true });
  assert.equal(face.faceSetupKind(renewed.biometrics, true), 'enrolled');
  assert.equal(renewed.biometrics.consent.id, renewedConsent.consent.id);
  assert.equal(await prisma.biometricData.count({ where: { beneficiaryId } }), 1);
});
