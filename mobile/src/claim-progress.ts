import { IS_SHARED_BACKEND, type Beneficiary, type BeneficiaryOverview, type WalletOverview } from './api';
import { accountStatus, accountStatusText, type AccountStatus } from './account-state';
import type { TimelineStep } from './components';
import { formatClaimStatus, formatDate, formatDateTime, formatStatus, formatTimeSlot, type Translate } from './format';
import { identityGuide } from './status-guide';

/**
 * Claim progress derived only from saved records: the account, enrollment decisions,
 * the published schedule, and staff-recorded claims. Nothing is marked complete without a record.
 */
export function claimProgress(
  t: Translate,
  beneficiary: Beneficiary | null | undefined,
  overview: BeneficiaryOverview | null | undefined,
  wallet: WalletOverview | null | undefined,
  /** Where the account stands (office system); without it the link step reads the profile alone. */
  account?: AccountStatus,
): TimelineStep[] {
  const enrollments = overview?.enrollments ?? [];
  const approved = enrollments.find((item) => item.status === 'approved' || item.status === 'active');
  const blocked = enrollments.find((item) => ['rejected', 'suspended', 'withdrawn'].includes(item.status));
  const pending = enrollments.find((item) => !approved && !blocked && item.status);
  const schedule = overview?.nextSchedule;
  const current = wallet?.currentClaim;
  // The current claim defines this cycle; history only applies when no claim is in progress.
  // 'claimed' (shared backend) and 'completed' (standalone backend) both mean assistance was received.
  const isDone = (status: string) => status === 'claimed' || status === 'completed';
  // Without a current claim, a finished claim counts when no other event is scheduled, or when it is for the
  // scheduled event itself (the schedule shown can be older than the release that closed it).
  const claimed = current
    ? isDone(current.status) ? current : undefined
    : wallet?.claims?.find((claim) => isDone(claim.status) && (!schedule || claim.distributionId === schedule.distributionId));
  const inProgress = current && ['pending', 'verified'].includes(current.status);
  const registered = !!beneficiary || !!overview;
  // On the barangay office system nothing else can start until the office links the registration to its record.
  const status = account ?? accountStatus({ shared: IS_SHARED_BACKEND, beneficiary: beneficiary ?? null, linkRequest: null, statusError: false });
  const linkedNow = status.kind === 'linked';
  // The claim QR also needs identity approval from the System Administrator.
  const identity = status.kind === 'linked' ? status.identity : null;
  const identityDone = identity === 'approved';
  return [
    // Office system: the link and the identity approval are separate steps, with the same words as My Profile.
    ...(IS_SHARED_BACKEND && beneficiary ? [{
      label: linkedNow ? t('Account linked', 'Na-link ang account') : accountStatusText(status, t).title,
      caption: linkedNow ? t('Linked by your barangay office', 'Gi-link sa imong barangay office')
        : status.kind === 'correction' ? t('Read the staff note, correct it, and send it again', 'Basaha ang nota sa staff, tul-ira, ug ipadala pag-usab')
        : status.kind === 'recovery' ? t('Log in with the linked number, or ask your barangay office', 'Log in gamit ang naka-link nga numero, o pangutana sa barangay office')
        : status.kind === 'pending' ? t('Your barangay office is reviewing it', 'Gisusi kini sa imong barangay office')
        : status.kind === 'unavailable' ? t('Pull down to try again', 'I-drag paubos aron sulayan pag-usab')
        : t('Send your registration to your barangay office', 'Ipadala ang imong rehistro sa barangay office'),
      state: linkedNow ? 'done' : status.kind === 'correction' || status.kind === 'recovery' ? 'blocked' : 'current',
    } as TimelineStep, {
      label: linkedNow ? identityGuide(beneficiary.identityStatus, t).status : t('Verify your identity', 'I-verify ang imong identity'),
      caption: identityDone ? t('Your face matched your photo ID; no more selfies needed', 'Nagtugma ang imong nawong sa photo ID; wala nay laing selfie')
        : identity === 'review' ? t('Next step: Admin. Your Claim QR opens after approval.', 'Sunod nga lakang: Admin. Maablihan ang Claim QR human sa pag-aprobar.')
        : identity === 'correction' ? t('Send your photo ID and a live selfie again', 'Ipadala pag-usab ang photo ID ug live selfie')
        : linkedNow ? t('Send a photo ID and a live selfie; your Claim QR needs it', 'Ipadala ang photo ID ug live selfie; kinahanglan kini sa Claim QR')
        : t('After your account is linked', 'Human ma-link ang imong account'),
      state: identityDone ? 'done' : linkedNow ? 'current' : 'todo',
    } as TimelineStep] : [{
      label: t('Registered', 'Narehistro'),
      caption: registered ? t('Beneficiary account created', 'Nahimo ang beneficiary account') : t('Account not loaded', 'Wala ma-load ang account'),
      state: registered ? 'done' : 'current',
    } as TimelineStep]),
    {
      label: approved ? t('Enrollment approved', 'Naaprobahan ang enrollment')
        : blocked ? t('Enrollment not approved', 'Wala maaprobahi ang enrollment')
        : pending ? t('Enrollment under review', 'Gisusi ang enrollment')
        : overview ? t('Apply for a program', 'Pag-apply og programa') : t('Program status unavailable', 'Dili makita ang kahimtang sa programa'),
      caption: approved
        ? approved.program.name
        : blocked
          ? `${blocked.program.name} · ${formatStatus(blocked.status)}`
          : pending
            ? `${pending.program.name} · ${formatStatus(pending.status)}`
            : overview ? t('You are not currently enrolled in an assistance program.', 'Wala ka pa ma-enroll sa bisan unsang programa sa ayuda.') : undefined,
      state: approved || claimed ? 'done' : blocked ? 'blocked' : (pending || !enrollments.length) && linkedNow ? 'current' : 'todo',
    },
    {
      label: t('Scheduled', 'Naka-iskedyul'),
      caption: schedule
        ? `${formatDate(schedule.date)} · ${formatTimeSlot(schedule.slotStart, schedule.slotEnd)}`
        : current
          ? formatDate(current.date)
          : t('Waiting for a published schedule', 'Naghulat sa gipatik nga iskedyul'),
      state: schedule || current || claimed ? 'done' : approved ? 'current' : 'todo',
    },
    {
      label: t('Claimed', 'Na-claim'),
      caption: claimed
        ? claimed.claimedAt
          ? formatDateTime(claimed.claimedAt)
          : formatClaimStatus(claimed.status, t, claimed.deliveryMode)
        : inProgress
          ? formatClaimStatus(current!.status, t, current!.deliveryMode)
          : schedule && identityDone ? t('Follow the verification instructions for your pickup', 'Sunda ang mga instruksyon sa pag-verify para sa imong pickup')
            : t('Recorded by staff at the distribution', 'Irekord sa staff sa distribution'),
      state: claimed ? 'done' : inProgress || schedule ? 'current' : 'todo',
    },
  ];
}

/** The same steps, under the name Home uses. */
export const claimProgressSteps = claimProgress;
