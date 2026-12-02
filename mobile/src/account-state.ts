import type { Beneficiary, BeneficiaryOverview, Intake, ProgramEnrollment } from './api';

type Translate = (en: string, bs: string) => string;

// The office system words a recovery referral with one of these fixed notes (staff "Refer to account recovery").
const RECOVERY_NOTES = [
  'Contact the barangay office for account recovery.',
  'Contact the barangay office for assisted account recovery using your existing record.',
];
export const isRecoveryNote = (note: string | null | undefined) => !!note && RECOVERY_NOTES.includes(note);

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
  | { kind: 'recovery' }
  /** Linked to the beneficiary record. `identity` is the separate account-ownership check. */
  | { kind: 'linked'; identity: 'approved' | 'review' | 'correction' | 'required'; recordActive: boolean };

export function accountStatus(input: {
  shared: boolean;
  beneficiary: Beneficiary | null;
  linkRequest: Intake | null | undefined;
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
  if (statusError) return { kind: 'unavailable' };
  const correction = linkRequest?.kind === 'REGISTRATION' && linkRequest.status === 'CORRECTION' ? linkRequest.correction : null;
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
    case 'pending': return { title: t('Your request is under review', 'Gisusi pa ang imong request'),
      body: t('Your barangay office is checking your registration. You get a notice when it is done. There is nothing to send again.',
        'Gisusi sa imong barangay office ang imong rehistro. Makadawat ka og pahibalo inig human. Wala nay kinahanglan ipadala pag-usab.'), tone: 'info' as const };
    case 'correction': return { title: t('Your registration needs a correction', 'Kinahanglan tul-iron ang imong rehistro'),
      body: t('Read the staff note, correct it, and send it again.', 'Basaha ang nota sa staff, tul-ira, ug ipadala pag-usab.'), tone: 'warning' as const };
    case 'recovery': return { title: t('Your record is linked to another account', 'Naka-link ang imong rekord sa laing account'),
      body: t('Your beneficiary record is already linked to another mobile number. Log in with that number, or ask your barangay office for help.',
        'Naka-link na ang imong beneficiary record sa laing mobile number. Log in gamit kana nga numero, o pangayo og tabang sa imong barangay office.'), tone: 'warning' as const };
    case 'linked':
      if (!status.recordActive) return { title: t('Your beneficiary record is inactive', 'Dili aktibo ang imong beneficiary record'),
        body: t('Contact your barangay office about your record.', 'Kontaka ang imong barangay office bahin sa imong rekord.'), tone: 'warning' as const };
      if (status.identity === 'approved') return { title: t('Beneficiary account successfully linked', 'Malampuson nga na-link ang beneficiary account'),
        body: t('Your account is linked and your identity is verified.', 'Na-link ang imong account ug na-verify ang imong identity.'), tone: 'success' as const };
      if (status.identity === 'review') return { title: t('Account linked · identity under review', 'Na-link ang account · gisusi ang identity'),
        body: t('An administrator is checking your photo ID. Your QR claim pass opens after approval.', 'Gisusi sa administrator ang imong photo ID. Maablihan ang QR claim pass human sa pag-aprobar.'), tone: 'info' as const };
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
    case 'needs_correction': return options.open ? { kind: 'resubmit' } : { kind: 'closed' };
    default: return options.open ? { kind: 'apply' } : { kind: 'closed' };
  }
}

export function applicationActionLabel(action: ApplicationAction, t: Translate) {
  return {
    apply: { label: t('Apply now', 'Pag-apply karon'), tone: 'info' as const },
    submitting: { label: t('Submitting application…', 'Gipadala ang aplikasyon…'), tone: 'info' as const },
    resubmit: { label: t('Needs correction · resubmit', 'Kinahanglan tul-iron · ipadala pag-usab'), tone: 'warning' as const },
    pending: { label: t('Application pending', 'Naghulat ang aplikasyon'), tone: 'info' as const },
    review: { label: t('Under review', 'Gisusi'), tone: 'info' as const },
    approved: { label: t('Application approved', 'Naaprobahan ang aplikasyon'), tone: 'success' as const },
    rejected: { label: t('Application not approved', 'Wala maaprobahi ang aplikasyon'), tone: 'error' as const },
    inactive: { label: t('Enrollment not active', 'Dili aktibo ang enrollment'), tone: 'neutral' as const },
    closed: { label: t('Applications closed', 'Sirado na ang aplikasyon'), tone: 'neutral' as const },
  }[action.kind];
}
