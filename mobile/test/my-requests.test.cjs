const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const loaded = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/my-requests.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: loaded, require: () => ({}), Intl, Date, Number });
const { requestDate, canRequestBurialAgain, burialPrefill, burialGroup, programGroup, REQUEST_GROUPS } = loaded;

test('dates read with the month name, never as 03/12/2026', () => {
  assert.equal(requestDate('2026-03-12'), 'Mar 12, 2026');
  assert.equal(requestDate('2026-12-02T16:30:00.000Z'), 'Dec 3, 2026', 'Manila day for a timestamp');
  assert.doesNotMatch(requestDate('2026-03-12'), /\//);
  assert.equal(requestDate(null), '');
  assert.equal(requestDate('not a date'), '');
});

test('a burial request can be made again only once the earlier one is finished', () => {
  for (const status of ['ISSUED', 'CLOSED']) assert.equal(canRequestBurialAgain({ status }), true, status);
  for (const status of ['DRAFT', 'IN_REVIEW', 'NEEDS_CORRECTION', 'READY']) assert.equal(canRequestBurialAgain({ status }), false, status);
  assert.equal(canRequestBurialAgain(null), false, 'Accepted by the barangay, no referral yet');
});

test('Request again copies only the four details, never documents or ids', () => {
  const earlier = { deceasedName: 'Lolo Dokio', deathDate: '2026-03-12T00:00:00.000Z', relationship: 'Grandson', purpose: 'Funeral costs',
    documents: [{ fileId: 'f1' }], intakeId: 'old', referralId: 'r1' };
  assert.deepEqual({ ...burialPrefill(earlier) }, { deceasedName: 'Lolo Dokio', deathDate: '2026-03-12', relationship: 'Grandson', purpose: 'Funeral costs' });
  assert.deepEqual({ ...burialPrefill({ deceasedName: 'Walk-in', deathDate: 'bad', relationship: 3 }) }, { deceasedName: 'Walk-in', deathDate: '', relationship: '', purpose: '' });
  assert.deepEqual({ ...burialPrefill(undefined) }, { deceasedName: '', deathDate: '', relationship: '', purpose: '' });
});

test('requests are grouped: needs your action, in progress, finished', () => {
  assert.deepEqual([...REQUEST_GROUPS], ['action', 'progress', 'done']);
  assert.equal(burialGroup('CORRECTION', null), 'action');
  assert.equal(burialGroup('SUBMITTED', null), 'progress');
  assert.equal(burialGroup('COMPLETED', { status: 'READY' }), 'progress');
  assert.equal(burialGroup('COMPLETED', { status: 'ISSUED' }), 'done');
  assert.equal(burialGroup('COMPLETED', { status: 'CLOSED' }), 'done');
  assert.equal(programGroup({ missingDocuments: true }), 'action');
  assert.equal(programGroup({ missingDocuments: false, enrollmentStatus: 'pending' }), 'progress');
  assert.equal(programGroup({ missingDocuments: false, enrollmentStatus: 'APPROVED' }), 'done');
  assert.equal(programGroup({ missingDocuments: false, closed: true }), 'done');
});

test('the burial form starts a new request from Request again, and the cards keep the badge off the title row', () => {
  const screen = fs.readFileSync(path.join(__dirname, '../src/screens/requests.tsx'), 'utf8');
  assert.match(screen, /const intakeId = params\.intakeId \|\| newRequestId\(\);/, 'A request again has no intakeId, so it gets a new one');
  assert.match(screen, /router\.push\(\{ pathname: '\/requests\/burial', params: \{ \.\.\.prefill \} \}\)/);
  const header = screen.slice(screen.indexOf('function RequestHeader'), screen.indexOf('function RequestAgainButton'));
  assert.ok(header.indexOf('<Badge') > header.lastIndexOf('</View>\n      </View>'), 'The badge is on its own line below the title');
});
