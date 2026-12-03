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

// The simulated wallet actions need integrations/shared-backend/mobile-wallet-actions.patch on the staff backend.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const walletActionsOnBackend = fs.existsSync(path.join(shared, 'src/modules/mobile/mobileWalletActions.service.js'));

test('approved beneficiaries open wallets, are credited by a verified claim, transfer, and see balance, history and receipts', {
  skip: !walletActionsOnBackend && 'The staff backend has no mobile wallet actions (mobile-wallet-actions.patch not applied).',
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
  const staffCall = async (route, token, body, key) => {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) } });
    const payload = await response.json();
    assert.ok(response.ok, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Wallet fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const staff = async (role) => {
    const user = await prisma.user.create({ data: { role, username: role === 'DSWD_STAFF' ? null : `${role.toLowerCase()}w${suffix}`, employeeId: `W${role}${suffix}`,
      fullName: 'Synthetic wallet staff', email: `w${role}${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
    return { id: user.userId, token: (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken };
  };
  const admin = await staff('SYSTEM_ADMIN'), dswd = await staff('DSWD_STAFF');

  // Two phones, each linked and identity-approved the way the office does it.
  const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
  const person = async (firstName) => {
    const details = { firstName, middleName: '', lastName: 'Wallet', birthDate: '1990-02-03', sex: 'female', address: '5 Wallet Street', barangayId };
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

  // The wallet reply tells the app which actions it may offer.
  let records = await api.getWalletOverview(ana.token);
  assert.deepEqual([...records.capabilities], ['create_wallet', 'transfer']);
  assert.equal(records.wallet, null);
  // Before identity approval no wallet can be opened.
  await assert.rejects(api.createWallet(ana.token), (error) => error.status === 403 && error.code === 'IDENTITY_APPROVAL_REQUIRED');
  await approve(ana); await approve(ben);

  // Create wallet: once, then the same wallet again.
  const opened = await api.createWallet(ana.token);
  assert.equal(opened.created, true);
  assert.match(opened.wallet.walletNumber, /^GA-[0-9A-F]{8}$/);
  assert.equal(opened.wallet.balance, 0);
  assert.equal((await api.createWallet(ana.token)).wallet.id, opened.wallet.id);
  const benWallet = (await api.createWallet(ben.token)).wallet;

  // Simulated credit after verification: staff verify Ana's claim at a wallet-paid event and the wallet is credited.
  const program = await prisma.program.create({ data: { programName: `Wallet program ${suffix}`, programCode: `WP${suffix}`, programType: 'CASH_ASSISTANCE',
    grantAmount: 1500, budgetAmount: 15000, status: 'ACTIVE', createdById: admin.id } });
  const { enrollmentId } = await prisma.enrollment.create({ data: { beneficiaryId: ana.beneficiaryId, programId: program.programId, submittedById: admin.id,
    reviewedById: dswd.id, reviewedAt: new Date(), status: 'APPROVED' } });
  const now = new Date();
  const { distributionId } = await prisma.distribution.create({ data: { programId: program.programId, createdById: admin.id, title: 'Wallet event',
    distributionDate: now, startTime: new Date('1970-01-01T08:00Z'), endTime: new Date('1970-01-01T17:00Z'), slotDurationMinutes: 60,
    location: 'Hall', barangayId, status: 'OPEN', deliveryMode: 'SIMULATED_WALLET' } });
  const slot = await prisma.distributionSlot.create({ data: { distributionId, sessionId: randomUUID(), sessionLabel: 'W', location: 'Hall',
    slotStart: now, slotEnd: new Date(+now + 3_600_000), capacity: 1, slotStatus: 'FULL' } });
  await prisma.distributionAllocation.create({ data: { distributionId, enrollmentId, beneficiaryId: ana.beneficiaryId, amount: 1500,
    allocationStatus: 'ALLOCATED', allocatedById: admin.id, allocatedAt: new Date() } });
  await prisma.schedule.create({ data: { distributionId, beneficiaryId: ana.beneficiaryId, slotId: slot.slotId, queueNumber: 1 } });
  const pass = await api.issueClaimPass(ana.token);
  await staffCall(`/distributions/${distributionId}/claims/verify-qr`, dswd.token, { token: pass.claimCode }, randomUUID());
  records = await api.getWalletOverview(ana.token);
  assert.equal(records.wallet.balance, 1500, 'View wallet balance');
  assert.equal(records.wallet.walletNumber, opened.wallet.walletNumber);
  assert.equal(records.transactions[0].type, 'benefit_credit');

  // Transfer: look up the recipient (masked name), send, replay safely, and refuse what is not allowed.
  const recipient = await api.lookupRecipient(ana.token, benWallet.walletNumber);
  assert.equal(recipient.displayName, 'B** W*****');
  await assert.rejects(api.lookupRecipient(ana.token, opened.wallet.walletNumber), (error) => error.code === 'SELF_TRANSFER');
  await assert.rejects(api.lookupRecipient(ana.token, 'GA-00000000'), (error) => error.code === 'RECIPIENT_NOT_FOUND');
  const requestId = randomUUID();
  const sent = await api.sendSimulatedTransfer(ana.token, { recipientWalletNumber: benWallet.walletNumber, amount: 250.5, requestId, note: 'For groceries' });
  assert.equal(sent.transaction.amount, -250.5);
  assert.equal(sent.transaction.counterpartyWalletNumber, benWallet.walletNumber);
  assert.equal(sent.wallet.balance, 1249.5);
  const replay = await api.sendSimulatedTransfer(ana.token, { recipientWalletNumber: benWallet.walletNumber, amount: 250.5, requestId, note: 'For groceries' });
  assert.equal(replay.transaction.id, sent.transaction.id, 'A retried request does not send twice');
  await assert.rejects(api.sendSimulatedTransfer(ana.token, { recipientWalletNumber: benWallet.walletNumber, amount: 5000, requestId: randomUUID() }),
    (error) => error.code === 'INSUFFICIENT_BALANCE');
  await assert.rejects(api.sendSimulatedTransfer(ana.token, { recipientWalletNumber: benWallet.walletNumber, amount: 0.5, requestId: randomUUID() }),
    (error) => error.status === 400 || error.status === 422);

  // View balance and transaction history on both sides; the history carries what a receipt shows.
  records = await api.getWalletOverview(ana.token);
  assert.equal(records.wallet.balance, 1249.5);
  assert.deepEqual(records.transactions.map((entry) => entry.type), ['simulated_transfer_out', 'benefit_credit']);
  const receipt = records.transactions[0];
  assert.match(receipt.reference, /^GYA-SIM-XFER-OUT-/);
  assert.equal(receipt.note, 'For groceries');
  assert.equal(receipt.status, 'completed');
  const benRecords = await api.getWalletOverview(ben.token);
  assert.equal(benRecords.wallet.balance, 250.5);
  assert.equal(benRecords.transactions[0].type, 'simulated_transfer_in');
  assert.equal(benRecords.transactions[0].amount, 250.5);
  assert.equal(benRecords.transactions[0].counterpartyWalletNumber, opened.wallet.walletNumber);

  // Claim status follows the verified claim; staff see the same ledger.
  assert.equal(records.claims[0].status, 'claimed');
  assert.equal(await prisma.transaction.count({ where: { transferGroupId: requestId } }), 2);
  const audit = await prisma.auditLog.findFirst({ where: { action: 'MOBILE_SIMULATED_TRANSFER_COMPLETED', recordId: sent.transaction.id } });
  assert.equal(audit.actorType, 'BENEFICIARY');

  // Escalate to staff: a support request reaches the office queue.
  const support = await api.createSupportRequest(ana.token, { requestId: randomUUID(), language: 'en', messageText: 'Please check my wallet transfer.' });
  assert.equal(support.request.status, 'escalated');
});
