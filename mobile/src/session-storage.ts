import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const SESSION_KEY = 'garantiy-aid.session-token';
let pendingWrite: Promise<void> = Promise.resolve();

export async function getStoredSession(): Promise<{ token: string; cacheId?: string } | null> {
  await pendingWrite;
  const stored = Platform.OS === 'web'
    ? (typeof localStorage === 'undefined' ? null : localStorage.getItem(SESSION_KEY))
    : await SecureStore.getItemAsync(SESSION_KEY);
  if (!stored) return null;
  // Existing installs stored only the token.
  if (!stored.startsWith('{')) return { token: stored };
  const session = JSON.parse(stored);
  return typeof session?.token === 'string' && typeof session.cacheId === 'string' ? session : null;
}

export async function getStoredToken(): Promise<string | null> {
  return (await getStoredSession())?.token ?? null;
}

function writeToken(token: string | null): Promise<void> {
  // Preserve login/logout order even when native storage writes are delayed.
  const nextWrite = pendingWrite.then(async () => {
    if (Platform.OS === 'web') {
      if (typeof localStorage === 'undefined') {
        if (token === null) return;
        throw new Error('Browser storage is unavailable.');
      }
      if (token === null) localStorage.removeItem(SESSION_KEY);
      else localStorage.setItem(SESSION_KEY, token);
    } else if (token === null) {
      await SecureStore.deleteItemAsync(SESSION_KEY);
    } else {
      await SecureStore.setItemAsync(SESSION_KEY, token);
    }
  });
  pendingWrite = nextWrite.catch(() => {});
  return nextWrite;
}

export async function storeToken(token: string): Promise<string> {
  // The cache ID is a local identifier and has no authentication value.
  const cacheId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await writeToken(JSON.stringify({ token, cacheId }));
  return cacheId;
}

export function clearStoredToken(): Promise<void> {
  return writeToken(null);
}

// Face login key for this phone. It stays after logout (like a banking app) so the person can log in
// with their face next time. Only a phone that turned face login on has it; a password reset revokes it.
const FACE_LOGIN_KEY = 'garantiy-aid.face-login';
export type FaceLoginDevice = { deviceId: string; deviceSecret: string; beneficiaryId: string; firstName: string };

export async function getFaceLoginDevice(): Promise<FaceLoginDevice | null> {
  if (Platform.OS === 'web') return null;
  try {
    const raw = await SecureStore.getItemAsync(FACE_LOGIN_KEY);
    const value = raw ? JSON.parse(raw) as Partial<FaceLoginDevice> : null;
    return value?.deviceId && value.deviceSecret && value.beneficiaryId ? { firstName: '', ...value } as FaceLoginDevice : null;
  } catch {
    return null;
  }
}

export async function storeFaceLoginDevice(device: FaceLoginDevice) {
  if (Platform.OS === 'web') throw new Error('FACE_LOGIN_UNAVAILABLE');
  await SecureStore.setItemAsync(FACE_LOGIN_KEY, JSON.stringify(device));
}

// Office chatbot conversations of the signed-in person (their private session tokens). Cleared at logout so the
// next person on a shared phone cannot read them.
const OFFICE_CHATS_KEY = 'garantiy-aid.office-chats';
type StoredChats<T> = { owner: string; chats: T[] };
async function readSecure(key: string) {
  if (Platform.OS === 'web') return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}
async function writeSecure(key: string, value: string | null) {
  if (Platform.OS === 'web') {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
  } else if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
}
export async function loadOfficeChats<T>(owner: string): Promise<T[]> {
  try {
    const stored = JSON.parse((await readSecure(OFFICE_CHATS_KEY)) ?? 'null') as StoredChats<T> | null;
    return stored?.owner === owner && Array.isArray(stored.chats) ? stored.chats : [];
  } catch {
    return [];
  }
}
export async function saveOfficeChats<T>(owner: string, chats: T[]) {
  await writeSecure(OFFICE_CHATS_KEY, chats.length ? JSON.stringify({ owner, chats }) : null);
}
export async function clearOfficeChats() {
  try { await writeSecure(OFFICE_CHATS_KEY, null); } catch { /* Nothing saved. */ }
}

// Set after the first sign-in on this phone, and kept after logout: the app then opens on Log in instead of the
// welcome tour. Only a flag; no number, name or password is kept.
const RETURNING_KEY = 'garantiy-aid.returning-device';
export async function isReturningDevice(): Promise<boolean> {
  try { return (await readSecure(RETURNING_KEY)) === '1' || !!(await getFaceLoginDevice()); } catch { return false; }
}
export async function markReturningDevice() {
  try { await writeSecure(RETURNING_KEY, '1'); } catch { /* The welcome tour shows again; nothing else depends on it. */ }
}

export async function clearFaceLoginDevice() {
  if (Platform.OS === 'web') return;
  try { await SecureStore.deleteItemAsync(FACE_LOGIN_KEY); } catch { /* Nothing saved. */ }
}
