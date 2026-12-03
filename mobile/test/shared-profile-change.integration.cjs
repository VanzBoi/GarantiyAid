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

// The registration carries the SMS-verified number, so staff do not type it. A linked beneficiary cannot edit the
// official record; they ask for a change, staff review it on the web, and only an approval changes the record.
test('verified number with the registration; profile change requests reviewed by staff', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const uploadRoot = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-profile-change-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js')]);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); fs.rmSync(uploadRoot, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const transpile = (file, extra = {}) => {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, require: () => ({ Platform: { OS: 'web' } }), Object, Array, ...extra });
    return exports;
  };
  const api = transpile('api.ts', { process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const contact = transpile('contact.ts');
  const changes = transpile('profile-change.ts');

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Profile fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const other = await prisma.barangay.create({ data: { barangayName: `Profile other ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const person = { firstName: 'Perla', middleName: '', lastName: `Profile${suffix.replace(/[0-9]/g, (d) => 'abcdefghij'[d])}`, birthDate: '1993-07-08', sex: 'female', address: '5 First Street', barangayId };
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  const before = await api.getCurrentBeneficiary(token);
  api.setServerFeatures(before.serverFeatures);

  // 1. The registration carries the verified number (what the registration screen sends).
  const sent = { ...contact.registrationContact(before) };
  assert.equal(sent.contactNumber, contactNumber);
  assert.equal(contact.displayMobile(contactNumber).replace(/\s/g, ''), `0${contactNumber.slice(3)}`);
  const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person, identityAtLink: true, contact: sent });
  const registration = await prisma.mobileIntake.findFirstOrThrow({ where: { kind: 'REGISTRATION', account: { beneficiaryId } } });
  assert.equal(registration.details.contactNumber, contactNumber, 'Staff see the verified number with the request');

  if (!api.hasServerFeature('profile_change_requests')) {
    t.skip('This backend has no profile change requests.');
    return;
  }
  // 2. The linked record cannot be edited; the app offers a change request instead.
  await assert.rejects(api.updateProfile(token, { address: '9 Other Street' }), (error) => error.code === 'STAFF_CORRECTION_REQUIRED');
  let intakes = await api.getIntakes(token);
  assert.equal(changes.editProfileMode({ shared: true, linked: true, changeRequests: true, open: changes.openProfileChange(intakes) }), 'request');

  // 3. A barangay move without proof is refused by the app's own check and by the server.
  const me = await api.getCurrentBeneficiary(token);
  const official = changes.profileValues(me);
  const move = { ...changes.profileChanges(official, { ...official, address: '8 New Street', barangayId: other.barangayId }) };
  assert.deepEqual(move, { address: '8 New Street', barangayId: other.barangayId });
  assert.deepEqual([...changes.profileChangeProblems(move, 'I moved to a new house.', [])], ['residency_document']);
  await assert.rejects(api.submitIntake(token, { kind: 'PROFILE_CHANGE', intakeId: randomUUID(), details: { changes: move, reason: 'I moved to a new house.' }, documents: [] }),
    (error) => error.code === 'PROFILE_CHANGE_RESIDENCY_REQUIRED');

  // 4. An address change in the same barangay needs no document; it waits for staff, one at a time.
  const addressOnly = { ...changes.profileChanges(official, { ...official, address: '8 New Street' }) };
  const requestId = randomUUID();
  const submitted = await api.submitIntake(token, { kind: 'PROFILE_CHANGE', intakeId: requestId, details: { changes: addressOnly, reason: 'I moved within the barangay.' }, documents: [] });
  assert.equal(submitted.status, 'SUBMITTED');
  intakes = await api.getIntakes(token);
  const open = changes.openProfileChange(intakes);
  assert.equal(open.intakeId, requestId);
  assert.equal(changes.editProfileMode({ shared: true, linked: true, changeRequests: true, open }), 'pending');
  const read = changes.profileChangeOf(open);
  assert.deepEqual({ ...read.changes }, { address: '8 New Street' });
  assert.deepEqual({ ...read.current }, { address: '5 First Street' }, 'The official value at submission, for "old → new"');
  await assert.rejects(api.submitIntake(token, { kind: 'PROFILE_CHANGE', intakeId: randomUUID(), details: { changes: { address: '9 Third Street' }, reason: 'Another change please.' }, documents: [] }),
    (error) => error.code === 'PROFILE_CHANGE_PENDING');
  assert.equal((await api.getCurrentBeneficiary(token)).address, '5 First Street', 'Nothing changes before staff approve');

  // 5. Staff in the barangay approve it on the web: the record changes and the app is told.
  const user = await prisma.user.create({ data: { role: 'BARANGAY_FACILITATOR', username: `pcf${suffix}`, employeeId: `PCF${suffix}`, fullName: 'Synthetic facilitator',
    email: `pcf${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId } });
  const staffToken = (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken;
  const decide = await fetch(`${base}/mobile-account-requests/profile-changes/${requestId}/decision`, { method: 'POST',
    headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'APPROVE', revision: submitted.revision }) });
  assert.equal(decide.status, 200, JSON.stringify(await decide.clone().json()));
  assert.equal((await api.getCurrentBeneficiary(token)).address, '8 New Street');
  intakes = await api.getIntakes(token);
  const done = intakes.find((item) => item.intakeId === requestId);
  assert.equal(done.status, 'COMPLETED');
  assert.equal(changes.profileChangeGroup(done.status), 'done');
  assert.ok((await api.getNotifications(token)).some((notice) => notice.notificationType === 'profile_change'), 'The approval notice reaches the app');

  // 6. A new change right after an approval waits 30 days; the app shows the date the server gives.
  await assert.rejects(api.submitIntake(token, { kind: 'PROFILE_CHANGE', intakeId: randomUUID(), details: { changes: { address: '10 Later Street' }, reason: 'Moved again already.' }, documents: [] }),
    (error) => error.code === 'PROFILE_CHANGE_COOLDOWN' && typeof error.details?.nextAllowedAt === 'string');
});
