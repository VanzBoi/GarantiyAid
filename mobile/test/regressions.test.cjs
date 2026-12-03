const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the source with controlled requests and storage, without an emulator.
const withPullRefresh = (components) => new Proxy(components, { get: (target, key) => (key === 'usePullRefresh' && !(key in target) ? () => {} : target[key]) });
function loadSource(file, mocks, globals = {}) {
  const output = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } },
  ).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    ...globals,
    exports,
    require: (name) => {
      // Pull to refresh only registers a handler; a screen rendered outside navigation has nothing to register.
      if (name === '../components' && mocks[name]) return withPullRefresh(mocks[name]);
      // The program catalog has no imports, so screens use the real one unless a test overrides it.
      if (name === '../programs' && !(name in mocks)) return loadSource('programs.ts', {});
      if (name === './biometrics') return { BiometricSummary: 'BiometricSummary', BiometricPrivacy: 'BiometricPrivacy', BiometricConsentScreen: 'BiometricConsentScreen', BiometricEnrollmentScreen: 'BiometricEnrollmentScreen' };
      if (name === './support') return { SupportContent: 'SupportContent' };
      if (name === '../registration-recovery') return loadSource('registration-recovery.tsx', { react: mocks.react, './components': mocks['../components'],
        'expo-router': { router: { push: () => {} }, ...mocks['expo-router'] }, 'react-native': { View: 'View', ...mocks['react-native'] },
        'lucide-react-native': new Proxy({}, { get: (_, key) => String(key) }), './state': mocks['../state'] ?? { useDemo: () => ({ t: (en) => en }) } });
      if (name === './document-checklist') return { DocumentChecklist: 'DocumentChecklist' };
      if (name === './document-preview') return { DocumentPreview: 'DocumentPreview' };
      if (name === './notification-settings') return { NotificationSettings: 'NotificationSettings' };
      if (name === './phone-alerts') return { PhoneAlerts: 'PhoneAlerts' };
      if (name === '../barangay-picker') return { BarangayPicker: 'BarangayPicker' };
      if (name === '../birth-date-picker') return { BirthDatePicker: 'BirthDatePicker' };
      if (name === '../build' && !(name in mocks)) return { BARCODE_SCANNER: true };
      if (name === '../assistance' && !(name in mocks)) return loadSource('assistance.ts', {});
      // The account-state rules have no imports of their own; screens and state use the real ones.
      if ((name === './account-state' || name === '../account-state') && !(name in mocks)) return loadSource('account-state.ts', {});
      if (name === '../errors' && !(name in mocks)) return loadSource('errors.ts', { './api': mocks['../api'] ?? { ApiRequestError: class extends Error {} } });
      if (name === './home' && !(name in mocks)) return { AccountStatusCard: 'AccountStatusCard' };
      // The status guides are plain rules; the card that shows one is a stand-in that renders its words.
      if (name === '../status-guide' && !(name in mocks)) return loadSource('status-guide.ts', {});
      if (name === '../claim-progress' && !(name in mocks)) return loadSource('claim-progress.ts', {
        './api': mocks['../api'] ?? { IS_SHARED_BACKEND: true }, './account-state': loadSource('account-state.ts', {}), './format': mocks['../format'] ?? loadSource('format.ts', {}) });
      if (name === '../status-card' && !(name in mocks)) return { StatusCard: 'StatusCard', openGuideTarget: () => {} };
      // Live updates are their own module; screens only ask whether pickup steps arrive live.
      if (name === '../realtime' && !(name in mocks)) return { livePickupUpdates: () => false, notePickupUpdate: () => {} };
      if (name === './status-guide' && !(name in mocks)) return loadSource('status-guide.ts', {});
      // The update banner needs a release build; screens only read the running version.
      if (name === '../updates' && !(name in mocks)) return { runningVersion: () => ({ enabled: false }), UpdateBanner: () => null };
      // Pickup cards and receipts are their own screen; the screens that show them get stand-ins.
      if (name === './pickup' && !(name in mocks)) return { PickupCard: 'PickupCard', ReceivedCard: 'ReceivedCard', openPickupReceipt: () => {}, openPickupQr: () => {}, usePickupRefresh: () => {} };
      if (name === '../records-notice' && !(name in mocks)) return { RecordsNotice: () => null }; if (name === '../idle-logout' && !(name in mocks)) return { useIdleHold: () => {} }; if (name === '../signed-out-notice' && !(name in mocks)) return { SignedOutNotice: () => null }; if (name === '../otp-help' && !(name in mocks)) return { codeHelp: () => ({ tone: 'info', text: '' }) }; if (name === '../burial-referral' && !(name in mocks)) return loadSource('burial-referral.ts', {}); if (name === '../my-requests' && !(name in mocks)) return loadSource('my-requests.ts', {}); if (name === '../profile-change' && !(name in mocks)) return loadSource('profile-change.ts', {}); if (name === '../contact' && !(name in mocks)) return loadSource('contact.ts', {}); if (name === './requests' && !(name in mocks)) return { ProfileChangeLines: () => null }; if (name === '../document-file' && !(name in mocks)) return { prepareDocumentFile: async () => ({}) }; if (name === '../app-help' && !(name in mocks)) return { answerAppQuestion: () => null }; if (name === './records-cache' && !(name in mocks)) return { loadConfirmedRecords: async () => null, saveConfirmedRecords: async () => {}, clearConfirmedRecords: async () => {} }; assert.ok(name in mocks, `Unexpected import: ${name}`);
      // Screens may memoize callbacks or refresh on focus; tests render once, so these are no-ops.
      if (name === 'react') return { useCallback: (callback) => callback, ...mocks.react };
      if (name === 'expo-router') return { useFocusEffect: () => {}, ...mocks['expo-router'] };
      return mocks[name];
    },
  });
  return exports;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function notificationSettings(api, language = 'en') {
  const slots = []; let cursor = 0, effect, resets = 0;
  const state = { accessToken: 'settings-owner', reset: async () => { resets++; }, t: (en, bs) => language === 'en' ? en : bs };
  const useState = initial => { const id = cursor++; if (!(id in slots)) slots[id] = initial; return [slots[id], value => { slots[id] = value; }]; };
  const source = loadSource('screens/notification-settings.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState,
      useRef: initial => useState({ current: initial })[0], useEffect: callback => { effect = callback; } },
    'react-native': { Platform: { OS: 'web' }, Pressable: 'Pressable', Switch: 'Switch', View: 'View' }, '../components': new Proxy({}, { get: (_, key) => key === 'styles' ? {} : String(key) }),
    '../api': { ApiRequestError, IS_SHARED_BACKEND: true, ...api }, '../state': { useDemo: () => state }, '../theme': { colors: {} },
  });
  const render = () => { cursor = 0; return source.SavedNotificationSettings(); };
  const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  return { render, nodes, state, start: () => effect(), resets: () => resets,
    button: (en, bs) => nodes(render()).find(node => node.type === 'Button' && node.children[0] === state.t(en, bs)),
    switches: () => nodes(render()).filter(node => node.props?.accessibilityRole === 'switch'), wrapper: () => source.NotificationSettings() };
}

test('notification settings load real values and retain failed changes until a single save is confirmed in EN and BS', async () => {
  for (const language of ['en', 'bs']) {
    const initial = { enrollmentUpdates: true, scheduleUpdates: false, claimUpdates: true };
    let loads = 0, saves = 0, result = deferred(), body;
    const screen = notificationSettings({ getNotificationPreferences: async () => { if (++loads === 1) throw new Error('Offline'); return initial; },
      updateNotificationPreferences: async (_token, input) => { saves++; body = input; return result.promise; } }, language);
    screen.render(); const cleanup = screen.start(); assert.equal(screen.switches().length, 0); await new Promise(setImmediate);
    assert.equal(screen.switches().length, 0);
    await screen.button('Try again', 'Sulayi pag-usab').props.onPress(); await new Promise(setImmediate);
    assert.deepEqual(screen.switches().map(node => node.props.accessibilityState.checked), [true, false, true]);
    assert.deepEqual(screen.switches().map(node => node.props['aria-checked']), [true, false, true]);
    assert.ok(screen.switches().every(node => node.props.style.at(-1).minHeight === 48));
    screen.switches()[0].props.onPress();
    const pending = screen.button('Save preferences', 'Tipigi ang mga setting').props.onPress();
    screen.button('Save preferences', 'Tipigi ang mga setting').props.onPress(); assert.equal(saves, 1);
    assert.ok(screen.switches().every(node => node.props.disabled));
    result.reject(new Error('Unconfirmed save')); await pending; await new Promise(setImmediate);
    assert.equal(screen.switches()[0].props.accessibilityState.checked, false); assert.equal(screen.button('Save preferences', 'Tipigi ang mga setting').props.disabled, false);
    assert.ok(screen.nodes(screen.render()).some(node => node.props?.accessibilityRole === 'alert' && node.props.accessibilityLiveRegion === 'polite'));
    assert.ok(!JSON.stringify(screen.render()).includes(screen.state.t('Preferences saved to your account.', 'Natipig sa imong account ang mga setting.')));
    result = deferred(); screen.button('Save preferences', 'Tipigi ang mga setting').props.onPress(); result.resolve(body); await new Promise(setImmediate);
    assert.deepEqual({ ...body }, { ...initial, enrollmentUpdates: false }); assert.equal(saves, 2);
    assert.ok(JSON.stringify(screen.render()).includes(screen.state.t('Preferences saved to your account.', 'Natipig sa imong account ang mga setting.')));
    assert.equal(screen.button('Save preferences', 'Tipigi ang mga setting').props.disabled, true);
    assert.equal(screen.wrapper().props.key, 'settings-owner'); cleanup();
  }
});

test('late notification preference reads and saves cannot affect a closed account; current 401 signs out', async () => {
  const initial = { enrollmentUpdates: true, scheduleUpdates: true, claimUpdates: true };
  for (const operation of ['load', 'save']) for (const outcome of ['success', 'unauthorized']) {
    const waiting = deferred();
    const screen = notificationSettings({ getNotificationPreferences: async () => operation === 'load' ? waiting.promise : initial,
      updateNotificationPreferences: async () => waiting.promise });
    screen.render(); const cleanup = screen.start(); await new Promise(setImmediate);
    if (operation === 'save') { screen.switches()[0].props.onPress(); screen.button('Save preferences', 'Tipigi ang mga setting').props.onPress(); }
    cleanup();
    if (outcome === 'unauthorized') waiting.reject(new ApiRequestError(401)); else waiting.resolve(initial);
    await new Promise(setImmediate); assert.equal(screen.resets(), 0);
    assert.ok(!JSON.stringify(screen.render()).includes('Preferences saved to your account.'));
  }
  const expired = notificationSettings({ getNotificationPreferences: async () => { throw new ApiRequestError(401); } });
  expired.render(); const cleanup = expired.start(); await new Promise(setImmediate); assert.equal(expired.resets(), 1); cleanup();
});

test('document downloads authenticate privately, validate saved bytes, and reject unavailable or mismatched files', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.4\nSynthetic transport fixture').buffer;
  const record = { ...document('saved/id'), mimeType: 'application/pdf', sizeBytes: bytes.byteLength };
  let reply = { type: 'application/pdf', bytes, status: 200 }, calls = 0, reads = 0;
  const api = loadSource('api.ts', { 'react-native': { Platform: { OS: 'web' } } }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4000/api/v1/mobile' } }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      calls++; assert.ok(url.endsWith('/documents/saved%2Fid/content')); assert.ok(!url.includes('private-session'));
      assert.equal(init.headers.Authorization, 'Bearer private-session'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'error');
      return { ok: reply.status === 200, status: reply.status, headers: new Headers({ 'content-type': reply.type, 'content-length': String(reply.length ?? reply.bytes.byteLength) }),
        json: async () => ({ error: { code: 'DOCUMENT_FILE_NOT_FOUND', message: 'Do not expose a private server message.' } }),
        arrayBuffer: async () => { reads++; return reply.bytes; } };
    },
  });
  assert.equal((await api.downloadDocument('private-session', record)).bytes.length, bytes.byteLength);
  for (const status of [401, 404, 503]) {
    reply.status = status;
    await assert.rejects(api.downloadDocument('private-session', record), error => error.status === status && !error.message.includes('private server message'));
  }
  reply = { type: 'text/html', bytes, status: 200 };
  await assert.rejects(api.downloadDocument('private-session', record), error => error.code === 'DOCUMENT_PREVIEW_INVALID');
  reply = { type: 'application/pdf', bytes: new TextEncoder().encode('<html>not a document</html>').buffer, status: 200 };
  await assert.rejects(api.downloadDocument('private-session', { ...record, sizeBytes: reply.bytes.byteLength }), error => error.code === 'DOCUMENT_PREVIEW_INVALID');
  reply = { type: 'application/pdf', bytes, status: 200, length: 6 * 1024 * 1024 }; const before = reads;
  await assert.rejects(api.downloadDocument('private-session', record), error => error.code === 'DOCUMENT_PREVIEW_INVALID'); assert.equal(reads, before);
  const beforeRequests = calls;
  await assert.rejects(api.downloadDocument('private-session', { ...record, sizeBytes: 6 * 1024 * 1024 }), error => error.code === 'DOCUMENT_PREVIEW_INVALID');
  assert.equal(calls, beforeRequests);
});

test('closing a document download aborts its private request', async () => {
  let signal;
  const api = loadSource('api.ts', { 'react-native': { Platform: { OS: 'android' } } }, {
    process: { env: {} }, AbortController, setTimeout, clearTimeout,
    fetch: async (_url, init) => { signal = init.signal; return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))); },
  });
  const controller = new AbortController();
  const pending = api.downloadDocument('private', { ...document('saved'), mimeType: 'application/pdf' }, controller.signal);
  controller.abort(); await assert.rejects(pending, error => error.code === 'DOCUMENT_DOWNLOAD_FAILED'); assert.equal(signal.aborted, true);
});

test('browser document copies use revocable blob URLs and safe filenames without exposing API credentials', async () => {
  const urls = [], revoked = [], links = [];
  class FileError extends Error { constructor(code) { super(code); this.code = code; } }
  const adapter = loadSource('document-file.ts', { 'react-native': { Platform: { OS: 'web' } }, './api': { ApiRequestError: FileError } }, {
    Blob, URL: { createObjectURL: blob => { urls.push(blob); return 'blob:private-local-copy'; }, revokeObjectURL: value => revoked.push(value) },
    document: { createElement: () => ({ click() { this.clicked = true; }, remove() { this.removed = true; } }), body: { appendChild: link => links.push(link) } },
  });
  const file = await adapter.prepareDocumentFile({ bytes: new Uint8Array([37, 80, 68, 70, 45]), mimeType: 'application/pdf', name: '../../Unsafe:name.png' });
  assert.equal(urls[0].type, 'application/pdf'); assert.ok(!file.name.match(/[/:\\]/)); assert.ok(file.name.endsWith('.pdf'));
  await file.save('Download'); assert.equal(links[0].href, 'blob:private-local-copy'); assert.equal(links[0].download, file.name); assert.equal(links[0].removed, true);
  file.dispose(); file.dispose(); assert.equal(revoked.length, 1); await assert.rejects(file.save('Download'), error => error.code === 'DOCUMENT_PREVIEW_CLOSED');
});

test('native document copies stay in app cache, use the system chooser and clean up failed or closed previews', async () => {
  const entries = new Map(), deleted = [], shared = []; let failWrite = false;
  const uri = parts => parts.map(part => typeof part === 'string' ? part : part.uri).join('/');
  class Directory {
    constructor(...parts) { this.uri = uri(parts); }
    get exists() { return entries.has(this.uri); }
    create() { entries.set(this.uri, 'directory'); }
    delete() { deleted.push(this.uri); for (const path of entries.keys()) if (path === this.uri || path.startsWith(this.uri + '/')) entries.delete(path); }
  }
  class File extends Directory {
    create() { entries.set(this.uri, new Uint8Array()); }
    write(bytes) { if (failWrite) throw new Error('Synthetic write failure'); entries.set(this.uri, bytes); }
  }
  class FileError extends Error { constructor(code) { super(code); this.code = code; } }
  entries.set('file:///private-cache/garantiyaid-document-previews/leftover/old.pdf', new Uint8Array());
  entries.set('file:///private-cache/garantiyaid-document-previews', 'directory');
  const adapter = loadSource('document-file.ts', { 'react-native': { Platform: { OS: 'android' } }, './api': { ApiRequestError: FileError },
    'expo-file-system': { Directory, File, Paths: { cache: 'file:///private-cache' } },
    'expo-sharing': { isAvailableAsync: async () => true, shareAsync: async (path, options) => shared.push({ path, options }) } });
  const input = { bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), mimeType: 'image/png', name: '../my-id.pdf' };
  const prepared = await adapter.prepareDocumentFile(input);
  assert.ok(prepared.uri.startsWith('file:///private-cache/garantiyaid-document-previews/')); assert.ok(prepared.uri.endsWith('.png'));
  assert.ok(!entries.has('file:///private-cache/garantiyaid-document-previews/leftover/old.pdf'));
  await prepared.save('Choose app'); assert.equal(shared[0].path, prepared.uri); assert.equal(shared[0].options.mimeType, 'image/png');
  prepared.dispose(); assert.ok(!entries.has(prepared.uri));
  await assert.rejects(prepared.save('Choose app'), error => error.code === 'DOCUMENT_PREVIEW_CLOSED');
  entries.clear(); // The OS may reclaim cache while the app is still running.
  const restored = await adapter.prepareDocumentFile(input);
  assert.equal(entries.get('file:///private-cache/garantiyaid-document-previews'), 'directory'); restored.dispose();
  failWrite = true; const before = deleted.length;
  await assert.rejects(adapter.prepareDocumentFile(input), /Synthetic write failure/); assert.equal(deleted.length, before + 1);
});

function documentViewer(download, prepare, language = 'en', platform = 'web') {
  let cursor = 0, effect, resets = 0, closed = 0; const slots = [];
  const state = { accessToken: 'owner', reset: async () => { resets++; }, t: (en, bs) => language === 'en' ? en : bs };
  const useState = initial => { const id = cursor++; if (!(id in slots)) slots[id] = initial; return [slots[id], value => { slots[id] = value; }]; };
  const source = loadSource('screens/document-preview.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState,
      useRef: initial => useState({ current: initial })[0], useEffect: callback => { effect = callback; } },
    'react-native': { Platform: { OS: platform }, Modal: 'Modal', View: 'View', Image: 'Image' },
    '../components': new Proxy({}, { get: (_, key) => String(key) }), '../theme': { colors: {} }, '../state': { useDemo: () => state },
    '../api': { ApiRequestError, downloadDocument: download }, '../document-file': { prepareDocumentFile: prepare },
  }, { AbortController });
  const render = () => { cursor = 0; return source.DocumentPreview({ document: document('saved'), onClose: () => { closed++; } }); };
  const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  return { render, nodes, start: () => effect(), state, resets: () => resets, closed: () => closed,
    button: (en, bs) => nodes(render()).find(node => node.type === 'Button' && node.children[0] === state.t(en, bs)) };
}

test('document previews discard pending files and unauthorized results after closing', async () => {
  for (const stage of ['download', 'prepare', 'unauthorized']) {
    const waiting = deferred(); let disposed = 0, prepared = 0, signal;
    const artifact = { uri: 'blob:private', name: 'Test.pdf', mimeType: 'application/pdf', dispose: () => { disposed++; }, save: async () => {} };
    const viewer = documentViewer(async (_token, _file, abortSignal) => { signal = abortSignal; return stage === 'prepare' ? {} : waiting.promise; },
      async () => { prepared++; return stage === 'prepare' ? waiting.promise : artifact; });
    viewer.render(); const cleanup = viewer.start(); await new Promise(setImmediate); cleanup(); assert.equal(signal.aborted, true);
    if (stage === 'unauthorized') waiting.reject(new ApiRequestError(401)); else waiting.resolve(stage === 'prepare' ? artifact : {});
    await new Promise(setImmediate); assert.equal(viewer.resets(), 0);
    assert.equal(disposed, stage === 'prepare' ? 1 : 0); assert.equal(prepared, stage === 'prepare' ? 1 : 0);
  }
});

test('saved document errors retry in EN and BS and current 401 expires the session', async () => {
  for (const language of ['en', 'bs']) {
    let calls = 0, disposed = 0;
    const viewer = documentViewer(async () => { if (++calls === 1) throw new ApiRequestError(404); return {}; },
      async () => ({ uri: 'blob:private', name: 'Test.pdf', mimeType: 'application/pdf', dispose: () => { disposed++; }, save: async () => {} }), language);
    viewer.render(); let cleanup = viewer.start(); await new Promise(setImmediate);
    assert.ok(JSON.stringify(viewer.render()).includes(viewer.state.t('This file is no longer available.', 'Dili na magamit kini nga file.')));
    viewer.button('Try again', 'Sulayi pag-usab').props.onPress(); cleanup(); viewer.render(); cleanup = viewer.start(); await new Promise(setImmediate);
    assert.ok(viewer.nodes(viewer.render()).some(node => node.type === 'iframe' && node.props.src === 'blob:private')); cleanup(); assert.equal(disposed, 1);
  }
  const expired = documentViewer(async () => { throw new ApiRequestError(401); }, async () => { throw new Error('Do not prepare a file'); });
  expired.render(); const cleanup = expired.start(); await new Promise(setImmediate); assert.equal(expired.resets(), 1); cleanup();
});

test('native PDF copy choice prevents double taps, retains preview on failure and releases on close', async () => {
  let calls = 0, disposed = 0, result = deferred();
  const viewer = documentViewer(async () => ({}), async () => ({ uri: 'file:///private/test.pdf', name: 'Test.pdf', mimeType: 'application/pdf',
    dispose: () => { disposed++; }, save: async () => { calls++; return result.promise; } }), 'en', 'android');
  viewer.render(); const cleanup = viewer.start(); await new Promise(setImmediate);
  const save = viewer.button('Open or save a copy', 'Ablihi o tipigi ang kopya');
  const pending = save.props.onPress(); save.props.onPress(); assert.equal(calls, 1);
  viewer.render().props.onRequestClose(); assert.equal(viewer.closed(), 0);
  result.reject(new Error('No handler')); await pending;
  assert.ok(JSON.stringify(viewer.render()).includes('The copy chooser could not be opened.')); assert.equal(disposed, 0);
  result = deferred(); const next = viewer.button('Open or save a copy', 'Ablihi o tipigi ang kopya').props.onPress(); result.resolve(); await next;
  viewer.nodes(viewer.render()).find(node => node.type === 'Page').props.footer.props.onPress(); assert.equal(viewer.closed(), 1); cleanup(); assert.equal(disposed, 1);
});

const biometricRecord = (id, consentStatus = 'active', simulated = true) => ({
  enrollmentMethod: 'staff_assisted', processorMode: simulated ? 'simulated' : 'remote',
  policy: { version: 'v1.0', retentionUntil: '2027-11-01T00:00:00Z' },
  consent: { id, version: 'v1.0', status: consentStatus, consentedAt: '2026-11-01T00:00:00Z', retentionUntil: '2027-11-01T00:00:00Z', revokedAt: consentStatus === 'revoked' ? '2026-11-02T00:00:00Z' : null },
  profile: { id: id + '-profile', consentId: id, status: consentStatus === 'revoked' ? 'revoked' : 'enrolled', simulated, processorCompatible: true, enrolledAt: '2026-11-01T00:00:00Z', lastVerifiedAt: null },
});

function supportWorkspace(api, language = 'en') {
  let cursor = 0, cleanup, writes = 0, resets = 0;
  const slots = [], state = { accessToken: 'owner', language, reset: async () => { resets++; }, t: (en, bs) => language === 'en' ? en : bs };
  const react = { createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect: effect => { if (!cleanup) cleanup = effect(); },
    useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useRef: initial => { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; } };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const source = loadSource('screens/support.tsx', { react, 'react-native': { TextInput: 'TextInput', View: 'View' },
    'expo-router': { router: {} }, '../state': { useDemo: () => state }, '../components': components,
    '../format': { formatDateTime: value => value }, '../theme': { colors: {} }, '../api': { ApiRequestError,
      getSupportRequests: async () => ({ requests: [], pagination: { page: 1, totalPages: 1 } }),
      ...api,
      createSupportRequest: async input => { throw new Error('Unexpected request'); },
      ...(api.createSupportRequest ? { createSupportRequest: async (...args) => { writes++; return api.createSupportRequest(...args); } } : {}),
      ...(api.replySupportRequest ? { replySupportRequest: async (...args) => { writes++; return api.replySupportRequest(...args); } } : {}) } });
  const component = source.SupportContent().type;
  const render = () => { cursor = 0; return component(); };
  const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  return { render, nodes, state, button: text => nodes(render()).find(node => node.type === 'Button' && node.children[0] === text),
    draft: value => nodes(render()).find(node => node.type === 'TextInput').props.onChangeText(value),
    writes: () => writes, resets: () => resets, cleanup: () => cleanup() };
}
const supportThread = status => ({ request: { id: 'saved-request', status, canReply: status === 'escalated', createdAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z' },
  messages: [{ id: 'initial', role: 'user', text: 'A saved concern', createdAt: '2026-11-10T00:00:00Z' }] });

test('support sends only on tap, preserves failed drafts and retry IDs, and confirms saved requests in EN and BS', async () => {
  for (const language of ['en', 'bs']) {
    let response = deferred(); const inputs = [];
    const ui = supportWorkspace({ createSupportRequest: async (_token, input) => { inputs.push(input); return response.promise; } }, language);
    ui.render(); await new Promise(setImmediate); assert.equal(ui.writes(), 0);
    const label = ui.state.t('Send to staff', 'Ipadala sa staff');
    assert.equal(ui.button(label).props.disabled, true);
    ui.draft('Please help with enrollment.');
    ui.button(label).props.onPress(); ui.button(label).props.onPress(); assert.equal(ui.writes(), 1);
    assert.equal(inputs[0].language, language); assert.match(inputs[0].requestId, /^[a-f\d-]{36}$/);
    response.reject(new Error('offline')); await new Promise(setImmediate);
    assert.equal(ui.nodes(ui.render()).find(node => node.type === 'TextInput').props.value, 'Please help with enrollment.');
    ui.state.language = language === 'en' ? 'bs' : 'en';
    response = deferred(); ui.button(label).props.onPress(); assert.equal(inputs[1].requestId, inputs[0].requestId);
    assert.equal(inputs[1].language, inputs[0].language, 'Changing UI language must not change a pending request retry');
    response.resolve(supportThread('escalated')); await new Promise(setImmediate);
    assert.ok(JSON.stringify(ui.render()).includes(ui.state.t('Request reference', 'Reference sa request')));
    assert.equal(ui.nodes(ui.render()).find(node => node.type === 'TextInput').props.value, '');
    ui.cleanup();
  }
});

test('support refresh loads staff replies and resolution and ignores stale list failures', async () => {
  const old = deferred(), newer = deferred(); let reads = 0;
  const row = { ...supportThread('escalated').request, subject: 'Concern' };
  let thread = supportThread('escalated');
  const ui = supportWorkspace({ getSupportRequests: async () => ++reads === 1 ? { requests: [row], pagination: { page: 1, totalPages: 1 } }
    : reads === 2 ? old.promise : newer.promise, getSupportRequest: async () => thread });
  ui.render(); await new Promise(setImmediate);
  ui.button('Refresh requests').props.onPress(); ui.button('Refresh requests').props.onPress();
  newer.resolve({ requests: [row], pagination: { page: 1, totalPages: 1 } }); await new Promise(setImmediate);
  old.reject(new ApiRequestError(401)); await new Promise(setImmediate); assert.equal(ui.resets(), 0);
  ui.button('Open request').props.onPress(); await new Promise(setImmediate);
  thread = { ...supportThread('resolved'), messages: [...thread.messages, { id: 'reply', role: 'staff', text: 'Synthetic reply', createdAt: '2026-11-10T01:00:00Z' }] };
  ui.button('Refresh conversation').props.onPress(); await new Promise(setImmediate);
  assert.ok(JSON.stringify(ui.render()).includes('Synthetic reply'));
  assert.ok(!ui.nodes(ui.render()).some(node => node.type === 'TextInput'));
  ui.cleanup();
});

test('support discards late saves after leaving and expires only the current account on 401', async () => {
  for (const leave of [false, true]) {
    const response = deferred();
    const ui = supportWorkspace({ createSupportRequest: async () => response.promise });
    ui.render(); await new Promise(setImmediate); ui.draft('Please help.'); ui.button('Send to staff').props.onPress();
    if (leave) ui.cleanup();
    response.reject(new ApiRequestError(401)); await new Promise(setImmediate);
    assert.equal(ui.resets(), leave ? 0 : 1);
    if (!leave) ui.cleanup();
  }
});

test('a stale screen reset callback cannot clear a replacement account', async () => {
  const render = provider(); await render().startSession('old', beneficiary('old'));
  const oldReset = render().reset;
  await render().startSession('new', beneficiary('new'));
  await oldReset(); assert.equal(render().accessToken, 'new');
});

test('named document selection preserves failed input and locks the original requirement during correction in EN and BS', async () => {
  for (const language of ['en', 'bs']) {
    let cursor = 0, effect, response = deferred(), sent, writes = 0; const slots = [];
    const state = { beneficiary: beneficiary('owner'), documents: [], documentsLoading: false, documentsError: false,
      t: (en, bs) => language === 'en' ? en : bs, refreshDocuments: async () => {},
      submitDocument: async (file, docType, replacement, documentName) => { writes++; sent = { file, docType, replacement, documentName }; return response.promise; } };
    const components = new Proxy({}, { get: (_, key) => String(key) });
    const useState = initial => { const id = cursor++; if (!(id in slots)) slots[id] = initial; return [slots[id], value => { slots[id] = typeof value === 'function' ? value(slots[id]) : value; }]; };
    const source = loadSource('screens/details.tsx', { react: { createElement: (type, props, ...children) => ({ type, props, children }), useState,
      useRef: initial => useState({ current: initial })[0], useEffect: callback => { effect = callback; } }, 'react-native': {},
      'expo-router': { useLocalSearchParams: () => ({ page: 'enrollment-documents' }) },
      'expo-document-picker': { getDocumentAsync: async () => ({ canceled: false, assets: [{ name: 'Named.pdf', size: 30, uri: 'test.pdf' }] }) },
      'react-native-qrcode-svg': 'QRCode', 'lucide-react-native': components, '../components': components, '../state': { useDemo: () => state },
      '../theme': { colors: {}, fonts: {} }, './main': { s: {} }, '../api': { ApiRequestError, IS_SHARED_BACKEND: true, MAX_DOCUMENT_BYTES: 5242880 },
      '../format': loadSource('format.ts', {}) });
    const form = source.DetailScreen().children[0].children[0].type();
    const render = () => { cursor = 0; return form.type(); };
    const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    const button = (en, bs) => nodes(render()).find(node => node.type === 'Button' && node.children[0] === state.t(en, bs));
    const field = () => nodes(render()).find(node => node.type === 'Field');
    render(); const cleanup = effect();
    const choose = requirement => nodes(render()).find(node => node.type === 'DocumentChecklist').props.onChoose(requirement);
    choose({ docType: 'other', documentName: null });
    await button('Choose document', 'Pagpili og dokumento').props.onPress();
    await new Promise(setImmediate);
    button('Upload document', 'I-upload ang dokumento').props.onPress(); assert.equal(writes, 0);
    choose({ docType: 'other', documentName: 'School Enrollment Proof' }); assert.equal(field().props.value, 'School Enrollment Proof');
    const sendButton = button('Upload document', 'I-upload ang dokumento');
    sendButton.props.onPress(); sendButton.props.onPress();
    assert.equal(writes, 1); assert.equal(sent.documentName, 'School Enrollment Proof'); assert.equal(field().props.editable, false);
    response.reject(new ApiRequestError(503)); await new Promise(setImmediate);
    assert.equal(field().props.value, 'School Enrollment Proof'); assert.ok(JSON.stringify(render()).includes('Named.pdf'));
    response = deferred(); button('Upload document', 'I-upload ang dokumento').props.onPress();
    response.resolve({ ...document('named'), docType: 'other', documentName: 'School Enrollment Proof' }); await new Promise(setImmediate);
    state.documents = [{ ...document('rejected'), docType: 'other', documentName: 'Certificate of Indigency', status: 'rejected', canReplace: true }];
    button('Upload corrected document', 'I-upload ang gitul-id nga dokumento').props.onPress();
    assert.equal(field().props.value, 'Certificate of Indigency'); assert.equal(field().props.editable, false);
    await button('Choose document', 'Pagpili og dokumento').props.onPress(); await new Promise(setImmediate); response = deferred();
    button('Upload document', 'I-upload ang dokumento').props.onPress();
    assert.equal(sent.replacement, 'rejected'); assert.equal(sent.documentName, 'Certificate of Indigency');
    response.resolve({ ...document('corrected'), docType: 'other', documentName: sent.documentName }); await new Promise(setImmediate); cleanup();
  }
});

test('document checklists handle pagination, stale responses, selection and current-session 401 safely', async () => {
  let cursor = 0, cleanup, resets = 0, chosen, calls = 0; const slots = [], old = deferred(), recent = deferred();
  const data = { programs: [{ id: 'program', name: 'Program', code: 'P', status: 'active', requirements: [{ docType: 'other', documentName: 'School Enrollment Proof' }] }], pagination: { page: 1, totalPages: 2 } };
  const state = { accessToken: 'owner', t: en => en, reset: async () => { resets++; } };
  const useState = initial => { const id = cursor++; if (!(id in slots)) slots[id] = initial; return [slots[id], value => { slots[id] = value; }]; };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const source = loadSource('screens/document-checklist.tsx', { react: { createElement: (type, props, ...children) => ({ type, props, children }), useState,
    useRef: initial => useState({ current: initial })[0], useEffect: callback => { if (!cleanup) cleanup = callback(); } }, '../components': components,
    '../state': { useDemo: () => state }, '../format': loadSource('format.ts', {}), '../api': { ApiRequestError, IS_SHARED_BACKEND: true,
      getDocumentRequirements: async () => ++calls === 1 ? data : calls === 2 ? old.promise : calls === 3 ? recent.promise : Promise.reject(new ApiRequestError(401)) } });
  const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  let wrapper = source.DocumentChecklist({ disabled: false, onChoose: () => {} });
  nodes(wrapper).find(node => node.type === 'Button').props.onPress(); cursor = 0;
  wrapper = source.DocumentChecklist({ disabled: false, onChoose: () => {} });
  const options = nodes(wrapper).find(node => typeof node.type === 'function').type;
  slots.length = 0;
  const render = () => { cursor = 0; return options({ disabled: false, onChoose: value => { chosen = value; } }); };
  const button = label => nodes(render()).find(node => node.type === 'Button' && node.children.join('') === label);
  render(); await new Promise(setImmediate);
  button('Refresh checklists').props.onPress(); button('Refresh checklists').props.onPress();
  recent.resolve(data); await new Promise(setImmediate); old.reject(new ApiRequestError(401)); await new Promise(setImmediate); assert.equal(resets, 0);
  button('Program\nP').props.onPress(); button('School Enrollment Proof').props.onPress(); assert.equal(chosen.documentName, 'School Enrollment Proof');
  button('Refresh checklists').props.onPress(); await new Promise(setImmediate); assert.equal(resets, 1); cleanup();
});

test('Help asks the AI assistant with the conversation and falls back to saved-record answers when it is unavailable', async () => {
  for (const outcome of ['reply', 'unavailable', 'offline']) {
    let cursor = 0; const slots = [], calls = [], saved = [];
    const state = { t: (en) => en, language: 'bs', accessToken: 'session', overview: { nextSchedule: null }, overviewError: false,
      overviewLoading: false, wallet: null, walletError: false, saveChat: (messages) => saved.push(...messages) };
    const components = new Proxy({}, { get: (_, key) => String(key) });
    const source = loadSource('screens/help.tsx', {
      react: { createElement: (type, props, ...children) => ({ type, props, children }),
        useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
        useRef: initial => { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; }, useEffect: () => {} },
      'react-native': { ...Object.fromEntries(['View', 'Pressable', 'ScrollView', 'TextInput', 'KeyboardAvoidingView', 'ActivityIndicator'].map(name => [name, name])), StyleSheet: { create: value => value }, Platform: { OS: 'web' } },
      'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, 'lucide-react-native': components, '../components': components,
      '../theme': { colors: {} }, '../state': { useDemo: () => state }, '../format': {},
      '../api': {
        ApiRequestError, isUnavailableOnServer: () => false,
        askAssistant: async (token, messages, language) => {
          calls.push({ token, messages, language });
          if (outcome === 'unavailable') throw new ApiRequestError(503, undefined, 'ASSISTANT_UNAVAILABLE');
          if (outcome === 'offline') throw new Error('Network request failed');
          return { text: 'Ang 4Ps kay programa sa DSWD para sa kabus nga pamilya.' };
        },
      },
    });
    const render = () => { cursor = 0; return source.HelpScreen(); };
    const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    nodes(render()).find(node => node.type === 'TextInput').props.onChangeText('Unsa ang 4Ps?');
    await nodes(render()).find(node => node.props?.accessibilityLabel === 'Send message').props.onPress();
    const content = JSON.stringify(render());
    assert.equal(calls.length, 1, outcome);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { token: 'session', language: 'bs', messages: [{ role: 'user', text: 'Unsa ang 4Ps?' }] });
    if (outcome === 'reply') {
      assert.ok(content.includes('Ang 4Ps kay programa sa DSWD'));
      assert.deepEqual(saved.map(m => m.role), ['user', 'assistant']);
    } else if (outcome === 'unavailable') {
      assert.ok(content.includes('Home and My programs show the programs saved on your account'));
      assert.ok(content.includes('Basic answers from your records'));
    } else {
      assert.ok(content.includes('Check your internet connection'));
      assert.equal(saved.length, 0, 'A failed answer is not saved to chat history');
    }
  }
});

test('Help distinguishes unavailable, loading and confirmed empty schedules and claims in EN and BS', () => {
  for (const language of ['en', 'bs']) for (const scenario of ['schedule-error', 'schedule-loading', 'schedule-empty', 'claim-error', 'claim-loading']) {
    let cursor = 0; const slots = [];
    const state = { t: (en, bs) => language === 'en' ? en : bs, overview: scenario === 'schedule-empty' ? { nextSchedule: null } : null,
      overviewError: scenario === 'schedule-error', overviewLoading: scenario === 'schedule-loading', wallet: null, walletError: scenario === 'claim-error' };
    const components = new Proxy({}, { get: (_, key) => String(key) });
    const source = loadSource('screens/help.tsx', {
      react: { createElement: (type, props, ...children) => ({ type, props, children }),
        useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; }, useRef: () => ({ current: null }), useEffect: () => {} },
      'react-native': { ...Object.fromEntries(['View', 'Pressable', 'ScrollView', 'TextInput', 'KeyboardAvoidingView', 'ActivityIndicator'].map(name => [name, name])), StyleSheet: { create: value => value }, Platform: { OS: 'web' } },
      'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, 'lucide-react-native': components, '../components': components,
      '../theme': { colors: {} }, '../state': { useDemo: () => state }, '../format': {},
      '../api': { ApiRequestError, askAssistant: async () => { throw new Error('Signed-out help must not call the AI'); }, isUnavailableOnServer: () => false },
    });
    const render = () => { cursor = 0; return source.HelpScreen(); };
    const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    const question = scenario.startsWith('schedule') ? state.t('When is my next claim?', 'Kanus-a akong sunod nga claim?') : state.t('What is my claim status?', 'Unsa ang kahimtang sa akong claim?');
    nodes(render()).find(node => node.type === 'Pressable' && JSON.stringify(node.children).includes(question)).props.onPress();
    const content = JSON.stringify(render());
    const expected = scenario.endsWith('error') ? state.t('temporarily unavailable', 'Temporaryong dili makita')
      : scenario.endsWith('empty') ? state.t('No claiming schedule is assigned', 'Wala pay iskedyul sa claim') : state.t('still loading', 'Nag-load pa');
    assert.ok(content.includes(expected), scenario + ':' + language);
  }
});

test('consent withdrawal survives stale reads, prevents duplicate writes, and derives real enrollment from compatible records', async () => {
  const older = deferred(), write = deferred(); let reads = 0, writes = 0;
  const render = provider({ getBiometrics: () => ++reads === 1 ? biometricRecord('owner') : older.promise,
    revokeBiometricConsent: () => { writes++; return write.promise; } });
  await render().startSession('owner', beneficiary('owner'));
  assert.equal(render().consentGiven, true); assert.equal(render().faceEnrolled, false, 'Simulation must not appear as real enrollment');
  const read = render().refreshBiometrics();
  const pending = render().withdrawConsent('owner');
  assert.equal(await render().withdrawConsent('owner'), false); assert.equal(writes, 1);
  write.resolve(biometricRecord('owner', 'revoked')); assert.equal(await pending, true);
  older.resolve(biometricRecord('owner')); await read;
  assert.equal(render().consentGiven, false); assert.equal(render().biometrics.consent.status, 'revoked');
  const real = provider({ getBiometrics: async () => biometricRecord('real', 'active', false) });
  await real().startSession('real', beneficiary('real')); assert.equal(real().faceEnrolled, true);
});

test('pending biometric consent writes and unauthorized reads cannot affect a replacement account', async () => {
  for (const outcome of ['saved', 'unauthorized']) {
    const write = deferred();
    const render = provider({ getBiometrics: async token => biometricRecord(token),
      giveBiometricConsent: () => write.promise });
    await render().startSession('old', beneficiary('old'));
    const oldAction = render().giveConsent({});
    await render().startSession('new', beneficiary('new'));
    if (outcome === 'saved') write.resolve(biometricRecord('old'));
    else write.reject(new ApiRequestError(401));
    assert.equal(await oldAction, false);
    assert.equal(render().accessToken, 'new'); assert.equal(render().biometrics.consent.id, 'new');
    await render().reset(); assert.equal(render().biometrics, null);
  }
});

test('biometric loading errors preserve saved records, retry, and clear the session on a current 401', async () => {
  let error;
  const render = provider({ getBiometrics: async () => { if (error) throw error; return biometricRecord('owner'); } });
  await render().startSession('owner', beneficiary('owner'));
  error = new Error('offline'); await render().refreshBiometrics();
  assert.equal(render().biometricsError, true); assert.equal(render().biometrics.consent.id, 'owner');
  error = null; await render().refreshBiometrics(); assert.equal(render().biometricsError, false);
  error = new ApiRequestError(401); await render().refreshBiometrics();
  assert.equal(render().accessToken, ''); assert.equal(render().biometrics, null);
});

test('consent UI saves once before continuing, offers a harmless skip, and translates failures in EN and BS', async () => {
  for (const language of ['en', 'bs']) {
    let cursor = 0, navigation, writes = 0, response = deferred(); const slots = [];
    const state = { biometrics: { ...biometricRecord('owner'), consent: null, profile: null },
      refreshBiometrics: async () => {}, giveConsent: async input => { writes++; assert.equal(input.expectedConsentId, null); return response.promise; },
      t: (en, bs) => language === 'en' ? en : bs };
    const react = { createElement: (type, props, ...children) => ({ type, props, children }),
      useEffect: () => {}, useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial;
        return [slots[index], value => { slots[index] = value; }]; }, useRef: initial => { const index = cursor++;
        if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; } };
    const components = new Proxy({}, { get: (_, key) => key === 'flow' ? step => { navigation = step; } : String(key) });
    const source = loadSource('screens/biometrics.tsx', { react, 'expo-router': { router: { replace: route => { navigation = route; } }, useLocalSearchParams: () => ({}) },
      '../components': components, '../state': { useDemo: () => state }, '../api': { ApiRequestError }, '../format': { formatDateTime: value => value },
      './identity': { IdentityScreen: () => null, SelfieCamera: () => null }, './face-setup': { FaceSetupScreen: () => null }, 'react-native': { Modal: 'Modal' },
      'lucide-react-native': new Proxy({}, { get: (_, key) => String(key) }) });
    const render = () => { cursor = 0; return source.BiometricConsentScreen(); };
    const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    const agree = () => nodes(render()).find(node => node.type === 'Button' && node.children[0] === state.t('Agree and save consent', 'Motugot ug tipigi ang pagtugot'));
    nodes(render()).find(node => node.type === 'Button' && node.children[0] === state.t('Not now', 'Dili karon')).props.onPress();
    assert.equal(writes, 0); navigation = null;
    const save = agree().props.onPress(); agree().props.onPress(); assert.equal(writes, 1); assert.equal(navigation, null);
    response.reject(new Error('offline')); await save;
    assert.ok(JSON.stringify(render()).includes(state.t('Consent could not be saved. Try again.', 'Wala matipig ang pagtugot. Sulayi pag-usab.')));
    response = deferred(); const retry = agree().props.onPress(); response.resolve(true); await retry; assert.equal(navigation, 'capture');
  }
});

class ApiRequestError extends Error {
  constructor(status, fields, code = 'REQUEST_FAILED') { super('Request failed'); this.status = status; this.fields = fields; this.code = code; }
}
const beneficiary = (id) => ({ id, firstName: id, middleName: null, lastName: 'Test', contactNumber: '+639000000000' });
const overview = (id) => ({ enrollments: [{ id }], nextSchedule: null });
const wallet = (id) => ({ wallet: { id, balance: 1500 }, currentClaim: null, claims: [], transactions: [] });
const document = (id) => ({ id, docType: 'proof_of_residency', originalName: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 30, status: 'received', createdAt: '2026-10-20T01:00:00Z' });

function loginUsesPassword() {
  const components = new Proxy({}, { get: (_, key) => key === 'flow' ? () => {} : String(key) });
  const source = loadSource('screens/entry.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useEffect: () => {} },
    'react-native': { StyleSheet: { create: (styles) => styles }, TextInput: 'TextInput' },
    'expo-router': { useLocalSearchParams: () => ({ step: 'login' }), router: {} },
    'expo-camera': {}, 'expo-status-bar': {}, 'lucide-react-native': components, '../components': components, '../theme': { colors: {}, fonts: {} },
    '../state': { useDemo: () => ({ t: (en) => en }) }, '../password': {}, './login': { LoginScreen: 'LoginScreen' },
    './program-step': {}, './valid-id': {}, '../api': { ApiRequestError },
  });
  assert.equal(source.EntryFlow().type, 'LoginScreen');
}

test('existing accounts finish signup through the correct login or registration verification', async () => {
  for (const scenario of ['verified-signup', 'pending-signup', 'login']) {
    // Log in is now number + password; the old code login screen is gone.
    if (scenario === 'login') { loginUsesPassword(); continue; }
    let cursor = 0, navigation, destination, session, savedIdWith, passwordSet, savedProgramWith;
    const order = [];
    let params = { step: scenario === 'login' ? 'login' : 'mobile-number' };
    const slots = [], requests = [], gate = deferred();
    const state = {
      phone: '9175550999', setPhone: (phone) => { state.phone = phone; }, t: (en) => en,
      registration: { firstName: 'Test', lastName: 'Beneficiary', birthDate: '2000-02-29',
        sex: 'Female', address: '12 Test Street', barangayId: 'test-area', password: 'Sample2026' },
      setRegistration: (value) => { Object.assign(state.registration, value); },
      startSession: async (token, owner) => { session = { token, owner }; order.push('session'); },
    };
    const useState = (initial) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value) => { slots[index] = value; }];
    };
    const components = new Proxy({}, { get: (_, key) => key === 'flow'
      ? (step, values) => { navigation = { step, ...values }; } : String(key) });
    const source = loadSource('screens/entry.tsx', {
      react: { createElement: (type, props, ...children) => ({ type, props, children }),
        useState, useRef: (initial) => useState({ current: initial })[0], useEffect: () => {} },
      'react-native': { StyleSheet: { create: (styles) => styles }, TextInput: 'TextInput' },
      'expo-router': { useLocalSearchParams: () => params,
        router: { replace: (route) => { destination = route; } } },
      'expo-camera': {}, 'expo-status-bar': {}, 'lucide-react-native': components,
      '../components': components, '../theme': { colors: {}, fonts: {} },
      '../state': { useDemo: () => state },
      '../password': { meetsPasswordRules: (value) => value.length >= 8, StrengthMeter: 'StrengthMeter' },
      './login': { LoginScreen: 'LoginScreen' },
      './program-step': { ProgramStep: () => null, saveRegistrationProgram: async (token) => { savedProgramWith = token; order.push('program'); return true; } },
      './valid-id': { REGISTRATION_STEPS: 6, registrationStepLabel: (step) => `Step ${step}`, ValidIdStep: () => null, IdCameraScreen: () => null,
        saveRegistrationId: async (token) => { savedIdWith = token; return true; } },
      '../api': {
        ApiRequestError,
        changePassword: async (token, input) => { passwordSet = { token, ...input }; },
        registerBeneficiary: async ({ birthDate }) => {
          assert.equal(birthDate, '2000-02-29');
          requests.push('create');
          await gate.promise;
          throw new ApiRequestError(409, undefined, 'PHONE_ALREADY_REGISTERED');
        },
        requestOtp: async (phone, purpose) => {
          assert.equal(phone, state.phone);
          requests.push(purpose);
          await gate.promise;
          if (scenario === 'verified-signup' && purpose === 'register') {
            throw new ApiRequestError(409, undefined, 'ACCOUNT_ALREADY_VERIFIED');
          }
          return { developmentOtp: '123456' };
        },
        verifyOtp: async (phone, purpose, code) => {
          assert.equal(phone, state.phone);
          assert.equal(purpose, scenario === 'pending-signup' ? 'register' : 'login');
          assert.equal(code, '123456');
          return { accessToken: 'test-session', beneficiary: beneficiary('owner') };
        },
      },
    });
    const render = () => {
      cursor = 0;
      const screen = source.EntryFlow();
      return screen.type(screen.props);
    };
    const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
      : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    const send = nodes(render().props.footer).find((node) => node.type === 'Button').props.onPress;
    const sending = send();
    await send(); // A second tap while the first request is pending must not issue another code.
    gate.resolve();
    await sending;
    // A number that is already verified needs no code (none is texted): its owner logs in with the password.
    assert.deepEqual(requests, ['create', 'register']);
    if (scenario === 'verified-signup') {
      assert.equal(navigation, undefined, 'No code screen');
      const screen = render();
      assert.ok(JSON.stringify(screen).includes('already has an account'));
      // Log in, or Forgot password to set a password with an SMS code (an account may never have had one).
      const buttons = nodes(screen.props.footer).filter((node) => node.type === 'Button');
      assert.equal(buttons.length, 2);
      assert.ok(JSON.stringify(screen.props.footer).includes('Forgot password'));
      buttons[0].props.onPress();
      assert.equal(navigation.step, 'login');
      continue;
    }
    assert.equal(navigation.step, 'otp');
    assert.equal(navigation.developmentOtp, '123456');
    assert.equal(navigation.intent, scenario === 'pending-signup' ? 'register' : 'login');
    params = navigation;
    slots.length = 0;
    nodes(render()).find((node) => node.type === 'TextInput').props.onChangeText('123456');
    await render().props.footer.props.onPress();
    assert.equal(session.token, 'test-session');
    assert.equal(session.owner.id, 'owner');
    if (scenario === 'pending-signup') assert.equal(navigation.step, 'consent');
    else assert.equal(destination, '/(tabs)/home');
    // The ID photo is saved only after a new registration is verified, using the new session.
    assert.equal(savedIdWith, scenario === 'pending-signup' ? 'test-session' : undefined);
    assert.equal(savedProgramWith, scenario === 'pending-signup' ? 'test-session' : undefined);
    // The chosen program is saved before the session starts, so Home loads with it.
    if (scenario === 'pending-signup') assert.deepEqual(order, ['program', 'session']);
    // The sign-up password is saved with the verified session and then cleared from memory.
    assert.deepEqual(passwordSet, scenario === 'pending-signup' ? { token: 'test-session', newPassword: 'Sample2026' } : undefined);
    if (scenario === 'pending-signup') assert.equal(state.registration.password, '');
  }
});

test('a failed SMS gateway is named as the cause, also on the too-soon retry, and the send button counts down', async () => {
  let cursor = 0;
  const slots = [], requests = [];
  let otpFailure = 'OTP_TOO_SOON';
  const state = {
    phone: '9912920956', setPhone: () => {}, t: (en) => en, setRegistration: () => {},
    registration: { firstName: 'Test', lastName: 'Beneficiary', birthDate: '2000-02-29',
      sex: 'Female', address: '12 Test Street', barangayId: 'test-area', password: 'Sample2026' },
  };
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const components = new Proxy({}, { get: (_, key) => key === 'flow' ? () => { throw new Error('must not leave the number step'); } : String(key) });
  const source = loadSource('screens/entry.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }),
      useState, useRef: (initial) => useState({ current: initial })[0], useEffect: () => {} },
    'react-native': { StyleSheet: { create: (styles) => styles }, TextInput: 'TextInput' },
    'expo-router': { useLocalSearchParams: () => ({ step: 'mobile-number' }), router: {} },
    'expo-camera': {}, 'expo-status-bar': {}, 'lucide-react-native': components,
    '../components': components, '../theme': { colors: {}, fonts: {} },
    '../state': { useDemo: () => state },
    '../password': { meetsPasswordRules: () => true, StrengthMeter: 'StrengthMeter' },
    './login': { LoginScreen: 'LoginScreen' }, './program-step': { ProgramStep: () => null },
    './valid-id': { REGISTRATION_STEPS: 6, registrationStepLabel: (step) => `Step ${step}`, ValidIdStep: () => null, IdCameraScreen: () => null },
    '../api': {
      ApiRequestError,
      registerBeneficiary: async () => {
        requests.push('create');
        // The first send creates the account but its SMS fails; later sends find the account.
        throw new ApiRequestError(requests.length === 1 ? 503 : 409, undefined, requests.length === 1 ? 'OTP_DELIVERY_FAILED' : 'PHONE_ALREADY_REGISTERED');
      },
      requestOtp: async () => { requests.push('resend'); throw new ApiRequestError(429, undefined, otpFailure); },
    },
  });
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
    : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  const render = () => {
    cursor = 0; focusIndex = 0;
    const screen = source.EntryFlow();
    const page = screen.type(screen.props);
    return { button: nodes(page.props.footer).find((node) => node.type === 'Button'), field: nodes(page).find((node) => node.type === 'PhoneField') };
  };
  const gatewayFailure = /office's SMS service is not working/;
  const finishCountdown = () => { slots[slots.indexOf(60)] = 0; };

  await render().button.props.onPress();
  let view = render();
  assert.match(view.field.props.error, gatewayFailure);
  assert.equal(view.button.props.disabled, true);
  assert.deepEqual(view.button.children, ['Try again in 0:60']);
  await view.button.props.onPress(); // Tapping during the countdown asks for nothing.
  assert.deepEqual(requests, ['create']);

  // The retry is refused as too soon only because the failed code still counts; the real cause stays shown.
  finishCountdown();
  await render().button.props.onPress();
  view = render();
  assert.deepEqual(requests, ['create', 'create', 'resend']);
  assert.match(view.field.props.error, gatewayFailure);
  assert.equal(view.button.props.disabled, true);

  // Without a recent gateway failure, too soon means a code was already sent.
  finishCountdown();
  slots.find((slot) => slot && typeof slot === 'object' && slot.current > 0).current = 0;
  await render().button.props.onPress();
  assert.match(render().field.props.error, /already sent to this number in the last minute/);

  // A gateway failure on its own is also explained, and an unrelated error keeps the server's message.
  for (const [code, expected] of [['OTP_DELIVERY_FAILED', gatewayFailure], ['ACCOUNT_INACTIVE', /^Request failed$/]]) {
    finishCountdown();
    otpFailure = code;
    await render().button.props.onPress();
    view = render();
    assert.match(view.field.props.error, expected);
    assert.equal(view.button.props.disabled, code === 'OTP_DELIVERY_FAILED');
  }
});

test('on the barangay office system, log in is number and password, a texted code still works, and an unverified sign-up is finished by its sign-up code', async () => {
  for (const verified of [true, false]) {
    let cursor = 0, navigation;
    const params = { step: 'login' };
    const slots = [], requests = [];
    const state = { phone: '', setPhone: (phone) => { state.phone = phone; }, t: (en) => en, setRegistration: () => {}, registration: {} };
    const useState = (initial) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    };
    const components = new Proxy({}, { get: (_, key) => key === 'flow' ? (step, values) => { navigation = { step, ...values }; } : String(key) });
    const source = loadSource('screens/entry.tsx', {
      react: { createElement: (type, props, ...children) => ({ type, props, children }),
        useState, useRef: (initial) => useState({ current: initial })[0], useEffect: () => {} },
      'react-native': { StyleSheet: { create: (styles) => styles }, TextInput: 'TextInput' },
      'expo-router': { useLocalSearchParams: () => ({ step: params.step }), router: {} },
      'expo-camera': {}, 'expo-status-bar': {}, 'lucide-react-native': components,
      '../components': components, '../theme': { colors: {}, fonts: {} },
      '../state': { useDemo: () => state }, '../password': {},
      './login': { LoginScreen: 'LoginScreen' }, './program-step': {},
      './valid-id': { REGISTRATION_STEPS: 6, registrationStepLabel: () => '', ValidIdStep: () => null, IdCameraScreen: () => null },
      '../api': {
        ApiRequestError, IS_SHARED_BACKEND: true,
        requestOtp: async (phone, purpose) => {
          requests.push(purpose);
          if (!verified && purpose === 'login') throw new ApiRequestError(403, undefined, 'ACCOUNT_NOT_VERIFIED');
          return {};
        },
      },
    });
    const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
      : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    // Log in opens the number and password screen; "Log in with a code instead" opens the code screen.
    assert.equal(source.EntryFlow().type, 'LoginScreen');
    params.step = 'login-code';
    const render = () => { cursor = 0; const screen = source.EntryFlow(); assert.notEqual(screen.type, 'LoginScreen'); return screen.type(screen.props); };
    const page = render();
    // The code screen links back to password log in and shows no face login, which the office system lacks.
    assert.ok(nodes(page).some((node) => node.type === 'TextLink' && /password/i.test(JSON.stringify(node.children))));
    assert.equal(nodes(page).some((node) => /Face/.test(JSON.stringify(node.children ?? ''))), false);
    assert.equal(nodes(page).some((node) => node.type === 'PasswordInput'), false);
    nodes(page).find((node) => node.type === 'PhoneField').props.onChangeText('9171234567');
    await nodes(render().props.footer).find((node) => node.type === 'Button').props.onPress();
    assert.deepEqual(requests, verified ? ['login'] : ['login', 'register']);
    assert.equal(navigation.step, 'otp');
    assert.equal(navigation.intent, verified ? 'login' : 'register');
    assert.equal(state.phone, '9171234567');
  }
});

test('account recovery requests the existing login code, prevents duplicate sends, and navigates only after success', async () => {
  for (const mode of ['development', 'sms', 'leave']) {
    let cursor = 0, cleanup, navigation, calls = 0, waiting = deferred();
    const slots = [];
    const state = { phone: '9171234567', t: en => en, setPhone: value => { state.phone = value; } };
    const react = {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: initial => {
        const index = cursor++;
        if (!(index in slots)) slots[index] = initial;
        return [slots[index], value => { slots[index] = value; }];
      },
      useRef: initial => {
        const index = cursor++;
        if (!(index in slots)) slots[index] = { current: initial };
        return slots[index];
      },
      useEffect: callback => { cleanup ??= callback(); },
    };
    const components = new Proxy({}, { get: (_, key) => key === 'flow'
      ? (step, params) => { navigation = { step, ...params }; } : String(key) });
    const source = loadSource('screens/details.tsx', {
      react, 'react-native': {}, 'expo-router': { useLocalSearchParams: () => ({ page: 'reset-password' }) },
      'expo-document-picker': {}, 'react-native-qrcode-svg': 'QRCode', 'lucide-react-native': components,
      '../components': components, '../theme': { colors: {}, fonts: {} }, '../format': {}, './main': { s: {} },
      '../state': { useDemo: () => state }, '../api': { ApiRequestError,
        requestOtp: async (number, purpose) => {
          calls++; assert.equal(number, '9171234567'); assert.equal(purpose, 'login');
          return waiting.promise;
        } },
    });
    const render = () => { cursor = 0; return source.DetailScreen().children[0].children[0].type(); };
    const nodes = node => Array.isArray(node) ? node.flatMap(nodes)
      : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
    const send = () => nodes(render()).find(node => node.type === 'Button' && node.children.includes('Send verification code'));
    const phoneInput = () => nodes(render()).find(node => node.type === 'PhoneField');
    phoneInput().props.onChangeText('123');
    await send().props.onPress();
    assert.equal(calls, 0);
    assert.ok(phoneInput().props.error);
    phoneInput().props.onChangeText('9171234567');
    const sending = send().props.onPress();
    await send().props.onPress();
    assert.equal(calls, 1);
    assert.equal(phoneInput().props.editable, false);
    waiting.reject(new ApiRequestError(503));
    await sending;
    assert.ok(phoneInput().props.error);
    assert.equal(navigation, undefined);
    assert.equal(phoneInput().props.editable, true);
    waiting = deferred();
    const retry = send().props.onPress();
    if (mode === 'leave') cleanup();
    waiting.resolve(mode === 'development' ? { developmentOtp: '123456' } : { expiresInSeconds: 300 });
    await retry;
    assert.equal(calls, 2);
    if (mode === 'leave') assert.equal(navigation, undefined);
    else {
      assert.equal(navigation.step, 'otp'); assert.equal(navigation.intent, 'login');
      assert.equal(navigation.developmentOtp, mode === 'development' ? '123456' : undefined);
      assert.equal(state.phone, '9171234567');
    }
    assert.ok(!JSON.stringify(render()).includes('Preview only'));
    state.t = (_en, bs) => bs;
    assert.ok(JSON.stringify(render()).includes('Irecover ang imong account'));
  }
});

function provider(api = {}, storage = {}) {
  const slots = [];
  let cursor = 0;
  const react = {
    createContext: () => ({ Provider: 'Provider' }),
    createElement: (type, props) => ({ type, props }),
    useEffect: () => {},
    useState: (initial) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value) => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
      }];
    },
    useRef: (initial) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
  };
  const source = loadSource('state.tsx', {
    react,
    './api': {
      ApiRequestError, clearSessionEnded: () => {}, markSessionEnded: () => {},
      getCurrentBeneficiary: async (token) => beneficiary(token),
      getBeneficiaryOverview: async (token) => overview(token),
      getWalletOverview: async (token) => wallet(token),
      getNotifications: async () => [],
      getBiometrics: async () => ({ enrollmentMethod: 'staff_assisted', processorMode: 'simulated', policy: { version: 'v1.0', retentionUntil: '2027-11-01T00:00:00Z' }, consent: null, profile: null }),
      markNotificationRead: async (_token, id) => ({ id, readAt: '2026-10-20T01:00:00Z' }),
      updateProfile: async (token, input) => ({ ...beneficiary(token), ...input }),
      getDocuments: async () => [],
      uploadDocument: async () => document('saved'),
      // Standalone backend: every account can read its records.
      isLinked: () => true,
      setServerFeatures: () => {},
      configureOfficeChatStore: () => {},
      ...api,
    },
    './session-storage': {
      getStoredSession: async () => ({ token: 'restored' }),
      storeToken: async () => 'cache-id',
      clearStoredToken: async () => {},
      loadOfficeChats: async () => [],
      saveOfficeChats: async () => {},
      clearOfficeChats: async () => {},
      markReturningDevice: async () => {},
      ...storage,
    },
  });
  return () => {
    cursor = 0;
    return source.DemoProvider({ children: null }).props.value;
  };
}

test('logout discards pending wallet and schedule responses', async () => {
  const waitingWallet = deferred(), waitingOverview = deferred(), started = deferred();
  const render = provider({
    getBeneficiaryOverview: () => waitingOverview.promise,
    getWalletOverview: () => { started.resolve(); return waitingWallet.promise; },
  });
  const signingIn = render().startSession('old', beneficiary('old'));
  await started.promise;
  await render().reset();
  waitingWallet.resolve(wallet('old'));
  waitingOverview.resolve(overview('old'));
  await signingIn;
  assert.equal(render().accessToken, '');
  assert.equal(render().wallet, null);
  assert.equal(render().overview, null);
  assert.equal(render().walletLoading, false);
  assert.equal(render().overviewLoading, false);
});

test('a shared-backend account reads its records only once the barangay office links it', async () => {
  const calls = [];
  const render = provider({
    // The shared staff backend answers these with LINK_REQUIRED until the office links the account.
    isLinked: (account) => account?.linkStatus === 'LINKED',
    getBeneficiaryOverview: async (token) => { calls.push('overview'); return overview(token); },
    getWalletOverview: async (token) => { calls.push('wallet'); return wallet(token); },
    getNotifications: async () => { calls.push('notifications'); return []; },
    getBiometrics: async () => { calls.push('biometrics'); return { policy: { version: 'v1.0', retentionUntil: '2027-11-01T00:00:00Z' }, consent: null, profile: null }; },
  });
  await render().startSession('owner', { ...beneficiary('owner'), linkStatus: 'PENDING' });
  assert.deepEqual(calls, [], 'Signing in before the link reads nothing that needs it.');
  assert.equal(render().accessToken, 'owner');
  await render().refreshAccount({ ...beneficiary('owner'), linkStatus: 'REJECTED', linkNote: 'Fix your address.' });
  assert.deepEqual(calls, []);
  assert.equal(render().beneficiary.linkNote, 'Fix your address.');
  await render().refreshAccount({ ...beneficiary('owner'), linkStatus: 'LINKED', identityStatus: 'REQUIRED' });
  assert.deepEqual(calls.sort(), ['biometrics', 'notifications', 'overview', 'wallet'], 'Linking loads the schedule, wallet, notices and consent.');
  await render().refreshAccount({ ...beneficiary('owner'), linkStatus: 'LINKED', identityStatus: 'MATCHED' });
  assert.equal(calls.length, 4, 'Later profile updates do not reload everything.');
  assert.equal(render().beneficiary.identityStatus, 'MATCHED');
});

test('staff decisions clear the correction, and failed reads preserve the confirmed identity and face', async () => {
  const approved = { ...beneficiary('owner'), linkStatus: 'LINKED', identityStatus: 'APPROVED' };
  const returned = { ...beneficiary('owner'), linkStatus: 'REJECTED', linkNote: 'Send a clearer photo.' };
  const correction = { kind: 'REGISTRATION', status: 'CORRECTION', correction: { note: returned.linkNote } };
  const face = { consent: { status: 'active' }, profile: { status: 'enrolled', processorCompatible: true, simulated: false } };
  let profile = returned, faceRecord = face, failure;
  const render = provider({
    IS_SHARED_BACKEND: true,
    isLinked: (account) => account?.linkStatus === 'LINKED',
    getCurrentBeneficiary: async () => profile,
    getIntakes: async () => [correction],
    getBiometrics: async () => { if (failure) throw failure; return faceRecord; },
  });
  await render().startSession('owner', returned);
  assert.equal(render().linkRequest.status, 'CORRECTION');
  profile = approved;
  await render().refreshAll(true);
  assert.equal(render().linkRequest, null);
  assert.equal(render().beneficiary.identityStatus, 'APPROVED');
  assert.equal(render().faceEnrolled, true);

  failure = new ApiRequestError(503);
  failure.code = 'BIOMETRIC_SERVICE_UNAVAILABLE';
  await render().refreshAll();
  assert.equal(render().biometricsError, true);
  assert.equal(render().recordsFailure.code, 'BIOMETRIC_SERVICE_UNAVAILABLE');
  assert.equal(render().faceEnrolled, true);
  assert.equal(render().beneficiary.identityStatus, 'APPROVED');

  faceRecord = { ...face, profile: { ...face.profile, status: 'expired' } };
  failure = undefined;
  await render().refreshAll();
  assert.equal(render().biometrics.profile.status, 'expired');
  assert.equal(render().recordsFailure, null);
  assert.equal(render().faceEnrolled, false);
  assert.equal(render().beneficiary.identityStatus, 'APPROVED');
});

test('a saved records snapshot is only restored with the stored session that wrote it', async () => {
  const entries = new Map();
  const cache = loadSource('records-cache.ts', { 'react-native': { Platform: { OS: 'web' } } }, {
    localStorage: { getItem: (name) => entries.get(name), setItem: (name, value) => entries.set(name, value), removeItem: (name) => entries.delete(name) },
  });
  await cache.saveConfirmedRecords({ cacheId: 'session-one', beneficiary: beneficiary('one'), overview: null, biometrics: null });
  assert.equal((await cache.loadConfirmedRecords('session-one')).beneficiary.id, 'one');
  assert.equal(await cache.loadConfirmedRecords('session-two'), null);
  await cache.clearConfirmedRecords();
  assert.equal(await cache.loadConfirmedRecords('session-one'), null);
});

test('the latest schedule refresh wins without an older response changing loading or errors', async () => {
  for (const order of ['older-first', 'newer-first']) {
    const older = deferred(), newer = deferred();
    let loads = 0;
    const render = provider({ getBeneficiaryOverview: () => ++loads === 1
      ? overview('initial') : loads === 2 ? older.promise : newer.promise });
    await render().startSession('owner', beneficiary('owner'));
    const oldRequest = render().refreshOverview(), newRequest = render().refreshOverview();
    if (order === 'older-first') {
      older.resolve(overview('outdated'));
      await oldRequest;
      assert.equal(render().overviewLoading, true);
      assert.equal(render().overview.enrollments[0].id, 'initial');
    }
    newer.resolve(overview('current'));
    await newRequest;
    if (order === 'newer-first') older.reject(new Error('Old connection failed'));
    await oldRequest;
    assert.equal(render().overview.enrollments[0].id, 'current');
    assert.equal(render().overviewLoading, false);
    assert.equal(render().overviewError, false);
  }
});

test('the latest wallet refresh wins over stale success, failure and unauthorized responses', async () => {
  for (const outcome of ['success', 'failure', 'unauthorized']) {
    const older = deferred(), newer = deferred();
    let loads = 0;
    const render = provider({ getWalletOverview: () => ++loads === 1
      ? wallet('initial') : loads === 2 ? older.promise : newer.promise });
    await render().startSession('owner', beneficiary('owner'));
    const oldRequest = render().refreshWallet(), newRequest = render().refreshWallet();
    newer.resolve(wallet('current'));
    await newRequest;
    if (outcome === 'success') older.resolve(wallet('outdated'));
    else older.reject(outcome === 'unauthorized' ? new ApiRequestError(401) : new Error('Old request failed'));
    await oldRequest;
    assert.equal(render().wallet.wallet.id, 'current');
    assert.equal(render().accessToken, 'owner');
    assert.equal(render().walletLoading, false);
    assert.equal(render().walletError, false);
  }
});

test('Home, schedule and enrollment screens render shared records and honest states in both languages', () => {
  let page = 'enrollment-status', refreshes = 0;
  const state = {
    name: 'Test beneficiary', faceEnrolled: true, notifications: [], overview: null,
    overviewLoading: true, overviewError: false, t: (en) => en,
    refreshOverview: async () => { refreshes++; },
  };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const mocks = {
    react: { createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (initial) => [initial, () => {}], useRef: () => ({ current: false }), useEffect: () => {} },
    'react-native': { StyleSheet: { create: (styles) => styles } },
    'expo-router': { useLocalSearchParams: () => ({ page }) },
    'lucide-react-native': components, '../components': components,
    '../state': { useDemo: () => state, peso: String }, '../api': { isLinked: () => true },
    '../format': loadSource('format.ts', {}), '../theme': { colors: {}, fonts: {} },
  };
  const main = loadSource('screens/main.tsx', mocks);
  const details = loadSource('screens/details.tsx', { ...mocks, './main': { s: {} },
    'expo-document-picker': {}, 'react-native-qrcode-svg': 'QRCode' });
  const detail = () => details.DetailScreen().children[0].children[0].type();
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
    : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  const text = (tree) => JSON.stringify(tree);
  assert.ok(text(detail()).includes('Loading your enrollment'));
  assert.ok(!text(detail()).includes('No program enrollment'));
  state.overviewLoading = false; state.overviewError = true;
  assert.ok(text(detail()).includes('Your enrollment could not be loaded.'));
  state.overviewError = false;
  state.overview = { enrollments: [], nextSchedule: null };
  assert.ok(text(detail()).includes('No program enrollment is recorded'));
  nodes(detail()).find(node => node.type === 'Button' && node.children.includes('Refresh status')).props.onPress();
  assert.equal(refreshes, 1);
  state.overview.enrollments = [{ id: 'enrollment', enrollmentDate: '2026-11-01', status: 'needs_correction',
    reviewNotes: 'Please correct the sample details. 保留原文', reviewedAt: '2026-11-03T00:00:00Z',
    program: { id: 'program', name: 'Saved program', code: 'TEST', grantAmount: null, description: 'Saved program details' } }];
  assert.ok(text(detail()).includes('Correction requested'));
  assert.ok(text(detail()).includes('Not specified'));
  assert.ok(text(detail()).includes('Please correct the sample details. 保留原文'));
  state.t = (_en, bs) => bs;
  assert.ok(text(detail()).includes('Gipangayo ang pagtul-id'));
  assert.ok(text(detail()).includes('Wala gitakda'));
  assert.ok(text(detail()).includes('Please correct the sample details. 保留原文'));
  state.t = (en) => en;
  page = 'schedule';
  assert.ok(text(detail()).includes('No claiming schedule has been assigned'));
  state.overview.nextSchedule = { id: 'schedule', status: 'scheduled', date: '2026-11-10',
    slotStart: '2026-11-09T16:15:00Z', slotEnd: '2026-11-09T16:45:00Z', queueNumber: 47,
    location: 'Assigned session venue', program: { name: 'Saved program' } };
  for (const tree of [detail()]) {
    assert.ok(text(tree).includes('Assigned session venue'));
    assert.ok(text(tree).includes('#047'));
    assert.ok(text(tree).includes('12:15 AM'));
    assert.ok(!text(tree).includes('No claiming schedule'));
  }
});

for (const outcome of ['success', 'unauthorized']) {
  test(`old ${outcome} responses cannot overwrite or sign out a new account`, async () => {
    const waitingWallet = deferred(), waitingOverview = deferred(), started = deferred();
    let oldWalletRequests = 0;
    const render = provider({
      getBeneficiaryOverview: (token) => token === 'old' ? waitingOverview.promise : overview(token),
      getWalletOverview: (token) => {
        if (token !== 'old') return wallet(token);
        oldWalletRequests++;
        started.resolve();
        return waitingWallet.promise;
      },
    });
    const signingIn = render().startSession('old', beneficiary('old'));
    await started.promise;
    const staleRefresh = render().refreshWallet;
    await render().startSession('new', beneficiary('new'));
    await staleRefresh();
    assert.equal(oldWalletRequests, 1);
    waitingOverview.resolve(overview('old'));
    if (outcome === 'unauthorized') waitingWallet.reject(new ApiRequestError(401));
    else waitingWallet.resolve(wallet('old'));
    await signingIn;
    assert.equal(render().accessToken, 'new');
    assert.equal(render().beneficiary.id, 'new');
    assert.equal(render().wallet.wallet.id, 'new');
    assert.equal(render().overview.enrollments[0].id, 'new');
    assert.equal(render().walletError, false);
  });
}

test('a current 401 clears the session and invalidates its other pending responses', async () => {
  const waitingOverview = deferred(), cleared = deferred();
  const render = provider({
    getBeneficiaryOverview: () => waitingOverview.promise,
    getWalletOverview: async () => { throw new ApiRequestError(401); },
  }, { clearStoredToken: async () => { cleared.resolve(); } });
  const signingIn = render().startSession('expired', beneficiary('expired'));
  await cleared.promise;
  waitingOverview.resolve(overview('expired'));
  await signingIn;
  assert.equal(render().accessToken, '');
  assert.equal(render().wallet, null);
  assert.equal(render().overview, null);
});

test('logout cancels an unfinished session restoration', async () => {
  const waitingBeneficiary = deferred(), started = deferred();
  const render = provider({
    getCurrentBeneficiary: () => { started.resolve(); return waitingBeneficiary.promise; },
  });
  const restoring = render().restoreSession();
  await started.promise;
  await render().reset();
  waitingBeneficiary.resolve(beneficiary('restored'));
  await restoring;
  assert.equal(render().accessToken, '');
  assert.equal(render().beneficiary, null);
  assert.equal(render().wallet, null);
  assert.equal(render().authLoading, false);
});

test('the latest notification refresh wins over stale success, failure and unauthorized responses', async () => {
  for (const outcome of ['success', 'failure', 'unauthorized']) {
    const older = deferred(), newer = deferred();
    let loads = 0;
    const render = provider({ getNotifications: () => ++loads === 1 ? [] : loads === 2 ? older.promise : newer.promise });
    await render().startSession('owner', beneficiary('owner'));
    const oldRequest = render().refreshNotifications(), newRequest = render().refreshNotifications();
    newer.resolve([{ id: 'current', readAt: null }]);
    await newRequest;
    if (outcome === 'success') older.resolve([{ id: 'outdated', readAt: null }]);
    else older.reject(outcome === 'unauthorized' ? new ApiRequestError(401) : new Error('Old request failed'));
    await oldRequest;
    assert.equal(render().notifications[0].id, 'current');
    assert.equal(render().accessToken, 'owner');
    assert.equal(render().notificationsError, false);
    assert.equal(render().notificationsLoading, false);
  }
});

test('notification reads require server success and survive an older refresh response', async () => {
  const waiting = deferred();
  let reads = 0, loads = 0;
  const render = provider({
    getNotifications: async () => ++loads === 1 ? [{ id: 'message', readAt: null }] : waiting.promise,
    markNotificationRead: async (_token, id) => {
      if (++reads === 1) throw new Error('Offline');
      return { id, readAt: 'saved-read' };
    },
  });
  await render().startSession('owner', beneficiary('owner'));
  assert.equal(await render().markRead('message'), false);
  assert.equal(render().notifications[0].readAt, null);
  const refreshing = render().refreshNotifications();
  assert.equal(await render().markRead('message'), true);
  waiting.resolve([{ id: 'message', readAt: null }]);
  await refreshing;
  assert.equal(render().notifications[0].readAt, 'saved-read');
});

for (const outcome of ['logout', 'success', 'unauthorized']) {
  test(`pending notification loads and reads are isolated after ${outcome}`, async () => {
    const waitingLoad = deferred(), waitingRead = deferred(), started = deferred();
    let oldReads = 0, oldLoads = 0;
    const render = provider({
      getNotifications: (token) => {
        if (token !== 'old') return [{ id: token, readAt: null }];
        oldLoads++;
        started.resolve();
        return waitingLoad.promise;
      },
      markNotificationRead: () => { oldReads++; return waitingRead.promise; },
    });
    const signingIn = render().startSession('old', beneficiary('old'));
    await started.promise;
    const staleRead = render().markRead, staleRefresh = render().refreshNotifications;
    const reading = staleRead('old');
    if (outcome === 'logout') await render().reset();
    else await render().startSession('new', beneficiary('new'));
    assert.equal(await staleRead('old'), false);
    await staleRefresh();
    assert.equal(oldReads, 1);
    assert.equal(oldLoads, 1);
    waitingLoad.resolve([{ id: 'old', readAt: null }]);
    if (outcome === 'unauthorized') waitingRead.reject(new ApiRequestError(401));
    else waitingRead.resolve({ id: 'old', readAt: 'saved' });
    await Promise.all([signingIn, reading]);
    assert.equal(render().accessToken, outcome === 'logout' ? '' : 'new');
    assert.equal(render().notifications.length, outcome === 'logout' ? 0 : 1);
    if (outcome !== 'logout') assert.equal(render().notifications[0].id, 'new');
    assert.equal(render().notificationsLoading, false);
    assert.equal(render().notificationsError, false);
  });
}

test('notification load errors can be retried; a current 401 clears account data', async () => {
  let error = new Error('Offline');
  const render = provider({ getNotifications: async () => { if (error) throw error; return []; } });
  await render().startSession('owner', beneficiary('owner'));
  assert.equal(render().notificationsError, true);
  assert.equal(render().wallet.wallet.id, 'owner');
  error = null;
  await render().refreshNotifications();
  assert.equal(render().notificationsError, false);
  error = new ApiRequestError(401);
  assert.equal(await render().markRead('message'), true);
  await render().refreshNotifications();
  assert.equal(render().accessToken, '');
  assert.equal(render().wallet, null);
  assert.equal(render().notifications.length, 0);
});

test('profile saves update the shared identity only after success and preserve it on failure', async () => {
  const render = provider();
  await render().startSession('owner', beneficiary('owner'));
  const updated = await render().saveProfile({ firstName: 'María', middleName: null, lastName: 'Dela Cruz', address: '24 New Street' });
  assert.equal(updated.address, '24 New Street');
  assert.equal(render().beneficiary.address, '24 New Street');
  assert.equal(render().name, 'María Dela Cruz');
  let failure = new Error('Offline');
  const failing = provider({ updateProfile: async () => { throw failure; } });
  await failing().startSession('owner', beneficiary('owner'));
  await assert.rejects(failing().saveProfile({ firstName: 'Never applied' }));
  assert.equal(failing().beneficiary.firstName, 'owner');
  failure = new ApiRequestError(401);
  assert.equal(await failing().saveProfile({ firstName: 'Never applied' }), null);
  assert.equal(failing().accessToken, '');
  assert.equal(failing().beneficiary, null);
});

for (const outcome of ['logout', 'success', 'unauthorized']) {
  test(`pending profile saves cannot alter an account after ${outcome}`, async () => {
    const waiting = deferred();
    let writes = 0;
    const render = provider({ updateProfile: () => { writes++; return waiting.promise; } });
    await render().startSession('old', beneficiary('old'));
    const staleSave = render().saveProfile;
    const saving = staleSave({ firstName: 'Old changed name' });
    if (outcome === 'logout') await render().reset();
    else await render().startSession('new', beneficiary('new'));
    assert.equal(await staleSave({ firstName: 'No request' }), null);
    assert.equal(writes, 1);
    if (outcome === 'unauthorized') waiting.reject(new ApiRequestError(401));
    else waiting.resolve({ ...beneficiary('old'), firstName: 'Old changed name' });
    assert.equal(await saving, null);
    assert.equal(render().accessToken, outcome === 'logout' ? '' : 'new');
    assert.equal(render().beneficiary?.id ?? null, outcome === 'logout' ? null : 'new');
    assert.ok(!render().name.includes('Old changed name'));
  });
}

test('the profile API keeps server field errors for the form', async () => {
  const source = loadSource('api.ts', { 'react-native': { Platform: { OS: 'web' } } }, {
    process: { env: {} }, AbortController, setTimeout, clearTimeout,
    fetch: async (_url, init) => {
      assert.equal(init.method, 'PATCH');
      assert.equal(init.headers.Authorization, 'Bearer owner');
      return { status: 422, ok: false, json: async () => ({ error: {
        code: 'VALIDATION_ERROR', message: 'Check the name', fields: { firstName: 'Use letters' },
      } }) };
    },
  });
  await assert.rejects(source.updateProfile('owner', { firstName: '123' }),
    (error) => error.status === 422 && error.fields.firstName === 'Use letters');
});

test('shared backend requests preserve the mobile prefix and translate validation details', async () => {
  const source = loadSource('api.ts', { 'react-native': { Platform: { OS: 'web' } } }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4000/api/v1/mobile/' } }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:4000/api/v1/mobile/beneficiaries/me');
      assert.equal(init.headers.Authorization, 'Bearer mobile-session');
      return { status: 400, ok: false, json: async () => ({ success: false, error: {
        code: 'VALIDATION_ERROR', message: 'Correct your profile',
        details: { fields: [{ field: 'firstName', message: 'Use letters' }] },
      } }) };
    },
  });
  await assert.rejects(source.updateProfile('mobile-session', { firstName: '123' }),
    (error) => error.status === 400 && error.fields.firstName === 'Use letters');
});

test('on the barangay office system, features it does not serve are unavailable without a request, never a 401 sign-out', async () => {
  const requests = [];
  const source = loadSource('api.ts', { 'react-native': { Platform: { OS: 'android' } } }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => { requests.push(`${init.method ?? 'GET'} ${url.replace('https://office.example/api/v1/mobile', '')}`);
      return { status: 200, ok: true, json: async () => ({ data: {} }) }; },
  });
  // Each of these is answered with 401 by the office system, which would otherwise end the session.
  for (const call of [
    () => source.getPushDevice('s'), () => source.getNotificationPreferences('s'),
    () => source.addSimulatedCredit('s', { amount: 1, requestId: 'r' }),
    () => source.getFaceChallenge('s', 'enroll'),
  ]) {
    await assert.rejects(call(), (error) => source.isUnavailableOnServer(error) && error.status === 404);
  }
  assert.deepEqual(requests, []);
  // What it does serve still goes out, with query strings and encoded IDs.
  await source.requestOtp('9171234567', 'login');
  await source.getCurrentBeneficiary('s');
  await source.getSupportRequests('s', 2);
  await source.getSupportRequest('s', 'thread/1');
  await source.markNotificationRead('s', 'n1');
  await source.issueClaimPass('s');
  // Wallet actions go out; the app offers them only when the wallet reply lists them in capabilities.
  await source.createWallet('s');
  await source.lookupRecipient('s', 'GA-1A2B3C4D');
  await source.sendSimulatedTransfer('s', { recipientWalletNumber: 'GA-1A2B3C4D', amount: 5, requestId: 'r' });
  assert.deepEqual(requests, ['POST /auth/otp/request', 'GET /beneficiaries/me', 'GET /beneficiaries/me/support?page=2',
    'GET /beneficiaries/me/support/thread%2F1', 'PATCH /beneficiaries/me/notifications/n1/read', 'POST /beneficiaries/me/claim-pass',
    'POST /beneficiaries/me/wallet', 'GET /beneficiaries/me/wallet/recipients/GA-1A2B3C4D', 'POST /beneficiaries/me/wallet/simulated-transfers']);
  assert.equal(source.isSharedBackendRoute('DELETE', '/beneficiaries/me'), false);
  // Phone alerts go out only once the server lists them on the profile, and stop again at logout.
  assert.equal(source.hasServerFeature('push_device'), false);
  source.setServerFeatures(['notifications', 'push_device', 'realtime']);
  assert.equal(source.hasServerFeature('realtime'), true);
  requests.length = 0;
  await source.getPushDevice('s');
  assert.deepEqual(requests, ['GET /beneficiaries/me/push-device']);
  source.setServerFeatures([]);
  await assert.rejects(source.getPushDevice('s'), (error) => source.isUnavailableOnServer(error));
  assert.equal(source.REALTIME_URL, 'https://office.example/mobile');
});

test('on the office system the assistant is its chatbot: one saved conversation, reopened when closed, handed to staff, with history', async () => {
  const requests = [];
  let sessions = 0;
  let closeNext = false;
  const replies = {
    'POST /sessions': () => ({ status: 201, data: { session: { sessionId: `chat-${++sessions}`, startedAt: '2026-12-01T00:00:00Z' }, sessionToken: `token-${sessions}` } }),
    'POST /messages': () => closeNext
      ? (closeNext = false, { status: 409, error: { code: 'CHATBOT_SESSION_EXPIRED', message: 'Expired.' } })
      : { status: 201, data: { botMessage: { messageText: 'Bring your QR pass.' }, session: { isEscalated: false } } },
    'POST /escalate': () => ({ status: 200, data: { session: { sessionId: 'chat-2', status: 'ESCALATED', isEscalated: true } } }),
    'POST /end': () => ({ status: 200, data: {} }),
    'GET /messages': () => ({ status: 200, data: { pagination: { totalPages: 1 }, messages: [
      { messageId: 'm1', senderType: 'USER', messageText: 'What do I bring?', createdAt: '2026-12-01T00:00:01Z' },
      { messageId: 'm2', senderType: 'BOT', messageText: 'Bring your QR pass.', createdAt: '2026-12-01T00:00:02Z' },
      { messageId: 'm3', senderType: 'STAFF', messageText: 'See you at the hall.', createdAt: '2026-12-01T00:00:03Z' },
    ] } }),
  };
  const source = loadSource('api.ts', { 'react-native': { Platform: { OS: 'android' } } }, {
    process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } }, AbortController, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      const method = init.method ?? 'GET';
      const route = url.replace('https://office.example/api/v1/chatbot', '');
      requests.push({ line: `${method} ${route}`, token: init.headers['X-Chatbot-Session-Token'] ?? null, body: init.body ? JSON.parse(init.body) : null });
      const key = `${method} ${route === '/sessions' ? '/sessions' : `/${route.split('?')[0].split('/').at(-1)}`}`;
      const reply = replies[key]();
      return { status: reply.status, ok: reply.status < 400, json: async () => reply.error ? { error: reply.error } : { data: reply.data } };
    },
  });
  let saved = [];
  source.configureOfficeChatStore({ load: async () => saved, save: async (chats) => { saved = chats; } });

  assert.deepEqual({ ...await source.askAssistant('s', [{ role: 'assistant', text: 'Hi' }, { role: 'user', text: ' What do I bring? ' }], 'bs') },
    { text: 'Bring your QR pass.', escalated: false });
  assert.deepEqual(requests.map((request) => request.line), ['POST /sessions', 'POST /sessions/chat-1/messages']);
  assert.deepEqual(requests[0].body, { language: 'ceb' });
  assert.equal(requests[0].token, null, 'opening a conversation sends no login or token');
  assert.deepEqual(requests[1], { line: 'POST /sessions/chat-1/messages', token: 'token-1', body: { messageText: 'What do I bring?' } });
  assert.equal(JSON.stringify(requests).includes('Bearer'), false, 'the login token never goes to the chatbot');

  // The same conversation continues; an expired one is replaced once and the question is asked there.
  requests.length = 0;
  closeNext = true;
  await source.askAssistant('s', [{ role: 'user', text: 'And then?' }], 'en');
  assert.deepEqual(requests.map((request) => request.line), ['POST /sessions/chat-1/messages', 'POST /sessions', 'POST /sessions/chat-2/messages']);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.map((chat) => chat.sessionId))), ['chat-1', 'chat-2']);

  requests.length = 0;
  assert.equal((await source.escalateOfficeChat('en')).isEscalated, true);
  assert.deepEqual(requests.map((request) => [request.line, request.token, request.body]), [['POST /sessions/chat-2/escalate', 'token-2', { reason: 'HUMAN_REQUESTED' }]]);

  // History lists every saved conversation, with staff replies, in time order; nothing is sent to save it again.
  const history = await source.getAssistantMessages('s');
  assert.deepEqual(JSON.parse(JSON.stringify(history.map((message) => message.role).slice(0, 3))), ['user', 'assistant', 'staff']);
  assert.equal(history.length, 6);
  await source.saveAssistantMessages('s', [{ role: 'user', text: 'x' }]);

  requests.length = 0;
  await source.clearAssistantMessages('s');
  assert.equal(saved.length, 0);
  assert.deepEqual(requests.map((request) => request.line).sort(), ['POST /sessions/chat-1/end', 'POST /sessions/chat-2/end']);
});

test('a pre-upload document list cannot hide a confirmed upload', async () => {
  const oldList = deferred();
  let loads = 0;
  const render = provider({ getDocuments: () => {
    loads++;
    return loads === 1 ? [] : loads === 2 ? oldList.promise : [document('saved')];
  } });
  await render().startSession('owner', beneficiary('owner'));
  const loading = render().refreshDocuments();
  assert.equal((await render().submitDocument({}, 'proof_of_residency')).id, 'saved');
  oldList.resolve([]);
  await loading;
  assert.equal(render().documents[0].id, 'saved');
  assert.equal(render().documentsLoading, false);
});

for (const outcome of ['logout', 'success', 'unauthorized']) {
  test(`pending document lists and uploads are isolated after ${outcome}`, async () => {
    const oldList = deferred(), oldUpload = deferred();
    let loads = 0, writes = 0;
    const render = provider({
      getDocuments: (token) => { if (token !== 'old') return [document(token)]; return ++loads === 1 ? [] : oldList.promise; },
      uploadDocument: () => { writes++; return oldUpload.promise; },
    });
    await render().startSession('old', beneficiary('old'));
    const staleRefresh = render().refreshDocuments, staleUpload = render().submitDocument;
    const loading = staleRefresh(), uploading = staleUpload({}, 'other');
    if (outcome === 'logout') await render().reset();
    else { await render().startSession('new', beneficiary('new')); await render().refreshDocuments(); }
    await staleRefresh();
    assert.equal(await staleUpload({}, 'other'), null);
    assert.equal(loads, 2);
    assert.equal(writes, 1);
    if (outcome === 'unauthorized') {
      oldList.reject(new ApiRequestError(401)); oldUpload.reject(new ApiRequestError(401));
    } else { oldList.resolve([document('old')]); oldUpload.resolve(document('old')); }
    await Promise.all([loading, uploading]);
    assert.equal(render().accessToken, outcome === 'logout' ? '' : 'new');
    assert.equal(render().documents?.[0]?.id ?? null, outcome === 'logout' ? null : 'new');
    assert.equal(render().documentsError, false);
    assert.equal(render().documentsLoading, false);
  });
}

test('document load errors can be retried and expired uploads clear the session', async () => {
  let offline = true;
  const render = provider({
    getDocuments: async () => { if (offline) throw new Error('Offline'); return []; },
    uploadDocument: async () => { throw new ApiRequestError(401); },
  });
  await render().startSession('owner', beneficiary('owner'));
  await render().refreshDocuments();
  assert.equal(render().documents, null);
  assert.equal(render().documentsError, true);
  offline = false;
  await render().refreshDocuments();
  assert.equal(render().documents.length, 0);
  assert.equal(render().documentsError, false);
  assert.equal(await render().submitDocument({}, 'other'), null);
  assert.equal(render().accessToken, '');
  assert.equal(render().documents, null);
});

for (const platform of ['web', 'android']) {
  test(`${platform} uploads send file bytes with the correct headers and reject oversized/unreadable files`, async () => {
    const bytes = new TextEncoder().encode('%PDF-1.4\nTest\n%%EOF').buffer;
    let fileSize = bytes.byteLength, unreadable = false, requests = 0;
    const source = loadSource('api.ts', {
      'react-native': { Platform: { OS: platform } },
      'expo-file-system': { File: class {
        get size() { return fileSize; }
        async arrayBuffer() { if (unreadable) throw new Error('No access'); return bytes; }
      } },
    }, {
      // The standalone prototype backend: it takes raw file bytes, not multipart.
      process: { env: { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:3000' } }, AbortController, setTimeout, clearTimeout,
      fetch: async (_url, init) => {
        requests++;
        assert.equal(init.method, 'POST');
        assert.equal(init.headers['Content-Type'], 'application/pdf');
        assert.equal(init.headers['X-File-Name'], encodeURIComponent('Test ñ.pdf'));
        assert.equal(init.headers['X-Document-Type'], 'proof_of_residency');
        assert.equal(init.body.byteLength, bytes.byteLength);
        return { status: 201, ok: true, json: async () => ({ data: document('saved') }) };
      },
    });
    const file = { get size() { return fileSize; }, arrayBuffer: async () => { if (unreadable) throw new Error('No access'); return bytes; } };
    const asset = { name: 'Test ñ.pdf', uri: 'file:///selected.pdf', ...(platform === 'web' ? { file } : {}) };
    assert.equal((await source.uploadDocument('owner', asset, 'proof_of_residency')).id, 'saved');
    fileSize = 5 * 1024 * 1024 + 1;
    await assert.rejects(source.uploadDocument('owner', asset, 'proof_of_residency'), (error) => error.code === 'DOCUMENT_TOO_LARGE');
    fileSize = 0;
    await assert.rejects(source.uploadDocument('owner', asset, 'proof_of_residency'), (error) => error.code === 'EMPTY_DOCUMENT');
    fileSize = bytes.byteLength;
    unreadable = true;
    await assert.rejects(source.uploadDocument('owner', asset, 'proof_of_residency'), (error) => error.code === 'FILE_UNREADABLE');
    await assert.rejects(source.uploadDocument('owner', { name: 'test.exe' }, 'other'), (error) => error.code === 'UNSUPPORTED_FILE_TYPE');
    assert.equal(requests, 1);
  });
}

for (const platform of ['web', 'android']) {
  test(`${platform} shared document uploads use multipart and preserve correction IDs`, async () => {
    class Multipart {
      constructor() { this.values = new Map(); }
      append(key, value, name) { this.values.set(key, { value, name }); }
    }
    const bytes = new TextEncoder().encode('%PDF-1.4\nSynthetic\n%%EOF').buffer;
    const asset = { name: 'Sample.pdf', uri: 'file:///cache/sample.pdf', file: new Blob([bytes]) };
    let expectedType = 'BIRTH_CERTIFICATE', expectedName;
    const source = loadSource('api.ts', {
      'react-native': { Platform: { OS: platform } },
      'expo-file-system': { File: class { get size() { return bytes.byteLength; } async arrayBuffer() { return bytes; } } },
    }, {
      process: { env: { EXPO_PUBLIC_API_URL: 'http://127.0.0.1:4000/api/v1/mobile' } },
      AbortController, setTimeout, clearTimeout, FormData: Multipart, Blob,
      fetch: async (url, init) => {
        assert.equal(url, 'http://127.0.0.1:4000/api/v1/mobile/beneficiaries/me/documents/old-id/replacement');
        assert.equal(init.headers['Content-Type'], undefined);
        assert.equal(init.headers.Authorization, 'Bearer shared-owner');
        assert.equal(init.body.values.get('documentType').value, expectedType);
        assert.equal(init.body.values.get('documentName')?.value, expectedName);
        const file = init.body.values.get('file');
        if (platform === 'web') { assert.equal(file.value.size, bytes.byteLength); assert.equal(file.name, asset.name); }
        else { assert.equal(file.value.uri, asset.uri); assert.equal(file.value.type, 'application/pdf'); assert.equal(file.value.name, asset.name); }
        return { status: 201, ok: true, json: async () => ({ data: document('correction') }) };
      },
    });
    assert.equal((await source.uploadDocument('shared-owner', asset, 'birth_certificate', 'old-id')).id, 'correction');
    expectedType = 'OTHER'; expectedName = 'Certificate of Indigency';
    await source.uploadDocument('shared-owner', asset, 'other', 'old-id', '  Certificate of Indigency  ');
    await assert.rejects(source.uploadDocument('shared-owner', asset, 'other', undefined, 'x'.repeat(151)), error => error.code === 'DOCUMENT_NAME_TOO_LONG');
  });
}

test('a confirmed correction immediately supersedes the old document in account state', async () => {
  const old = { ...document('old'), status: 'rejected', canReplace: true };
  const corrected = { ...document('new'), replacesDocumentId: 'old' };
  const refreshed = deferred();
  let loads = 0, replacedId;
  const render = provider({
    getDocuments: () => ++loads <= 2 ? [old] : refreshed.promise,
    uploadDocument: async (_token, _file, _type, id) => { replacedId = id; return corrected; },
  });
  await render().startSession('owner', beneficiary('owner'));
  await render().refreshDocuments();
  await render().submitDocument({}, 'proof_of_residency', 'old');
  assert.equal(replacedId, 'old');
  assert.equal(render().documents.find(item => item.id === 'old').status, 'superseded');
  assert.equal(render().documents.find(item => item.id === 'old').canReplace, false);
  refreshed.resolve([corrected, { ...old, status: 'superseded', canReplace: false }]);
  await new Promise(setImmediate);
});

for (const newerToken of [null, 'new']) {
  test(`native storage keeps logout/login order with final token ${newerToken}`, async () => {
    const waitingWrite = deferred(), started = deferred();
    let saved = null;
    const source = loadSource('session-storage.ts', {
      'react-native': { Platform: { OS: 'android' } },
      'expo-secure-store': {
        getItemAsync: async () => saved,
        setItemAsync: async (_key, token) => {
          started.resolve();
          await waitingWrite.promise;
          saved = token;
        },
        deleteItemAsync: async () => { saved = null; },
      },
    });
    const firstWrite = source.storeToken('old');
    await started.promise;
    const logout = source.clearStoredToken();
    const login = newerToken ? source.storeToken(newerToken) : Promise.resolve();
    waitingWrite.resolve();
    await Promise.all([firstWrite, logout, login]);
    assert.equal(await source.getStoredToken(), newerToken);
  });
}

test('a rejected storage write does not prevent a later logout', async () => {
  let deleted = false;
  const source = loadSource('session-storage.ts', {
    'react-native': { Platform: { OS: 'android' } },
    'expo-secure-store': {
      setItemAsync: async () => { throw new Error('Storage unavailable'); },
      deleteItemAsync: async () => { deleted = true; },
    },
  });
  await assert.rejects(source.storeToken('old'));
  await source.clearStoredToken();
  assert.equal(deleted, true);
});

test('browser storage reads wait for pending login and logout writes', async () => {
  const saved = new Map();
  const source = loadSource('session-storage.ts', {
    'react-native': { Platform: { OS: 'web' } },
    'expo-secure-store': {},
  }, {
    localStorage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
      removeItem: (key) => saved.delete(key),
    },
  });
  const login = source.storeToken('web-token');
  assert.equal(await source.getStoredToken(), 'web-token');
  await login;
  const logout = source.clearStoredToken();
  assert.equal(await source.getStoredToken(), null);
  await logout;
});

test('wallet empty history appears only after a successful load', () => {
  const state = { wallet: null, walletLoading: false, walletError: false, t: (en) => en };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const source = loadSource('screens/main.tsx', {
    react: {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (initial) => [initial, () => {}], useRef: (current) => ({ current }), useCallback: (fn) => fn,
    },
    'react-native': { StyleSheet: { create: (styles) => styles } },
    'expo-router': {},
    'lucide-react-native': components,
    '../components': components,
    '../state': { useDemo: () => state, peso: String, signedPeso: String },
    '../api': { isLinked: () => true },
    '../format': {},
    '../theme': { colors: {}, fonts: {} },
  });
  const content = () => JSON.stringify(source.WalletScreen());
  state.walletLoading = true;
  assert.ok(content().includes('Loading your assistance'));
  assert.ok(!content().includes('No wallet history yet'));
  state.walletLoading = false;
  state.walletError = true;
  assert.ok(content().includes('Your assistance records could not be loaded.'));
  assert.ok(!content().includes('No wallet history yet'));
  state.walletError = false;
  state.wallet = wallet('empty');
  assert.ok(content().includes('No wallet history yet'));
});

test('My Assistance shows the Program and Distribution Location of the same pickup, a program picker, and fallbacks in EN and BS', () => {
  const pickup = (id, name, location, slotStart) => ({ scheduleId: `s-${id}`, distributionId: `d-${id}`, title: id,
    program: { id, code: id, name }, status: 'scheduled', mode: 'cash', amount: 1000, package: null,
    slotStart, slotEnd: slotStart, location, queueNumber: 1, canShowQr: true });
  const state = { t: en => en, walletLoading: false, walletError: false, overview: null, beneficiary: { linkStatus: 'LINKED' },
    refreshWallet: async () => {}, refreshOverview: async () => {},
    wallet: { wallet: null, currentClaim: null, claims: [], transactions: [], cashRemaining: 1000,
      pickups: [pickup('edu', 'Educational Assistance', 'Barangay Covered Court', '2026-12-05T01:00:00Z')] } };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const source = loadSource('screens/main.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState: initial => [initial, () => {}],
      useRef: current => ({ current }), useCallback: fn => fn },
    'react-native': { StyleSheet: { create: styles => styles } }, 'expo-router': {},
    'lucide-react-native': components, '../components': components,
    '../state': { useDemo: () => state, peso: String, signedPeso: String }, '../api': { isLinked: () => true },
    '../format': loadSource('format.ts', {}), '../theme': { colors: {}, fonts: {} },
  });
  const render = () => JSON.stringify(source.WalletScreen());
  let text = render();
  for (const value of ['"Program"', 'Educational Assistance', '"Distribution Location"', 'Barangay Covered Court', 'ClipboardList', 'MapPin'])
    assert.ok(text.includes(value), value);
  for (const gone of ['Scheduled for pickup', 'Ready for cash pickup']) assert.ok(!text.includes(`"${gone}"`), gone);
  assert.ok(!text.includes('Choose a program'), 'one program: no picker');
  state.t = (en, bs) => bs;
  text = render();
  for (const value of ['"Programa"', '"Lugar sa Pag-apod-apod"', 'Educational Assistance', 'Barangay Covered Court']) assert.ok(text.includes(value), value);
  // Two programs: a picker, and the total covers both.
  state.t = en => en;
  state.wallet.pickups.push(pickup('food', 'Food Packs', 'Purok 3 Chapel', '2026-12-07T01:00:00Z'));
  text = render();
  assert.ok(text.includes('Choose a program') && text.includes('Food Packs') && text.includes('The total covers all your programs.'));
  // Nothing assigned: the fallbacks, never made-up values.
  state.wallet.pickups = []; state.wallet.cashRemaining = 0;
  text = render();
  assert.ok(text.includes('No program assigned') && text.includes('Not yet assigned'));
  state.t = (en, bs) => bs;
  text = render();
  assert.ok(text.includes('Walay programa nga gi-assign') && text.includes('Wala pa ma-assign'));
  // Approved, but no pickup scheduled yet: the program shows, the venue waits.
  state.t = en => en;
  state.overview = { enrollments: [{ id: 'e', status: 'approved', enrollmentDate: '2026-11-01',
    program: { id: 'senior', code: 'SP', name: 'Senior Citizen Pension', type: 'CASH', description: null, grantAmount: null } }] };
  text = render();
  assert.ok(text.includes('Senior Citizen Pension') && text.includes('Not yet assigned') && !text.includes('No program assigned'));
});

test('wallet distinguishes physical release evidence, pending verification, missing accounts and ledger reversals in EN and BS', () => {
  const { peso, signedPeso } = loadSource('state.tsx', {
    react: { createContext: () => ({}) }, './api': {}, './session-storage': {},
  });
  const claim = { id: 'released', status: 'claimed', amount: 1000, date: '2026-11-10',
    deliveryMode: 'physical_goods', program: { name: 'Saved assistance program' },
    verifiedAt: '2026-11-09T14:01:00Z', releasedAt: '2026-11-09T14:32:00Z',
    package: { name: 'Saved food package', quantity: 1, unit: 'pack' },
    receipt: { number: 'SAVED-RECEIPT-001', issuedAt: '2026-11-09T14:34:00Z' }, needsReview: true };
  const state = { t: en => en, walletLoading: false, walletError: false,
    wallet: { wallet: null, currentClaim: null, claims: [claim], transactions: [{
      id: 'reversal', claimId: 'released', type: 'benefit_reversal', amount: -1000, status: 'completed',
      reference: 'REVERSAL-001', program: claim.program, createdAt: '2026-11-09T14:35:00Z',
    }] } };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const source = loadSource('screens/main.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState: initial => [initial, () => {}],
      useRef: current => ({ current }), useCallback: fn => fn },
    'react-native': { StyleSheet: { create: styles => styles } }, 'expo-router': {},
    'lucide-react-native': components, '../components': components,
    '../state': { useDemo: () => state, peso, signedPeso }, '../api': { isLinked: () => true },
    '../format': loadSource('format.ts', {}), '../theme': { colors: {}, fonts: {} },
  });
  const expand = node => Array.isArray(node) ? node.map(expand) : node && typeof node === 'object'
    ? typeof node.type === 'function' ? expand(node.type(node.props)) : { ...node, children: expand(node.children) } : node;
  const content = () => JSON.stringify(expand(source.WalletScreen()));
  for (const language of ['en', 'bs']) {
    state.t = (en, bs) => language === 'en' ? en : bs;
    const result = content();
    for (const value of ['Saved food package', '1 pack', 'SAVED-RECEIPT-001', '−₱1,000.00']) assert.ok(result.includes(value), value);
    assert.ok(result.includes(language === 'en' ? 'Received' : 'Nadawat'));
    assert.ok(result.includes(language === 'en' ? 'No credit posted yet' : 'Wala pay narekord nga credit'));
    assert.ok(result.includes(language === 'en' ? 'Staff are reviewing' : 'Gisusi pa sa staff'));
    assert.ok(result.includes(language === 'en' ? 'Assistance reversal' : 'Pagbalik sa narekord'));
  }
  state.t = en => en;
  state.wallet.currentClaim = { ...claim, id: 'pending', status: 'pending', package: null, receipt: null, releasedAt: null, verifiedAt: null, needsReview: false };
  assert.ok(content().includes('Pending verification'));
  state.wallet.currentClaim.status = 'verified';
  assert.ok(content().includes('Verified · awaiting release'));
  state.wallet.wallet = { balance: 0 };
  assert.ok(content().includes('₱0.00'));
  assert.ok(!content().includes('No credit posted yet'));
});

test('notification screens render saved records, translations, and honest loading/error/empty states', () => {
  const state = {
    accessToken: 'owner', notifications: [], notificationsLoading: false, notificationsError: false,
    refreshNotifications: async () => {}, markRead: async () => true, t: (en) => en,
  };
  let params = { page: 'notifications' };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => [initial, () => {}], useRef: () => ({ current: false }), useEffect: () => {},
  };
  const mocks = {
    react, 'react-native': { StyleSheet: { create: (styles) => styles } },
    'expo-router': { useLocalSearchParams: () => params },
    'lucide-react-native': components, '../components': components,
    '../state': { useDemo: () => state, peso: String }, '../api': { isLinked: () => true, hasServerFeature: () => true },
    '../format': { formatDateTime: (value) => value }, '../theme': { colors: {}, fonts: {} },
  };
  const source = loadSource('screens/details.tsx', {
    ...mocks, 'expo-document-picker': {}, 'react-native-qrcode-svg': 'QRCode', './main': { s: {} },
  });
  const content = () => JSON.stringify(source.DetailScreen().children[0].children[0].type());
  state.notificationsLoading = true;
  assert.ok(content().includes('Loading notifications'));
  assert.ok(!content().includes('No notifications yet'));
  state.notificationsLoading = false;
  state.notificationsError = true;
  assert.ok(content().includes('Your notifications could not be loaded'));
  assert.ok(!content().includes('No notifications yet'));
  state.notificationsError = false;
  assert.ok(content().includes('No notifications yet'));
  state.notifications = [{
    id: 'saved', title: 'Saved title', titleBs: 'Natipig nga titulo', message: 'Saved message',
    messageBs: null, notificationType: 'other', sentAt: '2026-10-20T01:00:00Z', readAt: null,
  }];
  assert.ok(content().includes('Saved title. Unread'));
  state.t = (_en, bs) => bs;
  assert.ok(content().includes('Natipig nga titulo'));
  assert.ok(content().includes('Saved message')); // Missing translation falls back to stored English.
  params = { page: 'notification-details', id: 'saved' };
  assert.ok(content().includes('Saved message'));
  state.notifications = [];
  assert.ok(content().includes('Dili magamit nga pahibalo.'));

});

function claimPassScreen(issueClaimPass) {
  const slots = [], pendingEffects = [], timers = new Map();
  let cursor = 0, timerId = 0, now = Date.now(), resets = 0, destination, focusIndex = 0, accountReads = 0;
  const focusEffects = [];
  let walletReads = 0, overviewReads = 0;
  const state = { accessToken: 'owner', t: (en) => en, wallet: null, overview: null, beneficiary: null,
    refreshWallet: async () => { walletReads++; }, refreshOverview: async () => { overviewReads++; },
    refreshAccount: async (latest) => { state.beneficiary = latest; },
    reset: async () => { resets++; state.accessToken = ''; } };
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const source = loadSource('screens/details.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState, useCallback: (fn) => fn,
      useRef: (initial) => useState({ current: initial })[0],
      useEffect: (effect, deps) => {
        const index = cursor++, previous = slots[index];
        if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
        pendingEffects.push(() => { previous?.cleanup?.(); slots[index] = { deps, cleanup: effect() }; });
      } },
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'expo-router': { useLocalSearchParams: () => ({ page: 'qr-pass' }), useFocusEffect: (effect) => { focusEffects[focusIndex++] = effect; },
      router: { replace: (route) => { destination = route; }, navigate: (route) => { destination = route; } } },
    'expo-document-picker': {}, 'react-native-qrcode-svg': 'QRCode', 'lucide-react-native': components,
    '../components': components, '../state': { useDemo: () => state },
    '../theme': { colors: {}, fonts: {} }, '../format': loadSource('format.ts', {}), './main': { s: {} },
    '../api': { ApiRequestError, issueClaimPass, rateLimitWait: () => 0, isLinked: (account) => account?.linkStatus === 'LINKED', getCurrentBeneficiary: async () => { accountReads++; return state.serverAccount ?? { id: 'owner', linkStatus: 'LINKED' }; } },
  }, { Date: class extends Date { static now() { return now; } },
    setInterval: (check) => { timers.set(++timerId, check); return timerId; },
    clearInterval: (id) => timers.delete(id) });
  const render = () => {
    cursor = 0;
    const tree = source.DetailScreen().children[0].children[0].type();
    for (const effect of pendingEffects.splice(0)) effect();
    return tree;
  };
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
    : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  return { state, render, content: () => JSON.stringify(render()),
    refresh: () => nodes(render()).find(node => node.type === 'Button' && node.children.includes(state.t('Refresh pass', 'I-refresh ang pass'))).props.onPress,
    code: () => nodes(render()).find(node => node.type === 'QRCode')?.props.value,
    advance: (milliseconds) => { now += milliseconds; for (const check of timers.values()) check(); },
    unmount: () => { for (const slot of slots) slot?.cleanup?.(); },
    result: () => ({ resets, destination, timers: timers.size, walletReads, overviewReads, accountReads }),
    focus: () => { const cleanups = focusEffects.map((effect) => effect()); return () => cleanups.forEach((cleanup) => cleanup?.()); },
    pass: (code = 'synthetic-qr-credential') => ({ id: 'pass', claimCode: code, status: 'active',
      issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
      schedule: { id: 'schedule', distributionId: 'event', date: '2026-11-10', slotStart: '2026-11-10T00:00:00+08:00',
        slotEnd: '2026-11-10T00:30:00+08:00', queueNumber: 47, location: 'Assigned session venue', program: { name: 'Saved program' } } }),
  };
}

test('QR passes render server credentials, expiry, retry and staff decisions in both languages', async () => {
  let response = deferred(), calls = 0;
  const screen = claimPassScreen(async () => { calls++; return response.promise; });
  assert.ok(screen.content().includes('Issuing your secure QR pass'));
  response.resolve(screen.pass());
  await new Promise(setImmediate);
  assert.equal(screen.code(), 'synthetic-qr-credential');
  assert.ok(screen.content().includes('Assigned session venue'));
  assert.ok(screen.content().includes('#047'));
  assert.ok(screen.content().includes('Active pass'));
  assert.equal(screen.result().timers, 1);
  screen.advance(61000);
  assert.equal(screen.code(), undefined);
  assert.ok(screen.content().includes('This pass has expired'));
  response = deferred();
  const refresh = screen.refresh();
  refresh(); refresh();
  assert.equal(calls, 2);
  assert.equal(screen.code(), undefined);
  response.reject(new ApiRequestError(0, undefined, 'NETWORK_ERROR'));
  await new Promise(setImmediate);
  assert.ok(screen.content().includes('Check your connection'));
  for (const [code, text] of [
    ['CLAIM_PASS_UNAVAILABLE', 'no approved program yet'],
    ['CLAIM_PASS_REVOKED', 'Staff revoked this pass'],
    ['CLAIM_PASS_PROCESSED', 'staff have started processing'],
    ['CLAIM_PASS_EXPIRED', 'This pass has expired'],
    ['CLAIM_PASS_STAFF_ISSUED', 'Staff issued your pass separately'],
    ['QR_NOT_REQUIRED', 'another verification method'],
    ['QR_CLAIM_CONCURRENT_CHANGE', 'record changed'],
    ['RATE_LIMIT_EXCEEDED', 'Too many requests'],
  ]) {
    response = deferred();
    screen.refresh()();
    response.reject(new ApiRequestError(code === 'RATE_LIMIT_EXCEEDED' ? 429 : 409, undefined, code));
    await new Promise(setImmediate);
    assert.ok(screen.content().includes(text), code);
    assert.equal(screen.code(), undefined);
    screen.state.t = (_en, bs) => bs;
    assert.ok(!screen.content().includes(text), 'Bisaya feedback for ' + code);
    screen.state.t = en => en;
  }
  response = deferred();
  screen.refresh()();
  response.resolve(screen.pass('rechecked-credential'));
  await new Promise(setImmediate);
  screen.render(); // Run the new pass's expiry effect before checking the committed render.
  assert.equal(screen.code(), 'rechecked-credential');
  screen.unmount();
  assert.equal(screen.result().timers, 0);
});

test('pending QR responses cannot expose an old pass or sign out another session', async () => {
  for (const change of ['logout', 'switch', 'unmount']) for (const outcome of ['success', 'unauthorized']) {
    const old = deferred(), fresh = deferred();
    const screen = claimPassScreen(token => token === 'owner' ? old.promise : fresh.promise);
    screen.render();
    if (change === 'unmount') screen.unmount();
    else {
      screen.state.accessToken = change === 'logout' ? '' : 'new-owner';
      assert.equal(screen.code(), undefined);
    }
    if (change === 'switch') {
      fresh.resolve(screen.pass('new-owner-credential'));
      await new Promise(setImmediate);
      assert.equal(screen.code(), 'new-owner-credential');
    }
    if (outcome === 'success') old.resolve(screen.pass('old-owner-credential'));
    else old.reject(new ApiRequestError(401));
    await new Promise(setImmediate);
    assert.equal(screen.result().resets, 0);
    if (change !== 'unmount') {
      assert.ok(!screen.content().includes('old-owner-credential'));
      if (change === 'switch') assert.equal(screen.code(), 'new-owner-credential');
      screen.unmount();
    }
  }
  const expiredSession = claimPassScreen(async () => { throw new ApiRequestError(401); });
  expiredSession.render();
  await new Promise(setImmediate);
  assert.equal(expiredSession.result().resets, 1);
  assert.equal(expiredSession.result().destination, '/');
  expiredSession.unmount();
});

test('the profile form retains failed edits, prevents double saves, and sends only editable fields', async () => {
  let response = deferred(), writes = 0, sent, cursor = 0, loadAreas;
  const slots = [];
  const state = {
    beneficiary: { ...beneficiary('owner'), middleName: 'Test', birthDate: '1990-01-01', sex: 'female',
      address: '12 Old Street', barangayId: 'old', isVerified: true, status: 'active' },
    t: (en) => en,
    saveProfile: async (input) => {
      writes++;
      sent = input;
      const updated = await response.promise;
      state.beneficiary = updated;
      return updated;
    },
  };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const source = loadSource('screens/details.tsx', {
    react: {
      createElement: (type, props, ...children) => ({ type, props, children }), useState,
      useRef: (initial) => useState({ current: initial })[0], useEffect: (effect) => { loadAreas = effect; },
    },
    'react-native': {}, 'expo-router': { useLocalSearchParams: () => ({ page: 'edit-profile' }) },
    'expo-document-picker': {}, 'react-native-qrcode-svg': 'QRCode', 'lucide-react-native': components,
    '../components': components, '../state': { useDemo: () => state },
    '../theme': { colors: {}, fonts: {} }, '../format': {}, './main': { s: {} },
    '../api': { ApiRequestError, getBarangays: async () => [
      { id: 'old', barangayName: 'Old Area', city: 'Cebu', province: 'Cebu' },
      { id: 'new', barangayName: 'New Area', city: 'Cebu', province: 'Cebu' },
    ] },
  });
  const form = source.DetailScreen().children[0].children[0].type();
  const render = () => { cursor = 0; return form.type({ beneficiary: state.beneficiary }); };
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
    : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  const field = (tree, label) => nodes(tree).find((node) => node.type === 'Field' && node.props.label === label);
  const saveButton = (tree) => nodes(tree).find((node) => node.type === 'Button' && node.children[0] === 'Save changes');
  render();
  const cleanup = loadAreas();
  await new Promise(setImmediate);
  assert.equal(saveButton(render()).props.disabled, true);
  field(render(), 'First name').props.onChangeText('123');
  const button = saveButton(render());
  button.props.onPress();
  button.props.onPress();
  assert.equal(writes, 1);
  assert.equal(field(render(), 'First name').props.editable, false);
  response.reject(new ApiRequestError(422, { firstName: 'Use letters' }));
  await new Promise(setImmediate);
  assert.equal(field(render(), 'First name').props.value, '123');
  assert.ok(field(render(), 'First name').props.error);
  assert.ok(!JSON.stringify(render()).includes('Your profile was saved.'));
  field(render(), 'First name').props.onChangeText('  María  ');
  const barangayPicker = nodes(render()).find((node) => node.props?.label === 'Barangay and city');
  assert.equal(barangayPicker.props.value, 'old');
  barangayPicker.props.onChange('new');
  response = deferred();
  saveButton(render()).props.onPress();
  assert.equal(writes, 2);
  assert.equal(sent.barangayId, 'new');
  assert.deepEqual(Object.keys(sent).sort(), ['address', 'barangayId', 'firstName', 'lastName', 'middleName']);
  response.resolve({ ...state.beneficiary, ...sent, firstName: 'María' });
  await new Promise(setImmediate);
  assert.equal(field(render(), 'First name').props.value, 'María');
  assert.equal(saveButton(render()).props.disabled, true);
  assert.ok(JSON.stringify(render()).includes('Your profile was saved.'));
  assert.equal(field(render(), 'Mobile number'), undefined);
  cleanup();
});

test('document selection, uploading, failure retry, and received status follow server confirmation', async () => {
  let cursor = 0, effect, writes = 0, response = deferred(), sent, options;
  let selection = { canceled: true };
  const slots = [];
  const state = {
    beneficiary: beneficiary('owner'), documents: null, documentsLoading: true, documentsError: false,
    t: (en) => en, refreshDocuments: async () => {},
    submitDocument: async (file, docType, replacesDocumentId) => {
      writes++; sent = { file, docType, replacesDocumentId };
      const saved = await response.promise;
      state.documents = [saved];
      return saved;
    },
  };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  };
  const source = loadSource('screens/details.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState,
      useRef: (initial) => useState({ current: initial })[0], useEffect: (fn) => { effect = fn; } },
    'react-native': {}, 'expo-router': { useLocalSearchParams: () => ({ page: 'enrollment-documents' }) },
    'expo-document-picker': { getDocumentAsync: async (input) => { options = input; return selection; } },
    'react-native-qrcode-svg': 'QRCode', 'lucide-react-native': components, '../components': components,
    '../state': { useDemo: () => state }, '../theme': { colors: {}, fonts: {} },
    '../api': { ApiRequestError, MAX_DOCUMENT_BYTES: 5 * 1024 * 1024 },
    '../format': { formatDateTime: (value) => value, formatStatus: (value) => value, formatDocumentType: (value) => value }, './main': { s: {} },
  });
  const form = source.DetailScreen().children[0].children[0].type();
  const render = () => { cursor = 0; return form.type(); };
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes)
    : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  const button = (label) => nodes(render()).find((node) => node.type === 'Button' && node.children[0] === label);
  const content = () => JSON.stringify(render());
  render();
  const cleanup = effect();
  assert.ok(content().includes('Loading your documents'));
  assert.ok(!content().includes('No documents uploaded yet.'));
  state.documentsLoading = false; state.documentsError = true;
  assert.ok(content().includes('Your document list could not be loaded.'));
  assert.ok(!content().includes('No documents uploaded yet.'));
  state.documentsError = false; state.documents = [];
  assert.ok(content().includes('No documents uploaded yet.'));
  button('Choose document').props.onPress();
  await new Promise(setImmediate);
  assert.equal(button('Upload document').props.disabled, true);
  const selected = { name: 'Selected.pdf', uri: 'file:///selected.pdf', size: 30 };
  selection = { canceled: false, assets: [selected] };
  button('Choose document').props.onPress();
  await new Promise(setImmediate);
  assert.equal(options.copyToCacheDirectory, true);
  assert.equal(options.base64, false);
  const upload = button('Upload document');
  upload.props.onPress(); upload.props.onPress();
  assert.equal(writes, 1);
  assert.ok(button('Uploading document…').props.loading);
  assert.ok(!content().includes('Upload confirmed: '));
  response.reject(new ApiRequestError(500, undefined, 'NETWORK_ERROR'));
  await new Promise(setImmediate);
  assert.ok(content().includes('The upload could not be confirmed.'));
  assert.ok(content().includes('Selected.pdf'));
  selection = { canceled: false, assets: [{ ...selected, size: 5 * 1024 * 1024 + 1 }] };
  button('Choose another file').props.onPress();
  await new Promise(setImmediate);
  assert.ok(content().includes('Choose a file up to 5 MB.'));
  assert.equal(button('Upload document').props.disabled, true);
  selection = { canceled: false, assets: [selected] };
  button('Choose document').props.onPress();
  await new Promise(setImmediate);
  response = deferred();
  button('Upload document').props.onPress();
  assert.equal(sent.file.name, selected.name);
  assert.equal(sent.docType, 'proof_of_residency');
  response.resolve(document('confirmed'));
  await new Promise(setImmediate);
  assert.ok(content().includes('confirmed.pdf'));
  assert.ok(content().includes('Upload confirmed: '));
  assert.ok(content().includes('Received · awaiting staff review'));
  assert.equal(button('Upload document').props.disabled, true);
  state.documents = [
    { ...document('accepted'), status: 'accepted', reviewedAt: '2026-11-03T10:00:00Z' },
    { ...document('rejected'), docType: 'birth_certificate', status: 'rejected', reviewNotes: 'Upload a clearer copy.', canReplace: true },
  ];
  assert.ok(content().includes('Accepted'));
  assert.ok(content().includes('Rejected · correction needed'));
  assert.ok(content().includes('Upload a clearer copy.'));
  state.t = (_en, bs) => bs;
  assert.ok(content().includes('Gidawat'));
  assert.ok(content().includes('Gisalikway · kinahanglan tul-iron'));
  assert.ok(content().includes('Upload a clearer copy.'));
  state.t = en => en;
  button('Upload corrected document').props.onPress();
  assert.ok(content().includes('Correcting: '));
  assert.ok(button('Cancel correction'));
  selection = { canceled: false, assets: [{ ...selected, name: 'Correction.pdf' }] };
  button('Choose document').props.onPress();
  await new Promise(setImmediate);
  response = deferred();
  button('Upload document').props.onPress();
  assert.equal(sent.replacesDocumentId, 'rejected');
  assert.equal(sent.docType, 'birth_certificate');
  response.reject(new ApiRequestError(500, undefined, 'NETWORK_ERROR'));
  await new Promise(setImmediate);
  assert.ok(content().includes('Correction.pdf'));
  assert.ok(button('Cancel correction'));
  response = deferred();
  button('Upload document').props.onPress();
  response.resolve({ ...document('corrected'), replacesDocumentId: 'rejected' });
  await new Promise(setImmediate);
  assert.ok(!button('Cancel correction'));
  assert.ok(content().includes('corrected.pdf'));
  cleanup();
});

test('My requests names each status and the exact fields, files or selfie staff returned, in EN and BS', () => {
  const stub = new Proxy({}, { get: (_, key) => String(key) });
  const requests = loadSource('screens/requests.tsx', {
    react: { useEffect: () => {}, useRef: () => ({}), useState: (value) => [value, () => {}], useCallback: (fn) => fn },
    'react-native': { StyleSheet: { create: (styles) => styles }, Image: 'Image', Pressable: 'Pressable', View: 'View' },
    'expo-router': { router: {}, useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }, 'expo-document-picker': {},
    'lucide-react-native': stub, '../components': stub, '../birth-date-picker': stub, '../api': {}, '../intake-files': {}, './program-apply': { enrollmentStatus: () => ({ label: '', tone: 'info' }) },
    './identity': stub, '../state': {}, '../theme': { colors: {} },
  });
  const en = (english) => english, bs = (_english, bisaya) => bisaya;
  const status = (value, t) => { const { label, tone } = requests.intakeStatus(value, t); return { label, tone }; };
  assert.deepEqual(status('SUBMITTED', en), { label: 'Waiting for review', tone: 'warning' });
  assert.deepEqual(status('CORRECTION', en), { label: 'Correction requested', tone: 'error' });
  // A filed burial request is accepted, not approved: only the receiving office's answer approves it.
  assert.deepEqual(status('COMPLETED', en), { label: 'Accepted by barangay', tone: 'info' });
  assert.equal(requests.intakeStatus('CORRECTION', bs).label, 'Gipangayo ang pagtul-id');
  // A registration reads as the link status: waiting for the barangay, account linked, or a correction.
  assert.equal(requests.intakeStatus('SUBMITTED', en, 'REGISTRATION').label, 'Waiting for barangay review');
  assert.equal(requests.intakeStatus('COMPLETED', en, 'REGISTRATION').label, 'Account linked');
  assert.equal(requests.intakeStatus('SUBMITTED', bs, 'REGISTRATION').label, 'Naghulat sa pagsusi sa barangay');
  const intake = { files: [
    { fileId: 'f1', documentType: 'VALID_ID', documentName: null, originalFileName: 'id.jpg' },
    { fileId: 'f2', documentType: 'OTHER', documentName: 'Death certificate', originalFileName: 'death.pdf' },
  ] };
  assert.equal(requests.correctionTargetLabel(intake, 'address', en), 'Address');
  assert.equal(requests.correctionTargetLabel(intake, 'deathDate', bs), 'Petsa sa kamatayon');
  assert.equal(requests.correctionTargetLabel(intake, 'selfie', en), 'Live selfie');
  assert.equal(requests.correctionTargetLabel(intake, 'f1', en), 'Valid ID (id.jpg)');
  assert.equal(requests.correctionTargetLabel(intake, 'f2', en), 'Death certificate (death.pdf)');
});

test('a staff recovery referral offers the original login or submission of evidence for the verified new number', async () => {
  const note = 'Contact the barangay office for account recovery.';
  const referral = { intakeId: 'registration', kind: 'REGISTRATION', status: 'CORRECTION', submittedAt: '2026-12-01',
    correction: { note, targets: [] }, details: {}, files: [] };
  const t = (en) => en;
  const components = new Proxy({ flow: (step) => { destination = step; } }, { get: (target, key) => target[key] ?? String(key) });
  let destination;
  const react = { createElement: (type, props, ...children) => ({ type, props, children }), Fragment: 'Fragment' };
  const recovery = loadSource('registration-recovery.tsx', { react, './components': components,
    'expo-router': { router: { push: (route) => { destination = route; }, navigate: (route) => { destination = route; } } },
    'react-native': { View: 'View' }, 'lucide-react-native': new Proxy({}, { get: (_, key) => String(key) }),
    './state': { useDemo: () => ({ t }) } });
  const nodes = (node) => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === 'object' ? [node, ...nodes(node.children ?? [])] : [];
  const button = (tree, label) => nodes(tree).find((node) => node.type === 'Button' && node.children.includes(label));
  const content = recovery.RegistrationRecovery({ t });
  assert.match(JSON.stringify(content), /ask your barangay office/);
  button(content, 'Log in to my existing account').props.onPress();
  assert.equal(destination, 'login');
  button(content, 'I no longer have that number').props.onPress();
  assert.equal(destination, '/account-recovery');
  const help = JSON.stringify(recovery.AccountRecoveryScreen());
  assert.match(help, /bring the ID to your barangay office/);
  button(recovery.RegistrationRecovery({ t, canSendEvidence: true }), 'Send recovery evidence').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(destination)), { pathname: '/requests/registration', params: { recovery: '1' } });
  assert.equal(recovery.isOfficeRecoveryNote('Contact the barangay office for assisted account recovery using your existing record.'), true);

  const ordinary = { ...referral, correction: { note: 'Please correct your address.', targets: ['address'] } };
  assert.equal(recovery.isRegistrationRecovery({ ...referral, kind: 'BURIAL' }), false);
  assert.equal(recovery.isRegistrationRecovery({ ...referral, correction: { note, targets: ['address'] } }), false);

  const mocks = {
    react,
    'react-native': { StyleSheet: { create: (styles) => styles }, Image: 'Image', Pressable: 'Pressable', View: 'View' },
    'expo-router': { router: { push: (route) => { destination = route; } }, useLocalSearchParams: () => ({}) },
    'expo-document-picker': {}, 'lucide-react-native': components, '../components': components,
    '../api': { IS_SHARED_BACKEND: true, isLinked: () => false, intakeProgram: () => null, getIntakes: async () => [referral],
      getOpenPrograms: async () => [] },
    '../intake-files': { loadDraft: () => assert.fail('Recovery must not open a saved form') },
    './program-apply': {}, './identity': {}, '../theme': { colors: {} },
  };
  const statuses = new Map([[referral, { kind: 'recovery' }], [ordinary, { kind: 'correction', note: ordinary.correction.note, targets: ordinary.correction.targets }]]);
  for (const [item, label] of [[referral, 'Account recovery'], [ordinary, 'Correction requested']]) {
    const { RequestsScreen } = loadSource('screens/requests.tsx', {
      ...mocks, react: { ...react, useEffect: () => {}, useState: (initial) => [initial === null ? [item] : initial, () => {}] },
      '../state': { useDemo: () => ({ accessToken: 'session', beneficiary: {}, notifications: [], t, refreshAccountStatus: async () => {} }), useAccountStatus: () => statuses.get(item) },
    });
    const screen = RequestsScreen();
    assert.match(JSON.stringify(screen), new RegExp(label));
    // The one next step for a correction is in the registration status card, with the staff reason beside it.
    const card = nodes(screen).find((node) => node.type === 'StatusCard');
    if (item === referral) {
      assert.equal(button(screen, 'Fix and resubmit'), undefined);
      assert.equal(card, undefined);
    } else {
      assert.equal(card.props.guide.actor, 'You');
      assert.deepEqual({ ...card.props.guide.action }, { label: 'Fix and resubmit', target: 'fix-registration' });
      assert.match(JSON.stringify(card.props.extra), /Please correct your address\./);
      assert.match(JSON.stringify(card.props.extra), /Address/);
    }
  }

  const slots = [];
  const effects = [];
  let cursor = 0;
  const { RegistrationRequestScreen } = loadSource('screens/requests.tsx', {
    ...mocks,
    '../state': { useDemo: () => ({ accessToken: 'session', beneficiary: {}, t }), useAccountStatus: () => ({ kind: 'recovery' }) },
    react: { ...react, useEffect: (fn) => effects.push(fn), useState: (initial) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], (value) => { slots[i] = value; }];
    } },
  });
  RegistrationRequestScreen();
  for (const effect of effects) effect();
  await new Promise(setImmediate);
  cursor = 0;
  assert.equal(RegistrationRequestScreen().props.title, 'Account recovery');
});

test('an open QR pass checks for the staff scan while focused and then shows the recorded result, never a local guess', async () => {
  let response = deferred();
  const screen = claimPassScreen(async () => response.promise);
  screen.render();
  response.resolve(screen.pass());
  await new Promise(setImmediate);
  assert.equal(screen.code(), 'synthetic-qr-credential');
  // Focused and in front: one timer for expiry, one that reads the claim records.
  const stop = screen.focus();
  assert.equal(screen.result().timers, 2);
  screen.advance(15000);
  assert.ok(screen.result().walletReads >= 1);
  assert.equal(screen.code(), 'synthetic-qr-credential', 'No record yet: the pass stays');
  // A claim for another event changes nothing.
  screen.state.wallet = { currentClaim: null, claims: [{ distributionId: 'other', status: 'claimed', program: { name: 'Other' }, date: '2026-11-01' }] };
  assert.equal(screen.code(), 'synthetic-qr-credential');
  screen.state.wallet = { currentClaim: { distributionId: 'event', status: 'verified', verifiedAt: '2026-11-10T00:05:00Z', claimedAt: null }, claims: [] };
  assert.equal(screen.code(), undefined, 'The used pass is no longer shown');
  assert.ok(screen.content().includes('Your QR pass was scanned'));
  assert.ok(screen.content().includes('Wait for them to release'));
  screen.state.wallet = { currentClaim: null, claims: [{ distributionId: 'event', status: 'claimed', deliveryMode: 'physical_goods', verifiedAt: '2026-11-10T00:05:00Z', claimedAt: '2026-11-10T00:09:00Z' }] };
  assert.ok(screen.content().includes('Assistance received'));
  assert.ok(screen.content().includes('as received'));
  screen.state.t = (_en, bs) => bs;
  assert.ok(screen.content().includes('Nadawat na ang ayuda'));
  stop?.();
  assert.equal(screen.result().timers, 1, 'Leaving the screen stops the check');
});

test('no QR pass after a claim shows the latest recorded claim instead of only "no schedule"', async () => {
  let response = deferred();
  const screen = claimPassScreen(async () => response.promise);
  screen.render();
  screen.state.wallet = { currentClaim: null, claims: [{ distributionId: 'event', status: 'claimed', deliveryMode: 'simulated_wallet',
    program: { name: 'Saved cash program' }, date: '2026-11-10' }] };
  response.reject(new ApiRequestError(404, undefined, 'CLAIM_PASS_UNAVAILABLE'));
  await new Promise(setImmediate);
  const text = screen.content();
  assert.ok(text.includes('Your latest claim'));
  assert.ok(text.includes('Saved cash program'));
  assert.ok(text.includes('View claim status'));
  assert.ok(screen.result().walletReads >= 1, 'The claim records are read again');
});

test('a pass refused before the link is asked for again, with the account and schedule, on return or Refresh pass', async () => {
  let response = deferred(), calls = 0;
  const screen = claimPassScreen(async () => { calls++; return response.promise; });
  screen.render();
  const stop = screen.focus(); // first focus: the mount already asked
  response.reject(new ApiRequestError(409, undefined, 'LINK_REQUIRED'));
  await new Promise(setImmediate);
  assert.equal(calls, 1);
  assert.ok(screen.content().includes('has not linked your registration yet'));
  assert.ok(screen.result().accountReads >= 1, 'The account is read with the pass');
  stop();
  // Staff link the account, approve the identity and open the event; the person comes back to the screen.
  screen.state.serverAccount = { id: 'owner', linkStatus: 'LINKED', identityStatus: 'APPROVED' };
  response = deferred();
  screen.render();
  screen.focus();
  assert.equal(calls, 2, 'Returning to a refused pass asks the server again');
  response.resolve(screen.pass());
  await new Promise(setImmediate);
  assert.equal(screen.code(), 'synthetic-qr-credential');
  assert.equal(screen.state.beneficiary.linkStatus, 'LINKED', 'The account shown elsewhere is the one the server just returned');
  // A shown pass is not asked for again on return.
  screen.focus();
  assert.equal(calls, 2);
  // Refresh pass reads the account and schedule as well.
  const before = screen.result();
  response = deferred();
  screen.refresh()();
  assert.equal(calls, 3);
  response.resolve(screen.pass());
  await new Promise(setImmediate);
  assert.ok(screen.result().accountReads > before.accountReads && screen.result().overviewReads > before.overviewReads);
});

test('an incomplete pass response shows a retry, never a blank screen', async () => {
  const response = deferred();
  const screen = claimPassScreen(async () => response.promise);
  screen.render();
  response.resolve({ id: 'pass', status: 'active' });
  await new Promise(setImmediate);
  assert.equal(screen.code(), undefined);
  assert.ok(screen.content().includes('could not be loaded'));
  assert.ok(screen.content().includes('Refresh pass'));
});

test('the pass names its own appointment when an earlier appointment does not use QR', async () => {
  const response = deferred();
  const screen = claimPassScreen(async () => response.promise);
  screen.state.overview = { enrollments: [], nextSchedule: { id: 'earlier', distributionId: 'biometric-event', date: '2026-11-09', slotStart: '2026-11-09T01:00:00Z', slotEnd: '2026-11-09T02:00:00Z',
    program: { name: 'Earlier program' } } };
  screen.render();
  response.resolve(screen.pass());
  await new Promise(setImmediate);
  const text = screen.content();
  assert.equal(screen.code(), 'synthetic-qr-credential');
  assert.ok(text.includes('This pass is for your') && text.includes('(Saved program)'));
  assert.ok(text.includes('9:00 AM'), 'The earlier appointment is told apart by its time');
  assert.ok(text.includes('Earlier program'));
  screen.state.overview = { enrollments: [], nextSchedule: { id: 'schedule', distributionId: 'event', date: '2026-11-10', program: { name: 'Saved program' } } };
  assert.ok(!screen.content().includes('This pass is for'), 'Same appointment: no note');
});

test('My Assistance before the link shows where the registration stands and what comes next, without asking the server for records', () => {
  const accountRules = loadSource('account-state.ts', {});
  let reads = 0;
  const state = { wallet: null, walletLoading: false, walletError: true, beneficiary: { linkStatus: 'PENDING' }, t: (en) => en,
    refreshWallet: async () => { reads++; }, refreshOverview: async () => { reads++; } };
  const components = new Proxy({}, { get: (_, key) => String(key) });
  // The screen registers more than one focus effect (records on focus, and the check while a pickup is under way).
  let effects = [];
  const focus = () => effects.forEach((effect) => effect());
  const source = loadSource('screens/main.tsx', {
    react: { createElement: (type, props, ...children) => ({ type, props, children }), useState: (initial) => [initial, () => {}],
      useRef: (current) => ({ current }), useCallback: (fn) => fn },
    'react-native': { StyleSheet: { create: (styles) => styles } },
    'expo-router': { useFocusEffect: (effect) => { effects.push(effect); } },
    'lucide-react-native': components, '../components': components,
    '../state': { useDemo: () => state, peso: String, signedPeso: String,
      useAccountStatus: () => accountRules.accountStatus({ shared: true, beneficiary: state.beneficiary, linkRequest: state.linkRequest, statusError: false }) },
    '../api': { isLinked: (account) => account?.linkStatus === 'LINKED', IS_SHARED_BACKEND: true },
    '../format': {}, '../theme': { colors: {}, fonts: {} },
  });
  // Inner screen parts are functions; render them too.
  const expand = (node) => Array.isArray(node) ? node.map(expand) : node && typeof node === 'object'
    ? typeof node.type === 'function' ? expand(node.type(node.props)) : { ...node, children: expand(node.children) } : node;
  const text = JSON.stringify(expand(source.WalletScreen()));
  focus();
  assert.equal(reads, 0, 'No record request before the link');
  // The shared account card shows the state (the request is under review); the screen lists what comes after the link.
  state.linkRequest = { kind: 'REGISTRATION', status: 'SUBMITTED' };
  const pending = JSON.stringify(expand(source.WalletScreen()));
  assert.ok(pending.includes('"type":"AccountStatusCard"') && pending.includes('"kind":"pending"'));
  assert.ok(text.includes('Cash to pick up') && text.includes('Goods to pick up') && text.includes('A claim QR for each pickup'));
  assert.ok(!text.includes('could not be loaded'), 'A refused request before the link is not shown as an error');
  // Sent back for a correction: the staff note and the way to fix it.
  state.beneficiary = { linkStatus: 'REJECTED', linkNote: 'Upload a clearer ID photo.' };
  const sentBack = JSON.stringify(expand(source.WalletScreen()));
  assert.ok(sentBack.includes('"kind":"correction"') && sentBack.includes('Upload a clearer ID photo.'));
  state.beneficiary = { linkStatus: 'LINKED' };
  effects = [];
  source.WalletScreen();
  focus();
  assert.equal(reads, 2, 'Linked: claims and schedule are read on focus');
});

test('a session that ends while the pass loads shows sign-in, not an endless loading screen', async () => {
  const response = deferred();
  const screen = claimPassScreen(async () => response.promise);
  assert.ok(screen.content().includes('Issuing your secure QR pass'));
  screen.state.accessToken = '';
  response.resolve(screen.pass());
  await new Promise(setImmediate);
  const text = screen.content();
  assert.ok(text.includes('You are signed out'));
  assert.ok(!text.includes('Issuing your secure QR pass'));
});
