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

// The target flow on the shared staff backend: the beneficiary registers their face on the phone, the facilitator's
// existing face check (claims/verify-biometric) matches it, the QR scan and the release follow as on the web app, and
// the phone hears "released" live and gets a phone alert. Also: another person's face fails, a released QR is refused,
// and chatbot history follows the account across phones.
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

test('a face registered on the phone is matched by the facilitator, the QR and release follow, and the phone hears it live', {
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

  // The face service: real processor mode, answered locally from the image's person byte.
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://face-fixture.invalid/represent') return transport(url, options);
    const bytes = new Uint8Array(await options.body.get('img').arrayBuffer());
    if (bytes[17] === 0xee && options.body.get('anti_spoofing') === 'true') return Response.json({ detail: 'Spoof detected' }, { status: 400 });
    return Response.json({ results: [{ embedding: embedding(bytes[16]), is_real: true }] });
  });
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

  // The beneficiary (person 7): signed up, linked, photo ID and live selfie matched; the Admin has not approved yet.
  const person = { firstName: 'Faye', middleName: '', lastName: 'Facecheck', birthDate: '1990-02-03', sex: 'female', address: '1 Face Street', barangayId };
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  await api.changePassword(token, { newPassword: 'Facecheck2026' });
  const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person });
  const profile = await api.getCurrentBeneficiary(token);
  assert.ok(profile.serverFeatures.includes('face_enrollment') && profile.serverFeatures.includes('chat_history'));
  api.setServerFeatures(profile.serverFeatures);
  const idPhoto = photo(7);
  const document = await api.uploadDocument(token, { uri: 'blob:id', name: 'id.jpg', size: idPhoto.length, file: new Blob([idPhoto], { type: 'image/jpeg' }) }, 'valid_id');
  const policy = (await api.getBiometrics(token)).policy;
  const consent = await api.giveBiometricConsent(token, { consentVersion: policy.version, retentionUntil: policy.retentionUntil, expectedConsentId: null });
  // 1. Before the identity is approved, the phone cannot register a face.
  assert.deepEqual({ ...(await api.getBiometrics(token)).selfEnrollment }, { available: false, reason: 'IDENTITY_APPROVAL_REQUIRED' });
  await assert.rejects(api.registerFaceForPickup(token, file('face.jpg', photo(7))), { code: 'IDENTITY_APPROVAL_REQUIRED' });
  // Backends with proposal 14 verify a matching selfie at once; older ones wait for the Admin.
  const selfieResult = (await api.submitIdentity(token, { documentId: document.id, consentId: consent.consent.id, selfie: file('selfie.jpg', photo(7)) })).identityStatus;
  assert.ok(['MATCHED', 'APPROVED'].includes(selfieResult), selfieResult);
  const login = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
  if (selfieResult === 'MATCHED') {
    await staffCall(`/beneficiaries/${beneficiaryId}/documents/${document.id}/review`, admin.token, { body: { decision: 'ACCEPTED' } });
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: login.linkId } });
    await staffCall(`/mobile-account-requests/${login.linkId}/identity`, admin.token, { body: { decision: 'APPROVE', revision, note: 'Synthetic.' } });
  }
  assert.deepEqual((({ available, reason }) => ({ available, reason }))((await api.getBiometrics(token)).selfEnrollment ), { available: true, reason: null }, 'Newer servers add what the selfie is compared with (reference)');

  // 2. A spoof (no live face) and another person's face are refused, and nothing is stored.
  await assert.rejects(api.registerFaceForPickup(token, file('spoof.jpg', photo(7, { spoof: true }))), { code: 'BIOMETRIC_LIVENESS_FAILED' });
  await assert.rejects(api.registerFaceForPickup(token, file('other.jpg', photo(9))), { code: 'FACE_ID_MISMATCH' });
  assert.equal(await prisma.biometricData.count({ where: { beneficiaryId } }), 0);

  // 3. The beneficiary's own live face matches the accepted ID: one encrypted profile, self-enrolled, audited.
  const enrolled = await api.registerFaceForPickup(token, file('face.jpg', photo(7)));
  assert.equal(enrolled.biometrics.profile.status, 'enrolled');
  assert.equal(enrolled.biometrics.profile.selfEnrolled, true);
  assert.equal(enrolled.biometrics.profile.processorCompatible, true);
  assert.equal(enrolled.duplicateReview.required, false);
  const stored = await prisma.biometricData.findUniqueOrThrow({ where: { beneficiaryId } });
  assert.deepEqual([stored.selfEnrolled, stored.enrolledById, stored.dataStatus, stored.livenessPassed], [true, null, 'ACTIVE', true]);
  const audit = await prisma.auditLog.findFirst({ where: { action: 'BIOMETRIC_PROFILE_ENROLLED', recordId: stored.biometricId } });
  assert.deepEqual([audit.actorType, audit.userId, audit.details.selfEnrolled], ['BENEFICIARY', null, true]);
  await assert.rejects(api.registerFaceForPickup(token, file('again.jpg', photo(7))), { code: 'BIOMETRIC_PROFILE_ALREADY_EXISTS' });

  // A pickup that checks QR and face, for an approved program, opened by the admin.
  const now = Date.now();
  const program = await prisma.program.create({ data: { programName: `Face program ${suffix}`, programCode: `F${suffix}`, programType: 'FOOD_ASSISTANCE',
    grantAmount: 500, budgetAmount: 100000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.id,
    reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'Face check pickup',
    distributionDate: new Date(now), startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
    location: 'Covered Court', barangayId, status: 'DRAFT', deliveryMode: 'PHYSICAL_GOODS', verificationRequirement: 'QR_AND_BIOMETRIC',
    packageName: 'Food pack', packageUnit: 'pack', packageQuantity: 1 } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: 'A', location: 'Covered Court',
    slotStart: new Date(now - 600_000), slotEnd: new Date(now + 3 * 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount: 500, allocationStatus: 'ALLOCATED',
    allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: 4 } });
  await staffCall(`/distributions/${distributionId}/open`, admin.token, { body: {} });

  // The phone: live updates on, phone alerts registered.
  const live = await new Promise((resolve, reject) => {
    const socket = connectSocket(`${origin}/mobile`, { transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
    sockets.push(socket);
    const updates = [];
    socket.on('beneficiary.updated', (envelope) => updates.push(envelope.data));
    socket.on('realtime.ready', () => resolve({ updates }));
    socket.on('connect_error', reject);
  });
  const pushToken = `ExponentPushToken[face${suffix}]`;
  await api.registerPushDevice(token, { token: pushToken, platform: 'android', language: 'en' });
  const pass = await api.issueClaimPass(token, distributionId);

  // 4. The facilitator's face check: another person's face does not match; the beneficiary's own face does.
  const faceCheck = (bytes) => {
    const form = new FormData();
    form.append('faceCapture', new Blob([bytes], { type: 'image/jpeg' }), 'capture.jpg');
    form.append('beneficiaryId', beneficiaryId);
    return staffRequest(`/distributions/${distributionId}/claims/verify-biometric`, facilitator.token, { form, key: randomUUID() });
  };
  const stranger = await faceCheck(photo(9));
  assert.equal(stranger.status, 422);
  assert.equal(stranger.error.code, 'BIOMETRIC_NO_MATCH');
  const matched = await faceCheck(photo(7));
  assert.ok(matched.ok, JSON.stringify(matched.error));

  // 5. Then the QR, as the web scanner does, and the release with the handover evidence.
  const verified = await staffCall(`/distributions/${distributionId}/claims/verify-qr`, facilitator.token, { body: { token: pass.claimCode }, key: randomUUID() });
  assert.equal(verified.claim.claimStatus, 'VERIFIED');
  const claimId = verified.claim.claimId;
  await staffCall(`/distributions/${distributionId}/claims/${claimId}/release`, facilitator.token, { body: {
    evidenceType: 'SIGNED_ACKNOWLEDGEMENT', evidenceReference: `ACK-${suffix}`, beneficiaryAcknowledged: true, releasedQuantity: 1 }, key: randomUUID() });

  // 6. The phone hears it live, its records say claimed with a receipt, and one phone alert is sent.
  const deadline = Date.now() + 5_000;
  while (!live.updates.some((update) => update.type === 'ASSISTANCE_RELEASED') && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(live.updates.some((update) => update.type === 'ASSISTANCE_RELEASED' && update.claimId === claimId), JSON.stringify(live.updates));
  const wallet = await api.getWalletOverview(token);
  const claim = wallet.claims.find((item) => item.id === claimId);
  assert.equal(claim.status, 'claimed');
  assert.ok(claim.receipt?.number);
  assert.equal((wallet.pickups ?? []).some((item) => item.distributionId === distributionId), false, 'the pickup left the list');
  const sent = [];
  await dispatchMobilePushes({ sender: async (messages) => { sent.push(...messages); return messages.map(() => ({ ok: true, ticketId: randomUUID() })); } });
  const alerts = sent.filter((message) => message.to === pushToken);
  assert.ok(alerts.length >= 1, 'a phone alert is sent for the release');
  const releaseNotice = await prisma.notification.findFirstOrThrow({ where: { beneficiaryId, notificationType: 'ASSISTANCE_RELEASED' }, orderBy: { createdAt: 'desc' } });
  assert.ok(alerts.some((message) => message.data?.notificationId === releaseNotice.notificationId), 'the alert is for the release notice');

  // 7. The released QR is no longer valid: no new pass, and the old code is refused.
  await assert.rejects(api.issueClaimPass(token, distributionId));
  const reused = await staffRequest(`/distributions/${distributionId}/claims/verify-qr`, facilitator.token, { body: { token: pass.claimCode }, key: randomUUID() });
  assert.equal(reused.ok, false);
  assert.ok([404, 409].includes(reused.status), JSON.stringify(reused));

  // 8. Re-enrollment replaces the same profile (for example after it expired).
  await prisma.biometricData.update({ where: { beneficiaryId }, data: { dataStatus: 'EXPIRED' } });
  assert.equal((await api.getBiometrics(token)).profile.status, 'expired');
  const renewed = await api.registerFaceForPickup(token, file('renew.jpg', photo(7)), { reenroll: true });
  assert.equal(renewed.biometrics.profile.status, 'enrolled');
  assert.equal(await prisma.biometricData.count({ where: { beneficiaryId } }), 1);

  // 9. Chatbot: asked on one phone, the history and the hand-off to staff show on another phone of the same account.
  await api.askAssistant(token, [{ role: 'user', text: 'When is my pickup?' }], 'en');
  const secondPhone = (await api.passwordLogin(contactNumber, 'Facecheck2026')).accessToken;
  const history = await api.getAssistantMessages(secondPhone);
  assert.equal(history[0].text, 'When is my pickup?');
  assert.ok(history.some((message) => message.role === 'assistant'), 'the automated answer is kept');
  const handed = await api.escalateOfficeChat('en', secondPhone);
  assert.equal(handed.isEscalated, true);
  assert.equal((await api.currentOfficeChat(token)).session.status, 'ESCALATED');
  const owned = await prisma.chatbotSession.findMany({ where: { mobileAccountId: login.accountId } });
  assert.equal(owned.length, 1);
  assert.equal(owned[0].accessTokenHash, null, 'an account-owned chat needs no device token');
  // Another account cannot read it.
  const otherNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const other = await api.registerBeneficiary({ ...person, firstName: 'Otto', contactNumber: otherNumber });
  const otherToken = (await api.verifyOtp(otherNumber, 'register', other.developmentOtp)).accessToken;
  await assert.rejects(fetch(`${base}/mobile/beneficiaries/me/chat/sessions/${owned[0].sessionId}`, { headers: { Authorization: `Bearer ${otherToken}` } })
    .then(async (response) => { if (!response.ok) throw Object.assign(new Error('refused'), { status: response.status }); }), { status: 404 });
  await api.clearAssistantMessages(secondPhone);
  assert.equal((await api.getAssistantMessages(token)).length, 0);
});
