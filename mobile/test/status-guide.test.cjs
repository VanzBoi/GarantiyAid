const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const load = (file) => {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => assert.fail(`Unexpected import: ${name}`) });
  return exports;
};
const g = load('status-guide.ts');
const accountState = (() => {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/account-state.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, { exports, require: () => ({}) });
  return exports;
})();
const en = (value) => value;
const bs = (_, value) => value;
const plain = (value) => JSON.parse(JSON.stringify(value));

const pickup = (over = {}) => ({ scheduleId: 's1', distributionId: 'd1', title: 'December cash aid', program: { id: 'p1', code: 'AICS', name: 'AICS Cash Assistance' },
  status: 'scheduled', mode: 'cash', amount: 1000, package: null, slotStart: '2026-12-02T06:00:00Z', slotEnd: '2026-12-02T08:00:00Z',
  location: 'Barangay Hall', queueNumber: 7, canShowQr: true, ...over });
const schedule = (requirement) => ({ id: 's1', distributionId: 'd1', title: 'December cash aid', date: '2026-12-02', slotStart: '2026-12-02T06:00:00Z',
  slotEnd: '2026-12-02T08:00:00Z', queueNumber: 7, status: 'scheduled', location: 'Barangay Hall', program: { id: 'p1', code: 'AICS', name: 'AICS', grantAmount: null }, verificationRequirement: requirement });
const biometrics = (consent, profile) => ({ enrollmentMethod: 'staff_assisted', processorMode: 'remote', selfCapture: false, policy: { version: 'v1.0', retentionUntil: '2027-12-01' },
  consent: consent ? { id: 'c1', status: consent } : null, profile: profile ? { status: profile, simulated: false, processorCompatible: true, enrolledAt: '2026-12-01' } : null });

test('registration status: waiting for barangay review, account linked, or correction requested, each with who acts and one action', () => {
  const pending = g.registrationGuide({ kind: 'pending' }, en);
  assert.deepEqual([pending.status, pending.actor, pending.yourTurn], ['Waiting for barangay review', 'Barangay staff', false]);
  assert.equal(pending.action.target, 'refresh');

  const correction = g.registrationGuide({ kind: 'correction', note: 'Blurry ID', targets: ['VALID_ID'] }, en);
  assert.deepEqual([correction.status, correction.actor, correction.yourTurn], ['Correction requested', 'You', true]);
  assert.deepEqual(plain(correction.action), { label: 'Fix and resubmit', target: 'fix-registration' });

  const linked = g.registrationGuide({ kind: 'linked', identity: 'required', recordActive: true }, en);
  assert.deepEqual([linked.status, linked.actor, linked.action.target], ['Account linked', 'You', 'verify-identity']);
  // Linked with a matched selfie: the account is linked, and the Admin, not the beneficiary, acts next.
  const review = g.registrationGuide({ kind: 'linked', identity: 'review', recordActive: true }, en);
  assert.deepEqual([review.status, review.actor, review.yourTurn], ['Account linked', 'Admin', false]);

  assert.equal(g.registrationGuide({ kind: 'pending' }, bs).status, 'Naghulat sa pagsusi sa barangay');
  assert.equal(g.registrationGuide({ kind: 'correction', note: null, targets: [] }, bs).status, 'Gipangayo ang pagtul-id');
  assert.equal(g.registrationGuide({ kind: 'loading' }, en), null);
});

test('verify your identity: the matched selfie waits for the Admin; approval only when the server says APPROVED', () => {
  const required = g.identityGuide('REQUIRED', en);
  assert.deepEqual([required.status, required.actor], ['Not verified yet', 'You']);
  assert.match(required.next, /photo ID and send a live selfie/);
  const matched = g.identityGuide('MATCHED', en);
  assert.deepEqual([matched.status, matched.actor, matched.yourTurn], ['ID and selfie sent · Waiting for Admin approval', 'Admin', false]);
  assert.equal(matched.action.target, 'refresh');
  assert.equal(g.identityGuide('MATCHED', bs).status, 'Napadala ang ID ug selfie · Naghulat sa pag-aprobar sa Admin');
  assert.equal(g.identityGuide('APPROVED', en).status, 'Identity verified');
  assert.match(g.identityGuide('APPROVED', en).next, /do not need to send another selfie/);
  assert.equal(g.identityGuide('CORRECTION', en).actor, 'You');
  assert.equal(g.identityGuide(undefined, en).status, 'Not verified yet');
});

test('the confusing case: a matched selfie awaiting the Admin and a program application awaiting DSWD name different deciders', () => {
  const account = accountState.accountStatus({ shared: true, beneficiary: { linkStatus: 'LINKED', identityStatus: 'MATCHED', status: 'active' }, linkRequest: null, statusError: false });
  const identity = g.identityGuide('MATCHED', en);
  const application = g.applicationGuide({ status: 'pending' }, true, en);
  assert.equal(g.registrationGuide(account, en).status, 'Account linked');
  assert.equal(identity.actor, 'Admin');
  assert.deepEqual([application.status, application.actor], ['Pending program review', 'DSWD staff']);
  assert.notEqual(identity.actor, application.actor);
  assert.equal(accountState.accountStatusText(account, en).title, 'ID and selfie sent · Waiting for Admin approval');
  // Neither step is the beneficiary's: there is nothing to send while both wait.
  assert.equal(identity.yourTurn || application.yourTurn, false);
});

test('after approval the QR step follows the actual pickup: QR, face check, ID check, already scanned, wallet QR, or none', () => {
  const step = (wallet, overview, faceSaved = false) => g.pickupStep({ wallet, overview, faceSaved }, en);
  const qr = step({ pickups: [pickup()] }, { enrollments: [], nextSchedule: schedule('QR') });
  assert.deepEqual([qr.status, plain(qr.action)], ['Show your Claim QR at the pickup', { label: 'Show Claim QR', target: { qr: 'd1' } }]);
  assert.match(qr.next, /December cash aid · .* · Barangay Hall/);

  const qrAndFace = step({ pickups: [pickup()] }, { enrollments: [], nextSchedule: schedule('QR_AND_BIOMETRIC') });
  assert.deepEqual([qrAndFace.status, qrAndFace.action.target], ['Face setup needed for your pickup', 'face-setup']);
  assert.equal(step({ pickups: [pickup()] }, { enrollments: [], nextSchedule: schedule('QR_AND_BIOMETRIC') }, true).action.target.qr, 'd1');

  const faceOnly = { pickups: [pickup({ canShowQr: false })] };
  assert.equal(step(faceOnly, { enrollments: [], nextSchedule: schedule('BIOMETRIC') }).action.target, 'face-setup');
  const faceReady = step(faceOnly, { enrollments: [], nextSchedule: schedule('BIOMETRIC') }, true);
  assert.deepEqual([faceReady.status, faceReady.actor], ['Face check at your pickup', 'Barangay facilitator']);
  assert.doesNotMatch(JSON.stringify(faceReady), /Show Claim QR/);

  const manual = step(faceOnly, { enrollments: [], nextSchedule: schedule('MANUAL') });
  assert.equal(manual.status, 'Staff check your ID at the pickup');
  const scanned = step({ pickups: [pickup({ status: 'ready_for_handover', canShowQr: false })] }, null);
  assert.deepEqual([scanned.status, scanned.action.target.pickup], ['Your pickup was already checked', 's1']);
  const walletQr = step({ pickups: [] }, { enrollments: [], nextSchedule: schedule('QR'), nextQrSchedule: schedule('QR') });
  assert.equal(walletQr.action.target, 'qr-pass');
  const none = step({ pickups: [] }, { enrollments: [], nextSchedule: null, nextQrSchedule: null });
  assert.deepEqual([none.status, none.actor, none.action.target], ['No pickup assigned yet', 'Barangay staff', 'assistance']);
  assert.doesNotMatch(JSON.stringify(none), /Show Claim QR/);
});

test('face setup for pickup: consent, then the barangay visit, then Face profile saved by the facilitator', () => {
  assert.equal(g.faceSetupGuide(null, en), null);
  const consent = g.faceSetupGuide(biometrics(null, null), en);
  assert.deepEqual([consent.status, consent.actor, consent.action.target], ['Consent needed', 'You', 'face-consent']);
  const visit = g.faceSetupGuide(biometrics('active', null), en);
  assert.deepEqual([visit.status, visit.actor, visit.yourTurn], ['Visit your barangay for face setup', 'Barangay facilitator', false]);
  const saved = g.faceSetupGuide(biometrics('active', 'enrolled'), en);
  assert.deepEqual([saved.status, saved.actor], ['Face setup complete', 'Staff at your pickup']);
  assert.match(saved.next, /Go to your scheduled pickup/);
  assert.equal(g.faceProfileSaved(biometrics('active', 'enrolled')), true);
  const simulated = biometrics('active', 'enrolled'); simulated.profile.simulated = true;
  assert.equal(g.faceSetupGuide(simulated, en).status, 'Face setup needs to be redone');
  assert.equal(g.faceSetupGuide(biometrics('active', 'duplicate_blocked'), en).status, 'Face setup on hold');
  // Expired: renew before a pickup that checks the face; nothing to do for QR-only pickups.
  const expired = g.faceSetupGuide(biometrics('expired', 'expired'), en, true);
  assert.deepEqual([expired.status, expired.actor, expired.tone], ['Face setup expired', 'Barangay facilitator', 'warning']);
  assert.match(expired.next, /renew your face setup before the pickup/);
  const expiredNotNeeded = g.faceSetupGuide(biometrics('expired', 'expired'), en, false);
  assert.deepEqual([expiredNotNeeded.status, expiredNotNeeded.tone], ['Face setup expired', 'neutral']);
  assert.match(expiredNotNeeded.next, /nothing to do now/);
  // No face pickup and no staff request: no instructions at all.
  for (const data of [biometrics(null, null), biometrics('active', null)]) {
    const idle = g.faceSetupGuide(data, en, false);
    assert.deepEqual([idle.status, idle.tone], ['Not needed right now', 'neutral']);
    assert.doesNotMatch(idle.next, /Visit your barangay|agree/i);
  }
  // A duplicate review is staff asking, so it shows even without a face pickup.
  assert.equal(g.faceSetupGuide(biometrics('active', 'pending_duplicate_review'), en, false).status, 'Pending review');
  assert.equal(g.faceSetupGuide(biometrics('active', null), bs).status, 'Adto sa barangay para sa face setup');
  assert.equal(g.pickupNeedsFace({ nextSchedule: schedule('QR_OR_BIOMETRIC') }), false, 'face is optional there');
  assert.equal(g.pickupNeedsFace({ nextSchedule: schedule('QR'), nextQrSchedule: schedule('QR_AND_BIOMETRIC') }), true);
});

test('my applications: each program beside its own status and decider; a returned one stays while the program is paused', () => {
  const label = (status, open = true) => { const guide = g.applicationGuide({ status }, open, en); return [guide.status, guide.actor]; };
  assert.deepEqual(label('pending'), ['Pending program review', 'DSWD staff']);
  assert.deepEqual(label('for_validation'), ['Program review in progress', 'DSWD staff']);
  assert.deepEqual(label('approved'), ['Approved', 'Barangay staff']);
  assert.deepEqual(label('needs_correction'), ['Correction requested', 'You']);
  assert.match(g.applicationGuide({ status: 'needs_correction' }, false, en).next, /resubmit when this program takes applications again/);
  assert.equal(g.applicationGuide({ status: 'pending' }, true, bs).status, 'Naghulat sa pagsusi sa programa');
  const wallet = { pickups: [pickup(), pickup({ scheduleId: 's2', program: { id: 'p2', code: 'X', name: 'Other' } })] };
  assert.deepEqual(g.programPickups(wallet, 'p1').map((item) => item.scheduleId), ['s1']);
  assert.equal(accountState.applicationAction({ status: 'needs_correction' }, { open: false, submitting: false }).kind, 'resubmit');
});

test('each pickup says whether it checks the face: from its own field (proposal 5), else its matching schedule, else unknown', () => {
  const overview = { enrollments: [], nextSchedule: schedule('BIOMETRIC'), nextQrSchedule: null };
  // The field on the pickup wins, also for a pickup that is not the next one.
  assert.equal(g.pickupRequirement(pickup({ scheduleId: 's9', verificationRequirement: 'QR_AND_BIOMETRIC' }), overview), 'QR_AND_BIOMETRIC');
  // Older servers: the pickup is matched to the next schedule by its id, never borrowed from another pickup.
  assert.equal(g.pickupRequirement(pickup({ scheduleId: 's1' }), overview), 'BIOMETRIC');
  assert.equal(g.pickupRequirement(pickup({ scheduleId: 's9' }), overview), null);
  assert.equal(g.pickupNeedsFace({ nextSchedule: null }, { pickups: [pickup({ scheduleId: 's9', verificationRequirement: 'BIOMETRIC' })] }), true);
  assert.equal(g.pickupNeedsFace({ nextSchedule: null }, { pickups: [pickup({ verificationRequirement: 'QR' })] }), false);

  const step = (item) => g.pickupStep({ wallet: { pickups: [item] }, overview: { enrollments: [], nextSchedule: null }, faceSaved: false }, en);
  // A second pickup that checks the face is found by its own field.
  assert.equal(step(pickup({ scheduleId: 's9', verificationRequirement: 'QR_AND_BIOMETRIC' })).action.target, 'face-setup');
  assert.equal(step(pickup({ scheduleId: 's9', canShowQr: false, verificationRequirement: 'MANUAL' })).status, 'Staff check your ID at the pickup');
  // Neither the pickup nor a schedule says: the app does not guess "ID check" or "face check".
  const unknown = step(pickup({ scheduleId: 's9', canShowQr: false }));
  assert.equal(unknown.status, 'Staff verify you at the pickup');
  assert.doesNotMatch(unknown.next, /face check|Face setup/);
});

test('after a 429 the app knows how long the server asked it to wait, and the message says it in minutes', async () => {
  const apiExports = {};
  const apiCode = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  let reply = { status: 429, body: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.', retryAfterSeconds: 125 } } };
  vm.runInNewContext(apiCode, { exports: apiExports, require: () => ({ Platform: { OS: 'android' } }), AbortController, setTimeout, clearTimeout,
    process: { env: { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4000/api/v1/mobile' } },
    fetch: async () => ({ status: reply.status, ok: reply.status < 300, headers: { get: () => null }, json: async () => reply.body }) });
  const errorsExports = {};
  const errorsCode = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/errors.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(errorsCode, { exports: errorsExports, require: () => apiExports });

  assert.equal(apiExports.rateLimitWait(), 0);
  const failure = await apiExports.getCurrentBeneficiary('token').catch((error) => error);
  assert.equal(failure.status, 429);
  const wait = apiExports.rateLimitWait();
  assert.ok(wait > 120_000 && wait <= 125_000, `waits about 125 s, got ${wait}`);
  assert.equal(errorsExports.friendlyError(failure, en), 'The server is busy with too many requests. Try again in 3 minutes.');
  assert.match(errorsExports.friendlyError(failure, bs), /human sa 3 ka minuto/);
  // The wait ends by itself; a successful request does not need to clear it.
  assert.equal(apiExports.rateLimitWait(Date.now() + 126_000), 0);
  // Without a server hint the app waits one minute.
  apiExports.clearRateLimit();
  reply = { status: 429, body: { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' } } };
  await apiExports.getCurrentBeneficiary('token').catch(() => null);
  assert.ok(apiExports.rateLimitWait() > 55_000 && apiExports.rateLimitWait() <= 60_000);
});

test('a record moved to another number reads as recovery, never as a correction to resubmit', () => {
  const note = 'This record now opens with another mobile number. Contact the barangay office if this was not you.';
  const status = accountState.accountStatus({ shared: true, beneficiary: { linkStatus: 'REJECTED', linkNote: note }, linkRequest: null, statusError: false });
  assert.deepEqual({ ...status }, { kind: 'recovery', moved: true });
  assert.equal(accountState.accountStatusText(status, en).title, 'Your record moved to another number');
  assert.match(accountState.accountStatusText(status, bs).body, /laing mobile number/);
  const guide = g.registrationGuide(status, en);
  assert.deepEqual([guide.status, guide.yourTurn, guide.action.target], ['Record moved to another number', false, 'recovery']);
  assert.doesNotMatch(JSON.stringify(guide), /resubmit|Fix/i);
  // An ordinary correction is unchanged.
  assert.equal(accountState.accountStatus({ shared: true, beneficiary: { linkStatus: 'REJECTED', linkNote: 'Blurry ID' }, linkRequest: null, statusError: false }).kind, 'correction');
});

test('a 401 on a signed-in request marks the session as ended by the server; sign-in requests do not', async () => {
  const apiExports = {};
  const apiCode = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(apiCode, { exports: apiExports, require: () => ({ Platform: { OS: 'android' } }), AbortController, setTimeout, clearTimeout,
    process: { env: { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4000/api/v1/mobile' } },
    fetch: async () => ({ status: 401, ok: false, headers: { get: () => null }, json: async () => ({ error: { code: 'SESSION_EXPIRED', message: 'Sign in again.' } }) }) });
  await apiExports.passwordLogin('+639171234567', 'wrong').catch(() => null);
  assert.equal(apiExports.sessionEndedByServer(), false, 'a failed login is not an ended session');
  await apiExports.getCurrentBeneficiary('revoked-session').catch(() => null);
  assert.equal(apiExports.sessionEndedByServer(), true);
  apiExports.clearSessionEnded();
  assert.equal(apiExports.sessionEndedByServer(), false);
});


test('each pickup names how staff check it: QR only, QR plus face, face, ID, or only what is known', () => {
  const overview = (requirement) => ({ enrollments: [], nextSchedule: schedule(requirement), nextQrSchedule: null });
  const method = (item, info) => { const m = g.pickupVerification(item, info, en); return [m.label, m.checksFace, m.usesQr]; };
  assert.deepEqual(method(pickup(), overview('QR')), ['QR code', false, true]);
  assert.deepEqual(method(pickup(), overview('QR_AND_BIOMETRIC')), ['QR code + face check', true, true]);
  assert.deepEqual(method(pickup({ canShowQr: false }), overview('BIOMETRIC')), ['Face check', true, false]);
  assert.deepEqual(method(pickup({ canShowQr: false }), overview('MANUAL')), ['ID check by staff', false, false]);
  assert.deepEqual(method(pickup({ verificationRequirement: 'QR_OR_BIOMETRIC' }), null), ['QR code or face check', false, true]);
  // Not the next schedule and no field: the QR is certain, a face check is not guessed either way.
  assert.deepEqual(method(pickup({ scheduleId: 's9' }), overview('QR')), ['QR code', null, true]);
  assert.deepEqual(method(pickup({ scheduleId: 's9', canShowQr: false }), overview('QR')), ['Checked by staff at the venue', null, false]);
  assert.equal(g.pickupVerification(pickup(), overview('QR_AND_BIOMETRIC'), bs).label, 'QR code + pagsusi sa nawong');
});


test('with face registration on the phone: Not enrolled, Re-enroll required, Pending review and complete, each with who acts', () => {
  const self = (consent, profile, available = true) => ({ ...biometrics(consent, profile), selfEnrollment: { available, reason: available ? null : 'IDENTITY_APPROVAL_REQUIRED' } });
  const none = g.faceSetupGuide(self('active', null), en, true);
  assert.deepEqual([none.status, none.actor, none.yourTurn], ['Not enrolled', 'You', true]);
  assert.match(none.next, /Register it here with a live selfie, or visit your barangay facilitator/);
  assert.equal(g.faceSetupGuide(self(null, null), en, false).status, 'Not enrolled', 'consent is given in the same step');
  const renew = g.faceSetupGuide(self('expired', 'expired'), en, true);
  assert.deepEqual([renew.status, renew.actor], ['Re-enroll required', 'You']);
  assert.equal(g.faceSetupGuide(self('active', 'pending_duplicate_review'), en, true).status, 'Pending review');
  assert.equal(g.faceSetupGuide(self('active', 'enrolled'), en, true).status, 'Face setup complete');
  // Before the Admin approves the identity, the facilitator path stays.
  assert.equal(g.faceSetupGuide(self('active', null, false), en, true).status, 'Visit your barangay for face setup');
  assert.equal(g.faceSetupGuide(self('active', null), bs, true).status, 'Wala pa ma-enroll');
});
