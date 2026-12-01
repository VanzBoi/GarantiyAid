const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID, randomInt } = require('node:crypto');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');

// Runs this app's real API client against a local checkout of the staff backend (../../shared-backend): a phone that
// signed up with a texted code adds a password, logs in with it, is locked after repeated wrong passwords, and resets it.
test('a verified phone sets a password, logs in with it, is locked after wrong tries, and resets it with a code', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  // Uploaded test files go to a temporary folder, not the working directory.
  process.env.UPLOAD_ROOT = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'garantiyaid-test-uploads-'));
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }] = await Promise.all([load('src/app.js'), load('src/lib/prisma.js')]);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); });
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'web' } }),
    process: { env: { EXPO_PUBLIC_API_URL: `http://127.0.0.1:${server.address().port}/api/v1/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob,
  });

  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Password fixture ${randomUUID().slice(0, 8)}`, city: 'Cebu City', province: 'Cebu' } });
  const phone = `9${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ firstName: 'Rosa', middleName: '', lastName: 'Fixture', birthDate: '1970-06-07', sex: 'female',
    address: '5 Fixture Street', barangayId, contactNumber: phone });
  // Before the number is verified, a password cannot sign in.
  await assert.rejects(api.passwordLogin(phone, 'Sample2026'), (error) => error.code === 'INVALID_CREDENTIALS');
  const signUp = await api.verifyOtp(phone, 'register', registered.developmentOtp);
  assert.equal(signUp.beneficiary.hasPassword, false);

  // The sign-up password is saved with the new session, before the office links the account.
  await assert.rejects(api.changePassword(signUp.accessToken, { newPassword: 'password' }), (error) => error.status === 400);
  const saved = await api.changePassword(signUp.accessToken, { newPassword: 'Sample2026' });
  assert.equal(saved.hasPassword, true);
  assert.equal(saved.linkStatus, 'PENDING');
  const login = await api.passwordLogin(phone, 'Sample2026');
  assert.match(login.accessToken, /^gya_mobile_/);
  assert.equal(login.beneficiary.contactNumber, `+63${phone}`);
  assert.equal((await api.getCurrentBeneficiary(login.accessToken)).hasPassword, true);
  // An unknown number gives the same answer as a wrong password.
  await assert.rejects(api.passwordLogin('9000000001', 'Sample2026'), (error) => error.code === 'INVALID_CREDENTIALS');

  // Changing it needs the current password, and signs out the other phones.
  await assert.rejects(api.changePassword(login.accessToken, { newPassword: 'Another2026' }), (error) => error.code === 'CURRENT_PASSWORD_REQUIRED');
  await assert.rejects(api.changePassword(login.accessToken, { currentPassword: 'Wrong2026', newPassword: 'Another2026' }), (error) => error.code === 'INVALID_CURRENT_PASSWORD');
  await api.changePassword(login.accessToken, { currentPassword: 'Sample2026', newPassword: 'Another2026' });
  await assert.rejects(api.getCurrentBeneficiary(signUp.accessToken), (error) => error.status === 401);
  await api.getCurrentBeneficiary(login.accessToken);

  // Five wrong passwords lock password sign-in, even for the right one.
  for (let attempt = 1; attempt <= 4; attempt++) {
    await assert.rejects(api.passwordLogin(phone, `Wrong${attempt}2026`), (error) => error.code === 'INVALID_CREDENTIALS');
  }
  await assert.rejects(api.passwordLogin(phone, 'Wrong52026'), (error) => error.code === 'TOO_MANY_ATTEMPTS');
  await assert.rejects(api.passwordLogin(phone, 'Another2026'), (error) => error.code === 'TOO_MANY_ATTEMPTS');

  // A texted code resets it, unlocks sign-in, and ends every session. The server sends one code a minute, so the
  // earlier codes are moved a minute back instead of waiting.
  const ageCodes = () => prisma.beneficiaryMobileOtp.updateMany({ where: { account: { contactNumber: `+63${phone}` } }, data: { createdAt: new Date(Date.now() - 120_000) } });
  await ageCodes();
  const reset = await api.requestPasswordReset(phone);
  await assert.rejects(api.resetPassword({ contactNumber: phone, code: reset.developmentOtp === '000000' ? '111111' : '000000', newPassword: 'Restored2026' }),
    (error) => error.code === 'OTP_INCORRECT');
  assert.deepEqual({ ...await api.resetPassword({ contactNumber: phone, code: reset.developmentOtp, newPassword: 'Restored2026' }) }, { passwordReset: true });
  await assert.rejects(api.getCurrentBeneficiary(login.accessToken), (error) => error.status === 401);
  await assert.rejects(api.passwordLogin(phone, 'Another2026'), (error) => error.code === 'INVALID_CREDENTIALS');
  const restored = await api.passwordLogin(phone, 'Restored2026');
  assert.equal((await api.getCurrentBeneficiary(restored.accessToken)).hasPassword, true);
  // Code log in keeps working alongside the password.
  await ageCodes();
  const code = await api.requestOtp(phone, 'login');
  assert.match((await api.verifyOtp(phone, 'login', code.developmentOtp)).accessToken, /^gya_mobile_/);
});
