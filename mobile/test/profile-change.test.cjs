const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const loaded = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/profile-change.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: loaded, require: () => ({}) });
const { profileValues, profileChanges, documentsNeeded, profileChangeProblems, profileChangeOf, openProfileChange, editProfileMode, profileChangeGroup } = loaded;

const official = profileValues({ firstName: 'Juan', middleName: null, lastName: 'Dela Cruz', birthDate: '2004-12-24T00:00:00.000Z', address: 'Purok 1, Sitio Liburon', barangayId: 'tisa' });

test('only the changed fields are sent, trimmed, with the birth date as YYYY-MM-DD', () => {
  assert.equal(official.birthDate, '2004-12-24');
  assert.deepEqual({ ...profileChanges(official, { ...official }) }, {});
  assert.deepEqual({ ...profileChanges(official, { ...official, address: '  Block 5, Lot 2 ', barangayId: 'guadalupe' }) },
    { address: 'Block 5, Lot 2', barangayId: 'guadalupe' });
});

test('each kind of change asks for its own proof', () => {
  assert.deepEqual({ ...documentsNeeded({ address: 'New street 5' }) }, { identity: false, residency: false });
  assert.deepEqual({ ...documentsNeeded({ lastName: 'Santos' }) }, { identity: true, residency: false });
  assert.deepEqual({ ...documentsNeeded({ birthDate: '2004-12-25', barangayId: 'b2' }) }, { identity: true, residency: true });
  const reason = 'I moved to a new house last month.';
  assert.deepEqual([...profileChangeProblems({ address: 'New street 5' }, reason, [])], [], 'An address change in the same barangay needs no document');
  assert.deepEqual([...profileChangeProblems({ barangayId: 'b2' }, reason, ['VALID_ID'])], ['residency_document']);
  assert.deepEqual([...profileChangeProblems({ barangayId: 'b2' }, reason, ['BARANGAY_CERTIFICATE'])], []);
  assert.deepEqual([...profileChangeProblems({ lastName: 'Santos' }, reason, ['PROOF_OF_RESIDENCY'])], ['identity_document']);
  assert.deepEqual([...profileChangeProblems({ lastName: 'Santos' }, reason, ['BIRTH_CERTIFICATE'])], []);
});

test('nothing is sent without a change, a reason, a name or a full address', () => {
  assert.deepEqual([...profileChangeProblems({}, 'Long enough reason', [])], ['no_change']);
  assert.deepEqual([...profileChangeProblems({ address: 'New street 5' }, 'short', [])], ['reason']);
  assert.deepEqual([...profileChangeProblems({ address: 'abc' }, 'Long enough reason', [])], ['address']);
  assert.deepEqual([...profileChangeProblems({ lastName: '' }, 'Long enough reason', ['VALID_ID'])], ['name']);
  assert.deepEqual([...profileChangeProblems({ birthDate: '' }, 'Long enough reason', ['VALID_ID'])], ['birth_date']);
});

test('Edit profile: a linked record is read-only, and changes go to staff one request at a time', () => {
  const pending = { kind: 'PROFILE_CHANGE', status: 'SUBMITTED' }, returned = { kind: 'PROFILE_CHANGE', status: 'CORRECTION' };
  assert.equal(editProfileMode({ shared: true, linked: false, changeRequests: true, open: null }), 'link_request', 'Not linked: edit the link request as before');
  assert.equal(editProfileMode({ shared: false, linked: true, changeRequests: false, open: null }), 'link_request', 'Standalone server');
  assert.equal(editProfileMode({ shared: true, linked: true, changeRequests: false, open: null }), 'read_only', 'Office system without change requests');
  assert.equal(editProfileMode({ shared: true, linked: true, changeRequests: true, open: null }), 'request');
  assert.equal(editProfileMode({ shared: true, linked: true, changeRequests: true, open: pending }), 'pending');
  assert.equal(editProfileMode({ shared: true, linked: true, changeRequests: true, open: returned }), 'correction');
  const list = [{ kind: 'BURIAL', status: 'SUBMITTED' }, { kind: 'PROFILE_CHANGE', status: 'COMPLETED' }, returned];
  assert.equal(openProfileChange(list), returned);
  assert.equal(openProfileChange([{ kind: 'PROFILE_CHANGE', status: 'REJECTED' }]), null);
  assert.deepEqual([profileChangeGroup('CORRECTION'), profileChangeGroup('SUBMITTED'), profileChangeGroup('COMPLETED'), profileChangeGroup('REJECTED')],
    ['action', 'progress', 'done', 'done']);
  const read = profileChangeOf({ details: { changes: { address: 'New 5' }, reason: 'Moved here', current: { address: 'Old 1' } } });
  assert.deepEqual(JSON.parse(JSON.stringify(read)), { changes: { address: 'New 5' }, reason: 'Moved here', current: { address: 'Old 1' } });
});
