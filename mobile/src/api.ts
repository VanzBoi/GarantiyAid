import { Platform } from 'react-native';
import type { DocumentPickerAsset } from 'expo-document-picker';

const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
export const API_URL =
  configuredUrl || (Platform.OS === 'android' ? 'http://10.0.2.2:4000/api/v1/mobile' : 'http://127.0.0.1:4000/api/v1/mobile');
export const IS_SHARED_BACKEND = API_URL.endsWith('/api/v1/mobile');
/**
 * The simulated wallet (create wallet, transfers, wallet QR, wallet scanning). Shown in every build; real assistance
 * never uses it (cash and goods are released at the counter). A build can still hide it with
 * EXPO_PUBLIC_DEMO_WALLET=0.
 */
export const DEMO_WALLET = !IS_SHARED_BACKEND || process.env.EXPO_PUBLIC_DEMO_WALLET !== '0';
/** The staff backend's public help chatbot, next to its mobile routes. */
const CHATBOT_URL = IS_SHARED_BACKEND ? `${API_URL.slice(0, -'/mobile'.length)}/chatbot` : '';
/** The staff backend's Socket.IO server; beneficiaries use its /mobile namespace. */
export const REALTIME_URL = IS_SHARED_BACKEND ? `${API_URL.slice(0, -'/api/v1/mobile'.length)}/mobile` : '';

// Features the staff backend lists on the profile (`serverFeatures`). Older servers list none, so the app keeps
// working with them and only calls these routes once a newer server says it has them.
let serverFeatures = new Set<string>();
export function setServerFeatures(features: readonly string[] | undefined) {
  serverFeatures = new Set(features ?? []);
}
export function hasServerFeature(feature: 'notifications' | 'push_device' | 'realtime' | 'chat_history' | 'pickup_updates' | 'face_enrollment' | 'face_verification' | 'registration_face_enrollment' | 'profile_change_requests' | 'account_updates' | 'burial_referrals') {
  return !IS_SHARED_BACKEND || serverFeatures.has(feature);
}

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
    public readonly fields?: Record<string, string>,
    /** Extra facts the server sends with some errors, such as the documents a program still needs. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/**
 * Routes the shared staff backend serves under /api/v1/mobile. It answers any other path with 401, which the app
 * would take as an expired session and sign the person out, so other features are reported unavailable locally.
 */
const SHARED_BACKEND_ROUTES: [method: string, path: RegExp][] = [
  ['GET', /^\/(auth\/)?barangays$/],
  ['POST', /^\/auth\/(register|otp\/request|otp\/verify|logout|password\/login|password\/reset\/request|password\/reset)$/],
  ['PUT', /^\/beneficiaries\/me\/password$/],
  ['POST', /^\/beneficiaries\/me\/email(\/verify)?$/],
  ['GET', /^\/beneficiaries\/me(\/(biometrics|document-requirements|documents|notifications|overview|support|wallet))?$/],
  ['PATCH', /^\/beneficiaries\/me$/],
  ['GET', /^\/beneficiaries\/me\/(documents\/[^/]+\/content|support\/[^/]+)$/],
  ['PATCH', /^\/beneficiaries\/me\/notifications\/[^/]+\/read$/],
  ['POST', /^\/beneficiaries\/me\/(biometric-consents|claim-pass|documents|identity|support)$/],
  ['POST', /^\/beneficiaries\/me\/(biometric-consents\/[^/]+\/revoke|documents\/[^/]+\/replacement|support\/[^/]+\/messages)$/],
  ['GET', /^\/intakes$/],
  ['POST', /^\/intakes$/],
  ['POST', /^\/beneficiaries\/me\/enrollments$/],
  // Simulated wallet actions, on staff backends whose wallet reply lists them in `capabilities`.
  ['POST', /^\/beneficiaries\/me\/wallet(\/simulated-transfers)?$/],
  ['GET', /^\/beneficiaries\/me\/wallet\/recipients\/[^/]+$/],
];
const FEATURE_ROUTES: [feature: 'push_device' | 'chat_history' | 'face_enrollment' | 'face_verification' | 'burial_referrals', method: string, path: RegExp][] = [
  ['push_device', 'GET', /^\/beneficiaries\/me\/push-device$/],
  ['push_device', 'PUT', /^\/beneficiaries\/me\/push-device$/],
  ['push_device', 'DELETE', /^\/beneficiaries\/me\/push-device$/],
  ['chat_history', 'GET', /^\/beneficiaries\/me\/chat\/sessions(\/[^/]+(\/messages)?)?$/],
  ['chat_history', 'POST', /^\/beneficiaries\/me\/chat\/sessions(\/[^/]+\/(messages|escalate))?$/],
  ['chat_history', 'DELETE', /^\/beneficiaries\/me\/chat\/sessions$/],
  ['face_enrollment', 'POST', /^\/beneficiaries\/me\/biometrics\/(enroll|re-enroll)$/],
  // A fresh live face checked one-to-one against the enrolled profile, on servers that offer it.
  ['face_verification', 'POST', /^\/beneficiaries\/me\/biometrics\/verification$/],
  ['burial_referrals', 'GET', /^\/beneficiaries\/me\/burial-referrals$/],
];

export function isSharedBackendRoute(method: string, path: string) {
  const route = path.split('?')[0];
  return SHARED_BACKEND_ROUTES.some(([allowed, pattern]) => allowed === method.toUpperCase() && pattern.test(route))
    || FEATURE_ROUTES.some(([feature, allowed, pattern]) => serverFeatures.has(feature) && allowed === method.toUpperCase() && pattern.test(route));
}

// After a 429 the server says how long to wait. Automatic refreshes and polling skip until then, so a phone that hit
// the limit does not keep spending the quota it shares with others on the same network.
let rateLimitedUntil = 0;
/** Milliseconds until the server takes requests again after a 429; 0 when it is not limiting this app. */
export function rateLimitWait(now = Date.now()) {
  return Math.max(0, rateLimitedUntil - now);
}
export function clearRateLimit() {
  rateLimitedUntil = 0;
}

// The server ended this phone's session: it expired, was signed out elsewhere, or the beneficiary record now opens with
// another mobile number. The welcome and login screens say so once the app has signed out.
let sessionEnded = false;
export const sessionEndedByServer = () => sessionEnded;
export function markSessionEnded() {
  sessionEnded = true;
}
export function clearSessionEnded() {
  sessionEnded = false;
  idleSignOut = false;
}
// The app logged out after 2 minutes without use; the welcome and login screens say so once.
let idleSignOut = false;
export const signedOutForInactivity = () => idleSignOut;
export function markIdleSignOut() {
  idleSignOut = true;
}
// Uploads (a selfie the office's face service checks, a document) count as use while they run.
let uploads = 0;
export const uploadInProgress = () => uploads > 0;

type UploadResponse = { status: number; ok: boolean; headers: { get: (name: string) => string | null }; json: () => Promise<any> };
/**
 * Sends a form with files through React Native's own networking (XMLHttpRequest). The global fetch on phones is
 * Expo's, which cannot send a photo given as { uri, name, type } and fails before anything reaches the office; that
 * is what showed "No connection" on the selfie screen. Registration requests already upload this way.
 */
export function uploadWithXhr(url: string, init: RequestInit, signal: AbortSignal): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(init.method ?? 'POST', url);
    for (const [name, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) xhr.setRequestHeader(name, value);
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort);
    const done = () => signal.removeEventListener('abort', abort);
    xhr.onload = () => {
      done();
      const text = xhr.responseText ?? '';
      resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, headers: { get: (name) => xhr.getResponseHeader(name) },
        json: async () => JSON.parse(text) });
    };
    xhr.onerror = () => { done(); reject(new TypeError('Network request failed')); };
    xhr.onabort = () => { done(); reject(new Error('Aborted')); };
    xhr.send(init.body as XMLHttpRequestBodyInit);
  });
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 10_000): Promise<T> {
  if (IS_SHARED_BACKEND && !isSharedBackendRoute(init?.method ?? 'GET', path)) {
    throw new ApiRequestError('NOT_FOUND', 'This feature is not available on the barangay office system yet.', 404);
  }
  // While the server's request quota is used up it refuses uploads unread; do not send the photo again until then.
  if (typeof FormData !== 'undefined' && init?.body instanceof FormData && rateLimitWait() > 0) {
    throw new ApiRequestError('RATE_LIMIT_EXCEEDED', 'Too many requests.', 429, undefined, { retryAfterSeconds: Math.ceil(rateLimitWait() / 1000) });
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const uploading = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  if (uploading) uploads += 1;
  try {
    const multipart = uploading;
    const options = { ...init, headers: { ...(!multipart ? { 'Content-Type': 'application/json' } : {}), ...init?.headers } };
    // Files on a phone go through React Native's networking; everything else through fetch.
    const response = multipart && Platform.OS !== 'web' && typeof XMLHttpRequest !== 'undefined'
      ? await uploadWithXhr(`${API_URL}${path}`, options, controller.signal)
      : await fetch(`${API_URL}${path}`, { ...options, signal: controller.signal });
    const body = response.status === 204 ? null : await response.json().catch((error) => {
      if (response.ok) throw new ApiRequestError('INVALID_RESPONSE', 'The server returned an unreadable response.', response.status);
      if (controller.signal.aborted) throw error;
      return null;
    });
    const signedIn = /^Bearer /.test(String((init?.headers as Record<string, string> | undefined)?.Authorization ?? ''));
    if (response.status === 401 && signedIn) sessionEnded = true;
    if (response.status === 429) {
      const header = Number(response.headers?.get?.('retry-after'));
      const seconds = Number(body?.error?.retryAfterSeconds) || (Number.isFinite(header) && header > 0 ? header : 60);
      rateLimitedUntil = Date.now() + Math.min(seconds, 15 * 60) * 1000;
    }
    if (!response.ok) {
      throw new ApiRequestError(
        body?.error?.code ?? 'REQUEST_FAILED',
        body?.error?.message ?? 'The request could not be completed.',
        response.status,
        body?.error?.fields ?? (Array.isArray(body?.error?.details?.fields)
          ? Object.fromEntries(body.error.details.fields.map((item: { field: string; message: string }) => [item.field, item.message]))
          : undefined),
        response.status === 429 ? { ...(body?.error?.details ?? {}), retryAfterSeconds: Math.ceil(rateLimitWait() / 1000) }
          : body?.error?.details && typeof body.error.details === 'object' ? body.error.details : undefined,
      );
    }
    return body as T;
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    if (controller.signal.aborted) throw new ApiRequestError('TIMEOUT', 'The server took too long to answer. Try again.');
    // A server that refuses an upload (for example over its request quota) answers before the photo has been sent
    // and closes the connection, which the phone reports as a lost connection. Ask once what the server says.
    const multipart = typeof FormData !== 'undefined' && init?.body instanceof FormData;
    const authorization = (init?.headers as Record<string, string> | undefined)?.Authorization;
    if (multipart && authorization) {
      const refused = await fetch(`${API_URL}/beneficiaries/me`, { headers: { Authorization: authorization } }).catch(() => null);
      if (refused?.status === 429) {
        const body = await refused.json().catch(() => null);
        const seconds = Number(body?.error?.retryAfterSeconds) || 60;
        rateLimitedUntil = Date.now() + Math.min(seconds, 15 * 60) * 1000;
        throw new ApiRequestError('RATE_LIMIT_EXCEEDED', 'Too many requests.', 429, undefined, { retryAfterSeconds: Math.min(seconds, 15 * 60) });
      }
    }
    throw new ApiRequestError(
      'NETWORK_ERROR',
      'Cannot reach the GarantiyAid server. Check your internet connection and try again.',
    );
  } finally {
    clearTimeout(timeout);
    if (uploading) uploads -= 1;
  }
}

export type Barangay = {
  id: string;
  barangayCode: string;
  barangayName: string;
  city: string;
  province: string;
};

export type Beneficiary = {
  phoneVerified?: boolean;
  sessionExpiresAt?: string;
  id: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  birthDate: string;
  sex: string;
  address: string;
  barangayId: string;
  contactNumber: string;
  /** Present on servers with email verification; null until an address is verified. */
  email?: string | null;
  /** Present on servers with password sign-in. */
  hasPassword?: boolean;
  /** ID chosen at registration (standalone API only). */
  validIdType?: string | null;
  validIdNumber?: string | null;
  isVerified: boolean;
  status: string;
  /** Shared staff backend only: the registration request, and the ID + selfie check that unlocks the claim pass. */
  linkStatus?: 'PENDING' | 'REJECTED' | 'LINKED';
  linkNote?: string | null;
  identityStatus?: IdentityStatus;
  identityNote?: string | null;
  /** Shared staff backend: what it offers beyond the basic routes (see `hasServerFeature`). */
  serverFeatures?: string[];
};

/** REQUIRED: not sent yet. MATCHED: waiting for an administrator. CORRECTION: retake. APPROVED: claim pass available. */
export type IdentityStatus = 'REQUIRED' | 'MATCHED' | 'CORRECTION' | 'APPROVED';

/**
 * On the shared staff backend an account can only read its own records after the barangay office links it to a
 * beneficiary record; until then only the profile is available. The standalone backend has no such step.
 */
export function isLinked(beneficiary: Pick<Beneficiary, 'linkStatus'> | null | undefined) {
  return !IS_SHARED_BACKEND || beneficiary?.linkStatus === 'LINKED';
}

export type ProfileUpdate = Pick<Beneficiary, 'firstName' | 'middleName' | 'lastName' | 'address' | 'barangayId'>;

export type BiometricOverview = {
  mobileFaceCapture?: boolean;
  enrollmentMethod: 'staff_assisted' | 'self_capture';
  processorMode: 'simulated' | 'remote';
  /** True when this server accepts in-app face capture (simulated processor). */
  selfCapture?: boolean;
  policy: { version: string; retentionUntil: string };
  consent: null | { id: string; version: string; status: string; consentedAt: string; revokedAt: string | null; retentionUntil: string };
  profile: null | { id: string; consentId: string; status: string; simulated: boolean; processorCompatible: boolean; livenessPassed?: boolean; enrolledAt: string; lastVerifiedAt: string | null;
    /** True when the beneficiary registered this face from the app (staff backends with face_enrollment). */
    selfEnrolled?: boolean;
    /** Where the profile came from: the registration selfie, a selfie in this app, or staff (newer office servers). */
    enrollmentSource?: 'REGISTRATION' | 'MOBILE' | 'STAFF' | string };
  /** Staff backends with face_enrollment: whether this person may register their own face now, and why not. */
  selfEnrollment?: { available: boolean; reason: string | null; /** What the selfie is compared with, e.g. PHOTO_ID. */ reference?: string };
};
export type BiometricConsentInput = { consentVersion: string; retentionUntil: string; expectedConsentId: string | null };

export type SupportRequest = { id: string; language: string; status: string; createdAt: string; updatedAt: string;
  resolvedAt: string | null; resolutionCode: string | null; retentionUntil: string; canReply: boolean };
export type SupportList = { requests: (SupportRequest & { subject: string })[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number } };
export type SupportThread = { request: SupportRequest; messages: { id: string; role: 'user' | 'staff' | 'assistant'; text: string; createdAt: string }[] };
export async function getSupportRequests(accessToken: string, page = 1) {
  return (await request<{ data: SupportList }>(`/beneficiaries/me/support?page=${page}`, { headers: { Authorization: `Bearer ${accessToken}` } })).data;
}
export async function getSupportRequest(accessToken: string, id: string) {
  return (await request<{ data: SupportThread }>(`/beneficiaries/me/support/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${accessToken}` } })).data;
}
export async function createSupportRequest(accessToken: string, input: { requestId: string; language: string; messageText: string }) {
  return (await request<{ data: SupportThread }>('/beneficiaries/me/support', { method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input) })).data;
}
export async function replySupportRequest(accessToken: string, id: string, input: { messageId: string; messageText: string }) {
  return (await request<{ data: SupportThread }>(`/beneficiaries/me/support/${encodeURIComponent(id)}/messages`, { method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input) })).data;
}

export async function getBiometrics(accessToken: string) {
  return (await request<{ data: BiometricOverview }>('/beneficiaries/me/biometrics', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}
export async function giveBiometricConsent(accessToken: string, input: BiometricConsentInput) {
  return (await request<{ data: BiometricOverview }>('/beneficiaries/me/biometric-consents', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input),
  })).data;
}
export async function revokeBiometricConsent(accessToken: string, consentId: string) {
  return (await request<{ data: BiometricOverview }>(`/beneficiaries/me/biometric-consents/${encodeURIComponent(consentId)}/revoke`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export type DocumentType = 'proof_of_residency' | 'valid_id' | 'other' | 'birth_certificate' | 'barangay_certificate' | 'medical_certificate' | 'pwd_id' | 'senior_citizen_id';
export type BeneficiaryDocument = {
  id: string;
  docType: DocumentType;
  documentName?: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  status: string;
  createdAt: string;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  replacesDocumentId?: string | null;
  canReplace?: boolean;
};

export type ProgramEnrollment = {
  id: string;
  enrollmentDate: string;
  status: string;
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  program: {
    id: string;
    code: string;
    name: string;
    type: string;
    description: string | null;
    grantAmount: number | null;
  };
};

export type ClaimingSchedule = {
  id: string;
  distributionId: string;
  title: string;
  date: string;
  slotStart: string;
  slotEnd: string;
  queueNumber: number;
  location: string;
  status: string;
  program: {
    id: string;
    code: string;
    name: string;
    grantAmount: number | null;
  };
  /** QR, QR_AND_BIOMETRIC, QR_OR_BIOMETRIC, BIOMETRIC or MANUAL (staff backend since e4a721f). */
  verificationRequirement?: string;
};

export type BeneficiaryOverview = {
  enrollments: ProgramEnrollment[];
  nextSchedule: ClaimingSchedule | null;
  /** The first upcoming appointment that uses a QR pass; it can be later than nextSchedule. */
  nextQrSchedule?: ClaimingSchedule | null;
};

export type ClaimPass = {
  id: string;
  claimCode: string;
  status: string;
  issuedAt: string;
  expiresAt: string;
  schedule: {
    id: string;
    distributionId: string;
    date: string;
    slotStart: string;
    slotEnd: string;
    queueNumber: number;
    location: string;
    program: {
      id: string;
      code: string;
      name: string;
    };
  };
};

export type ClaimRecord = {
  id: string;
  distributionId: string;
  scheduleId: string;
  status: string;
  verificationMethod: string | null;
  claimedAt: string | null;
  createdAt: string;
  date: string;
  amount: number;
  program: { id: string; code: string; name: string };
  deliveryMode?: string;
  verifiedAt?: string | null;
  releasedAt?: string | null;
  package?: { name: string; unit: string; quantity: number } | null;
  receipt?: { number: string; issuedAt: string } | null;
  needsReview?: boolean;
};

/** Goods handed over at a pickup, as the office describes the package. */
export type PickupPackage = { name: string | null; unit: string | null; quantity: number | null };

/**
 * A physical cash or goods pickup the office assigned (staff backend 31daa13). One per scheduled event; it leaves this
 * list when staff record the handover, and the claim then shows in the claim history with its receipt.
 */
export type PickupAssignment = {
  scheduleId: string;
  distributionId: string;
  title: string;
  program: { id: string; code: string; name: string };
  /** scheduled: not yet verified; awaiting_credit: verified, DSWD has not authorized the cash; ready_for_handover:
   * verified (and for cash, authorized), collect it at the counter; under_review: staff are checking the claim. */
  status: 'scheduled' | 'awaiting_credit' | 'ready_for_handover' | 'under_review' | string;
  mode: 'cash' | 'goods';
  amount: number | null;
  package: PickupPackage | null;
  slotStart: string;
  slotEnd: string;
  location: string;
  queueNumber: number;
  /** The pickup uses a QR pass and has not been verified yet. */
  canShowQr: boolean;
  /** How staff verify the beneficiary at this event: QR, QR_AND_BIOMETRIC, QR_OR_BIOMETRIC, BIOMETRIC or MANUAL.
   * Sent by staff backends with the per-pickup field (proposal 5); older ones leave it out. */
  verificationRequirement?: string;
};

export type CurrentClaim = Omit<ClaimRecord, 'id' | 'createdAt'> & {
  id: string | null;
  queueNumber: number;
  location: string;
};

export type WalletTransaction = {
  id: string;
  /** Null for simulated credits and transfers, which are not tied to a claim. */
  claimId: string | null;
  amount: number;
  type: string;
  reference: string;
  status: string;
  createdAt: string;
  claimStatus: string | null;
  claimedAt: string | null;
  date: string;
  simulated?: boolean;
  counterpartyWalletNumber?: string | null;
  note?: string | null;
  program: { id: string; code: string; name: string } | null;
};

export type WalletOverview = {
  /** Shared staff backend: actions its mobile API allows besides reading (create_wallet, transfer). */
  capabilities?: string[];
  wallet: {
    id: string;
    walletNumber?: string;
    simulated?: boolean;
    balance: number;
    /** Office system with payouts: balance not reserved for a requested payout. */
    availableBalance?: number;
    reservedPayoutAmount?: number;
    currency: string;
    status: string;
    lastTransactionAt: string | null;
  } | null;
  currentClaim: CurrentClaim | null;
  claims: ClaimRecord[];
  transactions: WalletTransaction[];
  /** Staff backend with physical pickups: the open cash and goods assignments. */
  pickups?: PickupAssignment[];
  /** The cash in `pickups` not handed over yet, in pesos. */
  cashRemaining?: number;
};

type OtpResponse = { data: { expiresInSeconds?: number; developmentOtp?: string } };

export type BeneficiaryNotification = {
  id: string;
  scheduleId: string | null;
  /** The event the notice is about (staff backend 31daa13), so it can open the matching pickup or receipt. */
  distributionId?: string | null;
  title: string;
  titleBs: string | null;
  message: string;
  messageBs: string | null;
  notificationType: string;
  sentAt: string;
  readAt: string | null;
};

export async function getBarangays() {
  // The shared staff backend lists sign-up barangays under /auth, before anyone is signed in.
  return (await request<{ data: Barangay[] }>(IS_SHARED_BACKEND ? '/auth/barangays' : '/barangays')).data;
}

export async function registerBeneficiary(input: {
  firstName: string;
  middleName: string;
  lastName: string;
  birthDate: string;
  sex: string;
  address: string;
  barangayId: string;
  contactNumber: string;
  validIdType?: string;
  validIdNumber?: string;
}) {
  return (
    await request<{
      data: { beneficiary: Beneficiary; verificationRequired: boolean; developmentOtp?: string };
    }>('/auth/register', { method: 'POST', body: JSON.stringify(input) }, 20_000)
  ).data;
}

export async function requestOtp(contactNumber: string, purpose: 'register' | 'login') {
  return (
    await request<OtpResponse>('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ contactNumber, purpose }),
    }, 20_000)
  ).data;
}

export async function verifyOtp(
  contactNumber: string,
  purpose: 'register' | 'login',
  code: string,
) {
  return (
    await request<{
      data: {
        accessToken: string;
        tokenType: 'Bearer';
        expiresAt: string;
        beneficiary: Beneficiary;
      };
    }>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ contactNumber, purpose, code }),
    })
  ).data;
}

export async function logout(accessToken: string) {
  await request<null>('/auth/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function getCurrentBeneficiary(accessToken: string) {
  return (
    await request<{ data: Beneficiary }>('/beneficiaries/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  ).data;
}

export async function updateProfile(accessToken: string, input: ProfileUpdate) {
  return (
    await request<{ data: Beneficiary }>('/beneficiaries/me', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(input),
    })
  ).data;
} 

export async function getBeneficiaryOverview(accessToken: string) {
  return (
    await request<{ data: BeneficiaryOverview }>('/beneficiaries/me/overview', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  ).data;
}

/** The QR pass for one event when `distributionId` is given; otherwise the server picks the next QR event. */
export async function issueClaimPass(accessToken: string, distributionId?: string) {
  const query = distributionId ? `?distributionId=${encodeURIComponent(distributionId)}` : '';
  return (
    await request<{ data: ClaimPass }>(`/beneficiaries/me/claim-pass${query}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  ).data;
}

export async function getWalletOverview(accessToken: string) {
  return (
    await request<{ data: WalletOverview }>('/beneficiaries/me/wallet', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  ).data;
}

export async function getNotifications(accessToken: string) {
  return (
    await request<{ data: BeneficiaryNotification[] }>('/beneficiaries/me/notifications', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  ).data;
}

export type NotificationPreferences = { enrollmentUpdates: boolean; scheduleUpdates: boolean; claimUpdates: boolean };
export async function getNotificationPreferences(accessToken: string) {
  return (await request<{ data: NotificationPreferences }>('/beneficiaries/me/notification-preferences', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}
export async function updateNotificationPreferences(accessToken: string, input: NotificationPreferences) {
  return (await request<{ data: NotificationPreferences }>('/beneficiaries/me/notification-preferences', {
    method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input),
  })).data;
}

// Phone alerts belong to the signed-in session. The server never returns the device token.
export type PushDeviceState = {
  configured: boolean;
  status: 'unavailable' | 'off' | 'on' | 'invalid';
  enabled: boolean;
  language: 'en' | 'bs' | null;
  updatedAt: string | null;
};
export async function getPushDevice(accessToken: string) {
  return (await request<{ data: PushDeviceState }>('/beneficiaries/me/push-device', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}
export async function registerPushDevice(accessToken: string, input: { token: string; platform: 'android'; language: 'en' | 'bs' }) {
  return (await request<{ data: PushDeviceState }>('/beneficiaries/me/push-device', {
    method: 'PUT', headers: { Authorization: `Bearer ${accessToken}` }, body: JSON.stringify(input),
  })).data;
}
export async function removePushDevice(accessToken: string) {
  return (await request<{ data: PushDeviceState }>('/beneficiaries/me/push-device', {
    method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}

export async function markNotificationRead(accessToken: string, id: string) {
  return (
    await request<{ data: { id: string; readAt: string } }>(
      `/beneficiaries/me/notifications/${encodeURIComponent(id)}/read`,
      { method: 'PATCH', headers: { Authorization: `Bearer ${accessToken}` } },
    )
  ).data;
}

export async function getDocuments(accessToken: string) {
  return (await request<{ data: BeneficiaryDocument[] }>('/beneficiaries/me/documents', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}

export type DownloadedDocument = { bytes: Uint8Array; mimeType: string; name: string };
export async function downloadDocument(accessToken: string, document: BeneficiaryDocument, signal?: AbortSignal): Promise<DownloadedDocument> {
  const supported = ['application/pdf', 'image/jpeg', 'image/png'];
  if (!supported.includes(document.mimeType) || document.sizeBytes <= 0 || document.sizeBytes > MAX_DOCUMENT_BYTES) {
    throw new ApiRequestError('DOCUMENT_PREVIEW_INVALID', 'Choose a saved PDF, JPEG or PNG up to 5 MB.');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) abort();
  const timeout = setTimeout(abort, 60_000);
  try {
    const response = await fetch(`${API_URL}/beneficiaries/me/documents/${encodeURIComponent(document.id)}/content`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal, cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new ApiRequestError(body?.error?.code ?? 'DOCUMENT_DOWNLOAD_FAILED', 'The saved document could not be loaded.', response.status);
    }
    const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const length = Number(response.headers.get('content-length'));
    if (mimeType !== document.mimeType || length > MAX_DOCUMENT_BYTES) throw new ApiRequestError('DOCUMENT_PREVIEW_INVALID', 'The saved file type or size does not match its record.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    const signature = mimeType === 'application/pdf' ? [37, 80, 68, 70, 45]
      : mimeType === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
    if (bytes.length !== document.sizeBytes || bytes.length > MAX_DOCUMENT_BYTES || !signature.every((byte, index) => bytes[index] === byte)) {
      throw new ApiRequestError('DOCUMENT_PREVIEW_INVALID', 'The saved file does not match its record.');
    }
    return { bytes, mimeType, name: document.originalName };
  } catch (cause) {
    if (cause instanceof ApiRequestError) throw cause;
    throw new ApiRequestError('DOCUMENT_DOWNLOAD_FAILED', 'The saved document could not be loaded. Try again.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export type DocumentRequirement = { docType: DocumentType; documentName: string | null };
export type DocumentRequirements = { programs: { id: string; code: string; name: string; status: string;
  /** Staff backend since ef75d45: false while the program is paused or outside its application dates. */
  acceptingApplications?: boolean; requirements: DocumentRequirement[] }[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number } };
export async function getDocumentRequirements(accessToken: string, page = 1, pageSize?: number) {
  return (await request<{ data: DocumentRequirements }>(`/beneficiaries/me/document-requirements?page=${page}${pageSize ? `&pageSize=${pageSize}` : ''}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })).data;
}
export async function uploadDocument(accessToken: string, asset: DocumentPickerAsset, docType: DocumentType, replacesDocumentId?: string, documentName?: string) {
  const sharedBackend = IS_SHARED_BACKEND;
  if (replacesDocumentId && !sharedBackend) throw new ApiRequestError('DOCUMENT_REPLACEMENT_UNAVAILABLE', 'Document corrections require the shared backend.');
  if (documentName && !sharedBackend) throw new ApiRequestError('NAMED_DOCUMENT_UNAVAILABLE', 'Named requirements require the shared backend.');
  const requestedName = docType === 'other' ? documentName?.trim() : undefined;
  if (requestedName && requestedName.length > 150) throw new ApiRequestError('DOCUMENT_NAME_TOO_LONG', 'Use a requested document name up to 150 characters.');
  const extension = /\.([a-z0-9]+)$/i.exec(asset.name)?.[1].toLowerCase();
  const mimeType = ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' } as Record<string, string>)[extension ?? ''];
  if (!mimeType) throw new ApiRequestError('UNSUPPORTED_FILE_TYPE', 'Choose a PDF, JPEG, or PNG file.');
  if ((asset.size ?? 0) > MAX_DOCUMENT_BYTES) throw new ApiRequestError('DOCUMENT_TOO_LARGE', 'Choose a file up to 5 MB.');
  let contents: ArrayBuffer;
  try {
    const file = Platform.OS === 'web'
      ? asset.file ?? await (await fetch(asset.uri)).blob()
      : new (await import('expo-file-system')).File(asset.uri);
    if (file.size > MAX_DOCUMENT_BYTES) throw new ApiRequestError('DOCUMENT_TOO_LARGE', 'Choose a file up to 5 MB.');
    if (file.size === 0) throw new ApiRequestError('EMPTY_DOCUMENT', 'Choose a non-empty file.');
    // Send bytes so native Blob handling cannot override the validated MIME header.
    contents = await file.arrayBuffer();
    if (contents.byteLength > MAX_DOCUMENT_BYTES) throw new ApiRequestError('DOCUMENT_TOO_LARGE', 'Choose a file up to 5 MB.');
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError('FILE_UNREADABLE', 'Choose the file again; it could not be read.');
  }
  if (sharedBackend) {
    const body = new FormData();
    body.append('documentType', docType.toUpperCase());
    if (requestedName) body.append('documentName', requestedName);
    if (Platform.OS === 'web') body.append('file', new Blob([contents], { type: mimeType }), asset.name);
    else body.append('file', { uri: asset.uri, name: asset.name, type: mimeType } as unknown as Blob);
    const suffix = replacesDocumentId ? `/${encodeURIComponent(replacesDocumentId)}/replacement` : '';
    return (await request<{ data: BeneficiaryDocument }>(`/beneficiaries/me/documents${suffix}`, {
      method: 'POST', body, headers: { Authorization: `Bearer ${accessToken}` },
    }, 60_000)).data;
  }
  return (await request<{ data: BeneficiaryDocument }>('/beneficiaries/me/documents', {
    method: 'POST', body: contents,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': mimeType,
      'X-File-Name': encodeURIComponent(asset.name), 'X-Document-Type': docType },
  }, 60_000)).data;
}

// ───────────── Password, email, simulated wallet, simulated face, assistant history ─────────────
const auth = (accessToken: string) => ({ Authorization: `Bearer ${accessToken}` });
type Session = { accessToken: string; tokenType: 'Bearer'; expiresAt: string; beneficiary: Beneficiary };

/** True when the connected server does not provide an endpoint (for example the shared staff backend). */
/** Sends the DSWD program chosen at sign-up as a pending request for staff to confirm. */
export async function requestProgram(accessToken: string, input: { programCode: string; otherProgramName?: string; memberReference?: string }) {
  return (await request<{ data: { id: string; status: string; programCode: string } }>('/beneficiaries/me/enrollments', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify(input),
  })).data;
}

/** Asks the AI assistant. The server adds the person's own records and keeps the AI key private. */
export async function askAssistant(accessToken: string, messages: { role: 'user' | 'assistant'; text: string }[], language: 'en' | 'bs'): Promise<AssistantReply> {
  if (IS_SHARED_BACKEND) return askOfficeChatbot(messages.filter((message) => message.role === 'user').at(-1)?.text ?? '', language, accessToken);
  return (await request<{ data: { text: string } }>('/beneficiaries/me/assistant/reply', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ messages, language }),
  }, 90_000)).data;
}

/** Connection between this account and the person's record in the barangay/DSWD office system. */
export type OfficeLink =
  | { available: false }
  | {
      available: true;
      status: 'none' | 'pending' | 'rejected' | 'linked';
      barangayId: string | null;
      /** What staff asked to correct, when the request was sent back. */
      reviewNote: string | null;
      reviewedAt: string | null;
      /** For a linked account: false when the office set the record to inactive. */
      recordActive: boolean | null;
      /** Shared staff backend: the profile the status was read from, so the app can refresh the signed-in account. */
      profile?: Beneficiary;
    };

/** The registration status as the shared staff backend reports it on the profile. */
export function sharedOfficeLink(profile: Beneficiary): OfficeLink {
  const status = profile.linkStatus === 'LINKED' ? 'linked' : profile.linkStatus === 'REJECTED' ? 'rejected' : 'pending';
  return {
    available: true, status, barangayId: profile.barangayId,
    reviewNote: status === 'rejected' ? profile.linkNote ?? null : null, reviewedAt: null,
    recordActive: status === 'linked' ? profile.status === 'active' : null, profile,
  };
}

export async function getOfficeLink(accessToken: string): Promise<OfficeLink> {
  // The shared staff backend sends the registration itself when the sign-up is verified; its status is on the profile.
  if (IS_SHARED_BACKEND) return sharedOfficeLink(await getCurrentBeneficiary(accessToken));
  try {
    return (await request<{ data: OfficeLink }>('/beneficiaries/me/office-link', { headers: auth(accessToken) }, 15_000)).data;
  } catch (error) {
    if (isUnavailableOnServer(error)) return { available: false };
    throw error;
  }
}

export async function getOfficeBarangays(accessToken: string) {
  return (await request<{ data: { barangays: Barangay[]; suggestedId: string | null } }>('/beneficiaries/me/office-link/barangays', {
    headers: auth(accessToken),
  }, 30_000)).data;
}

/** Sends the account's name and birth date, with the chosen barangay, for office staff to match. */
export async function requestOfficeLink(accessToken: string, barangayId: string) {
  return (await request<{ data: OfficeLink }>('/beneficiaries/me/office-link', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ barangayId }),
  }, 30_000)).data;
}

/** A photo to send as a file: a native file URI, or (on web) the bytes. */
export type PhotoFile = { uri: string; name: string; type: 'image/jpeg' | 'image/png'; blob?: Blob };

/**
 * Shared staff backend: compares a live selfie with the portrait on an uploaded photo ID (JPEG or PNG) under the
 * account's active biometric consent. MATCHED then waits for an administrator; CORRECTION carries the reason.
 */
export async function submitIdentity(accessToken: string, input: { documentId: string; consentId: string; selfie: PhotoFile }) {
  const body = new FormData();
  body.append('documentId', input.documentId);
  body.append('consentId', input.consentId);
  body.append('consentVersion', 'id-selfie-v1');
  if (input.selfie.blob) body.append('faceCapture', input.selfie.blob, input.selfie.name);
  else body.append('faceCapture', { uri: input.selfie.uri, name: input.selfie.name, type: input.selfie.type } as unknown as Blob);
  // The office calls its face service twice (ID portrait, selfie), each up to 90 s while the service starts.
  return (await request<{ data: { identityStatus: IdentityStatus; identityNote: string | null } }>('/beneficiaries/me/identity', {
    method: 'POST', body, headers: auth(accessToken),
  }, 240_000)).data;
}

/**
 * The beneficiary registers (or renews) their own face: the same profile the facilitator's face check reads at the
 * pickup. The server checks liveness, matches the face with the photo ID the Admin accepted, and looks for duplicates.
 */
export async function registerFaceForPickup(accessToken: string, selfie: PhotoFile, options: { consentId?: string; reenroll?: boolean } = {}) {
  const body = new FormData();
  appendFile(body, 'faceCapture', selfie);
  if (options.consentId) body.append('consentId', options.consentId);
  return (await request<{ data: { biometrics: BiometricOverview; duplicateReview: { required: boolean; status?: string } } }>(
    `/beneficiaries/me/biometrics/${options.reenroll ? 're-enroll' : 'enroll'}`, { method: 'POST', body, headers: auth(accessToken) }, 300_000)).data;
}

export type EnrolledFaceCheck = { verifiedAt?: string | null; result?: string; livenessPassed?: boolean; matched?: boolean };
export async function verifyEnrolledFace(accessToken: string, selfie: PhotoFile) {
  const body = new FormData();
  appendFile(body, 'faceCapture', selfie);
  return (await request<{ data: EnrolledFaceCheck }>('/beneficiaries/me/biometrics/verification', {
    method: 'POST', body, headers: auth(accessToken),
  }, 120_000)).data;
}

// ───────────── Requests to the barangay office (shared staff backend) ─────────────
/** SUBMITTED: waiting for review. CORRECTION: staff returned it. COMPLETED: approved and filed. */
/** REJECTED: a profile change request staff turned down. */
export type IntakeStatus = 'SUBMITTED' | 'CORRECTION' | 'COMPLETED' | 'REJECTED';
export type IntakeKind = 'REGISTRATION' | 'BURIAL' | 'PROFILE_CHANGE';
export type IntakeFileRecord = { fileId: string; documentType: string; documentName: string | null; originalFileName: string; mimeType: string; isPhotoId: boolean };
export type Intake = {
  intakeId: string;
  kind: IntakeKind;
  status: IntakeStatus;
  revision: number;
  details: Record<string, string | null | undefined>;
  files: IntakeFileRecord[];
  /** What staff asked to fix: a note and the exact detail keys, file IDs or "selfie" to change. */
  correction: { note?: string; targets?: string[] } | null;
  faceCheck: { result: string; source: string } | null;
  submittedAt: string;
  referralId: string | null;
  /** Burial requests on servers with "burial_referrals": the referral the barangay filed, and whether its letter can be downloaded. */
  referral?: { referralId: string; status: BurialReferralStatus; letterAvailable: boolean } | null;
};
export type BurialReferralStatus = 'DRAFT' | 'IN_REVIEW' | 'NEEDS_CORRECTION' | 'READY' | 'ISSUED' | 'CLOSED';
export type BurialReferralOutcome = 'APPROVED_BY_OFFICE' | 'DECLINED_BY_OFFICE' | 'WITHDRAWN' | 'OTHER';
/** A burial referral as its applicant sees it (no staff notes or names). */
export type BurialReferral = {
  referralId: string; status: BurialReferralStatus; deceasedName: string; deathDate: string; relationship: string;
  receivingOffice: string; createdAt: string; issuedAt: string | null; closedAt: string | null;
  letterReference: string | null; letterAvailable: boolean; outcome?: BurialReferralOutcome; intakeId?: string;
};
export type RegistrationDetails = {
  firstName: string; middleName: string | null; lastName: string; birthDate: string; sex: 'FEMALE' | 'MALE' | 'UNKNOWN';
  address: string; sitioPurok: string | null; barangayId?: string;
  /** The account's SMS-verified mobile number (+639…), and its email only when verified; the server trusts the login. */
  contactNumber?: string; email?: string;
};
export type BurialDetails = { deceasedName: string; deathDate: string; relationship: string; purpose: string };
/** A document listed in a submission; the file itself is sent in the same order. */
export type IntakeDocument = { documentType: string; documentName?: string | null; file: PhotoFile | { uri: string; name: string; type: string; blob?: Blob } };
export type IntakeSubmission =
  | { kind: 'REGISTRATION'; revision?: number; details: RegistrationDetails; documents: IntakeDocument[]; photoIdIndex: number; selfie: PhotoFile;
      /** The program applied for; it goes to enrollment review once the office links the account. */
      programId?: string;
      /** A separate, optional consent to use this same live selfie for the pickup face profile once the office links
       * the account and the registration face check passed. Sent only to servers offering `registration_face_enrollment`. */
      pickupFaceConsent?: boolean }
  | { kind: 'BURIAL'; intakeId: string; revision?: number; details: BurialDetails; documents: IntakeDocument[] }
  /** A linked beneficiary's request to change their official record; staff approve it (servers with profile_change_requests). */
  | { kind: 'PROFILE_CHANGE'; intakeId: string; revision?: number; details: { changes: Record<string, string>; reason: string }; documents: IntakeDocument[] };

export const INTAKE_SELFIE_CONSENT_VERSION = 'mobile-intake-selfie-v1';
/** The pickup face consent version: the same biometric consent the app gives in Face setup. */
export const PICKUP_FACE_CONSENT_VERSION = 'v1.0';
/** Whether this office server can turn the registration selfie into the pickup face profile (with its own consent). */
export function offersRegistrationFaceSetup() {
  return IS_SHARED_BACKEND && serverFeatures.has('registration_face_enrollment');
}

/** A document a program requires, as the document checklist names it. */
export type ProgramRequirement = { docType: string; documentName: string | null };
/** A program accepting applications on the barangay office system, with the documents it requires. */
export type OpenProgram = { id: string; code: string; name: string; requirements: ProgramRequirement[] };

/**
 * Programs open for applications, from the office's document requirements (also available before the account is
 * linked, for the registration request).
 */
export async function getOpenPrograms(accessToken: string) {
  const programs: OpenProgram[] = [];
  // Read every page (20 programs each, the most the server sends), so no open program is left out of the list.
  for (let page = 1; page <= 100; page++) {
    const result = await getDocumentRequirements(accessToken, page, 20);
    for (const program of result.programs) {
      if (program.acceptingApplications ?? program.status === 'active') programs.push({ id: program.id, code: program.code, name: program.name, requirements: program.requirements });
    }
    if (page >= result.pagination.totalPages) break;
  }
  return programs;
}

/**
 * Applies for a program once the account is linked. The office creates an enrollment for staff review when every
 * required document is on the record; otherwise it answers MISSING_REQUIRED_DOCUMENTS. Applying again for a program
 * already applied for returns that enrollment, and resubmits one returned for correction.
 */
export async function submitProgramEnrollment(accessToken: string, programId: string) {
  return (await request<{ data: { enrollmentId: string; status: string } }>('/beneficiaries/me/enrollments', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ programId }),
  })).data;
}

/** The program chosen in a registration request, and what happened to it when the office linked the account. */
export type IntakeProgram = { programId: string; programCode: string; programName: string;
  application?: { enrollmentId: string; status: string } | { status: string; message: string } };
export function intakeProgram(intake: Pick<Intake, 'details'>) {
  const program = (intake.details as Record<string, unknown>).program as IntakeProgram | undefined;
  return program && typeof program === 'object' && program.programId ? program : null;
}

export async function getIntakes(accessToken: string) {
  return (await request<{ data: { intakes: Intake[] } }>('/intakes', { headers: auth(accessToken) })).data.intakes;
}

/** The linked beneficiary's burial referrals, including ones the office filed at a walk-in. Empty on older servers. */
export async function getBurialReferrals(accessToken: string): Promise<BurialReferral[]> {
  if (!hasServerFeature('burial_referrals')) return [];
  return (await request<{ data: { referrals: BurialReferral[] } }>('/beneficiaries/me/burial-referrals', { headers: auth(accessToken) })).data.referrals;
}

const MAX_LETTER_BYTES = 10 * 1024 * 1024;
/**
 * The applicant copy of an issued burial referral letter (PDF), made by the server from the reviewed letter, with its
 * reference, QR and verification code. Only offered while `letterAvailable` is true.
 */
export async function downloadBurialLetter(accessToken: string, referral: Pick<BurialReferral, 'referralId' | 'letterReference'>): Promise<DownloadedDocument> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(`${API_URL}/beneficiaries/me/burial-referrals/${encodeURIComponent(referral.referralId)}/letter.pdf`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: controller.signal, cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new ApiRequestError(body?.error?.code ?? 'LETTER_DOWNLOAD_FAILED', body?.error?.message ?? 'The referral letter could not be downloaded.', response.status);
    }
    const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (mimeType !== 'application/pdf' || !bytes.length || bytes.length > MAX_LETTER_BYTES || ![37, 80, 68, 70, 45].every((byte, index) => bytes[index] === byte)) {
      throw new ApiRequestError('LETTER_DOWNLOAD_FAILED', 'The referral letter could not be read. Try again.');
    }
    return { bytes, mimeType, name: `garantiyaid-${referral.letterReference ?? 'burial-referral'}.pdf` };
  } catch (cause) {
    if (cause instanceof ApiRequestError) throw cause;
    throw new ApiRequestError('LETTER_DOWNLOAD_FAILED', 'The referral letter could not be downloaded. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
  }
}

const appendFile = (body: FormData, field: string, file: IntakeDocument['file']) => {
  if (file.blob) body.append(field, file.blob, file.name);
  else body.append(field, { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
};

/**
 * Sends a registration or burial request with its files (and the registration's live selfie). Resending with the
 * request's current revision answers a correction. `onProgress` receives 0–1 while the files upload.
 */
export async function submitIntake(accessToken: string, input: IntakeSubmission, onProgress?: (fraction: number) => void) {
  const { documents } = input;
  const submission = input.kind === 'REGISTRATION'
    ? { kind: input.kind, ...(input.revision ? { revision: input.revision } : {}), details: input.details,
        documents: documents.map(({ documentType, documentName }) => ({ documentType, ...(documentName ? { documentName } : {}) })),
        photoIdIndex: input.photoIdIndex, consentVersion: INTAKE_SELFIE_CONSENT_VERSION, consentGiven: true,
        ...(input.programId ? { programId: input.programId } : {}),
        // Servers without the feature reject unknown fields, so the choice is sent only where it is understood.
        ...(offersRegistrationFaceSetup() ? { pickupFace: { consentGiven: !!input.pickupFaceConsent, consentVersion: PICKUP_FACE_CONSENT_VERSION } } : {}) }
    : { kind: input.kind, intakeId: input.intakeId, ...(input.revision ? { revision: input.revision } : {}), details: input.details,
        documents: documents.map(({ documentType, documentName }) => ({ documentType, ...(documentName ? { documentName } : {}) })) };
  const body = new FormData();
  body.append('submission', JSON.stringify(submission));
  documents.forEach((item) => appendFile(body, 'documents', item.file));
  if (input.kind === 'REGISTRATION') appendFile(body, 'selfie', input.selfie);
  const url = `${API_URL}/intakes`;
  type Reply = { data?: { intake: Intake }; error?: { code?: string; message?: string; details?: { fields?: { field: string; message: string }[] } & Record<string, unknown> } };
  // Field errors become `fields`; the rest of the details (such as nextAllowedAt or the open request) stay readable.
  const fail = (status: number, reply: Reply | null) => new ApiRequestError(reply?.error?.code ?? 'REQUEST_FAILED',
    reply?.error?.message ?? 'The request could not be sent.', status,
    Array.isArray(reply?.error?.details?.fields) ? Object.fromEntries(reply.error.details.fields.map((item) => [item.field, item.message])) : undefined,
    reply?.error?.details ?? undefined);
  // XMLHttpRequest reports upload progress on phones; fetch is used where it is not available.
  if (typeof XMLHttpRequest === 'undefined') {
    let response: Response;
    try { response = await fetch(url, { method: 'POST', body, headers: auth(accessToken) }); }
    catch { throw new ApiRequestError('NETWORK_ERROR', 'Cannot reach the GarantiyAid server. Check your connection and try again.'); }
    const reply = await response.json().catch(() => null) as Reply | null;
    if (!response.ok || !reply?.data) throw fail(response.status, reply);
    onProgress?.(1);
    return reply.data.intake;
  }
  return new Promise<Intake>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.timeout = 180_000;
    xhr.upload.onprogress = (event) => { if (event.lengthComputable && event.total > 0) onProgress?.(Math.min(1, event.loaded / event.total)); };
    xhr.onload = () => {
      let reply: Reply | null = null;
      try { reply = JSON.parse(xhr.responseText); } catch { reply = null; }
      if (xhr.status >= 200 && xhr.status < 300 && reply?.data) { onProgress?.(1); resolve(reply.data.intake); }
      else reject(fail(xhr.status, reply));
    };
    const offline = () => reject(new ApiRequestError('NETWORK_ERROR', 'The upload stopped. Check your connection and try again.'));
    xhr.onerror = offline;
    xhr.ontimeout = offline;
    xhr.send(body);
  });
}

export function isUnavailableOnServer(error: unknown) {
  return error instanceof ApiRequestError && error.status === 404 && (error.code === 'NOT_FOUND' || error.code === 'ROUTE_NOT_FOUND');
}

export async function passwordLogin(contactNumber: string, password: string) {
  return (await request<{ data: Session }>('/auth/password/login', {
    method: 'POST', body: JSON.stringify({ contactNumber, password }),
  })).data;
}
export async function changePassword(accessToken: string, input: { currentPassword?: string; newPassword: string; keepFaceLoginDeviceId?: string }) {
  return (await request<{ data: Beneficiary }>('/beneficiaries/me/password', {
    method: 'PUT', headers: auth(accessToken), body: JSON.stringify(input),
  })).data;
}
export async function requestPasswordReset(contactNumber: string) {
  return (await request<OtpResponse>('/auth/password/reset/request', {
    method: 'POST', body: JSON.stringify({ contactNumber }),
  }, 20_000)).data;
}
export async function resetPassword(input: { contactNumber: string; code: string; newPassword: string }) {
  return (await request<{ data: { passwordReset: boolean } }>('/auth/password/reset', {
    method: 'POST', body: JSON.stringify(input),
  })).data;
}
export async function requestEmailCode(accessToken: string, email: string) {
  return (await request<{ data: { email: string; expiresInSeconds: number; developmentOtp?: string } }>('/beneficiaries/me/email', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ email }),
  }, 20_000)).data;
}
export async function verifyEmail(accessToken: string, email: string, code: string) {
  return (await request<{ data: Beneficiary }>('/beneficiaries/me/email/verify', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ email, code }),
  })).data;
}

export type WalletSummary = NonNullable<WalletOverview['wallet']>;
export async function createWallet(accessToken: string) {
  return (await request<{ data: { wallet: WalletSummary; created: boolean } }>('/beneficiaries/me/wallet', {
    method: 'POST', headers: auth(accessToken), body: '{}',
  })).data;
}
export async function addSimulatedCredit(accessToken: string, input: { amount: number; requestId: string }) {
  return (await request<{ data: { transaction: WalletTransaction; wallet: WalletSummary } }>('/beneficiaries/me/wallet/simulated-credits', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify(input),
  })).data;
}
export async function lookupRecipient(accessToken: string, walletNumber: string) {
  return (await request<{ data: { walletNumber: string; displayName: string } }>(`/beneficiaries/me/wallet/recipients/${encodeURIComponent(walletNumber)}`, {
    headers: auth(accessToken),
  })).data;
}
export async function sendSimulatedTransfer(accessToken: string, input: { recipientWalletNumber: string; amount: number; requestId: string; note?: string }) {
  return (await request<{ data: { transaction: WalletTransaction; wallet: WalletSummary } }>('/beneficiaries/me/wallet/simulated-transfers', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify(input),
  })).data;
}

export type FaceChallenge = { id: string; nonce: string; purpose: 'enroll' | 'verify'; poses: ('center' | 'blink' | 'left' | 'right')[]; expiresAt: string };
export type FaceLoginCredential = { deviceId: string; deviceSecret: string };
export type FaceLoginResult = Session & { simulated: boolean };
/** Turns on face login for this phone; the returned secret must stay in secure storage on the phone. */
export async function enableFaceLogin(accessToken: string) {
  return (await request<{ data: FaceLoginCredential & { simulated: boolean } }>('/beneficiaries/me/face-login', {
    method: 'POST', headers: auth(accessToken), body: '{}',
  })).data;
}
export async function disableFaceLogin(accessToken: string, deviceId: string) {
  await request<unknown>(`/beneficiaries/me/face-login/${encodeURIComponent(deviceId)}`, { method: 'DELETE', headers: auth(accessToken) });
}
export async function getFaceLoginChallenge(device: FaceLoginCredential) {
  return (await request<{ data: FaceChallenge }>('/auth/face-login/challenge', {
    method: 'POST', body: JSON.stringify({ deviceId: device.deviceId, deviceSecret: device.deviceSecret }),
  })).data;
}
export async function faceLogin(device: FaceLoginCredential, frames: string[], challengeId: string) {
  return (await request<{ data: FaceLoginResult }>('/auth/face-login', {
    method: 'POST', body: JSON.stringify({ deviceId: device.deviceId, deviceSecret: device.deviceSecret, frames, challengeId }),
  }, 60_000)).data;
}
export async function getFaceChallenge(accessToken: string, purpose: 'enroll' | 'verify') {
  return (await request<{ data: FaceChallenge }>('/beneficiaries/me/biometrics/challenge', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ purpose }),
  })).data;
}
export type FaceEnrollmentResult = { result: 'enrolled' | 'simulated_capture'; simulated: boolean; overview: BiometricOverview; liveness: { passed: boolean; simulated: boolean; method: string } };
export async function enrollFace(accessToken: string, frames: string[], challengeId: string) {
  return (await request<{ data: FaceEnrollmentResult }>('/beneficiaries/me/biometrics/enrollment', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ frames, challengeId }),
  }, 60_000)).data;
}
export type FaceVerificationResult = { result: 'matched' | 'not_matched' | 'simulated_capture'; simulated: boolean; facesCompared: boolean;
  livenessPassed: boolean; verifiedAt: string | null; overview: BiometricOverview };
export async function verifyFace(accessToken: string, frames: string[], challengeId: string) {
  return (await request<{ data: FaceVerificationResult }>('/beneficiaries/me/biometrics/verification', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ frames, challengeId }),
  }, 60_000)).data;
}

export type AssistantMessage = { id: string; role: 'user' | 'assistant' | 'staff'; text: string; createdAt: string };
export type AssistantReply = {
  text: string;
  /** Office chatbot: the conversation now waits for a staff reply. */
  escalated?: boolean;
};
export async function getAssistantMessages(accessToken: string) {
  if (IS_SHARED_BACKEND) return officeChatMessages(accessToken);
  return (await request<{ data: AssistantMessage[] }>('/beneficiaries/me/assistant/messages', { headers: auth(accessToken) })).data;
}
export async function saveAssistantMessages(accessToken: string, messages: { role: 'user' | 'assistant'; text: string }[]) {
  // The office chatbot saves each question and answer itself.
  if (IS_SHARED_BACKEND) return;
  await request<unknown>('/beneficiaries/me/assistant/messages', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ messages }),
  });
}
export async function clearAssistantMessages(accessToken: string) {
  if (IS_SHARED_BACKEND) {
    if (hasServerFeature('chat_history')) await signedInChatRequest('/sessions', accessToken, { method: 'DELETE' });
    return clearOfficeChats();
  }
  await request<null>('/beneficiaries/me/assistant/messages', { method: 'DELETE', headers: auth(accessToken) });
}

// ───────────── Office chatbot (shared staff backend) ─────────────
// The staff backend's help chatbot answers general questions from its approved knowledge, saves each conversation,
// and can hand it to staff, who reply from the web app. A conversation is opened with a private token that is kept
// on this phone; it never carries the person's login or records.
export type OfficeChat = { sessionId: string; token: string; startedAt: string };
export type OfficeChatStore = { load: () => Promise<OfficeChat[]>; save: (chats: OfficeChat[]) => Promise<void> };
let officeChatMemory: OfficeChat[] = [];
let officeChatStore: OfficeChatStore = {
  load: async () => officeChatMemory,
  save: async (chats) => { officeChatMemory = chats; },
};
/** The app keeps the conversation tokens in secure storage for the signed-in person (see state.tsx). */
export function configureOfficeChatStore(store: OfficeChatStore) {
  officeChatStore = store;
}
const OFFICE_CHATS_KEPT = 10;
export type OfficeChatSession = { sessionId: string; status: 'ACTIVE' | 'ESCALATED' | 'RESOLVED' | 'ENDED'; isEscalated: boolean };
type OfficeChatMessage = { messageId: string; senderType: 'USER' | 'BOT' | 'STAFF'; messageText: string; createdAt: string };
type OwnedOfficeChat = Omit<OfficeChat, 'token'>;

function signedInChatRequest<T>(path: string, accessToken: string, init?: RequestInit) {
  return request<{ data: T } | null>(`/beneficiaries/me/chat${path}`, {
    ...init, headers: auth(accessToken),
  }, 30_000).then(reply => reply?.data as T);
}

const useOwnedChat = (accessToken: string) => Boolean(accessToken) && hasServerFeature('chat_history');
const ownedChatList = async (accessToken: string) =>
  (await signedInChatRequest<{ sessions: OwnedOfficeChat[] }>('/sessions', accessToken)).sessions;

async function chatbotRequest<T>(path: string, chat: OfficeChat | null, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(`${CHATBOT_URL}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(chat ? { 'X-Chatbot-Session-Token': chat.token } : {}) },
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiRequestError(body?.error?.code ?? 'REQUEST_FAILED', body?.error?.message ?? 'The request could not be completed.', response.status);
    }
    return body?.data as T;
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError('NETWORK_ERROR', 'Cannot reach the GarantiyAid server. Check your internet connection and try again.');
  } finally {
    clearTimeout(timeout);
  }
}

const chatLanguage = (language: 'en' | 'bs') => (language === 'bs' ? 'ceb' : 'en');
// A conversation that ended, was resolved, expired or was removed takes no new messages; a new one is opened.
const CLOSED_CHAT_CODES = new Set(['CHATBOT_SESSION_EXPIRED', 'CHATBOT_SESSION_ENDED', 'CHATBOT_SESSION_RESOLVED', 'CHATBOT_SESSION_NOT_FOUND']);

async function openOfficeChat(language: 'en' | 'bs', accessToken: string) {
  if (useOwnedChat(accessToken)) {
    return (await signedInChatRequest<{ session: OwnedOfficeChat }>('/sessions', accessToken, {
      method: 'POST', body: JSON.stringify({ language: chatLanguage(language) }),
    })).session;
  }
  const created = await chatbotRequest<{ session: { sessionId: string; startedAt: string }; sessionToken: string }>('/sessions', null, {
    method: 'POST', body: JSON.stringify({ language: chatLanguage(language) }),
  });
  const chat = { sessionId: created.session.sessionId, token: created.sessionToken, startedAt: created.session.startedAt };
  const kept = await officeChatStore.load();
  await officeChatStore.save([...kept, chat].slice(-OFFICE_CHATS_KEPT));
  return chat;
}

function officeChatRequest<T>(path: string, chat: OfficeChat | OwnedOfficeChat, accessToken: string, init?: RequestInit) {
  return 'token' in chat ? chatbotRequest<T>(path, chat, init) : signedInChatRequest<T>(path, accessToken, init);
}

async function activeOfficeChat(accessToken: string) {
  return (useOwnedChat(accessToken) ? await ownedChatList(accessToken) : await officeChatStore.load()).at(-1);
}

async function askOfficeChatbot(question: string, language: 'en' | 'bs', accessToken: string): Promise<AssistantReply> {
  const text = question.trim();
  if (!text) throw new ApiRequestError('VALIDATION_ERROR', 'Type a question first.', 400);
  let chat = await activeOfficeChat(accessToken) ?? await openOfficeChat(language, accessToken);
  for (let attempt = 0; ; attempt++) {
    try {
      const turn = await officeChatRequest<{ botMessage: OfficeChatMessage; session: OfficeChatSession }>(
        `/sessions/${encodeURIComponent(chat.sessionId)}/messages`, chat, accessToken, { method: 'POST', body: JSON.stringify({ messageText: text.slice(0, 1000) }) },
      );
      return { text: turn.botMessage.messageText, escalated: turn.session.isEscalated };
    } catch (error) {
      if (attempt > 0 || !(error instanceof ApiRequestError) || !CLOSED_CHAT_CODES.has(error.code)) throw error;
      chat = await openOfficeChat(language, accessToken);
    }
  }
}

/** Hands the current conversation to staff; they reply from the web app and the reply shows in the chat. */
export async function escalateOfficeChat(language: 'en' | 'bs', accessToken = '') {
  const chat = await activeOfficeChat(accessToken) ?? await openOfficeChat(language, accessToken);
  try {
    const result = await officeChatRequest<{ session: OfficeChatSession }>(`/sessions/${encodeURIComponent(chat.sessionId)}/escalate`, chat, accessToken, {
      method: 'POST', body: JSON.stringify({ reason: 'HUMAN_REQUESTED' }),
    });
    return result.session;
  } catch (error) {
    // The chatbot already handed it over by itself (for a question it could not answer).
    if (!(error instanceof ApiRequestError) || error.code !== 'CHATBOT_ALREADY_ESCALATED') throw error;
    return (await officeChatRequest<{ session: OfficeChatSession }>(`/sessions/${encodeURIComponent(chat.sessionId)}`, chat, accessToken)).session;
  }
}

/** The current conversation and its messages, including staff replies. */
export async function currentOfficeChat(accessToken = '') {
  const chat = await activeOfficeChat(accessToken);
  if (!chat) return null;
  try {
    const [session, messages] = await Promise.all([
      officeChatRequest<{ session: OfficeChatSession }>(`/sessions/${encodeURIComponent(chat.sessionId)}`, chat, accessToken),
      chatMessages(chat, accessToken),
    ]);
    return { session: session.session, messages };
  } catch (error) {
    if (error instanceof ApiRequestError && error.code === 'CHATBOT_SESSION_NOT_FOUND') return null;
    throw error;
  }
}

async function chatMessages(chat: OfficeChat | OwnedOfficeChat, accessToken: string): Promise<AssistantMessage[]> {
  const messages: AssistantMessage[] = [];
  for (let page = 1; page <= 10; page++) {
    const result = await officeChatRequest<{ messages: OfficeChatMessage[]; pagination: { totalPages: number } }>(
      `/sessions/${encodeURIComponent(chat.sessionId)}/messages?page=${page}&pageSize=50`, chat, accessToken,
    );
    messages.push(...result.messages.map((message) => ({
      id: message.messageId, text: message.messageText, createdAt: message.createdAt,
      role: message.senderType === 'USER' ? 'user' as const : message.senderType === 'STAFF' ? 'staff' as const : 'assistant' as const,
    })));
    if (page >= result.pagination.totalPages) break;
  }
  return messages;
}

async function officeChatMessages(accessToken: string) {
  const chats = await officeChatStore.load();
  const kept: OfficeChat[] = [];
  const messages: AssistantMessage[] = [];
  for (const chat of chats) {
    try {
      messages.push(...await chatMessages(chat, accessToken));
      kept.push(chat);
    } catch (error) {
      // The office deletes conversations after its retention period; they are forgotten here too.
      if (error instanceof ApiRequestError && error.code === 'CHATBOT_SESSION_NOT_FOUND') continue;
      throw error;
    }
  }
  if (kept.length !== chats.length) await officeChatStore.save(kept);
  if (useOwnedChat(accessToken)) {
    for (const chat of await ownedChatList(accessToken)) messages.push(...await chatMessages(chat, accessToken));
  }
  // Conversations are kept oldest first and each lists its messages in order.
  return messages;
}

async function clearOfficeChats() {
  const chats = await officeChatStore.load();
  await officeChatStore.save([]);
  // Ending a conversation stops new messages on it; the office keeps its record for its retention period.
  await Promise.allSettled(chats.map((chat) => chatbotRequest(`/sessions/${encodeURIComponent(chat.sessionId)}/end`, chat, {
    method: 'POST', body: JSON.stringify({}),
  })));
}

/** Random identifier so a retried wallet request is applied only once. */
export function newRequestId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (value) => {
    const n = Math.floor(Math.random() * 16);
    return (value === 'x' ? n : (n & 3) | 8).toString(16);
  });
}
