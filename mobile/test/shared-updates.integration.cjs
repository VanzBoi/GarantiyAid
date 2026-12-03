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

// Notifications, phone alerts and live updates need integrations/shared-backend/mobile-beneficiary-updates.patch
// (on top of mobile-wallet-actions.patch). The help chatbot is tested in shared-chatbot.integration.cjs.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const updatesOnBackend = fs.existsSync(path.join(shared, 'src/modules/mobile/mobileUpdates.service.js'));

test('staff decisions reach the app as notices, phone alerts and live updates', {
  skip: !updatesOnBackend && 'The staff backend has no beneficiary updates (mobile-beneficiary-updates.patch not applied).',
}, async (t) => {
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.UPLOAD_ROOT = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-test-uploads-'));
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }, { attachRealtimeServer }, { dispatchMobilePushes }, publishers] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
    load('src/realtime/socket.js'), load('src/modules/mobile/mobilePush.dispatcher.js'), load('src/realtime/publishers.js'),
  ]);
  // Phone alerts on, with a fake push provider: nothing leaves this machine.
  env.mobilePushMode = 'EXPO';
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const io = attachRealtimeServer(server);
  const sockets = [];
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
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
  const staffCall = async (route, token, body, key) => {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) } });
    const payload = await response.json();
    assert.ok(response.ok, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Updates fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}u${suffix}`, employeeId: `U${role}${suffix}`,
      fullName: 'Synthetic updates staff', email: `u${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF');
  const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
  const person = async (firstName) => {
    const details = { firstName, middleName: '', lastName: 'Updates', birthDate: '1990-02-03', sex: 'female', address: '5 Updates Street', barangayId };
    const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
    const registered = await api.registerBeneficiary({ ...details, contactNumber });
    const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
    const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person: details });
    return { token, beneficiaryId, contactNumber };
  };
  const approve = async (owner) => {
    env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
    const transport = globalThis.fetch;
    const face = t.mock.method(globalThis, 'fetch', async (url, options) => url === 'https://face-fixture.invalid/represent'
      ? Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] }) : transport(url, options));
    const document = await api.uploadDocument(owner.token, { uri: 'blob:id', name: 'id.jpg', size: jpeg.length, file: new Blob([jpeg], { type: 'image/jpeg' }) }, 'valid_id');
    const policy = (await api.getBiometrics(owner.token)).policy;
    const consent = await api.giveBiometricConsent(owner.token, { consentVersion: policy.version, retentionUntil: policy.retentionUntil, expectedConsentId: null });
    // Backends with proposal 14 verify a matching selfie at once; older ones wait for the Admin.
    const selfie = await api.submitIdentity(owner.token, { documentId: document.id, consentId: consent.consent.id,
      selfie: { uri: 'blob:selfie', name: 'selfie.jpg', type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) } });
    face.mock.restore();
    if (selfie.identityStatus !== 'MATCHED') return;
    await staffCall(`/beneficiaries/${owner.beneficiaryId}/documents/${document.id}/review`, admin.token, { decision: 'ACCEPTED' });
    const account = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber: owner.contactNumber } });
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
    await staffCall(`/mobile-account-requests/${account.linkId}/identity`, admin.token, { decision: 'APPROVE', revision, note: 'Synthetic.' });
  };
  const ana = await person('Ana'), ben = await person('Ben');

  // The profile says what this server offers; the app then turns on alerts and live updates.
  const profile = await api.getCurrentBeneficiary(ana.token);
  // Servers with the pickup update patch also list "pickup_updates".
  // Later servers add features (pickup_updates, chat_history, face_enrollment); these three are always there.
  assert.ok(['notifications', 'push_device', 'realtime'].every((feature) => profile.serverFeatures.includes(feature)));
  api.setServerFeatures(profile.serverFeatures);

  // Live updates: only a valid beneficiary session connects, and it joins only its own room.
  const live = (token) => new Promise((resolve, reject) => {
    const socket = connectSocket(`${origin}/mobile`, { transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
    sockets.push(socket);
    const updates = [];
    socket.on('beneficiary.updated', (envelope) => updates.push(envelope.data));
    socket.on('realtime.ready', (ready) => resolve({ socket, updates, ready }));
    socket.on('connect_error', reject);
  });
  await assert.rejects(live('gya_mobile_' + 'x'.repeat(43)), (error) => error.data?.code === 'SESSION_EXPIRED');
  const anaLive = await live(ana.token), benLive = await live(ben.token);
  assert.equal(anaLive.ready.linked, true);

  // Phone alerts: registered for this session; the token is never returned.
  const pushToken = `ExponentPushToken[synthetic${suffix}]`;
  const device = await api.registerPushDevice(ana.token, { token: pushToken, platform: 'android', language: 'bs' });
  assert.equal(device.status, 'on');
  assert.equal(JSON.stringify(device).includes('synthetic'), false);

  await approve(ana); await approve(ben);
  const opened = await api.createWallet(ana.token);
  const benWallet = (await api.createWallet(ben.token)).wallet;

  // A schedule published at an open event: notice, live update, and a queued phone alert.
  const program = await prisma.program.create({ data: { programName: `Updates program ${suffix}`, programCode: `UP${suffix}`, programType: 'CASH_ASSISTANCE',
    grantAmount: 1500, budgetAmount: 15000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId: ana.beneficiaryId, programId: program.programId, submittedById: admin.id,
    reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const now = new Date();
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'Updates event',
    distributionDate: now, startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
    location: 'Hall', barangayId, status: 'OPEN', deliveryMode: 'SIMULATED_WALLET' } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: 'U', location: 'Hall',
    slotStart: now, slotEnd: new Date(+now + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId: ana.beneficiaryId, amount: 1500,
    allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  const { scheduleId } = await prisma.schedule.create({ data: { distributionId, beneficiaryId: ana.beneficiaryId, slotId: slot.slotId, queueNumber: 1 } });
  // The same publisher the staff schedule routes call after saving.
  await publishers.publishScheduleUpdated(distributionId, 'CREATED', scheduleId);
  await publishers.publishScheduleUpdated(distributionId, 'CREATED', scheduleId);

  // Staff verify the QR at the wallet-paid event: the credit posts, and the app hears it at once.
  const pass = await api.issueClaimPass(ana.token);
  await staffCall(`/distributions/${distributionId}/claims/verify-qr`, dswd.token, { token: pass.claimCode }, randomUUID());
  await api.sendSimulatedTransfer(ana.token, { recipientWalletNumber: benWallet.walletNumber, amount: 100, requestId: randomUUID() });
  // Ben's application is reviewed through the staff routes: each step is told once.
  const benApplication = await prisma.enrollment.create({ data: { beneficiaryId: ben.beneficiaryId, programId: program.programId, submittedById: admin.id, status: 'PENDING' } });
  await staffCall(`/enrollments/${benApplication.enrollmentId}/start-review`, dswd.token, {});
  await staffCall(`/enrollments/${benApplication.enrollmentId}/request-correction`, dswd.token, { reason: 'Please upload a clearer barangay certificate.' });
  const until = async (check) => { for (let i = 0; i < 50 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 20)); };
  await until(() => anaLive.updates.filter((u) => u.type !== 'MOBILE_ACCOUNT_UPDATED').length >= 3 && benLive.updates.filter((u) => u.type !== 'MOBILE_ACCOUNT_UPDATED').length >= 3);
  // Since team commit 31daa13 a QR check at a wallet-paid event tells the verification and the credit separately.
  // Since team commit c3d13d0 a decision on the account itself (link, identity) also arrives, as MOBILE_ACCOUNT_UPDATED.
  const records = (live) => live.updates.filter((update) => update.type !== 'MOBILE_ACCOUNT_UPDATED');
  assert.deepEqual(records(anaLive).map((update) => update.type), ['SCHEDULE_PUBLISHED', 'CLAIM_VERIFIED', 'BENEFIT_CREDITED_SIMULATED'], 'one notice per event, even when staff save twice');
  assert.equal(records(anaLive)[1].distributionId, distributionId);
  assert.deepEqual(records(benLive).map((update) => update.type), ['TRANSFER_RECEIVED_SIMULATED', 'ENROLLMENT_FOR_VALIDATION', 'ENROLLMENT_NEEDS_CORRECTION'],
    'each person hears only their own records');
  assert.equal(JSON.stringify(anaLive.updates).includes('1500'), false, 'live updates carry no amounts or details');

  // Notification history in the app, in both languages, and marked read.
  const notices = await api.getNotifications(ana.token);
  // The verification and the credit are saved together; their order between themselves is not fixed.
  assert.deepEqual(notices.slice(0, 2).map((notice) => notice.title).sort(), ['Claim identity verified', 'Simulated benefit credit recorded']);
  assert.equal(notices[2].title, 'Claiming schedule available');
  const credit = notices.find((notice) => notice.title === 'Simulated benefit credit recorded');
  assert.equal(credit.titleBs, 'Narekord ang simulated benefit credit');
  assert.equal(notices[2].scheduleId, scheduleId);
  // The schedule and verification notices are read in the app before the alerts go out.
  for (const notice of notices.filter((item) => item !== credit)) assert.equal((await api.markNotificationRead(ana.token, notice.id)).id, notice.id);
  // Since team commit 1160f33 the Admin's identity decision is also a notice.
  assert.deepEqual((await api.getNotifications(ben.token)).map((notice) => notice.title).filter((title) => title !== 'Identity approved'),
    ['Enrollment needs correction', 'Enrollment under review', 'Simulated transfer received']);

  // The phone alert: generic lock-screen text in the chosen language, sent once to the registered device.
  const sent = [];
  const outcome = await dispatchMobilePushes({ sender: async (messages) => { sent.push(...messages); return messages.map(() => ({ ok: true, ticketId: randomUUID() })); } });
  const mine = sent.filter((message) => message.to === pushToken);
  assert.equal(mine.length, 1, 'the other notices were read before sending, so only the credit alert goes out');
  assert.equal(mine[0].data.notificationId, credit.id);
  assert.match(mine[0].body, /bag-ong update/);
  assert.equal(JSON.stringify(mine[0]).includes('1500'), false);
  assert.ok(outcome.sent >= 1);

  // Since team commit b6ee09e, a program change (here: staff pause its applications) tells the people approved in it
  // with a silent refresh, no notice. Active programs cannot be renamed (PROGRAM_NOT_EDITABLE), and a paused one keeps
  // its approved members and pickups, so the card still shows it after reading again.
  if (fs.readFileSync(path.join(shared, 'src/realtime/socket.js'), 'utf8').includes('PROGRAM_UPDATED')) {
    const before = { ana: anaLive.updates.length, ben: benLive.updates.length };
    const noticesBefore = (await api.getNotifications(ana.token)).length;
    const response = await fetch(`${base}/programs/${program.programId}/intake`, { method: 'PATCH', body: JSON.stringify({ action: 'PAUSE' }),
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' } });
    assert.ok(response.ok, JSON.stringify(await response.clone().json()));
    await until(() => anaLive.updates.length > before.ana);
    assert.deepEqual(anaLive.updates.slice(before.ana).map((update) => update.type), ['PROGRAM_UPDATED']);
    assert.equal(benLive.updates.slice(before.ben).some((update) => update.type === 'PROGRAM_UPDATED'), false, 'Ben is not approved in it');
    assert.equal((await api.getNotifications(ana.token)).length, noticesBefore, 'a refresh signal, not a notice');
    const aid = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/assistance.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: aid, require: () => ({}) });
    const shown = aid.assistancePrograms(await api.getWalletOverview(ana.token), await api.getBeneficiaryOverview(ana.token));
    assert.ok(shown.some((item) => item.id === program.programId), 'the card still shows the paused program');
  }

  // Logout ends the live connection and stops phone alerts for that session.
  const closed = once(anaLive.socket, 'disconnect');
  await api.logout(ana.token);
  await closed;
  assert.equal(await prisma.beneficiaryMobilePushDevice.count({ where: { account: { contactNumber: ana.contactNumber } } }), 0);
});
