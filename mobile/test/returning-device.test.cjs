const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

test('a phone that signed in once opens on Log in after logout; a new phone sees the welcome tour', async () => {
  const saved = new Map();
  const localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, String(value)), removeItem: (key) => saved.delete(key) };
  const storage = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/session-storage.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: storage, require: (name) => name === 'react-native' ? { Platform: { OS: 'web' } } : {}, localStorage, JSON, Promise });
  assert.equal(await storage.isReturningDevice(), false, 'New phone: welcome tour');
  await storage.markReturningDevice();
  assert.equal(await storage.isReturningDevice(), true);
  await storage.storeToken('token');
  await storage.clearStoredToken();
  assert.equal(await storage.isReturningDevice(), true, 'Logout keeps it: the next open is Log in');
  assert.deepEqual([...saved.values()], ['1'], 'Only a flag is kept; no number, name or token');

  const source = fs.readFileSync(path.join(__dirname, '../src/screens/entry.tsx'), 'utf8');
  const footer = source.slice(source.indexOf('export function Onboarding'), source.indexOf('<LanguageToggle />'));
  assert.ok(footer.indexOf("flow('login')") < footer.indexOf("flow('valid-id')"), 'Log in is the first button');
  assert.match(footer, /<Button variant="outline" icon=\{UserPlus\} onPress=\{\(\) => flow\('valid-id'\)\}>/, 'Create account is the second, outline button');
});
