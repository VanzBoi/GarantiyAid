const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const help = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/app-help.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: help });

test('questions about using the app are answered in the language they were asked', () => {
  const cases = [
    ['How do I reset my password?', 'reset-password', 'en'],
    ['Unsaon pag-reset sa akong password?', 'reset-password', 'bs'],
    ['Paano ko i-reset ang password ko?', 'reset-password', 'tl'],
    ['Nakalimutan ko ang password ko', 'reset-password', 'tl'],
    ['Napakyas akong face scan!', 'selfie', 'bs'],
    ['Paano gamitin ang QR claim pass?', 'qr', 'tl'],
    ['nawala akong sim, bag-ong numero na ko', 'recovery', 'bs'],
    ['Bakit ako na-logout?', 'logged-out', 'tl'],
    ['How do I apply for another program?', 'apply', 'en'],
    ['Unsaon pag-apply sa laing programa?', 'apply', 'bs'],
  ];
  for (const [question, topic, language] of cases) {
    const answer = help.answerAppQuestion(question);
    assert.ok(answer, question);
    assert.equal(answer.topic, topic, question);
    assert.equal(answer.language, language, question);
    assert.ok(answer.text.length > 40);
  }
  // The Tagalog and Bisaya answers are in their own language.
  assert.match(help.answerAppQuestion('Paano ko i-reset ang password ko?').text, /gumawa ng bagong password/);
  assert.match(help.answerAppQuestion('Unsaon pag-reset sa akong password?').text, /paghimo og bag-ong password/);
});

test('questions it does not know, and questions about the person\'s own records, are left to the office', () => {
  assert.equal(help.answerAppQuestion('What is the capital of France?'), null);
  assert.equal(help.answerAppQuestion('What is my claim status?'), null);
  // When the words do not tell the language, the app's language is used.
  assert.equal(help.questionLanguage('QR', 'bs'), 'bs');
});

test('help answers never state a person\'s status, amounts or dates', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/app-help.ts'), 'utf8');
  assert.doesNotMatch(source, /₱\s?\d|\$\s?\d|\b20\d\d-\d\d-\d\d\b/);
});
