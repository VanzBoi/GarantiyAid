// Extends app.json. The `lan-apk` EAS profile sets ALLOW_HTTP_API=1 to build a
// standalone test APK that reaches a backend on the local network over plain
// http://. Test APK profiles set a fixed runtime version (TEST_RUNTIME_VERSION,
// or lan-apk-2 for lan-apk) so EAS does not compare fingerprints for these
// test-only builds; other profiles keep the fingerprint policy. Change those
// versions whenever native code changes, so updates never reach an APK that
// lacks what they need.
const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withAppBuildGradle, withDangerousMod, withGradleProperties } = require('expo/config-plugins');

function withCleartextTraffic(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    return mod;
  });
}

// Release APKs carry native code only for phones (ARM); x86 builds run only on emulators and doubled the APK.
// ANDROID_ABIS narrows this further, e.g. arm64-v8a for a smaller APK for current phones, or x86_64 for an
// emulator test of the release build. Debug builds keep every ABI.
const releaseAbis = (process.env.ANDROID_ABIS || 'armeabi-v7a,arm64-v8a').split(',').map((abi) => abi.trim()).filter(Boolean);

function withSmallerRelease(config) {
  config = withGradleProperties(config, (mod) => {
    // R8 removes unused Java/Kotlin code and resources from release builds (library keep rules ship with each library).
    for (const key of ['android.enableMinifyInReleaseBuilds', 'android.enableShrinkResourcesInReleaseBuilds']) {
      mod.modResults = mod.modResults.filter((item) => !(item.type === 'property' && item.key === key));
      mod.modResults.push({ type: 'property', key, value: 'true' });
    }
    return mod;
  });
  return withAppBuildGradle(config, (mod) => {
    const filters = `ndk { abiFilters ${releaseAbis.map((abi) => `"${abi}"`).join(', ')} }`;
    if (!mod.modResults.contents.includes(filters)) {
      // Libraries such as ML Kit bring their own native code, so the filter goes on packaging, not only on compiling.
      const release = /(buildTypes\s*\{[\s\S]*?\brelease\s*\{)/;
      if (!release.test(mod.modResults.contents)) throw new Error('android/app/build.gradle has no release build type to filter ABIs in.');
      mod.modResults.contents = mod.modResults.contents.replace(release, `$1\n            ${filters}`);
    }
    return mod;
  });
}

// Builds for the barangay office system (shared API) hide the wallet QR scanner, so they leave out the ML Kit
// barcode scanner and its native code (expo-camera is built from source for this; see package.json).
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

module.exports = ({ config }) => {
  let result = withSmallerRelease(config);
  if (process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '').endsWith('/api/v1/mobile')) result = withoutBarcodeScanner(result);
  if (process.env.ALLOW_HTTP_API === '1') return withCleartextTraffic({ ...result, runtimeVersion: 'lan-apk-2' });
  if (process.env.TEST_RUNTIME_VERSION) return { ...result, runtimeVersion: process.env.TEST_RUNTIME_VERSION };
  return result;
};
