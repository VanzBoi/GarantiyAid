const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');

// SHARED_BACKEND_DIR points the tests at another checkout, such as a worktree with a patch under review.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');
const load = (file) => import(pathToFileURL(path.join(shared, file)).href);

/**
 * Links a verified phone sign-up to a new beneficiary record the way the barangay office does it on the staff
 * backend: the app sends the registration request with a photo ID and a live selfie, the face check matches (a
 * local face-service fixture), and an administrator links the account. Returns the linked beneficiary id.
 */
async function linkPhone({ t, base, api, token, contactNumber, person, identityAtLink = false, pickupFaceConsent, contact = {} }) {
  const [{ default: prisma }, { issueAccessToken }, { env }] = await Promise.all([
    load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'), load('src/config/env.js'),
  ]);
  const suffix = randomUUID().slice(0, 8);
  const admin = await prisma.user.create({ data: { role: 'SYSTEM_ADMIN', username: `linkadmin${suffix}`, employeeId: `LINK${suffix}`,
    fullName: 'Synthetic link reviewer', email: `link${suffix}@example.invalid`, passwordHash: 'fixture-only', barangayId: person.barangayId } });
  const adminToken = (await issueAccessToken(admin, { ipAddress: '127.0.0.1' })).accessToken;
  const staffCall = async (route, body) => {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' } });
    const payload = await response.json();
    assert.ok(response.ok, `${route}: ${JSON.stringify(payload.error)}`);
    return payload.data;
  };
  const { beneficiaryId } = await prisma.beneficiary.create({ data: { barangayId: person.barangayId, firstName: person.firstName,
    lastName: person.lastName, address: person.address, birthDate: new Date(person.birthDate), sex: 'FEMALE' } });

  const mode = { processor: env.biometricProcessorMode, engine: env.biometricRemoteEngine, url: env.biometricServiceUrl };
  env.biometricRemoteEngine = 'DEEPFACE';
  env.biometricProcessorMode = 'REMOTE'; env.biometricServiceUrl = 'https://face-fixture.invalid';
  const transport = globalThis.fetch;
  const face = t.mock.method(globalThis, 'fetch', async (url, options) => url === 'https://face-fixture.invalid/represent'
    ? Response.json({ results: [{ embedding: [1, ...Array(511).fill(0)], is_real: true }] })
    : transport(url, options));
  try {
    const jpeg = Buffer.alloc(2048, 1); jpeg.set([0xff, 0xd8, 0xff]);
    const photo = (name) => ({ uri: `blob:${name}`, name, type: 'image/jpeg', blob: new Blob([jpeg], { type: 'image/jpeg' }) });
    const sent = await api.submitIntake(token, { kind: 'REGISTRATION', photoIdIndex: 0, selfie: photo('selfie.jpg'), pickupFaceConsent,
      details: { firstName: person.firstName, middleName: null, lastName: person.lastName, birthDate: person.birthDate, sex: 'FEMALE',
        address: person.address, sitioPurok: null, barangayId: person.barangayId, ...contact },
      documents: [{ documentType: 'VALID_ID', file: photo('id-front.jpg') }] });
    const check = await staffCall(`/mobile-account-requests/intakes/${sent.intakeId}/face-check`, { revision: sent.revision, beneficiaryId });
    assert.equal(check.result, 'MATCHED');
    const account = await prisma.beneficiaryMobileAccount.findUniqueOrThrow({ where: { contactNumber } });
    const { revision } = await prisma.mobileBeneficiaryAccount.findUniqueOrThrow({ where: { accountId: account.linkId } });
    await staffCall(`/mobile-account-requests/${account.linkId}/decision`, { decision: 'LINK', revision, intakeRevision: check.revision,
      beneficiaryId, confirmedIdentity: true, note: 'Compared the synthetic fixture record.' });
  } finally {
    face.mock.restore();
    env.biometricProcessorMode = mode.processor; env.biometricRemoteEngine = mode.engine; env.biometricServiceUrl = mode.url;
  }
  assert.equal((await api.getOfficeLink(token)).status, 'linked');
  // A backend with "identity approved at linking" approves the identity here (the face check matched). Most tests
  // exercise the ID-and-selfie review that still follows an in-person link, so they start from REQUIRED unless
  // they ask to keep the link's result.
  if (!identityAtLink) await startAtSelfieReview(prisma, { beneficiaryId });
  return beneficiaryId;
}

/**
 * A backend with "identity approved at linking" (proposal 12) approves the identity when the link's face check
 * matched. Tests of the ID-and-selfie review, which still follows an in-person link, call this right after their
 * link so they start from REQUIRED on either backend. Returns whether the link had approved the identity.
 */
async function startAtSelfieReview(prisma, where) {
  const linked = await prisma.mobileBeneficiaryAccount.findFirstOrThrow({ where });
  if (linked.identityStatus !== 'APPROVED') return false;
  await prisma.mobileBeneficiaryAccount.update({ where: { accountId: linked.accountId }, data: { identityStatus: 'REQUIRED', identityDocumentId: null } });
  if (linked.identityDocumentId) {
    await prisma.beneficiaryDocument.update({ where: { documentId: linked.identityDocumentId },
      data: { reviewStatus: 'SUBMITTED', reviewedById: null, reviewedAt: null, reviewNotes: null } });
  }
  return true;
}

module.exports = { linkPhone, startAtSelfieReview };
