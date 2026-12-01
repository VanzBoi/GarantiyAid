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

// Simulated GCash payouts are the team's own feature (backend a44c3df, web 76c31d8). The staff steps call the same
// routes as the web app's DSWD payout review (shared-frontend/src/auth/staffAuth.js).
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const payoutsOnBackend = fs.existsSync(path.join(shared, 'src/modules/wallets/simulatedPayout.service.js'));

test('one beneficiary goes from QR verification to a completed simulated GCash payout, as My Assistance shows it', {
  skip: !payoutsOnBackend && 'The staff backend has no simulated payouts (team commit a44c3df).',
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
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const assistance = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/assistance.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: assistance, require: () => ({}) });
  const staffRequest = async (route, token, { body, method = body ? 'POST' : 'GET', key } = {}) => {
    const response = await fetch(base + route, { method, ...(body ? { body: JSON.stringify(body) } : {}),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) } });
    const payload = await response.json();
    assert.ok(response.ok, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Payout fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}p${suffix}`, employeeId: `P${role}${suffix}`,
      fullName: 'Synthetic payout staff', email: `p${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF');

  // The test beneficiary: signed up, linked, identity approved the way the office does it.
  const details = { firstName: 'Paz', middleName: '', lastName: 'Payout', birthDate: '1990-02-03', sex: 'female', address: '5 Payout Street', barangayId };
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
  await api.submitIdentity(token, { documentId: document.id, consentId: consent.consent.id,
    selfie: { uri: 'blob:selfie', name: 'selfie.jpg', type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) } });
  face.mock.restore();
  await staffRequest(`/beneficiaries/${beneficiaryId}/documents/${document.id}/review`, admin.token, { body: { decision: 'ACCEPTED' } });
  const account = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
  const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
  await staffRequest(`/mobile-account-requests/${account.linkId}/identity`, admin.token, { body: { decision: 'APPROVE', revision, note: 'Synthetic.' } });

  // An approved ₱1,000 allocation at an open wallet-paid event.
  const program = await prisma.program.create({ data: { programName: `Payout program ${suffix}`, programCode: `PP${suffix}`, programType: 'CASH_ASSISTANCE',
    grantAmount: 1000, budgetAmount: 10000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId, programId: program.programId, submittedById: admin.id,
    reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const now = new Date();
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'Payout event',
    distributionDate: now, startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
    location: 'Hall', barangayId, status: 'OPEN', deliveryMode: 'SIMULATED_WALLET' } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: 'P', location: 'Hall',
    slotStart: now, slotEnd: new Date(+now + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId, amount: 1000,
    allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId, beneficiaryId, slotId: slot.slotId, queueNumber: 1 } });

  // Before verification: My Assistance shows the aid and the QR claim pass as the next step.
  let records = await api.getWalletOverview(token);
  let aid = assistance.assistanceSummary(records);
  assert.equal(aid.next.kind, 'qr-pass');
  assert.equal(aid.program, `Payout program ${suffix}`);
  assert.equal(aid.approvedAmount, 1000);

  // DSWD staff verify the QR at the event; the credit posts and ₱1,000 is available for payout.
  const pass = await api.issueClaimPass(token);
  await staffRequest(`/distributions/${distributionId}/claims/verify-qr`, dswd.token, { body: { token: pass.claimCode }, key: randomUUID() });
  records = await api.getWalletOverview(token);
  aid = assistance.assistanceSummary(records);
  assert.equal(records.wallet.availableBalance, 1000);
  assert.equal(aid.available, 1000);
  assert.equal(aid.next.kind, 'request-payout');
  const claimId = aid.next.claimId;

  // A wrong number format is refused; then the request is saved to the person's own (different) GCash number.
  await assert.rejects(api.requestSimulatedPayout(token, claimId, '9171234321'), (error) => error.status === 400);
  const gcash = '09998887766';
  assert.notEqual(`+63${gcash.slice(1)}`, contactNumber, 'the GCash number differs from the login number');
  const requested = await api.requestSimulatedPayout(token, claimId, gcash);
  assert.equal(requested.status, 'PENDING');
  assert.equal(requested.amount, '1000.00');
  assert.equal(requested.maskedDestination, assistance.maskGcashNumber(gcash));
  assert.equal((await api.requestSimulatedPayout(token, claimId, '09111111111')).referenceNo, requested.referenceNo, 'asking again follows the same request');
  records = await api.getWalletOverview(token);
  aid = assistance.assistanceSummary(records);
  assert.equal(aid.next.kind, 'payout-status');
  assert.equal(assistance.payoutStateLabel(assistance.payoutState(aid.payout), (en) => en), 'Awaiting DSWD approval');
  assert.equal(aid.available, 0, 'the requested amount is reserved');

  // The web app's DSWD payout review lists it, and approving completes it.
  const queue = await staffRequest(`/wallets/payouts?distributionId=${distributionId}&status=PENDING`, dswd.token);
  assert.deepEqual(queue.payouts.map((payout) => payout.referenceNo), [requested.referenceNo]);
  assert.equal(queue.payouts[0].maskedDestination, '09•• ••• 7766');
  const approved = await staffRequest(`/wallets/payouts/${claimId}/approve`, dswd.token, { body: {} });
  assert.equal(approved.payout.status, 'COMPLETED');

  // Completed: ₱0 available, the receipt data, the ledger entry and the in-app notice that opens it.
  records = await api.getWalletOverview(token);
  aid = assistance.assistanceSummary(records);
  assert.equal(records.wallet.availableBalance, 0);
  assert.equal(records.wallet.balance, 0);
  assert.equal(aid.next.kind, 'payout-receipt');
  assert.equal(assistance.payoutStateLabel(assistance.payoutState(aid.payout), (en) => en), 'Completed (simulated)');
  assert.ok(aid.payout.completedAt);
  assert.deepEqual([...records.transactions.map((entry) => [entry.type, entry.amount])], [['simulated_gcash_payout', -1000], ['benefit_credit', 1000]]);
  assert.equal(records.transactions[0].reference, requested.referenceNo);
  const notices = await api.getNotifications(token);
  const notice = notices.find((item) => item.payoutReference === requested.referenceNo);
  assert.ok(notice, 'a completion notice in the in-app inbox');
  assert.equal(notice.title, 'Simulated GCash payout completed');
  assert.match(notice.message, /Simulation · No real funds transferred/);
  const receipt = assistance.findPayoutClaim(records, { reference: notice.payoutReference });
  assert.equal(receipt.id, claimId);
  assert.equal(receipt.program.name, `Payout program ${suffix}`);
});
