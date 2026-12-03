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
  vm.runInNewContext(code, { exports, require: () => ({}), Object, Array });
  return exports;
};
const { faceSetupKind, faceProfileUsable, faceProblem, verifyOutcome, faceProblemText } = load('face-setup.ts');
const en = (value) => value;

const consent = { id: 'c1', version: 'v1.0', status: 'active', consentedAt: '2026-12-03T00:00:00Z', revokedAt: null, retentionUntil: '2027-12-03T00:00:00Z' };
const enrolled = { id: 'b1', consentId: 'c1', status: 'enrolled', simulated: false, processorCompatible: true, enrolledAt: '2026-12-03T00:00:00Z', lastVerifiedAt: null, selfEnrolled: true };
const overview = (extra = {}) => ({ enrollmentMethod: 'staff_assisted', processorMode: 'remote', policy: { version: 'v1.0', retentionUntil: '2027-12-03T00:00:00Z' },
  consent: null, profile: null, selfEnrollment: { available: true, reason: null }, ...extra });

test('face setup asks only for a live capture once the account is linked and the identity verified', () => {
  assert.equal(faceSetupKind(overview(), true), 'capture');
  assert.equal(faceSetupKind(overview({ consent }), true), 'capture');
  assert.equal(faceSetupKind(overview({ consent, profile: enrolled }), true), 'enrolled');
  assert.equal(faceProfileUsable(overview({ consent, profile: enrolled })), true);
});

test('without the server\'s trust in the person, face setup shows the next step instead of a camera', () => {
  assert.equal(faceSetupKind(overview(), false), 'link');
  assert.equal(faceSetupKind(overview({ selfEnrollment: { available: false, reason: 'LINK_REQUIRED' } }), true), 'link');
  assert.equal(faceSetupKind(overview({ selfEnrollment: { available: false, reason: 'IDENTITY_APPROVAL_REQUIRED' } }), true), 'identity');
  assert.equal(faceSetupKind(overview({ selfEnrollment: { available: false, reason: 'BENEFICIARY_NOT_ACTIVE' } }), true), 'inactive');
  assert.equal(faceSetupKind(overview({ selfEnrollment: { available: false, reason: 'REAL_FACE_SERVICE_REQUIRED' } }), true), 'service');
  assert.equal(faceSetupKind(overview({ selfEnrollment: undefined }), true), 'service', 'A server without phone enrollment');
});

test('a saved face that cannot be checked asks for a new capture; staff reviews come first', () => {
  for (const profile of [{ ...enrolled, status: 'revoked' }, { ...enrolled, status: 'expired' }, { ...enrolled, simulated: true }, { ...enrolled, processorCompatible: false }]) {
    assert.equal(faceSetupKind(overview({ consent, profile }), true), 'renew');
  }
  assert.equal(faceSetupKind(overview({ profile: enrolled }), true), 'renew', 'Enrolled but consent withdrawn');
  assert.equal(faceSetupKind(overview({ consent, profile: { ...enrolled, status: 'pending_duplicate_review' } }), true), 'review');
  assert.equal(faceSetupKind(overview({ consent, profile: { ...enrolled, status: 'duplicate_blocked' } }), false), 'blocked');
});

test('each refused registration or check maps to one problem with its own next step', () => {
  assert.equal(faceProblem('BIOMETRIC_PROFILE_NOT_FOUND', 404), 'no_profile');
  assert.equal(faceProblem('BIOMETRIC_LIVENESS_FAILED', 422), 'liveness');
  assert.equal(faceProblem('BIOMETRIC_REPLAY_DETECTED', 409), 'liveness');
  assert.equal(faceProblem('FACE_ID_MISMATCH', 422), 'mismatch');
  assert.equal(faceProblem('BIOMETRIC_NO_MATCH', 422), 'mismatch');
  assert.equal(faceProblem('BIOMETRIC_FACE_COUNT_INVALID', 422), 'capture');
  assert.equal(faceProblem('BIOMETRIC_CONSENT_NOT_FOUND', 404), 'consent');
  assert.equal(faceProblem('BIOMETRIC_CONSENT_INVALID', 409), 'consent');
  assert.equal(faceProblem('IDENTITY_APPROVAL_REQUIRED', 409), 'identity');
  assert.equal(faceProblem('BIOMETRIC_DUPLICATE_REVIEW_UNRESOLVED', 409), 'review');
  assert.equal(faceProblem('IDENTITY_REVIEW_CHANGED', 409), 'changed');
  assert.equal(faceProblem('REAL_FACE_SERVICE_REQUIRED', 503), 'outage');
  assert.equal(faceProblem('BIOMETRIC_SERVICE_UNAVAILABLE', 503), 'outage');
  assert.equal(faceProblem('NETWORK_ERROR'), 'outage');
  assert.equal(faceProblem('SOMETHING_NEW', 502), 'outage');
  assert.equal(faceProblem('RATE_LIMITED', 429), 'busy');
  assert.equal(faceProblem('SOMETHING_NEW', 400), 'other');
  const texts = ['no_profile', 'liveness', 'mismatch', 'near_match', 'profile_mismatch', 'id_unreadable', 'office', 'capture', 'consent', 'identity', 'review', 'changed', 'outage', 'busy', 'other']
    .map(problem => faceProblemText(problem, 'verify', en).title);
  assert.equal(new Set(texts).size, texts.length, 'Every problem has its own title');
  assert.match(faceProblemText('outage', 'setup', en).next, /Nothing was saved/);
  assert.match(faceProblemText('outage', 'verify', en).next, /Nothing was changed/);
  assert.match(faceProblemText('mismatch', 'setup', en).next, /facilitator can register your face in person/);
  assert.match(faceProblemText('mismatch', 'setup', en).next, /compared with the photo on the ID/, 'Says what the selfie is compared with');
});

test('a face check counts only when the server says it matched', () => {
  assert.equal(verifyOutcome({ verifiedAt: '2026-12-03T00:00:00Z' }), null);
  assert.equal(verifyOutcome({ result: 'MATCHED', livenessPassed: true }), null);
  assert.equal(verifyOutcome({ result: 'NO_MATCH', livenessPassed: true }), 'mismatch');
  assert.equal(verifyOutcome({ result: 'MATCHED', livenessPassed: false }), 'liveness');
  assert.equal(verifyOutcome({ result: 'LIVENESS_FAILED' }), 'liveness');
  assert.equal(verifyOutcome({ matched: false }), 'mismatch');
  assert.equal(verifyOutcome({}), 'other');
  assert.equal(verifyOutcome(null), 'other');
});

test('the phone calls the face check only on an office server that offers it', async () => {
  const api = {};
  const calls = [];
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } },
    AbortController, setTimeout, clearTimeout, FormData, Blob,
    fetch: async (url) => { calls.push(url); return { status: 200, ok: true, json: async () => ({ data: { verifiedAt: 'now' } }) }; },
  });
  const selfie = { uri: 'blob:x', name: 'face.jpg', type: 'image/jpeg', blob: new Blob(['x'], { type: 'image/jpeg' }) };
  api.setServerFeatures(['face_enrollment']);
  await assert.rejects(api.verifyEnrolledFace('token', selfie), /not available on the barangay office system/);
  assert.equal(calls.length, 0, 'No request is sent to a route the server does not have');
  api.setServerFeatures(['face_enrollment', 'face_verification']);
  assert.equal((await api.verifyEnrolledFace('token', selfie)).verifiedAt, 'now');
  assert.match(calls[0], /\/beneficiaries\/me\/biometrics\/verification$/);
});

test('the registration sends the separate pickup face choice only to a server that understands it', async () => {
  const api = {};
  const sent = [];
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } },
    AbortController, setTimeout, clearTimeout, FormData, Blob,
    fetch: async (url, options) => { sent.push(JSON.parse(options.body.get('submission'))); return { status: 200, ok: true, json: async () => ({ data: { intake: { intakeId: 'i1' } } }) }; },
  });
  const photo = (name) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: new Blob(['x'], { type: 'image/jpeg' }) });
  const registration = (pickupFaceConsent) => api.submitIntake('token', { kind: 'REGISTRATION', photoIdIndex: 0, selfie: photo('selfie.jpg'), pickupFaceConsent,
    details: { firstName: 'Ana', middleName: null, lastName: 'Sample', birthDate: '1990-01-01', sex: 'FEMALE', address: '1 Street', sitioPurok: null, barangayId: 'b1' },
    documents: [{ documentType: 'VALID_ID', file: photo('id.jpg') }] });

  api.setServerFeatures(['face_enrollment']);
  assert.equal(api.offersRegistrationFaceSetup(), false);
  await registration(true);
  assert.equal('pickupFace' in sent[0], false, 'An older server rejects unknown fields, so nothing is added');

  api.setServerFeatures(['face_enrollment', 'registration_face_enrollment']);
  assert.equal(api.offersRegistrationFaceSetup(), true);
  await registration(true);
  await registration(false);
  assert.deepEqual(sent[1].pickupFace, { consentGiven: true, consentVersion: 'v1.0' });
  assert.deepEqual(sent[2].pickupFace, { consentGiven: false, consentVersion: 'v1.0' }, 'Saying no is sent as no; the registration still goes through');
  assert.equal(sent[1].consentGiven, true, 'The selfie check consent stays separate');
});

test('precise face setup failures: close match, unreadable ID photo, liveness, and the office when staff must enroll', () => {
  const { FACE_MATCH_PROBLEMS, FACE_TRIES_BEFORE_OFFICE } = load('face-setup.ts');
  assert.equal(faceProblem('FACE_ID_MISMATCH', 422, { band: 'NEAR' }), 'near_match');
  assert.equal(faceProblem('FACE_ID_MISMATCH', 422, { band: 'LOW' }), 'mismatch');
  assert.equal(faceProblem('FACE_ID_MISMATCH', 422), 'mismatch', "Today's server sends no band");
  assert.equal(faceProblem('ID_PORTRAIT_UNREADABLE', 422), 'id_unreadable');
  assert.equal(faceProblem('BIOMETRIC_LIVENESS_FAILED', 422), 'liveness');
  assert.equal(faceProblem('STAFF_ENROLLMENT_REQUIRED', 409), 'office');
  assert.equal(faceProblem('FACE_PROFILE_MISMATCH', 422), 'profile_mismatch', 'A replacement must be the registered person');
  assert.match(faceProblemText('profile_mismatch', 'setup', en).title, /registered face/);
  assert.equal(faceSetupKind(overview({ selfEnrollment: { available: false, reason: 'STAFF_ENROLLMENT_REQUIRED' } }), true), 'office',
    'No camera when the server needs staff to register the face');
  assert.match(faceProblemText('office', 'setup', en).title, /office/);
  assert.match(faceProblemText('id_unreadable', 'setup', en).next, /facilitator can register your face in person/);
  assert.match(faceProblemText('near_match', 'setup', en).next, /brighter/);
  for (const problem of ['mismatch', 'near_match', 'id_unreadable', 'liveness', 'capture']) assert.ok(FACE_MATCH_PROBLEMS.includes(problem), problem);
  for (const problem of ['outage', 'busy', 'consent', 'changed']) assert.equal(FACE_MATCH_PROBLEMS.includes(problem), false, problem);
  assert.equal(FACE_TRIES_BEFORE_OFFICE, 2);

  const screen = fs.readFileSync(path.join(__dirname, '../src/screens/face-setup.tsx'), 'utf8');
  assert.match(screen, /const officeFirst = problem === 'id_unreadable' \|\| problem === 'office' \|\| failedTries >= FACE_TRIES_BEFORE_OFFICE;/);
  assert.match(screen, /variant=\{officeFirst \? 'outline' : 'primary'\}/, 'After two failed tries Retry is secondary');
  assert.match(screen, /kind === 'office' \? <OfficeStep/);
  assert.match(screen, /kind === 'office' \? t\('Face setup at your barangay office'/, 'The title does not say "Only the camera is used here" when the office must register the face');
  assert.match(screen, /I registered at the office · Refresh/, 'After the office visit, one tap reads the saved profile');
  assert.match(screen, /kind !== 'office' \? \(pickupNeedsFace/, 'No "optional" line when only the office can register the face');
});
