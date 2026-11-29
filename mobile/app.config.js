// Extends app.json. The `lan-apk` EAS profile sets ALLOW_HTTP_API=1 to build a
// standalone test APK that reaches a backend on the local network over plain
// http://. Test APK profiles set a fixed runtime version (TEST_RUNTIME_VERSION,
// or lan-apk-1 for lan-apk) so EAS does not compare fingerprints for these
// test-only builds; other profiles keep the fingerprint policy.
const { withAndroidManifest } = require('expo/config-plugins');

function withCleartextTraffic(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    return mod;
  });
}

module.exports = ({ config }) => {
  if (process.env.ALLOW_HTTP_API === '1') return withCleartextTraffic({ ...config, runtimeVersion: 'lan-apk-1' });
  if (process.env.TEST_RUNTIME_VERSION) return { ...config, runtimeVersion: process.env.TEST_RUNTIME_VERSION };
  return config;
};
