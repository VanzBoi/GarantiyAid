import Constants from 'expo-constants';

/**
 * False in shared-API APKs built without the barcode scanner (runtimes before shared-apk-3); the app then hides
 * wallet QR scanning instead of opening a camera that cannot read codes. See app.config.js.
 */
export const BARCODE_SCANNER = (Constants.expoConfig?.extra as { barcodeScanner?: boolean } | undefined)?.barcodeScanner !== false;
