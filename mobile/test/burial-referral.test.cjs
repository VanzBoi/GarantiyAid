const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const loaded = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/burial-referral.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: loaded, require: () => ({}) });
const { burialReferralStep } = loaded;
const en = (value) => value;
const bs = (_, value) => value;

test('a filed burial referral never reads as approved before the receiving office answers', () => {
  for (const status of ['DRAFT', 'IN_REVIEW', 'NEEDS_CORRECTION']) {
    const step = burialReferralStep({ status }, en);
    assert.equal(step.label, 'Accepted · Documents being checked');
    assert.match(step.next, /not yet an approval/);
  }
  assert.equal(burialReferralStep(null, en).label, 'Accepted by barangay', 'an older server without referral details');
  assert.equal(burialReferralStep({ status: 'READY' }, en).label, 'Letter prepared · Waiting for signature');
  for (const status of ['DRAFT', 'IN_REVIEW', 'NEEDS_CORRECTION', 'READY', 'ISSUED']) {
    assert.doesNotMatch(burialReferralStep({ status }, en).label, /Approved/);
  }
});

test('an issued referral says to bring the applicant copy with a valid ID to the receiving office', () => {
  const step = burialReferralStep({ status: 'ISSUED', receivingOffice: 'City Social Welfare Office' }, en);
  assert.equal(step.tone, 'success');
  assert.match(step.next, /City Social Welfare Office/);
  assert.match(step.next, /valid ID/);
  assert.match(burialReferralStep({ status: 'ISSUED' }, bs).next, /applicant copy/);
});

test('a closed referral shows the receiving office answer', () => {
  assert.deepEqual(
    ['APPROVED_BY_OFFICE', 'DECLINED_BY_OFFICE', 'WITHDRAWN', 'OTHER'].map((outcome) => burialReferralStep({ status: 'CLOSED', outcome }, en).label),
    ['Approved by the receiving office', 'Not approved by the receiving office', 'Withdrawn', 'Response recorded'],
  );
  assert.equal(burialReferralStep({ status: 'CLOSED', outcome: 'DECLINED_BY_OFFICE' }, en).tone, 'error');
  assert.equal(burialReferralStep({ status: 'CLOSED', outcome: 'APPROVED_BY_OFFICE' }, bs).label, 'Naaprobahan sa opisina nga nidawat');
});
