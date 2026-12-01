// Extends app.json. The `lan-apk` EAS profile sets ALLOW_HTTP_API=1 to build a
// standalone test APK that reaches a backend on the local network over plain
// http://. Test APK profiles set a fixed runtime version (TEST_RUNTIME_VERSION,
// or lan-apk-2 for lan-apk) so EAS does not compare fingerprints for these
// test-only builds; other profiles keep the fingerprint policy. Change those
// versions whenever native code changes, so updates never reach an APK that
// lacks what they need.
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod, withGradleProperties } = require('expo/config-plugins');

function withCleartextTraffic(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    return mod;
  });
}

// APKs built on EAS carry native code only for phones (ARM); x86 runs only on emulators and doubled the APK.
// ANDROID_ABIS narrows this further, e.g. arm64-v8a for a smaller APK for current phones, or x86_64 for an
// emulator test of a release build. The development profile and local debug builds keep every ABI.
// The React Native Gradle plugin adds every ABI in `reactNativeArchitectures` to defaultConfig.ndk.abiFilters, and
// Gradle joins those with any build-type filter, so that property is what decides which ABIs an APK carries.
const releaseAbis = process.env.ANDROID_ABIS
  || (process.env.EAS_BUILD_PROFILE && process.env.EAS_BUILD_PROFILE !== 'development' ? 'armeabi-v7a,arm64-v8a' : '');

const setGradleProperty = (mod, key, value) => {
  mod.modResults = mod.modResults.filter((item) => !(item.type === 'property' && item.key === key));
  mod.modResults.push({ type: 'property', key, value });
};

function withSmallerRelease(config) {
  return withGradleProperties(config, (mod) => {
    // R8 removes unused Java/Kotlin code and resources from release builds (library keep rules ship with each library).
    setGradleProperty(mod, 'android.enableMinifyInReleaseBuilds', 'true');
    setGradleProperty(mod, 'android.enableShrinkResourcesInReleaseBuilds', 'true');
    if (releaseAbis) setGradleProperty(mod, 'reactNativeArchitectures', releaseAbis.split(',').map((abi) => abi.trim()).filter(Boolean).join(','));
    return mod;
  });
}

// Shared-API APKs before runtime shared-apk-3 left out the ML Kit barcode scanner and its native code (expo-camera is
// built from source for this; see package.json). From shared-apk-3 they include it, so beneficiaries can scan another
// person's wallet QR. `extra.barcodeScanner` tells the app's JavaScript which kind of APK it runs in; an update
// published for an older runtime is built with the same rule, so it never offers a scanner that APK lacks.
// expo-camera still references the scanner's classes in code that never runs there, so R8 is told not to look for them.
const BARCODE_RULES = `
# Barcode scanning is left out of this build; expo-camera's scanner code is never reached.
-dontwarn com.google.mlkit.vision.barcode.**
-dontwarn com.google.mlkit.vision.codescanner.**
`;
function withoutBarcodeScanner(config) {
  config = { ...config, plugins: config.plugins.map((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-camera'
    ? ['expo-camera', { ...plugin[1], barcodeScannerEnabled: false }] : plugin) };
  return withDangerousMod(config, ['android', async (mod) => {
    const rules = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
    const current = fs.readFileSync(rules, 'utf8');
    if (!current.includes('com.google.mlkit.vision.barcode')) fs.writeFileSync(rules, current + BARCODE_RULES);
    return mod;
  }]);
}

function sharedRuntimeHasScanner(runtimeVersion) {
  const match = /^shared-apk-(\d+)$/.exec(runtimeVersion ?? '');
  return !match || Number(match[1]) >= 3;
}

module.exports = ({ config }) => {
  let result = withSmallerRelease(config);
  const shared = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '').endsWith('/api/v1/mobile');
  const barcodeScanner = !shared || sharedRuntimeHasScanner(process.env.TEST_RUNTIME_VERSION);
  if (!barcodeScanner) result = withoutBarcodeScanner(result);
  result = { ...result, extra: { ...result.extra, barcodeScanner } };
  if (process.env.ALLOW_HTTP_API === '1') return withCleartextTraffic({ ...result, runtimeVersion: 'lan-apk-2' });
  if (process.env.TEST_RUNTIME_VERSION) return { ...result, runtimeVersion: process.env.TEST_RUNTIME_VERSION };
  return result;
};
