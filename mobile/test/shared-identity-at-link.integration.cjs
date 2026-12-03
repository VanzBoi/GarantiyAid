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

// A link made on a matched face check (live selfie vs photo ID) already verifies the person, so the app shows the
// identity as verified right away and never asks for a second ID and selfie. Needs the backend change
// "identity approved at linking" (proposal 12); on a backend without it, the test is skipped.
test('a phone linked on a matched face check is verified at once, with no second selfie', async (t) => {
  const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
  assert.ok(fs.existsSync(path.join(shared, '.env')), 'Prepare the shared-backend checkout, private .env and migrated test database first.');
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.AUTH_RATE_LIMIT_PER_15_MINUTES = '100';
  const uploadRoot = fs.mkdtempSync(path.join(tmpdir(), 'garantiyaid-identity-at-link-'));
  process.env.UPLOAD_ROOT = uploadRoot;
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { env }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/config/env.js'),
  ]);
  assert.equal(env.mobileAuthMode, 'DEVELOPMENT');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); fs.rmSync(uploadRoot, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const transpile = (file, requireFn, extra = {}) => {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, require: requireFn, ...extra });
    return exports;
  };
  const api = transpile('api.ts', () => ({ Platform: { OS: 'web' } }), {
    process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob,
  });
  const accountState = transpile('account-state.ts', () => ({}));
  const guide = transpile('status-guide.ts', () => ({}));
  const en = (value) => value;

  const suffix = randomUUID().slice(0, 8);
  const { barangayId } = await prisma.barangay.create({ data: { barangayName: `Identity fixture ${suffix}`, city: 'Cebu City', province: 'Cebu' } });
  const person = { firstName: 'Lorna', middleName: '', lastName: `Sample${suffix.replace(/[0-9]/g, (d) => 'abcdefghij'[d])}`, birthDate: '1988-03-04', sex: 'female', address: '4 Sample Street', barangayId };
  const contactNumber = `+639${randomInt(100_000_000, 1_000_000_000)}`;
  const registered = await api.registerBeneficiary({ ...person, contactNumber });
  const { accessToken: token } = await api.verifyOtp(contactNumber, 'register', registered.developmentOtp);

  await linkPhone({ t, base, api, token, contactNumber, person, identityAtLink: true });
  const beneficiary = await api.getCurrentBeneficiary(token);
  if (beneficiary.identityStatus !== 'APPROVED') {
    t.skip('This backend does not approve the identity at linking yet (proposal 12).');
    return;
  }
  assert.equal(beneficiary.isVerified, true);
  const status = accountState.accountStatus({ shared: true, beneficiary, linkRequest: null, statusError: false });
  assert.equal(status.kind, 'linked');
  assert.equal(status.identity, 'approved');
  assert.equal(accountState.canUseQrPass(status), true, 'The QR pass opens without another selfie.');
  const shown = guide.identityGuide(beneficiary.identityStatus, en);
  assert.equal(shown.status, 'Identity verified');
  assert.match(shown.next, /do not need to send another selfie/);
  // The server agrees: a claim pass is refused only because no event is assigned, not for the identity.
  await assert.rejects(api.issueClaimPass(token), (error) => error.code === 'CLAIM_PASS_UNAVAILABLE');
});
