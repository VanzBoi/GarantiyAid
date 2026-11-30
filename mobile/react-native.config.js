// Reanimated and Worklets are installed only as peer dependencies of libraries this app does not use (expo-router's
// drawer layout). Nothing in the app runs them, so their native code is not linked into the APK (about 2.5 MB per ABI).
// Link them again before using any screen or library that animates with Reanimated.
module.exports = {
  dependencies: {
    'react-native-reanimated': { platforms: { android: null, ios: null } },
    'react-native-worklets': { platforms: { android: null, ios: null } },
  },
};
