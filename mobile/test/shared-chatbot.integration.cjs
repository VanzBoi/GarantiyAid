const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');

// The app's help chat on the office system is the staff backend's own help chatbot (/api/v1/chatbot), so this runs
// against the staff backend as it is, without any patch.
const shared = process.env.SHARED_BACKEND_DIR || path.resolve(__dirname, '../../shared-backend');

test('the help chat asks the office chatbot, saves the conversation, hands it to staff and shows their reply', async (t) => {
  require(path.join(shared, 'node_modules/dotenv')).config({ path: path.join(shared, '.env'), quiet: true });
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(process.env.DATABASE_URL).hostname), 'Use a local test database only.');
  process.env.CHATBOT_RATE_LIMIT_PER_15_MINUTES = '200';
  const load = (file) => import(pathToFileURL(path.join(shared, file)).href);
  const [{ default: app }, { default: prisma }, { issueAccessToken }] = await Promise.all([
    load('src/app.js'), load('src/lib/prisma.js'), load('src/modules/auth/auth.service.js'),
  ]);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await prisma.$disconnect(); });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { exports: api, require: () => ({ Platform: { OS: 'web' } }), process: { env: { EXPO_PUBLIC_API_URL: `${base}/mobile` } },
    fetch: (...args) => globalThis.fetch(...args), AbortController, setTimeout, clearTimeout, FormData, Blob });
  const suffix = randomUUID().slice(0, 8);
  const user = await prisma.user.create({ data: { role: 'SYSTEM_ADMIN', username: `chatadmin${suffix}`, employeeId: `C${suffix}`,
    fullName: 'Synthetic chat staff', email: `chat${suffix}@example.invalid`, passwordHash: 'fixture-only' } });
  const staffToken = (await issueAccessToken(user, { ipAddress: '127.0.0.1' })).accessToken;

  // Ask: the office chatbot answers in the chosen language, and the question and answer are saved by the office.
  // A question it cannot answer well is handed to staff by the chatbot itself.
  const reply = await api.askAssistant('unused', [{ role: 'user', text: 'Unsa ang akong dad-on sa pag-claim?' }], 'bs');
  assert.ok(reply.text.length > 10, 'an automated answer');
  assert.equal(typeof reply.escalated, 'boolean');
  const again = await api.askAssistant('unused', [{ role: 'user', text: 'What documents do I need for a program?' }], 'en');
  assert.ok(again.text.length > 10);

  // Escalate to staff: staff see it in their queue and reply from the web app; the app shows the reply.
  const escalated = await api.escalateOfficeChat('en');
  assert.equal(escalated.status, 'ESCALATED');
  const queue = await fetch(`${base}/chatbot/escalations`, { headers: { Authorization: `Bearer ${staffToken}` } }).then((response) => response.json());
  assert.ok(queue.data.escalations.some((session) => session.sessionId === escalated.sessionId), 'the conversation is in the staff queue');
  const answered = await fetch(`${base}/chatbot/escalations/${escalated.sessionId}/reply`, { method: 'POST',
    headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ messageText: 'Bring a valid ID and your QR pass.' }) });
  assert.equal(answered.status, 201);
  const current = await api.currentOfficeChat();
  assert.equal(current.session.status, 'ESCALATED');
  assert.equal(current.messages.at(-1).role, 'staff');

  // Chat history: every saved message, the staff reply included; clearing ends the conversation on the server.
  const history = await api.getAssistantMessages('unused');
  assert.deepEqual([...history.map((message) => message.role)], ['user', 'assistant', 'user', 'assistant', 'staff']);
  assert.equal(history[4].text, 'Bring a valid ID and your QR pass.');
  await api.clearAssistantMessages('unused');
  assert.equal((await api.getAssistantMessages('unused')).length, 0);
  assert.equal((await prisma.chatbotSession.findUnique({ where: { sessionId: escalated.sessionId } })).status, 'ENDED');
});
