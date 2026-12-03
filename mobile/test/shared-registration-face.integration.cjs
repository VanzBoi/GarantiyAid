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

// One live selfie at registration: with the separate pickup face consent it also becomes the pickup face profile when
// the office links the account; without it, no profile is made and Face setup stays available. A linked record is the
// office's: the app shows it read-only because the server refuses edits to it.
test('registration selfie with and without pickup face consent; a linked record cannot be edited from the phone', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const uploadRoot = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-registration-face-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }] = await Promise.all([load('src/app.js'), load('src/lib/prisma.js')]);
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
  const face = transpile('face-setup.ts');
  const changes = transpile('profile-change.ts');
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Registration face ${randomUUID().slice(0, 8)}`, city: 'Cebu City', province: 'Cebu' } });

  const person = async (firstName, pickupFaceConsent) => {
    const api = transpile('api.ts', { process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
      fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
    const details = { firstName, middleName: '', lastName: `Selfie${randomUUID().slice(0, 6).replace(/[0-9]/g, (d) => 'abcdefghij'[d])}`,
      birthDate: '1992-05-06', sex: 'female', address: '3 Selfie Street', barangayId };
    const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
    const registered = await api.registerBeneficiary({ ...details, contactNumber });
    const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
    // The app reads the server's features after sign-in, before the registration request is sent.
    api.setServerFeatures((await api.getCurrentBeneficiary(token)).serverFeatures);
    const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person: details, identityAtLink: true, pickupFaceConsent });
    return { api, token, beneficiaryId, details };
  };

  const yes = await person('Yolly', true);
  if (!yes.api.offersRegistrationFaceSetup()) {
    t.skip('This backend does not turn the registration selfie into a pickup face (registration_face_enrollment).');
    return;
  }
  const intake = await prisma.mobileIntake.findFirstOrThrow({ where: { kind: 'REGISTRATION', account: { beneficiaryId: yes.beneficiaryId } } });
  assert.deepEqual(intake.details.pickupFace, { consentGiven: true, consentVersion: 'v1.0' }, 'The separate choice reached the office');
  const withFace = await yes.api.getBiometrics(yes.token);
  assert.ok(withFace.profile, 'The registration selfie became the pickup face profile');
  assert.ok(['enrolled', 'pending_duplicate_review'].includes(withFace.profile.status), withFace.profile.status);
  assert.equal(withFace.consent?.status, 'active');
  t.diagnostic(`Profile from the registration selfie: ${withFace.profile.status}, self-enrolled ${withFace.profile.selfEnrolled}`);

  const no = await person('Nora', false);
  // Production runs the live face service (REMOTE); the link fixture restores this test server's own mode.
  const { env } = await load('src/config/env.js');
  const mode = env.biometricProcessorMode;
  env.biometricProcessorMode = 'REMOTE';
  t.after(() => { env.biometricProcessorMode = mode; });
  const withoutFace = await no.api.getBiometrics(no.token);
  assert.equal(withoutFace.profile, null, 'Saying no makes no profile');
  assert.equal(face.faceSetupKind(withoutFace, true), 'capture', 'Face setup stays available later');

  // The linked record is the office's: the server refuses edits, so the app shows it read-only.
  await assert.rejects(no.api.updateProfile(no.token, { address: '9 Other Street' }), (error) => error.code === 'STAFF_CORRECTION_REQUIRED');
  const me = await no.api.getCurrentBeneficiary(no.token);
  assert.equal(changes.editProfileMode({ shared: true, linked: me.linkStatus === 'LINKED', changeRequests: no.api.hasServerFeature('profile_change_requests'), open: null }),
    me.serverFeatures.includes('profile_change_requests') ? 'request' : 'read_only');
});
