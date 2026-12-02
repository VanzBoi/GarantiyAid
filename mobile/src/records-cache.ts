import { Platform } from 'react-native';
import type { Beneficiary, BeneficiaryDocument, BeneficiaryOverview, BiometricOverview, WalletOverview } from './api';
import type { RegistrationStatus } from './account-state';

/**
 * The last records the office confirmed for the signed-in account. It belongs to the session stored on this phone,
 * so it is written only while signed in
 * and cleared at logout or when the session ends. When the office cannot be reached, the app shows this instead of
 * nothing, and says it could not update; a fresh install has none and says the status is unavailable.
 */
export type ConfirmedRecords = {
  cacheId: string;
  beneficiary: Beneficiary;
  overview: BeneficiaryOverview | null;
  biometrics: BiometricOverview | null;
  wallet?: WalletOverview | null;
  documents?: BeneficiaryDocument[] | null;
  linkRequest?: RegistrationStatus | null;
};

const NAME = 'garantiy-aid.confirmed-records.json';
let pendingWrite = Promise.resolve();

async function file() {
  const { File, Paths } = await import('expo-file-system');
  return new File(Paths.document, NAME);
}

export async function loadConfirmedRecords(cacheId: string): Promise<ConfirmedRecords | null> {
  try {
    await pendingWrite;
    const raw = Platform.OS === 'web'
      ? (typeof localStorage === 'undefined' ? null : localStorage.getItem(NAME))
      : await (async () => { const saved = await file(); return saved.exists ? saved.textSync() : null; })();
    if (!raw) return null;
    const records = JSON.parse(raw) as ConfirmedRecords;
    return records?.cacheId === cacheId && records.beneficiary?.id ? records : null;
  } catch {
    return null;
  }
}

export function saveConfirmedRecords(records: ConfirmedRecords) {
  pendingWrite = pendingWrite.then(async () => {
    const raw = JSON.stringify(records);
    if (Platform.OS === 'web') { if (typeof localStorage !== 'undefined') localStorage.setItem(NAME, raw); return; }
    const saved = await file();
    if (!saved.exists) saved.create();
    saved.write(raw);
  }).catch(() => {});
  return pendingWrite;
}

export function clearConfirmedRecords() {
  pendingWrite = pendingWrite.then(async () => {
    if (Platform.OS === 'web') { if (typeof localStorage !== 'undefined') localStorage.removeItem(NAME); return; }
    const saved = await file();
    if (saved.exists) saved.delete();
  }).catch(() => {});
  return pendingWrite;
}
