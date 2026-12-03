import type { Beneficiary, BeneficiaryOverview, Intake, ProgramEnrollment } from './api';

type Translate = (en: string, bs: string) => string;
export type RegistrationStatus = Pick<Intake, 'kind' | 'status' | 'correction'>;

// The office system words a recovery referral with one of these fixed notes (staff "Refer to account recovery").
const RECOVERY_NOTES = [
  'Contact the barangay office for account recovery.',
  'Contact the barangay office for assisted account recovery using your existing record.',
];
export const isRecoveryNote = (note: string | null | undefined) => !!note && RECOVERY_NOTES.includes(note);
// After an administrator moves a record to a new number, the old number's request carries this fixed note
// (proposal 2, MOBILE_TRANSFER_NOTE).
const MOVED_NOTE = 'This record now opens with another mobile number. Contact the barangay office if this was not you.';
export const isMovedNote = (note: string | null | undefined) => note === MOVED_NOTE;

/**
 * Where the signed-in account stands with the barangay office, from the saved records only. These are separate
 * from program enrollment and from claims, which have their own states below.
 */
export type AccountStatus =
  /** Still reading the profile or the registration request. */
  | { kind: 'loading' }
  /** The status could not be read; nothing is assumed (not "unlinked", not "approved"). */
  | { kind: 'unavailable' }
  /** No registration request sent to the barangay office yet. */
  | { kind: 'not_linked' }
  /** The registration request is with the office for review. */
  | { kind: 'pending' }
  /** Staff returned the registration request; `note` is their reason, `targets` the fields or files to correct. */
  | { kind: 'correction'; note: string | null; targets: string[] }
  /** The beneficiary record is already linked to another mobile account (staff referred this one to recovery). */
  | { kind: 'recovery'; moved?: boolean }
  /** Linked to the beneficiary record. `identity` is the separate account-ownership check. */
  | { kind: 'linked'; identity: 'approved' | 'review' | 'correction' | 'required'; recordActive: boolean };

export function accountStatus(input: {
  shared: boolean;
  beneficiary: Beneficiary | null;
  linkRequest: RegistrationStatus | null | undefined;
  statusError: boolean;
}): AccountStatus {
  const { shared, beneficiary, linkRequest, statusError } = input;
  if (!beneficiary) return statusError ? { kind: 'unavailable' } : { kind: 'loading' };
  // The standalone demo server has no office link: every account is its own record.
  if (!shared) return { kind: 'linked', identity: beneficiary.isVerified ? 'approved' : 'required', recordActive: true };
  if (beneficiary.linkStatus === 'LINKED') {
    const status = beneficiary.identityStatus;
    return { kind: 'linked', recordActive: beneficiary.status !== 'inactive' && beneficiary.status !== 'archived',
      identity: status === 'APPROVED' ? 'approved' : status === 'MATCHED' ? 'review' : status === 'CORRECTION' ? 'correction' : 'required' };
  }
  // Not linked: the profile alone cannot tell "not sent" from "under review"; the registration request can.
  if (statusError && linkRequest === undefined && beneficiary.linkStatus !== 'REJECTED') return { kind: 'unavailable' };
  const correction = linkRequest?.kind === 'REGISTRATION' && linkRequest.status === 'CORRECTION' ? linkRequest.correction : null;
  if (isMovedNote(beneficiary.linkNote)) return { kind: 'recovery', moved: true };
  if (isRecoveryNote(beneficiary.linkNote) || (correction && !correction.targets?.length && isRecoveryNote(correction.note))) return { kind: 'recovery' };
  if (beneficiary.linkStatus === 'REJECTED' || correction) {
    return { kind: 'correction', note: correction?.note ?? beneficiary.linkNote ?? null, targets: correction?.targets ?? [] };
  }
  if (linkRequest === undefined) return { kind: 'loading' };
  if (linkRequest === null) return { kind: 'not_linked' };
  return { kind: 'pending' };
}

/** Actions that need the beneficiary record (programs, schedule, QR pass, claims) are open only when linked. */
export const canUseRecord = (status: AccountStatus) => status.kind === 'linked';
/** The QR claim pass also needs the separate identity approval. */
export const canUseQrPass = (status: AccountStatus) => status.kind === 'linked' && status.identity === 'approved';

/** Short, plain wording for each account state, in the words the people using the app know. */
export function accountStatusText(status: AccountStatus, t: Translate) {
  switch (status.kind) {
    case 'loading': return { title: t('Checking your account…', 'Gisusi ang imong account…'), body: '', tone: 'info' as const };
    case 'unavailable': return { title: t('We could not check your account', 'Wala masusi ang imong account'),
      body: t('Check your connection and try again. Your account status has not changed.', 'Susiha ang koneksyon ug sulayi pag-usab. Wala nausab ang kahimtang sa imong account.'), tone: 'error' as const };
    case 'not_linked': return { title: t('Link your beneficiary account', 'I-link ang imong beneficiary account'),
      body: t('Send your details, a photo ID and a live selfie to your barangay office. After they link your account you can apply for programs and see your assistance.',
        'Ipadala ang imong detalye, photo ID ug live selfie sa imong barangay office. Human nila i-link ang imong account, makaapply ka sa mga programa ug makita ang imong ayuda.'), tone: 'info' as const };
    case 'pending': return { title: t('Waiting for barangay review', 'Naghulat sa pagsusi sa barangay'),
      body: t('Barangay staff are checking your registration. You get a notice when they decide. There is nothing to send again.',
        'Gisusi sa staff sa barangay ang imong rehistro. Makadawat ka og pahibalo inig desisyon nila. Wala nay kinahanglan ipadala pag-usab.'), tone: 'info' as const };
    case 'correction': return { title: t('Correction requested', 'Gipangayo ang pagtul-id'),
      body: t('Read the staff reason, correct what they marked, and send your registration again.', 'Basaha ang rason sa staff, tul-ira ang ilang gimarkahan, ug ipadala pag-usab ang imong rehistro.'), tone: 'warning' as const };
    case 'recovery': if (status.moved) return { title: t('Your record moved to another number', 'Gibalhin ang imong rekord sa laing numero'),
      body: t('Your beneficiary record now opens with another mobile number, so this number no longer shows it. If you did not ask for this, contact your barangay office with a valid ID.',
        'Ang imong beneficiary record maablihan na sa laing mobile number, busa dili na kini makita niini nga numero. Kung wala ka mangayo niini, adto sa imong barangay office uban ang valid ID.'), tone: 'warning' as const };
      return { title: t('Your record is linked to another account', 'Naka-link ang imong rekord sa laing account'),
      body: t('Your beneficiary record is already linked to another mobile number. Log in with that number, or ask your barangay office for help.',
        'Naka-link na ang imong beneficiary record sa laing mobile number. Log in gamit kana nga numero, o pangayo og tabang sa imong barangay office.'), tone: 'warning' as const };
    case 'linked':
      if (!status.recordActive) return { title: t('Your beneficiary record is inactive', 'Dili aktibo ang imong beneficiary record'),
        body: t('Contact your barangay office about your record.', 'Kontaka ang imong barangay office bahin sa imong rekord.'), tone: 'warning' as const };
      if (status.identity === 'approved') return { title: t('Account linked', 'Na-link ang account'),
        body: t('Your account is linked and your identity is verified.', 'Na-link ang imong account ug na-verify ang imong identity.'), tone: 'success' as const };
      if (status.identity === 'review') return { title: t('ID and selfie sent · Waiting for Admin approval', 'Napadala ang ID ug selfie · Naghulat sa pag-aprobar sa Admin'),
        body: t('Your account is linked. The Admin is checking your photo ID; your QR claim pass opens after approval. There is nothing to send.',
          'Na-link na ang imong account. Gisusi sa Admin ang imong photo ID; maablihan ang QR claim pass human sa pag-aprobar. Wala kay ipadala.'), tone: 'info' as const };
      return { title: t('Account linked · verify your identity', 'Na-link ang account · i-verify ang identity'),
        body: status.identity === 'correction'
          ? t('Staff asked you to send your photo ID and selfie again.', 'Gipangayo sa staff nga ipadala pag-usab ang imong photo ID ug selfie.')
          : t('Send a photo ID and a selfie so the office can confirm this account is yours. Your QR claim pass needs it.',
            'Ipadala ang photo ID ug selfie aron makumpirma sa opisina nga imo kini nga account. Kinahanglan kini sa QR claim pass.'), tone: 'warning' as const };
  }
}

/** The person's program enrollments, as the office recorded them. */
export type EnrollmentSummary = { kind: 'none' } | { kind: 'some'; approved: ProgramEnrollment[]; reviewing: ProgramEnrollment[]; returned: ProgramEnrollment[]; closed: ProgramEnrollment[] };

export function enrollmentSummary(overview: BeneficiaryOverview | null | undefined): EnrollmentSummary {
  const enrollments = overview?.enrollments ?? [];
  if (!enrollments.length) return { kind: 'none' };
  return {
    kind: 'some',
    approved: enrollments.filter((item) => item.status === 'approved' || item.status === 'active'),
    reviewing: enrollments.filter((item) => item.status === 'pending' || item.status === 'for_validation'),
    returned: enrollments.filter((item) => item.status === 'needs_correction'),
    closed: enrollments.filter((item) => ['rejected', 'suspended', 'withdrawn', 'cancelled'].includes(item.status)),
  };
}

/**
 * The one action or label a program shows, from the enrollment the office saved (`EnrollmentStatus`) and whether the
 * program accepts applications. No state is invented: "Not eligible" does not exist on the server, missing documents do.
 */
export type ApplicationAction =
  | { kind: 'apply' } | { kind: 'submitting' } | { kind: 'resubmit' }
  | { kind: 'pending' } | { kind: 'review' } | { kind: 'approved' } | { kind: 'rejected' } | { kind: 'inactive' } | { kind: 'closed' };

export function applicationAction(enrollment: Pick<ProgramEnrollment, 'status'> | null | undefined, options: { open: boolean; submitting: boolean }): ApplicationAction {
  if (options.submitting) return { kind: 'submitting' };
  switch (enrollment?.status) {
    case 'pending': return { kind: 'pending' };
    case 'for_validation': return { kind: 'review' };
    case 'approved': case 'active': return { kind: 'approved' };
    case 'rejected': return { kind: 'rejected' };
    case 'suspended': case 'withdrawn': case 'cancelled': return { kind: 'inactive' };
    case 'needs_correction': return { kind: 'resubmit' };
    default: return options.open ? { kind: 'apply' } : { kind: 'closed' };
  }
}

export function applicationActionLabel(action: ApplicationAction, t: Translate) {
  return {
    apply: { label: t('Apply now', 'Pag-apply karon'), tone: 'info' as const },
    submitting: { label: t('Submitting application…', 'Gipadala ang aplikasyon…'), tone: 'info' as const },
    resubmit: { label: t('Correction requested', 'Gipangayo ang pagtul-id'), tone: 'warning' as const },
    pending: { label: t('Pending program review', 'Naghulat sa pagsusi sa programa'), tone: 'info' as const },
    review: { label: t('Program review in progress', 'Gisusi na ang aplikasyon'), tone: 'info' as const },
    approved: { label: t('Approved', 'Naaprobahan'), tone: 'success' as const },
    rejected: { label: t('Not approved', 'Wala naaprobahi'), tone: 'error' as const },
    inactive: { label: t('Enrollment not active', 'Dili aktibo ang enrollment'), tone: 'neutral' as const },
    closed: { label: t('Applications closed', 'Sirado na ang aplikasyon'), tone: 'neutral' as const },
  }[action.kind];
}
