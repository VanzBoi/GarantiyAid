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

// Physical cash and goods pickups are the team's own feature (backend 31daa13, web a23ce6e). Staff steps call the
// same routes as the web app (shared-frontend/src/auth/staffAuth.js): open the event, verify the QR, DSWD authorizes
// the cash credit, and the facilitator records the handover.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const pickupsOnBackend = fs.readFileSync(path.join(shared, 'src/modules/mobile/mobileWallet.service.js'), 'utf8').includes('cashRemaining');

test('one beneficiary with two cash and two goods pickups: the right QR per event, notices that open the right record, and a total that drops only at a cash handover', {
  skip: !pickupsOnBackend && 'The staff backend has no physical pickups (team commit 31daa13).',
}, async (t) => {
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  process.env.UPLOAD_ROOT = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-test-uploads-'));
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }, { env }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
  ]);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const compile = (file, exports, sandbox = {}) => vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, require: () => ({ Platform: { OS: 'web' } }), ...sandbox });
  const api = {};
  compile('api.ts', api, { process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const aid = {};
  compile('assistance.ts', aid, { Intl });
  const en = (english) => english;
  const staffRequest = async (route, token, { body, key } = {}) => {
    const response = await fetch(base + route, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) } });
    const payload = await response.json();
    return { ok: response.ok, status: response.status, data: payload.data, error: payload.error };
  };
  const staffCall = async (...args) => {
    const result = await staffRequest(...args);
    assert.ok(result.ok, `${args[0]}: ${JSON.stringify(result.error)}`);
    return result.data;
  };

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Pickup fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}k${suffix}`, employeeId: `K${role}${suffix}`,
      fullName: 'Synthetic pickup staff', email: `k${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF'), facilitator = await staff('BARANGAY_FACILITATOR');

  // The beneficiary: signed up, linked and identity approved the way the office does it.
  const details = { firstName: 'Pia', middleName: '', lastName: 'Pickup', birthDate: '1988-04-05', sex: 'female', address: '9 Pickup Street', barangayId };
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...details, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person: details });
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  const face = t.mock.method(globalThis, 'fetch', async (url, options) => url === 'https://face-fixture.invalid/represent'
    ? Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] }) : transport(url, options));
  const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
  const document = await api.uploadDocument(token, { uri: 'blob:id', name: 'id.jpg', size: jpeg.length, file: new Blob([jpeg], { type: 'image/jpeg' }) }, 'valid_id');
  const policy = (await api.getBiometrics(token)).policy;
  const consent = await api.giveBiometricConsent(token, { consentVersion: policy.version, retentionUntil: policy.retentionUntil, expectedConsentId: null });
  // Backends with proposal 14 verify a matching selfie at once; older ones wait for the Admin.
  const selfie = await api.submitIdentity(token, { documentId: document.id, consentId: consent.consent.id,
    selfie: { uri: 'blob:selfie', name: 'selfie.jpg', type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) } });
  face.mock.restore();
  const account = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
  if (selfie.identityStatus === 'MATCHED') {
    await staffCall(`/beneficiaries/${beneficiaryId}/documents/${document.id}/review`, admin.token, { body: { decision: 'ACCEPTED' } });
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
    await staffCall(`/mobile-account-requests/${account.linkId}/identity`, admin.token, { body: { decision: 'APPROVE', revision, note: 'Synthetic.' } });
  }

  // Four events for four approved programs, each with this person's allocation and appointment, opened by the admin.
  const now = Date.now();
  const event = async (key, mode, amount, hour, pack) => {
    const program = await prisma.program.create({ data: { programName: `Program ${key} ${suffix}`, programCode: `K${key}${suffix}`,
      programType: mode === 'PHYSICAL_CASH' ? 'CASH_ASSISTANCE' : 'FOOD_ASSISTANCE', grantAmount: amount, budgetAmount: 100000, status: 'ACTIVE', createdById: admin.id } });
    const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.id,
      reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
    const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: `Event ${key}`,
      distributionDate: new Date(now), startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
      location: `Hall ${key}`, barangayId, status: 'DRAFT', deliveryMode: mode, verificationRequirement: 'QR',
      ...(pack && { packageName: pack.name, packageUnit: pack.unit, packageQuantity: pack.quantity }) } });
    const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: key, location: `Hall ${key}`,
      slotStart: new Date(now - 600_000 + hour * 60_000), slotEnd: new Date(now + 3 * 3_600_000 + hour * 60_000), capacity: 1, slotStatus: 'FULL' } });
    await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount,
      allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
    const { scheduleId } = await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: hour + 1 } });
    await staffCall(`/distributions/${distributionId}/open`, admin.token, { body: {} });
    return { key, distributionId, scheduleId, program: program.programName };
  };
  const cashA = await event('A', 'PHYSICAL_CASH', 1000, 0);
  const cashB = await event('B', 'PHYSICAL_CASH', 1500, 1);
  const foodC = await event('C', 'PHYSICAL_GOODS', 500, 2, { name: 'Food pack', unit: 'pack', quantity: 1 });
  const kitD = await event('D', 'PHYSICAL_GOODS', 500, 3, { name: 'Hygiene kit', unit: 'kit', quantity: 2 });

  // My Assistance: ₱2,500 remaining, all of it scheduled; two cash cards and two goods cards, each with its own QR.
  let records = await api.getWalletOverview(token);
  let summary = aid.assistanceSummary(records);
  assert.equal(summary.supported, true);
  assert.deepEqual([summary.cashRemaining, summary.scheduledCash, summary.readyCash], [2500, 2500, 0]);
  assert.deepEqual(summary.cash.map((pickup) => [pickup.scheduleId, pickup.amount, pickup.canShowQr]), [[cashA.scheduleId, 1000, true], [cashB.scheduleId, 1500, true]]);
  // The blue card's Program and Distribution Location: one entry per approved program, each with its own event's venue,
  // read from the same wallet and overview replies the screen uses.
  const programs = aid.assistancePrograms(records, await api.getBeneficiaryOverview(token));
  assert.deepEqual(Array.from(programs, (item) => [item.name, item.location, item.pickup.scheduleId]),
    [cashA, cashB, foodC, kitD].map((item) => [item.program, `Hall ${item.key}`, item.scheduleId]));
  assert.equal(aid.selectedProgram(programs, null).location, 'Hall A');
  assert.equal(aid.selectedProgram(programs, programs[2].id).location, 'Hall C');
  // Staff backends with the per-pickup field (proposal 5) say how each pickup checks the beneficiary; older ones leave it out.
  for (const pickup of [...summary.cash, ...summary.goods]) if ('verificationRequirement' in pickup) assert.equal(pickup.verificationRequirement, 'QR');
  assert.deepEqual(summary.goods.map((pickup) => [pickup.scheduleId, aid.pickupWhat(pickup, en)]), [[foodC.scheduleId, '1 food pack'], [kitD.scheduleId, '2 hygiene kits']]);
  for (const [pickup, item] of [[summary.cash[0], cashA], [summary.goods[1], kitD]]) {
    assert.equal(pickup.location, `Hall ${item.key}`);
    assert.equal(pickup.program.name, item.program);
    assert.ok(pickup.slotStart && pickup.slotEnd && pickup.queueNumber);
  }

  // Each opening notice names the aid and opens its own pickup.
  let notices = await api.getNotifications(token);
  const noticeFor = (item, title) => notices.find((notice) => notice.scheduleId === item.scheduleId && notice.title === title)
    ?? notices.find((notice) => notice.distributionId === item.distributionId && notice.title === title);
  const opened = (item, title) => {
    const notice = noticeFor(item, title);
    assert.ok(notice, `${title} notice for event ${item.key}`);
    return aid.pickupNotice(notice, records, en);
  };
  for (const [item, title] of [[cashA, '₱1,000 cash pickup scheduled'], [cashB, '₱1,500 cash pickup scheduled'],
    [foodC, '1 food pack ready for pickup'], [kitD, '2 hygiene kits ready for pickup']]) {
    const link = opened(item, 'Claiming schedule available');
    assert.equal(link.title, title);
    assert.deepEqual({ ...link.target }, { kind: 'pickup', scheduleId: item.scheduleId });
  }

  // The QR opened from each pickup card is that event's pass; a pass for one event is refused at another.
  const passA = await api.issueClaimPass(token, cashA.distributionId);
  const passB = await api.issueClaimPass(token, cashB.distributionId);
  const passC = await api.issueClaimPass(token, foodC.distributionId);
  assert.deepEqual([passA.schedule.distributionId, passB.schedule.distributionId, passC.schedule.distributionId],
    [cashA.distributionId, cashB.distributionId, foodC.distributionId]);
  assert.equal(new Set([passA.claimCode, passB.claimCode, passC.claimCode]).size, 3);
  const wrongEvent = await staffRequest(`/distributions/${cashA.distributionId}/claims/verify-qr`, facilitator.token, { body: { token: passB.claimCode }, key: randomUUID() });
  assert.equal(wrongEvent.ok, false, 'event B pass is refused at event A');

  // The facilitator verifies A at the venue: it waits for DSWD to authorize the cash; nothing changes in the total.
  const verified = await staffCall(`/distributions/${cashA.distributionId}/claims/verify-qr`, facilitator.token, { body: { token: passA.claimCode }, key: randomUUID() });
  const claimA = verified.claim.claimId;
  records = await api.getWalletOverview(token);
  summary = aid.assistanceSummary(records);
  assert.equal(aid.findPickup(records, { scheduleId: cashA.scheduleId }).status, 'awaiting_credit');
  assert.equal(summary.cashRemaining, 2500);

  // DSWD authorizes A's cash: it is ready for handover; the total still has not changed.
  await staffCall(`/distributions/${cashA.distributionId}/claims/${claimA}/credit`, dswd.token, { body: {}, key: randomUUID() });
  records = await api.getWalletOverview(token);
  summary = aid.assistanceSummary(records);
  assert.deepEqual([summary.cashRemaining, summary.scheduledCash, summary.readyCash], [2500, 1500, 1000]);
  assert.equal(aid.findPickup(records, { scheduleId: cashA.scheduleId }).canShowQr, false);
  notices = await api.getNotifications(token);
  let link = opened(cashA, 'Cash pickup ready');
  assert.equal(link.title, '₱1,000 cash ready for handover');
  assert.deepEqual({ ...link.target }, { kind: 'pickup', scheduleId: cashA.scheduleId });

  // The facilitator records A's handover: only A moves to Received history with its receipt; the total drops by ₱1,000.
  const evidence = { evidenceType: 'SIGNED_ACKNOWLEDGEMENT', evidenceReference: `ACK-${suffix}`, beneficiaryAcknowledged: true };
  const released = await staffCall(`/distributions/${cashA.distributionId}/claims/${claimA}/release`, facilitator.token, { body: evidence, key: randomUUID() });
  assert.ok(released.receipt?.receiptNo);
  records = await api.getWalletOverview(token);
  summary = aid.assistanceSummary(records);
  assert.deepEqual([summary.cashRemaining, summary.scheduledCash, summary.readyCash], [1500, 1500, 0]);
  assert.deepEqual(summary.cash.map((pickup) => pickup.scheduleId), [cashB.scheduleId]);
  assert.equal(summary.goods.length, 2);
  assert.deepEqual(summary.received.map((claim) => [claim.id, claim.deliveryMode, claim.receipt?.number]), [[claimA, 'physical_cash', released.receipt.receiptNo]]);
  assert.ok(aid.handoverEntry(records, claimA)?.reference, 'the handover has its ledger reference');
  notices = await api.getNotifications(token);
  link = opened(cashA, 'Cash handover recorded');
  assert.equal(link.title, 'Cash received');
  assert.deepEqual({ ...link.target }, { kind: 'receipt', claimId: claimA });
  // A's earlier notices now open the receipt; B's still open B.
  assert.deepEqual({ ...opened(cashA, 'Claiming schedule available').target }, { kind: 'receipt', claimId: claimA });
  assert.deepEqual({ ...opened(cashB, 'Claiming schedule available').target }, { kind: 'pickup', scheduleId: cashB.scheduleId });

  // Goods C: verified, then handed over; the cash total does not move.
  const verifiedC = await staffCall(`/distributions/${foodC.distributionId}/claims/verify-qr`, facilitator.token, { body: { token: passC.claimCode }, key: randomUUID() });
  records = await api.getWalletOverview(token);
  assert.equal(aid.findPickup(records, { scheduleId: foodC.scheduleId }).status, 'ready_for_handover');
  await staffCall(`/distributions/${foodC.distributionId}/claims/${verifiedC.claim.claimId}/release`, facilitator.token,
    { body: { ...evidence, evidenceReference: `ACK-C-${suffix}`, releasedQuantity: 1 }, key: randomUUID() });
  records = await api.getWalletOverview(token);
  summary = aid.assistanceSummary(records);
  assert.equal(summary.cashRemaining, 1500);
  assert.deepEqual(summary.goods.map((pickup) => pickup.scheduleId), [kitD.scheduleId]);
  assert.deepEqual(summary.received.map((claim) => claim.id).sort(), [claimA, verifiedC.claim.claimId].sort());
  notices = await api.getNotifications(token);
  link = opened(foodC, 'Assistance release recorded');
  assert.equal(link.title, 'Goods received');
  assert.deepEqual({ ...link.target }, { kind: 'receipt', claimId: verifiedC.claim.claimId });
  const goodsReceipt = aid.findReceivedClaim(records, { claimId: verifiedC.claim.claimId });
  assert.equal(aid.formatPackage(goodsReceipt.package), '1 food pack');
  assert.ok(goodsReceipt.receipt?.number);

  // A pass that was already used is refused the second time (the backend also flags the attempt for review).
  const reused = await staffRequest(`/distributions/${cashA.distributionId}/claims/verify-qr`, facilitator.token, { body: { token: passA.claimCode }, key: randomUUID() });
  assert.equal(reused.ok, false, 'a used pass is refused');

  // Staff cancel pickup D: its pass is revoked, the app offers no new one, and D leaves My Assistance.
  const passD = await api.issueClaimPass(token, kitD.distributionId);
  await staffCall(`/distributions/${kitD.distributionId}/schedules/${kitD.scheduleId}/cancel`, admin.token, { body: {} });
  const revoked = await staffRequest(`/distributions/${kitD.distributionId}/claims/verify-qr`, facilitator.token, { body: { token: passD.claimCode }, key: randomUUID() });
  assert.equal(revoked.ok, false, 'a revoked pass is refused');
  await assert.rejects(api.issueClaimPass(token, kitD.distributionId), (error) => error.status >= 400);
  records = await api.getWalletOverview(token);
  assert.equal(aid.findPickup(records, { scheduleId: kitD.scheduleId }), null);
  assert.equal(aid.assistanceSummary(records).cashRemaining, 1500, 'cancelling goods does not touch cash');
  // Program D is still approved, but nothing is scheduled for it now: its venue reads "Not yet assigned".
  const afterCancel = aid.assistancePrograms(records, await api.getBeneficiaryOverview(token));
  const programD = afterCancel.find((item) => item.name === kitD.program);
  assert.ok(programD, 'an approved program stays listed without a pickup');
  assert.equal(programD.location, null);
});
