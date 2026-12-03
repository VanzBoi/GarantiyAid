import type { BeneficiaryOverview, BiometricOverview, PickupAssignment, ProgramEnrollment, WalletOverview } from './api';
import type { AccountStatus } from './account-state';

type Translate = (en: string, bs: string) => string;
type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

/**
 * One step of the beneficiary's journey as a screen shows it: the saved status, who acts next, what happens next, and
 * at most one action. Every value comes from a server record; who acts is the role the team backend lets decide:
 * barangay staff link a registration, the System Administrator approves an identity, the barangay facilitator saves the
 * face profile, and DSWD staff (or the administrator) review a program application.
 */
export type StatusGuide = {
  status: string;
  tone: Tone;
  /** Who acts next: "You", or the office role that decides. */
  actor: string;
  /** Whether the next move is the beneficiary's own. */
  yourTurn: boolean;
  next: string;
  action?: { label: string; target: GuideTarget };
};

/** Where the one action leads; the screen maps it to a route. */
export type GuideTarget =
  | 'send-registration' | 'fix-registration' | 'recovery' | 'refresh' | 'verify-identity' | 'programs'
  | 'face-consent' | 'face-setup' | 'assistance'
  | { qr: string } | { pickup: string } | 'qr-pass';

const you = (t: Translate) => t('You', 'Ikaw');
const barangayStaff = (t: Translate) => t('Barangay staff', 'Staff sa barangay');
const admin = (t: Translate) => t('Admin', 'Admin');
const facilitator = (t: Translate) => t('Barangay facilitator', 'Facilitator sa barangay');
const dswd = (t: Translate) => t('DSWD staff', 'Staff sa DSWD');

// ───────────── Registration status ─────────────

export function registrationGuide(status: AccountStatus, t: Translate): StatusGuide | null {
  switch (status.kind) {
    case 'loading': case 'unavailable': return null;
    case 'not_linked': return {
      status: t('Not sent yet', 'Wala pa napadala'), tone: 'neutral', actor: you(t), yourTurn: true,
      next: t('Send your details, a photo ID and a live selfie to your barangay office.', 'Ipadala ang imong detalye, photo ID ug live selfie sa imong barangay office.'),
      action: { label: t('Send your registration', 'Ipadala ang imong rehistro'), target: 'send-registration' },
    };
    case 'pending': return {
      status: t('Waiting for barangay review', 'Naghulat sa pagsusi sa barangay'), tone: 'info', actor: barangayStaff(t), yourTurn: false,
      next: t('Staff are checking your registration against the barangay records. There is nothing to send. You get a notice when they decide.',
        'Gisusi sa staff ang imong rehistro batok sa rekord sa barangay. Wala kay ipadala. Makadawat ka og pahibalo inig desisyon nila.'),
      action: { label: t('Check status', 'Susiha ang status'), target: 'refresh' },
    };
    case 'correction': return {
      status: t('Correction requested', 'Gipangayo ang pagtul-id'), tone: 'warning', actor: you(t), yourTurn: true,
      next: t('Read the staff reason, correct what they marked, and send the same registration again.',
        'Basaha ang rason sa staff, tul-ira ang ilang gimarkahan, ug ipadala pag-usab ang mao ra nga rehistro.'),
      action: { label: t('Fix and resubmit', 'Tul-ira ug ipadala pag-usab'), target: 'fix-registration' },
    };
    case 'recovery': if (status.moved) return {
      status: t('Record moved to another number', 'Gibalhin ang rekord sa laing numero'), tone: 'warning', actor: barangayStaff(t), yourTurn: false,
      next: t('Your record now opens with another mobile number. If you did not ask for this, contact your barangay office with a valid ID.',
        'Ang imong rekord maablihan na sa laing mobile number. Kung wala ka mangayo niini, adto sa imong barangay office uban ang valid ID.'),
      action: { label: t('Account recovery', 'Pagbawi sa account'), target: 'recovery' },
    };
      return {
      status: t('Linked to another number', 'Naka-link sa laing numero'), tone: 'warning', actor: you(t), yourTurn: true,
      next: t('Your record already opens with another mobile number. Log in with that number, or ask your barangay office for help.',
        'Naka-link na ang imong rekord sa laing mobile number. Log in gamit kana nga numero, o pangayo og tabang sa imong barangay office.'),
      action: { label: t('Account recovery', 'Pagbawi sa account'), target: 'recovery' },
    };
    case 'linked': {
      const linked = t('Account linked', 'Na-link na ang account');
      if (!status.recordActive) return { status: linked, tone: 'warning', actor: barangayStaff(t), yourTurn: false,
        next: t('Your beneficiary record is not active. Contact your barangay office.', 'Dili aktibo ang imong beneficiary record. Kontaka ang imong barangay office.') };
      if (status.identity === 'approved') return { status: linked, tone: 'success', actor: you(t), yourTurn: true,
        next: t('Your identity is approved. Apply for programs and follow your pickups.', 'Naaprobahan ang imong identity. Pag-apply sa mga programa ug sunda ang imong mga pickup.'),
        action: { label: t('Open Programs', 'Ablihi ang Mga programa'), target: 'programs' } };
      if (status.identity === 'review') return { status: linked, tone: 'success', actor: admin(t), yourTurn: false,
        next: t('Your selfie matched your ID. The Admin is reviewing it before approving your identity.', 'Nagtugma ang imong selfie ug ID. Gisusi kini sa Admin sa dili pa aprobahan ang imong identity.'),
        action: { label: t('View identity status', 'Tan-awa ang status sa identity'), target: 'verify-identity' } };
      return { status: linked, tone: 'success', actor: you(t), yourTurn: true,
        next: t('Next, verify your identity: choose a photo ID and send a live selfie.', 'Sunod, i-verify ang imong identity: pagpili og photo ID ug ipadala ang live selfie.'),
        action: { label: t('Verify your identity', 'I-verify ang imong identity'), target: 'verify-identity' } };
    }
  }
}

// ───────────── Pickups and the QR step ─────────────

const FACE_REQUIRED = ['BIOMETRIC', 'QR_AND_BIOMETRIC'];
type ScheduleInfo = Pick<BeneficiaryOverview, 'nextSchedule' | 'nextQrSchedule'> | null | undefined;

/**
 * How staff verify the beneficiary at one pickup. Staff backends with the per-pickup field (proposal 5) say it on the
 * pickup; older ones only on the next schedules, so the pickup is matched to one of those by its schedule id. Null when
 * neither says.
 */
export function pickupRequirement(pickup: Pick<PickupAssignment, 'scheduleId' | 'verificationRequirement'>, overview: ScheduleInfo) {
  return pickup.verificationRequirement
    ?? [overview?.nextSchedule, overview?.nextQrSchedule].find((schedule) => schedule?.id === pickup.scheduleId)?.verificationRequirement
    ?? null;
}

/**
 * How staff check the beneficiary at one pickup, in plain words. `checksFace` is null when neither the pickup nor its
 * schedule says (older servers send the method only for the next schedule); the app then names only what it knows.
 */
export function pickupVerification(pickup: Pick<PickupAssignment, 'scheduleId' | 'verificationRequirement' | 'canShowQr'>, overview: ScheduleInfo, t: Translate) {
  switch (pickupRequirement(pickup, overview)) {
    case 'QR': return { label: t('QR code', 'QR code'), checksFace: false, usesQr: true };
    case 'QR_AND_BIOMETRIC': return { label: t('QR code + face check', 'QR code + pagsusi sa nawong'), checksFace: true, usesQr: true };
    case 'QR_OR_BIOMETRIC': return { label: t('QR code or face check', 'QR code o pagsusi sa nawong'), checksFace: false, usesQr: true };
    case 'BIOMETRIC': return { label: t('Face check', 'Pagsusi sa nawong'), checksFace: true, usesQr: false };
    case 'MANUAL': return { label: t('ID check by staff', 'Pagsusi sa ID sa staff'), checksFace: false, usesQr: false };
    default: return pickup.canShowQr
      ? { label: t('QR code', 'QR code'), checksFace: null, usesQr: true }
      : { label: t('Checked by staff at the venue', 'Susihon sa staff sa lugar'), checksFace: null, usesQr: false };
  }
}

/** True when any assigned pickup checks the face (with or without the QR pass). */
export function pickupNeedsFace(overview: ScheduleInfo, wallet?: Pick<WalletOverview, 'pickups'> | null) {
  const pickups = wallet?.pickups ?? [];
  if (pickups.some((pickup) => FACE_REQUIRED.includes(pickupRequirement(pickup, overview) ?? ''))) return true;
  return [overview?.nextSchedule, overview?.nextQrSchedule].some((schedule) => !!schedule && FACE_REQUIRED.includes(schedule.verificationRequirement ?? ''));
}

const when = (slotStart: string) => new Date(slotStart).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });
const where = (pickup: Pick<PickupAssignment, 'title' | 'slotStart' | 'location'>) => `${pickup.title} · ${when(pickup.slotStart)} · ${pickup.location}`;

/**
 * After the identity is approved: what to do for the pickup the office actually assigned. A QR step is offered only for
 * a pickup that uses the QR pass and is not verified yet; a face-only pickup leads to face setup; no pickup, no QR.
 */
export function pickupStep(input: { wallet: WalletOverview | null | undefined; overview: BeneficiaryOverview | null | undefined; faceSaved: boolean }, t: Translate): StatusGuide {
  const pickups = input.wallet?.pickups ?? [];
  const checksFace = (pickup: PickupAssignment) => FACE_REQUIRED.includes(pickupRequirement(pickup, input.overview) ?? '');
  const qr = pickups.find((pickup) => pickup.canShowQr);
  if (qr) {
    if (checksFace(qr) && !input.faceSaved) return {
      status: t('Face setup needed for your pickup', 'Kinahanglan ang face setup para sa imong pickup'), tone: 'warning', actor: you(t), yourTurn: true,
      next: t(`${where(qr)}. This pickup checks your QR and your face. Set up your face at the barangay before the pickup.`,
        `${where(qr)}. Kini nga pickup mosusi sa imong QR ug nawong. I-setup ang imong nawong sa barangay sa dili pa ang pickup.`),
      action: { label: t('Face setup for pickup', 'Face setup para sa pickup'), target: 'face-setup' },
    };
    return {
      status: t('Show your Claim QR at the pickup', 'Ipakita ang imong Claim QR sa pickup'), tone: 'success', actor: you(t), yourTurn: true,
      next: t(`${where(qr)}. Staff scan this QR at the venue.`, `${where(qr)}. I-scan sa staff kini nga QR sa lugar.`),
      action: { label: t('Show Claim QR', 'Ipakita ang Claim QR'), target: { qr: qr.distributionId } },
    };
  }
  const scheduled = pickups.find((pickup) => pickup.status === 'scheduled');
  if (scheduled) {
    const requirement = pickupRequirement(scheduled, input.overview);
    if (!requirement) return {
      status: t('Staff verify you at the pickup', 'I-verify ka sa staff sa pickup'), tone: 'info', actor: barangayStaff(t), yourTurn: false,
      next: t(`${where(scheduled)}. This pickup does not use a QR. Bring a valid ID; staff check you with the method this event uses.`,
        `${where(scheduled)}. Kini nga pickup dili mogamit og QR. Dad-a ang valid ID; susihon ka sa staff gamit ang paagi niini nga event.`),
      action: { label: t('View pickup', 'Tan-awa ang pickup'), target: { pickup: scheduled.scheduleId } },
    };
    if (checksFace(scheduled)) return input.faceSaved ? {
      status: t('Face check at your pickup', 'Face check sa imong pickup'), tone: 'success', actor: facilitator(t), yourTurn: false,
      next: t(`${where(scheduled)}. No QR is needed: staff match your saved face profile at the venue.`, `${where(scheduled)}. Walay QR nga kinahanglan: itugma sa staff ang imong natipig nga face profile sa lugar.`),
      action: { label: t('View pickup', 'Tan-awa ang pickup'), target: { pickup: scheduled.scheduleId } },
    } : {
      status: t('Face setup needed for your pickup', 'Kinahanglan ang face setup para sa imong pickup'), tone: 'warning', actor: you(t), yourTurn: true,
      next: t(`${where(scheduled)}. This pickup uses a face check instead of a QR. Set up your face at the barangay first.`,
        `${where(scheduled)}. Kini nga pickup naggamit og face check imbes QR. I-setup una ang imong nawong sa barangay.`),
      action: { label: t('Face setup for pickup', 'Face setup para sa pickup'), target: 'face-setup' },
    };
    return {
      status: t('Staff check your ID at the pickup', 'Susihon sa staff ang imong ID sa pickup'), tone: 'info', actor: barangayStaff(t), yourTurn: false,
      next: t(`${where(scheduled)}. This pickup does not use a QR. Bring a valid ID.`, `${where(scheduled)}. Kini nga pickup dili mogamit og QR. Dad-a ang valid ID.`),
      action: { label: t('View pickup', 'Tan-awa ang pickup'), target: { pickup: scheduled.scheduleId } },
    };
  }
  const underWay = pickups[0];
  if (underWay) return {
    status: t('Your pickup was already checked', 'Nasusi na ang imong pickup'), tone: 'success', actor: barangayStaff(t), yourTurn: false,
    next: t(`${where(underWay)}. Staff hand over your assistance at the counter.`, `${where(underWay)}. Ihatag sa staff ang imong ayuda sa counter.`),
    action: { label: t('View pickup', 'Tan-awa ang pickup'), target: { pickup: underWay.scheduleId } },
  };
  // Wallet-credited events have no physical pickup but still use the QR pass at their schedule.
  if (input.overview?.nextQrSchedule) return {
    status: t('Show your QR pass at your schedule', 'Ipakita ang imong QR pass sa imong iskedyul'), tone: 'success', actor: you(t), yourTurn: true,
    next: t(`${input.overview.nextQrSchedule.program.name} · ${when(input.overview.nextQrSchedule.slotStart)} · ${input.overview.nextQrSchedule.location}.`,
      `${input.overview.nextQrSchedule.program.name} · ${when(input.overview.nextQrSchedule.slotStart)} · ${input.overview.nextQrSchedule.location}.`),
    action: { label: t('Open my QR pass', 'Ablihi ang akong QR pass'), target: 'qr-pass' },
  };
  return {
    status: t('No pickup assigned yet', 'Wala pay pickup nga gi-assign'), tone: 'neutral', actor: barangayStaff(t), yourTurn: false,
    next: t('Your QR appears with your pickup once staff assign one. You get a notice when they do.', 'Mogawas ang imong QR uban sa imong pickup inig assign sa staff. Makadawat ka og pahibalo.'),
    action: { label: t('Open My Assistance', 'Ablihi ang Akong Ayuda'), target: 'assistance' },
  };
}

// ───────────── Verify your identity ─────────────

export function identityGuide(identityStatus: string | null | undefined, t: Translate): StatusGuide {
  switch (identityStatus) {
    case 'APPROVED': return {
      status: t('Identity verified', 'Verified na ang identity'), tone: 'success', actor: you(t), yourTurn: true,
      next: t('The office confirmed your identity with your photo ID when it linked your account. You do not need to send another selfie.',
        'Gikumpirma sa opisina ang imong identity gamit ang imong photo ID sa pag-link sa imong account. Dili na nimo kinahanglan mopadala og laing selfie.'),
    };
    case 'MATCHED': return {
      status: t('ID and selfie sent · Waiting for Admin approval', 'Napadala ang ID ug selfie · Naghulat sa pag-aprobar sa Admin'), tone: 'info', actor: admin(t), yourTurn: false,
      next: t('The Admin checks your photo ID and approves your identity. There is nothing to send. This screen updates when you open it.',
        'Susihon sa Admin ang imong photo ID ug aprobahan ang imong identity. Wala kay ipadala. Ma-update kini nga screen inig abli nimo.'),
      action: { label: t('Check status', 'Susiha ang status'), target: 'refresh' },
    };
    case 'CORRECTION': return {
      status: t('Send your selfie again', 'Ipadala pag-usab ang selfie'), tone: 'warning', actor: you(t), yourTurn: true,
      next: t('Read the reason below, choose a clear photo ID, and send a new live selfie.', 'Basaha ang rason sa ubos, pagpili og klaro nga photo ID, ug ipadala ang bag-ong live selfie.'),
    };
    default: return {
      status: t('Not verified yet', 'Wala pa ma-verify'), tone: 'warning', actor: you(t), yourTurn: true,
      next: t('Choose a photo ID and send a live selfie. Your QR claim pass opens after the Admin approves your identity.',
        'Pagpili og photo ID ug ipadala ang live selfie. Maablihan ang imong QR claim pass human aprobahan sa Admin ang imong identity.'),
    };
  }
}

// ───────────── Face setup for pickup ─────────────

/** A face profile staff can use: active consent and a real (not simulated), current-model enrollment. */
export function faceProfileSaved(data: BiometricOverview | null | undefined) {
  return !!data && data.consent?.status === 'active' && data.profile?.status === 'enrolled' && !data.profile.simulated && data.profile.processorCompatible;
}

/**
 * Face setup for pickup. `required` is true when an assigned pickup checks the face; face setup instructions appear only
 * then, or when staff need the beneficiary (a duplicate review or a withdrawn consent). A ready profile says so either way.
 */
export function faceSetupGuide(data: BiometricOverview | null | undefined, t: Translate, required = true): StatusGuide | null {
  if (!data) return null;
  // Staff backends with face_enrollment: after the Admin approved the identity, the beneficiary can register here.
  const selfEnroll = data.selfEnrollment?.available === true;
  if (faceProfileSaved(data)) return {
    status: t('Face setup complete', 'Kompleto na ang face setup'), tone: 'success', actor: t('Staff at your pickup', 'Staff sa imong pickup'), yourTurn: false,
    next: required ? t('Go to your scheduled pickup. Staff match your face there.', 'Adto sa imong naka-iskedyul nga pickup. Didto itugma sa staff ang imong nawong.')
      : t('Your current pickups do not check your face. It is ready if one does.', 'Ang imong mga pickup karon dili mosusi sa nawong. Andam na kini kung naay mosusi.'),
    action: { label: t('Open My Assistance', 'Ablihi ang Akong Ayuda'), target: 'assistance' },
  };
  const profile = data.profile;
  const notNeeded: StatusGuide = {
    status: t('Not needed right now', 'Dili kinahanglan karon'), tone: 'neutral', actor: barangayStaff(t), yourTurn: false,
    next: t('Your current pickups do not check your face. If a pickup needs it, or staff ask you, this screen tells you what to do.',
      'Ang imong mga pickup karon dili mosusi sa nawong. Kung naay pickup nga manginahanglan, o mangayo ang staff, isulti niini nga screen ang buhaton.'),
    action: { label: t('Open My Assistance', 'Ablihi ang Akong Ayuda'), target: 'assistance' },
  };
  // Staff are reviewing a possible duplicate: always say so, whatever the pickups need.
  if (profile && ['duplicate_blocked', 'pending_duplicate_review'].includes(profile.status)) return {
    status: profile.status === 'pending_duplicate_review' ? t('Pending review', 'Naghulat sa pagsusi') : t('Face setup on hold', 'Gihunong ang face setup'),
    tone: 'warning', actor: facilitator(t), yourTurn: false,
    next: t('Staff asked to review your face setup. Visit your barangay facilitator with a valid ID.', 'Gusto sa staff nga susihon ang imong face setup. Bisitaha ang barangay facilitator uban ang valid ID.'),
    action: { label: t('Check status', 'Susiha ang status'), target: 'refresh' },
  };
  if (selfEnroll && profile && ['expired', 'revoked', 'consent_required'].includes(profile.status)) return {
    status: t('Re-enroll required', 'Kinahanglan i-enroll pag-usab'), tone: required ? 'warning' : 'neutral', actor: you(t), yourTurn: true,
    next: required ? t('Take a new live selfie here, or visit your barangay facilitator.', 'Pagkuha og bag-ong live selfie dinhi, o adto sa barangay facilitator.')
      : t('Renew it here with a live selfie when you need it, or visit your barangay facilitator.', 'I-renew kini dinhi gamit ang live selfie kung kinahanglan, o adto sa barangay facilitator.'),
  };
  if (selfEnroll && !profile) return {
    status: t('Not enrolled', 'Wala pa ma-enroll'), tone: required ? 'warning' : 'neutral', actor: you(t), yourTurn: true,
    next: required ? t('Register it here with a live selfie, or visit your barangay facilitator.', 'Irehistro kini dinhi gamit ang live selfie, o adto sa barangay facilitator.')
      : t('Your current pickups do not check your face. You can register it here anytime with a live selfie.', 'Ang imong mga pickup karon dili mosusi sa nawong. Mahimo nimo kining irehistro dinhi bisan kanus-a gamit ang live selfie.'),
  };
  if (profile && ['expired', 'revoked'].includes(profile.status)) {
    const expired = profile.status === 'expired';
    const status = expired ? t('Face setup expired', 'Na-expire ang face setup') : t('Face consent withdrawn', 'Nabawi ang pagtugot sa nawong');
    return required ? {
      status, tone: 'warning', actor: facilitator(t), yourTurn: false,
      next: t('Visit your barangay facilitator with a valid ID to renew your face setup before the pickup.',
        'Bisitaha ang barangay facilitator uban ang valid ID aron ma-renew ang face setup sa dili pa ang pickup.'),
      action: { label: t('Check status', 'Susiha ang status'), target: 'refresh' },
    } : { ...notNeeded, status,
      next: t('Your current pickups do not check your face, so there is nothing to do now. Renew it only if a pickup needs it or staff ask you.',
        'Ang imong mga pickup karon dili mosusi sa nawong, busa wala kay buhaton karon. I-renew lang kung naay pickup nga manginahanglan o mangayo ang staff.') };
  }
  if (!required) return notNeeded;
  if (data.consent?.status !== 'active') return {
    status: t('Consent needed', 'Kinahanglan ang pagtugot'), tone: 'warning', actor: you(t), yourTurn: true,
    next: t('Read the face consent and agree. Then your barangay facilitator can capture your face.', 'Basaha ang pagtugot sa nawong ug uyoni. Unya makuha sa barangay facilitator ang imong nawong.'),
    action: { label: t('Review and agree', 'Basaha ug uyoni'), target: 'face-consent' },
  };
  if (profile?.status === 'enrolled') return {
    status: t('Face setup needs to be redone', 'Kinahanglan usbon ang face setup'), tone: 'warning', actor: facilitator(t), yourTurn: false,
    next: t('Your saved face uses an older or test setup. Visit your barangay so the facilitator can capture it again.', 'Ang natipig nga nawong naggamit og daan o test nga setup. Adto sa barangay aron makuha kini pag-usab sa facilitator.'),
    action: { label: t('Check status', 'Susiha ang status'), target: 'refresh' },
  };
  return {
    status: t('Visit your barangay for face setup', 'Adto sa barangay para sa face setup'), tone: 'info', actor: facilitator(t), yourTurn: false,
    next: t('Your identity selfie was only compared with your ID; it is not saved as your pickup face. Bring a valid ID: the facilitator captures your face in person, and this screen shows Face setup complete after.',
      'Ang imong identity selfie gikumpara lang sa imong ID; dili kini natipig isip nawong para sa pickup. Dad-a ang valid ID: kuhaon sa facilitator ang imong nawong sa personal, ug makita dinhi ang Kompleto na ang face setup human niini.'),
    action: { label: t('Check status', 'Susiha ang status'), target: 'refresh' },
  };
}

// ───────────── My applications ─────────────

/** One program application, by the enrollment status the office saved; `open` is whether the program takes applications now. */
export function applicationGuide(enrollment: Pick<ProgramEnrollment, 'status'>, open: boolean, t: Translate): StatusGuide {
  switch (enrollment.status) {
    case 'pending': return { status: t('Pending program review', 'Naghulat sa pagsusi sa programa'), tone: 'info', actor: dswd(t), yourTurn: false,
      next: t('DSWD staff review your application and documents. You get a notice when they decide.', 'Susihon sa DSWD staff ang imong aplikasyon ug dokumento. Makadawat ka og pahibalo inig desisyon nila.') };
    case 'for_validation': return { status: t('Program review in progress', 'Gisusi na ang aplikasyon'), tone: 'info', actor: dswd(t), yourTurn: false,
      next: t('DSWD staff are reviewing your application now.', 'Gisusi na karon sa DSWD staff ang imong aplikasyon.') };
    case 'needs_correction': return { status: t('Correction requested', 'Gipangayo ang pagtul-id'), tone: 'warning', actor: you(t), yourTurn: true,
      next: open ? t('Read the staff reason, send what is missing, then resubmit.', 'Basaha ang rason sa staff, ipadala ang kulang, unya ipadala pag-usab.')
        : t('Read the staff reason. You can resubmit when this program takes applications again.', 'Basaha ang rason sa staff. Makapadala ka pag-usab inig dawat na usab niini nga programa og aplikasyon.') };
    case 'approved': case 'active': return { status: t('Approved', 'Naaprobahan'), tone: 'success', actor: barangayStaff(t), yourTurn: false,
      next: t('Your pickup shows here when staff schedule it.', 'Makita dinhi ang imong pickup inig iskedyul sa staff.') };
    case 'rejected': return { status: t('Not approved', 'Wala naaprobahi'), tone: 'error', actor: barangayStaff(t), yourTurn: false,
      next: t('Read the staff reason. Ask your barangay office if you have questions.', 'Basaha ang rason sa staff. Pangutana sa imong barangay office kung naa kay pangutana.') };
    default: return { status: t('Not active', 'Dili aktibo'), tone: 'neutral', actor: barangayStaff(t), yourTurn: false,
      next: t('This enrollment is no longer active. Contact your barangay office about it.', 'Dili na aktibo kini nga enrollment. Kontaka ang imong barangay office bahin niini.') };
  }
}

/** The pickups the office assigned for one program, earliest first. */
export function programPickups(wallet: WalletOverview | null | undefined, programId: string) {
  return (wallet?.pickups ?? []).filter((pickup) => pickup.program.id === programId);
}
export const pickupSummary = where;
