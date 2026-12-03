const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load() {
  const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', 'src', 'assistance.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, { exports, require: () => ({}) });
  return exports;
}

const { assistancePrograms, selectedProgram } = load();
const program = (id, name = id) => ({ id, code: id.toUpperCase(), name });
const pickup = (id, programId, slotStart, location, name) => ({ scheduleId: `s-${id}`, distributionId: `d-${id}`, title: id,
  program: program(programId, name), status: 'scheduled', mode: 'cash', amount: 1000, package: null,
  slotStart, slotEnd: slotStart, location, queueNumber: 1, canShowQr: true });
const enrollment = (programId, status, name = programId) => ({ id: `e-${programId}`, enrollmentDate: '2026-11-01', status,
  program: { ...program(programId, name), type: 'CASH', description: null, grantAmount: null } });

test('program and location come from the same pickup, the soonest one for each program', () => {
  const wallet = { pickups: [
    pickup('later', 'edu', '2026-12-10T09:00:00+08:00', 'Barangay Hall', 'Educational Assistance'),
    pickup('soon', 'edu', '2026-12-05T09:00:00+08:00', 'Barangay Covered Court', 'Educational Assistance'),
    pickup('food', 'food', '2026-12-07T09:00:00+08:00', 'Purok 3 Chapel', 'Food Packs'),
  ] };
  const programs = assistancePrograms(wallet, { enrollments: [enrollment('edu', 'approved', 'Educational Assistance')] });
  assert.deepEqual(Array.from(programs, ({ id, name, location }) => ({ id, name, location })), [
    { id: 'edu', name: 'Educational Assistance', location: 'Barangay Covered Court' },
    { id: 'food', name: 'Food Packs', location: 'Purok 3 Chapel' },
  ]);
  assert.equal(programs[0].pickup.scheduleId, 's-soon');
});

test('an approved program with nothing scheduled shows no location; pending or closed programs are not assigned', () => {
  const programs = assistancePrograms({ pickups: [] }, { enrollments: [
    enrollment('senior', 'APPROVED', 'Senior Citizen Pension'), enrollment('pwd', 'pending'), enrollment('old', 'withdrawn'),
  ] });
  assert.deepEqual(Array.from(programs, ({ name, location }) => ({ name, location })), [{ name: 'Senior Citizen Pension', location: null }]);
});

test('nothing assigned gives an empty list, and a blank venue counts as not assigned', () => {
  assert.equal(assistancePrograms(null, null).length, 0);
  assert.equal(assistancePrograms({ pickups: [] }, { enrollments: [] }).length, 0);
  assert.equal(assistancePrograms({ pickups: [pickup('x', 'edu', '2026-12-05T09:00:00+08:00', '  ')] }, null)[0].location, null);
  assert.equal(selectedProgram([], 'edu'), null);
});

test('the chosen program stays shown; a program that is gone falls back to the soonest pickup', () => {
  const programs = assistancePrograms({ pickups: [
    pickup('a', 'edu', '2026-12-05T09:00:00+08:00', 'Covered Court'), pickup('b', 'food', '2026-12-07T09:00:00+08:00', 'Chapel'),
  ] }, null);
  assert.equal(selectedProgram(programs, null).id, 'edu');
  assert.equal(selectedProgram(programs, 'food').location, 'Chapel');
  // Staff moved the food pickup to another venue: the next read shows the new venue for the same choice.
  const moved = assistancePrograms({ pickups: [
    pickup('a', 'edu', '2026-12-05T09:00:00+08:00', 'Covered Court'), pickup('b', 'food', '2026-12-07T09:00:00+08:00', 'Barangay Hall'),
  ] }, null);
  assert.equal(selectedProgram(moved, 'food').location, 'Barangay Hall');
  // Staff cancelled it: the screen falls back to the first program instead of showing stale details.
  const cancelled = assistancePrograms({ pickups: [pickup('a', 'edu', '2026-12-05T09:00:00+08:00', 'Covered Court')] }, null);
  assert.equal(selectedProgram(cancelled, 'food').id, 'edu');
});
