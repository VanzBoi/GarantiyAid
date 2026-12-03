import type { BiometricOverview } from './api';
import type { Translate } from './format';

/**
 * Face setup for pickup on the office (shared) backend: the beneficiary registers a live face with the camera only,
 * and later checks use that saved profile, the same one the facilitator's face check reads at a pickup. Photo IDs
 * stay in registration and document review; the server compares the first face with the identity it already verified.
 */
export type FaceSetupKind =
  | 'link' // the office has not linked the account yet
  | 'identity' // the identity is not verified yet, so the server cannot trust a first face
  | 'inactive' // the beneficiary record is not active
  | 'service' // the live face service is off
  | 'office' // the server needs staff to register this face (no trusted face evidence, or too many failed tries)
  | 'review' // staff are checking a possible duplicate
  | 'blocked' // staff blocked this enrollment
  | 'capture' // ready for a first live capture
  | 'renew' // a saved face that can no longer be used (consent withdrawn or expired, older model, simulation)
  | 'enrolled'; // a usable face profile

export function faceSetupKind(data: BiometricOverview, linked: boolean): FaceSetupKind {
  const status = data.profile?.status;
  if (status === 'pending_duplicate_review') return 'review';
  if (status === 'duplicate_blocked') return 'blocked';
  if (faceProfileUsable(data)) return 'enrolled';
  if (!linked) return 'link';
  const reason = data.selfEnrollment?.available ? null : data.selfEnrollment?.reason ?? 'REAL_FACE_SERVICE_REQUIRED';
  if (reason === 'LINK_REQUIRED') return 'link';
  if (reason === 'IDENTITY_APPROVAL_REQUIRED') return 'identity';
  if (reason === 'BENEFICIARY_NOT_ACTIVE') return 'inactive';
  if (reason === 'STAFF_ENROLLMENT_REQUIRED') return 'office';
  if (reason) return 'service';
  return data.profile ? 'renew' : 'capture';
}

/** A saved face that staff and the phone can check against: active consent, enrolled, real and current model. */
export function faceProfileUsable(data: BiometricOverview | null | undefined) {
  return !!data && data.consent?.status === 'active' && data.profile?.status === 'enrolled'
    && !data.profile.simulated && data.profile.processorCompatible;
}

export type FaceProblem = 'no_profile' | 'liveness' | 'mismatch' | 'near_match' | 'profile_mismatch' | 'id_unreadable' | 'office' | 'capture' | 'consent' | 'identity' | 'review' | 'changed' | 'outage' | 'busy' | 'other';

const problemCodes: Record<Exclude<FaceProblem, 'outage' | 'busy' | 'other' | 'near_match'>, string[]> = {
  no_profile: ['BIOMETRIC_PROFILE_NOT_FOUND', 'BIOMETRIC_NOT_ENROLLED', 'BIOMETRIC_PROFILE_REQUIRED', 'FACE_PROFILE_REQUIRED', 'BIOMETRIC_PROFILE_INACTIVE'],
  liveness: ['BIOMETRIC_LIVENESS_FAILED', 'LIVENESS_FAILED', 'BIOMETRIC_REPLAY_DETECTED', 'BIOMETRIC_SPOOF_DETECTED'],
  mismatch: ['FACE_ID_MISMATCH', 'FACE_MISMATCH', 'BIOMETRIC_NO_MATCH', 'BIOMETRIC_MATCH_FAILED', 'BIOMETRIC_VERIFICATION_FAILED'],
  id_unreadable: ['ID_PORTRAIT_UNREADABLE'],
  profile_mismatch: ['FACE_PROFILE_MISMATCH'],
  office: ['STAFF_ENROLLMENT_REQUIRED', 'FACE_SETUP_STAFF_REQUIRED'],
  capture: ['BIOMETRIC_CAPTURE_REJECTED', 'BIOMETRIC_FACE_COUNT_INVALID', 'BIOMETRIC_CAPTURE_TOO_SMALL', 'INVALID_BIOMETRIC_CAPTURE_CONTENT',
    'BIOMETRIC_CAPTURE_REQUIRED', 'SELFIE_REQUIRED'],
  consent: ['CONSENT_REQUIRED', 'BIOMETRIC_CONSENT_REQUIRED', 'BIOMETRIC_CONSENT_INVALID', 'BIOMETRIC_CONSENT_NOT_FOUND', 'BIOMETRIC_CONSENT_CHANGED', 'BIOMETRIC_POLICY_CHANGED'],
  identity: ['IDENTITY_APPROVAL_REQUIRED', 'ACCEPTED_PHOTO_ID_REQUIRED', 'LINK_REQUIRED', 'BENEFICIARY_NOT_ACTIVE'],
  review: ['BIOMETRIC_DUPLICATE_REVIEW_UNRESOLVED'],
  changed: ['IDENTITY_REVIEW_CHANGED', 'BIOMETRIC_PROFILE_ALREADY_EXISTS'],
};
/** Problems after which the next try should change something, and repeated ones point to the office. */
export const FACE_MATCH_PROBLEMS: FaceProblem[] = ['mismatch', 'near_match', 'profile_mismatch', 'id_unreadable', 'liveness', 'capture'];
/** After this many failed tries, the office is the main way forward and Retry becomes secondary. */
export const FACE_TRIES_BEFORE_OFFICE = 2;

const outageCodes = ['REAL_FACE_SERVICE_REQUIRED', 'BIOMETRIC_SERVICE_UNAVAILABLE', 'INVALID_BIOMETRIC_PROCESSOR_RESPONSE', 'TIMEOUT', 'NETWORK_ERROR'];

/**
 * What went wrong with a face registration or check, from the server's error code, HTTP status and details. A
 * mismatch the server marks as close (details.band "NEAR") is worth one more careful try.
 */
export function faceProblem(code: string | undefined, status?: number, details?: Record<string, unknown>): FaceProblem {
  if (code === 'FACE_ID_MISMATCH' && details?.band === 'NEAR') return 'near_match';
  const known = (Object.keys(problemCodes) as (keyof typeof problemCodes)[]).find(problem => problemCodes[problem].includes(code ?? ''));
  if (known) return known;
  if (outageCodes.includes(code ?? '') || (status !== undefined && status >= 500)) return 'outage';
  if (status === 429) return 'busy';
  return 'other';
}

/** A face check the server answered without an error, but that did not pass. */
export function verifyOutcome(result: { verifiedAt?: string | null; result?: string; livenessPassed?: boolean; matched?: boolean } | null | undefined): FaceProblem | null {
  if (!result) return 'other';
  if (result.livenessPassed === false) return 'liveness';
  const answer = result.result?.toUpperCase();
  if (answer === 'LIVENESS_FAILED' || answer === 'SPOOF_DETECTED') return 'liveness';
  if (answer && !['MATCHED', 'VERIFIED'].includes(answer)) return 'mismatch';
  if (result.matched === false) return 'mismatch';
  return result.verifiedAt || answer || result.matched ? null : 'other';
}

/** The title and the one next step for each problem, for Face Setup ('setup') or Verify Face ('verify'). */
export function faceProblemText(problem: FaceProblem, mode: 'setup' | 'verify', t: Translate): { title: string; next: string } {
  switch (problem) {
    case 'no_profile': return {
      title: t('No registered face yet', 'Wala pay narehistro nga nawong'),
      next: t('Register your face in Face setup first, then check it here.', 'Irehistro una ang imong nawong sa Face setup, unya susiha dinhi.'),
    };
    case 'liveness': return {
      title: t('Live face not confirmed', 'Wala makumpirma ang buhi nga nawong'),
      next: t('Face the camera yourself in good light, without a mask, cap or sunglasses. A photo of a photo, a screen or an old picture does not work.',
        'Ikaw mismo ang moatubang sa camera sa hayag nga lugar, walay mask, kalo o sunglasses. Dili modawat og litrato sa litrato, screen o daan nga litrato.'),
    };
    case 'mismatch': return mode === 'verify' ? {
      title: t('Your face did not match', 'Wala motugma ang imong nawong'),
      next: t('Try again in good light, looking straight at the camera. If it keeps failing, ask your barangay facilitator to check your registered face.',
        'Sulayi pag-usab sa hayag nga lugar, diretso nga nagtan-aw sa camera. Kung mapakyas gihapon, pangayo sa barangay facilitator nga susihon ang imong narehistro nga nawong.'),
    } : {
      title: t('Did not match the photo on your ID', 'Wala motugma sa litrato sa imong ID'),
      next: t('Your selfie is compared with the photo on the ID you registered with. Retake it in good light. If it keeps failing, that ID photo may be unclear: your barangay facilitator can register your face in person.',
        'Ang imong selfie gitandi sa litrato sa ID nga imong gigamit sa pagrehistro. Kuhai pag-usab sa hayag nga lugar. Kung mapakyas gihapon, basin dili klaro ang litrato sa ID: ang barangay facilitator makarehistro sa imong nawong sa personal.'),
    };
    case 'near_match': return {
      title: t('Almost a match', 'Hapit na motugma'),
      next: t('Retake the selfie in brighter, even light, facing the camera straight, without glasses or a cap.',
        'Kuhai pag-usab ang selfie sa mas hayag ug patas nga suga, diretso sa camera, walay antipara o kalo.'),
    };
    case 'profile_mismatch': return {
      title: t('Did not match your registered face', 'Wala motugma sa imong narehistro nga nawong'),
      next: t('A replacement must be the same person as the face already registered. If your face changed a lot, your barangay facilitator can register it again in person.',
        'Ang ilis kinahanglan parehas nga tawo sa narehistro na nga nawong. Kung dako ang kausaban sa imong nawong, ang barangay facilitator makarehistro niini pag-usab sa personal.'),
    };
    case 'id_unreadable': return {
      title: t('The photo on your ID cannot be read', 'Dili mabasa ang litrato sa imong ID'),
      next: t('Your face is compared with the photo on the ID you registered with, and that photo is unclear. Your barangay facilitator can register your face in person.',
        'Ang imong nawong gitandi sa litrato sa ID nga imong gigamit sa pagrehistro, ug dili klaro kana nga litrato. Ang barangay facilitator makarehistro sa imong nawong sa personal.'),
    };
    case 'office': return {
      title: t('Register your face at the office', 'Irehistro ang imong nawong sa opisina'),
      next: t('Your face needs to be registered by your barangay facilitator in person. Bring a valid ID.',
        'Kinahanglan irehistro sa barangay facilitator ang imong nawong sa personal. Pagdala og valid ID.'),
    };
    case 'capture': return {
      title: t('No clear face in the photo', 'Walay klaro nga nawong sa litrato'),
      next: t('Show exactly one face, centered and uncovered, then try again.', 'Usa ra ka nawong ang ipakita, sa tunga ug walay tabon, unya sulayi pag-usab.'),
    };
    case 'consent': return {
      title: t('Face consent needed', 'Kinahanglan ang pagtugot sa nawong'),
      next: t('Open Face setup, review the consent and agree, then try again.', 'Ablihi ang Face setup, basaha ang pagtugot ug mouyon, unya sulayi pag-usab.'),
    };
    case 'identity': return {
      title: t('Identity not verified yet', 'Wala pa ma-verify ang identity'),
      next: t('Verify your identity first, or ask your barangay facilitator to register your face in person.',
        'I-verify una ang imong identity, o pangayo sa barangay facilitator nga irehistro ang imong nawong sa personal.'),
    };
    case 'review': return {
      title: t('Staff are reviewing your face setup', 'Gisusi sa staff ang imong face setup'),
      next: t('Wait for their decision. You get a notice when they decide.', 'Hulata ang ilang desisyon. Makadawat ka og pahibalo inig desisyon nila.'),
    };
    case 'changed': return {
      title: t('Your saved status changed', 'Nausab ang imong natipig nga kahimtang'),
      next: t('Refresh, then try again.', 'I-refresh, unya sulayi pag-usab.'),
    };
    case 'outage': return {
      title: t('Face service unavailable', 'Dili magamit ang face service'),
      next: mode === 'verify'
        ? t('Nothing was changed. Try again later. At pickup, the facilitator can still check you.', 'Walay nausab. Sulayi unya. Sa pickup, masusi ka gihapon sa facilitator.')
        : t('Nothing was saved. Try again later, or ask your barangay facilitator to register your face in person.', 'Walay natipig. Sulayi unya, o pangayo sa barangay facilitator nga irehistro ang imong nawong sa personal.'),
    };
    case 'busy': return {
      title: t('Too many tries', 'Daghan na kaayo ang pagsulay'),
      next: t('Wait a few minutes, then try again.', 'Paghulat og pipila ka minuto, unya sulayi pag-usab.'),
    };
    default: return {
      title: mode === 'verify' ? t('Face check not completed', 'Wala mahuman ang pagsusi sa nawong') : t('Face setup not completed', 'Wala mahuman ang face setup'),
      next: t('Try again. If it keeps failing, contact your barangay office.', 'Sulayi pag-usab. Kung mapakyas gihapon, kontaka ang imong barangay office.'),
    };
  }
}
