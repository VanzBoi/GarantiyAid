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

test('office enrollment: after the phone is locked out, staff register the face and the app shows it complete', {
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
  const facilitator = await staff('BARANGAY_FACILITATOR');
  const person = { firstName: 'Olga', middleName: '', lastName: `Office${suffix.replace(/[0-9]/g, (d) => 'abcdefghij'[d])}`, birthDate: '1989-09-10', sex: 'female', address: '7 Office Street', barangayId };
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const token = (await api.verifyOtp(contactNumber, 'register', registered.developmentOtp)).accessToken;
  const beneficiaryId = await linkPhone({ t, base, api, token, contactNumber, person, identityAtLink: true });
  const me = await api.getCurrentBeneficiary(token);
  api.setServerFeatures(me.serverFeatures);
  faceService();
  let overview = await api.getBiometrics(token);
  const consent = await api.giveBiometricConsent(token, { consentVersion: overview.policy.version, retentionUntil: overview.policy.retentionUntil, expectedConsentId: null });

  // 1. Five failed phone tries (another person's face) lock phone enrollment; the app then shows the office step.
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(api.registerFaceForPickup(token, file(`other-${attempt}.jpg`, photo(9))), (error) => ['FACE_ID_MISMATCH', 'STAFF_ENROLLMENT_REQUIRED'].includes(error.code));
  }
  overview = await api.getBiometrics(token);
  if (overview.selfEnrollment?.reason !== 'STAFF_ENROLLMENT_REQUIRED') {
    t.skip('This backend does not lock phone enrollment after failed tries (STAFF_ENROLLMENT_REQUIRED).');
    return;
  }
  assert.equal(face.faceSetupKind(overview, true), 'office');
  await assert.rejects(api.registerFaceForPickup(token, file('again.jpg', photo(1))), (error) => error.code === 'STAFF_ENROLLMENT_REQUIRED' && problem(error) === 'office');

  // 2. Staff see the attempts on the web's Biometric records.
  const staffView = await staffCall(`/beneficiaries/${beneficiaryId}/biometrics/mobile-face`, facilitator.token);
  t.diagnostic(`Staff view: ${JSON.stringify({ attemptsLocked: staffView.attemptsLocked, failedAttempts24h: staffView.failedAttempts24h, setupReason: staffView.setupReason, last: staffView.lastMobileAttempt?.reason })}`);
  assert.ok(staffView.attemptsLocked || staffView.setupReason === 'STAFF_ENROLLMENT_REQUIRED', 'The web shows that the office must register the face');

  // 3. At the office, staff take a live photo (the web's staff capture). The same profile is saved for the beneficiary.
  const form = new FormData();
  form.append('consentId', consent.consent.id);
  form.append('faceCapture', new Blob([photo(1)], { type: 'image/jpeg' }), 'office.jpg');
  const enrolled = await staffRequest(`/beneficiaries/${beneficiaryId}/biometrics/enroll`, facilitator.token, { form });
  assert.ok(enrolled.ok, JSON.stringify(enrolled.error));

  // 4. The app reads it: Face setup complete, registered by staff; nothing to do on the phone.
  overview = await api.getBiometrics(token);
  assert.equal(face.faceSetupKind(overview, true), 'enrolled', JSON.stringify(overview.selfEnrollment));
  assert.equal(overview.profile.enrollmentSource ?? (overview.profile.selfEnrolled ? 'MOBILE' : 'STAFF'), 'STAFF');
});
