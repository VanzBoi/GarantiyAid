import { ApiRequestError } from './api';

type Translate = (en: string, bs: string) => string;
const FACE_SERVICE_ERRORS = new Set([
  'BIOMETRIC_SERVICE_UNAVAILABLE', 'BIOMETRIC_PROCESSOR_RESPONSE', 'BIOMETRIC_CONFIGURATION_ERROR',
  'INVALID_BIOMETRIC_TEMPLATE', 'FACE_SERVICE_REQUIRED', 'REAL_FACE_SERVICE_REQUIRED',
]);

function faceServiceError(t: Translate) {
  return t('The face verification service is unavailable right now. Try again later.',
    'Dili magamit karon ang serbisyo sa pag-verify sa nawong. Sulayi pag-usab unya.');
}

/**
 * A plain, translated message for a failed request, by what went wrong rather than by the server's wording.
 * Screens handle the errors that need a specific action (missing documents, a changed record) themselves first.
 * Field validation keeps the server's own sentence, which names the field to fix.
 */
export function friendlyError(cause: unknown, t: Translate) {
  if (!(cause instanceof ApiRequestError)) return t('Something went wrong. Please try again.', 'Naay sayop. Palihug sulayi pag-usab.');
  if (FACE_SERVICE_ERRORS.has(cause.code)) return faceServiceError(t);
  if (cause.code === 'TIMEOUT') {
    return t('The GarantiyAid server took too long to answer. Wait a minute, then try again.',
      'Dugay kaayo motubag ang GarantiyAid server. Paghulat og usa ka minuto, unya sulayi pag-usab.');
  }
  if (cause.code === 'NETWORK_ERROR') {
    return t('We could not reach the GarantiyAid server. Check your internet connection and try again.',
      'Wala makonektar sa GarantiyAid server. Susiha ang imong internet ug sulayi pag-usab.');
  }
  // The office paused the program or its application dates do not include today (staff backend since ef75d45).
  if (cause.code === 'PROGRAM_APPLICATIONS_PAUSED') {
    return t('This program is not taking applications right now. Your earlier applications stay in Programs.',
      'Dili pa modawat og aplikasyon kini nga programa karon. Ang imong mga naunang aplikasyon anaa gihapon sa Mga programa.');
  }
  if (cause.code === 'PROGRAM_APPLICATION_CLOSED' || cause.code === 'PROGRAM_NOT_ACCEPTING_ENROLLMENTS') {
    return t('Applications for this program are closed.', 'Sirado na ang aplikasyon para niini nga programa.');
  }
  if (cause.code === 'PROGRAM_APPLICATION_NOT_STARTED') {
    return t('Applications for this program have not opened yet.', 'Wala pa magsugod ang aplikasyon para niini nga programa.');
  }
  const status = cause.status ?? 0;
  if (status === 401) return t('Your session has ended. Please log in again.', 'Natapos na ang imong session. Palihug pag-log in pag-usab.');
  if (status === 403) return t('You cannot do this with your account yet.', 'Dili pa nimo kini mahimo sa imong account.');
  if (status === 404) return t('We could not find this record. It may have changed. Refresh and try again.', 'Wala makit-i kini nga rekord. Basin nausab kini. I-refresh ug sulayi pag-usab.');
  if (status === 409) return t('This was changed at the barangay office. Refresh to see the latest, then try again.', 'Nausab kini sa barangay office. I-refresh aron makita ang pinakabag-o, unya sulayi pag-usab.');
  if (status === 413) return t('The file is too large. Use a file up to 5 MB.', 'Dako kaayo ang file. Gamita ang file nga hangtod 5 MB.');
  if (status === 429) {
    const minutes = Math.max(1, Math.ceil(Number(cause.details?.retryAfterSeconds ?? 60) / 60));
    return t(`The server is busy with too many requests. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      `Daghan kaayo nga request ang server. Sulayi pag-usab human sa ${minutes} ka minuto.`);
  }
  if (status >= 500 || status === 0) return t('We couldn’t complete your request. Please try again.', 'Wala mahuman ang imong hangyo. Palihug sulayi pag-usab.');
  // 400/422: the server names what to correct.
  return cause.message || t('Check what you entered and try again.', 'Susiha ang imong gisulod ug sulayi pag-usab.');
}

/**
 * Why the account's records could not be updated, in words that say what to do: the session ended, the office is
 * busy (rate limit), the phone has no connection, the office answered too slowly, or the office had a problem.
 */
export function recordsFailureText(cause: ApiRequestError | null, t: Translate) {
  const status = cause?.status ?? 0;
  if (cause && FACE_SERVICE_ERRORS.has(cause.code)) return faceServiceError(t);
  if (status === 401) return t('Your session ended. Log in again.', 'Natapos ang imong session. Log in pag-usab.');
  if (status === 429) {
    const minutes = Math.max(1, Math.ceil(Number(cause?.details?.retryAfterSeconds ?? 60) / 60));
    return t(`The GarantiyAid server is busy. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      `Busy ang GarantiyAid server. Sulayi pag-usab human sa ${minutes} ka minuto.`);
  }
  if (cause?.code === 'TIMEOUT') return t('The GarantiyAid server took too long to answer.', 'Dugay kaayo motubag ang GarantiyAid server.');
  if (cause?.code === 'NETWORK_ERROR') return t('No connection to the GarantiyAid server. Check your internet or mobile data.', 'Walay koneksyon sa GarantiyAid server. Susiha ang imong internet o mobile data.');
  if (status >= 500) return t('The GarantiyAid server has a problem right now.', 'Naay problema karon ang GarantiyAid server.');
  return t('The records could not be read.', 'Wala mabasa ang mga rekord.');
}
