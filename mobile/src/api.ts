import { Platform } from 'react-native';
import type { DocumentPickerAsset } from 'expo-document-picker';

const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
export const API_URL =
  configuredUrl ?? (Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://127.0.0.1:3000');
export const IS_SHARED_BACKEND = API_URL.endsWith('/api/v1/mobile');

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 10_000): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const multipart = typeof FormData !== 'undefined' && init?.body instanceof FormData;
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...(!multipart ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
      signal: controller.signal,
    });
    const body = response.status === 204 ? null : await response.json();
    if (!response.ok) {
      throw new ApiRequestError(
        body?.error?.code ?? 'REQUEST_FAILED',
        body?.error?.message ?? 'The request could not be completed.',
        response.status,
        body?.error?.fields ?? (Array.isArray(body?.error?.details?.fields)
          ? Object.fromEntries(body.error.details.fields.map((item: { field: string; message: string }) => [item.field, item.message]))
          : undefined),
      );
    }
    return body as T;
  } catch (error) {
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError(
      'NETWORK_ERROR',
      'Cannot reach the GarantiyAid server. Check the API address and try again.',
    );
  } finally {
    clearTimeout(timeout);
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
};

export type ProfileUpdate = Pick<Beneficiary, 'firstName' | 'middleName' | 'lastName' | 'address' | 'barangayId'>;

export type BiometricOverview = {
  enrollmentMethod: 'staff_assisted' | 'self_capture';
  processorMode: 'simulated' | 'remote';
  /** True when this server accepts in-app face capture (simulated processor). */
  selfCapture?: boolean;
  policy: { version: string; retentionUntil: string };
  consent: null | { id: string; version: string; status: string; consentedAt: string; revokedAt: string | null; retentionUntil: string };
  profile: null | { id: string; consentId: string; status: string; simulated: boolean; processorCompatible: boolean; livenessPassed?: boolean; enrolledAt: string; lastVerifiedAt: string | null };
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
};

export type BeneficiaryOverview = {
  enrollments: ProgramEnrollment[];
  nextSchedule: ClaimingSchedule | null;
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
  wallet: {
    id: string;
    walletNumber?: string;
    simulated?: boolean;
    balance: number;
    currency: string;
    status: string;
    lastTransactionAt: string | null;
  } | null;
  currentClaim: CurrentClaim | null;
  claims: ClaimRecord[];
  transactions: WalletTransaction[];
};

type OtpResponse = { data: { expiresInSeconds?: number; developmentOtp?: string } };

export type BeneficiaryNotification = {
  id: string;
  scheduleId: string | null;
  title: string;
  titleBs: string | null;
  message: string;
  messageBs: string | null;
  notificationType: string;
  sentAt: string;
  readAt: string | null;
};

export async function getBarangays() {
  return (await request<{ data: Barangay[] }>('/barangays')).data;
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

export async function issueClaimPass(accessToken: string) {
  return (
    await request<{ data: ClaimPass }>('/beneficiaries/me/claim-pass', {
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
export type DocumentRequirements = { programs: { id: string; code: string; name: string; status: string; requirements: DocumentRequirement[] }[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number } };
export async function getDocumentRequirements(accessToken: string, page = 1) {
  return (await request<{ data: DocumentRequirements }>(`/beneficiaries/me/document-requirements?page=${page}`, {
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
export async function askAssistant(accessToken: string, messages: { role: 'user' | 'assistant'; text: string }[], language: 'en' | 'bs') {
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
    };

export async function getOfficeLink(accessToken: string): Promise<OfficeLink> {
  if (IS_SHARED_BACKEND) return { available: false };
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

export type AssistantMessage = { id: string; role: 'user' | 'assistant'; text: string; createdAt: string };
export async function getAssistantMessages(accessToken: string) {
  return (await request<{ data: AssistantMessage[] }>('/beneficiaries/me/assistant/messages', { headers: auth(accessToken) })).data;
}
export async function saveAssistantMessages(accessToken: string, messages: { role: 'user' | 'assistant'; text: string }[]) {
  await request<unknown>('/beneficiaries/me/assistant/messages', {
    method: 'POST', headers: auth(accessToken), body: JSON.stringify({ messages }),
  });
}
export async function clearAssistantMessages(accessToken: string) {
  await request<null>('/beneficiaries/me/assistant/messages', { method: 'DELETE', headers: auth(accessToken) });
}

/** Random identifier so a retried wallet request is applied only once. */
export function newRequestId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (value) => {
    const n = Math.floor(Math.random() * 16);
    return (value === 'x' ? n : (n & 3) | 8).toString(16);
  });
}
