const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const load = (platform, native) => {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/image-crop.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => name === 'react-native' ? { Platform: { OS: platform } } : { requireOptionalNativeModule: () => native } });
  return exports;
};
const round = (region) => Object.fromEntries(Object.entries(region).map(([key, value]) => [key, Math.round(value * 1000) / 1000]));

test('the crop keeps the part of the photo that showed inside the on-screen frame', () => {
  const { frameInPhoto } = load('android', null);
  // A 3000x4000 portrait photo on a 400x800 screen: the preview is scaled to the height and its sides are hidden.
  const screen = { width: 400, height: 800 };
  const frame = { left: 20, top: 286.9, width: 360, height: 226.2 };
  const region = round(frameInPhoto({ width: 3000, height: 4000 }, screen, frame, 0));
  assert.deepEqual(region, round({ left: (20 + 100) / 600, top: 286.9 / 800, width: 360 / 600, height: 226.2 / 800 }));
  // The camera may report a sideways photo; the upright portrait is assumed on a portrait screen.
  assert.deepEqual(round(frameInPhoto({ width: 4000, height: 3000 }, screen, frame, 0)), region);
  // The margin widens the crop on every side, and the crop never leaves the photo.
  const widened = frameInPhoto({ width: 3000, height: 4000 }, screen, frame, 0.04);
  assert.ok(widened.left < region.left && widened.top < region.top && widened.width > region.width && widened.height > region.height);
  const edge = frameInPhoto({ width: 3000, height: 4000 }, screen, { left: -50, top: -50, width: 600, height: 1000 }, 0.1);
  assert.deepEqual(round(edge), { left: 0, top: 0, width: 1, height: 1 });
});

test('photos are cropped on the phone, a selfie without a face is refused, and without the module photos are kept whole', async () => {
  const calls = [];
  const native = { cropImage: async (...args) => { calls.push(args); return 'file:///cache/crop.jpg'; }, cropToFace: async (uri) => uri.includes('face') ? 'file:///cache/selfie.jpg' : null };
  const android = load('android', native);
  assert.equal(await android.cropToRegion('file:///cache/id.jpg', { left: 0.1, top: 0.2, width: 0.5, height: 0.3 }), 'file:///cache/crop.jpg');
  assert.deepEqual(calls, [['file:///cache/id.jpg', 0.1, 0.2, 0.5, 0.3]]);
  assert.equal(await android.cropSelfie('file:///cache/face.jpg'), 'file:///cache/selfie.jpg');
  assert.equal(await android.cropSelfie('file:///cache/wall.jpg'), null);
  const web = load('web', native);
  assert.equal(await web.cropToRegion('blob:id', { left: 0, top: 0, width: 1, height: 1 }), 'blob:id');
  assert.equal(await web.cropSelfie('blob:selfie'), 'blob:selfie');
  // A failed crop keeps the original photo instead of losing it.
  const failing = load('android', { cropImage: async () => { throw new Error('decode'); }, cropToFace: async () => { throw new Error('decode'); } });
  assert.equal(await failing.cropToRegion('file:///cache/id.jpg', { left: 0, top: 0, width: 1, height: 1 }), 'file:///cache/id.jpg');
  assert.equal(await failing.cropSelfie('file:///cache/face.jpg'), 'file:///cache/face.jpg');
});
