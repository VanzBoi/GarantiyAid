const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// On a phone, Expo's fetch cannot send a photo given as { uri, name, type } (it throws before any request leaves the
// phone, which the app showed as "No connection"). Uploads therefore go through React Native's XMLHttpRequest.
function phoneApi({ respond }) {
  const sent = [];
  class FakeXhr {
    constructor() { this.headers = {}; sent.push(this); }
    open(method, url) { Object.assign(this, { method, url }); }
    setRequestHeader(name, value) { this.headers[name] = value; }
    getResponseHeader() { return null; }
    abort() { this.onabort?.(); }
    send(body) { this.body = body; respond(this); }
  }
  const api = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports: api, require: () => ({ Platform: { OS: 'android' } }), process: { env: { EXPO_PUBLIC_API_URL: 'https://office.example/api/v1/mobile' } },
    AbortController, setTimeout, clearTimeout, FormData, Blob, XMLHttpRequest: FakeXhr,
    fetch: async () => { throw new Error('Unsupported FormDataPart implementation'); },
  });
  return { api, sent };
}
const selfie = { uri: 'file:///data/user/0/app/cache/selfie.jpg', name: 'selfie.jpg', type: 'image/jpeg' };

test('a selfie upload on a phone goes through XMLHttpRequest with the session, and its answer is read', async () => {
  const { api, sent } = phoneApi({ respond: (xhr) => { xhr.status = 200; xhr.responseText = JSON.stringify({ data: { identityStatus: 'MATCHED', identityNote: null } }); xhr.onload(); } });
  const result = await api.submitIdentity('token-1', { documentId: 'doc', consentId: 'consent', selfie });
  assert.equal(result.identityStatus, 'MATCHED');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].url, 'https://office.example/api/v1/mobile/beneficiaries/me/identity');
  assert.equal(sent[0].headers.Authorization, 'Bearer token-1');
  assert.equal(sent[0].headers['Content-Type'], undefined, 'The form sets its own multipart boundary');
  assert.ok(sent[0].body instanceof FormData);
  assert.equal(api.uploadInProgress(), false);
});

test('an upload the office refuses keeps its reason; a dropped connection is a connection error', async () => {
  const refused = phoneApi({ respond: (xhr) => { xhr.status = 422; xhr.responseText = JSON.stringify({ error: { code: 'BIOMETRIC_LIVENESS_FAILED', message: 'No live face.' } }); xhr.onload(); } });
  refused.api.setServerFeatures(['face_enrollment']);
  await assert.rejects(refused.api.registerFaceForPickup('t', selfie), (error) => error.code === 'BIOMETRIC_LIVENESS_FAILED' && error.status === 422);
  const dropped = phoneApi({ respond: (xhr) => xhr.onerror() });
  dropped.api.setServerFeatures(['face_verification']);
  await assert.rejects(dropped.api.verifyEnrolledFace('t', selfie), (error) => error.code === 'NETWORK_ERROR');
});
