import type { BurialReferralOutcome, BurialReferralStatus } from './api';
import type { Translate } from './format';

export type BurialStep = { label: string; tone: 'info' | 'warning' | 'success' | 'error' | 'neutral'; next: string };

/**
 * Where a burial referral is, in the applicant's words. A referral is a letter from the barangay or DSWD to the
 * receiving office; only that office's recorded answer (CLOSED + APPROVED_BY_OFFICE) is an approval.
 * Staff-to-staff returns (NEEDS_CORRECTION) are the office's own work, so they read as "being checked".
 */
export function burialReferralStep(
  referral: { status: BurialReferralStatus; outcome?: BurialReferralOutcome; receivingOffice?: string } | null | undefined,
  t: Translate,
): BurialStep {
  const office = referral?.receivingOffice?.trim();
  switch (referral?.status) {
    case 'READY': return {
      label: t('Letter prepared · Waiting for signature', 'Andam na ang sulat · Naghulat sa pirma'), tone: 'info',
      next: t('DSWD reviewed your documents and prepared the referral letter. The office signs it next; you will get a notice when it is issued.',
        'Gisusi sa DSWD ang imong mga dokumento ug giandam ang referral letter. Pirmahan kini sa opisina; makadawat ka og pahibalo inig isyu.'),
    };
    case 'ISSUED': return {
      label: t('Referral letter issued', 'Na-isyu na ang referral letter'), tone: 'success',
      next: office
        ? t(`Download the applicant copy below. Bring it with a valid ID to ${office}. They can check it with its QR code.`,
          `I-download ang applicant copy sa ubos. Dad-a kini uban ang valid ID ngadto sa ${office}. Masusi nila kini gamit ang QR code.`)
        : t('Download the applicant copy below. Bring it with a valid ID to the receiving office. They can check it with its QR code.',
          'I-download ang applicant copy sa ubos. Dad-a kini uban ang valid ID ngadto sa opisina nga modawat. Masusi nila kini gamit ang QR code.'),
    };
    case 'CLOSED':
      if (referral.outcome === 'APPROVED_BY_OFFICE') return {
        label: t('Approved by the receiving office', 'Naaprobahan sa opisina nga nidawat'), tone: 'success',
        next: t('The receiving office approved your request. Keep your applicant copy for your records.',
          'Gi-aprobahan sa opisina nga nidawat ang imong request. Tipigi ang imong applicant copy.'),
      };
      if (referral.outcome === 'DECLINED_BY_OFFICE') return {
        label: t('Not approved by the receiving office', 'Wala naaprobahi sa opisina nga nidawat'), tone: 'error',
        next: t('The receiving office did not approve this request. Ask your barangay office about other help you can get.',
          'Wala gi-aprobahan sa opisina nga nidawat kini nga request. Pangutana sa imong barangay office bahin sa ubang tabang.'),
      };
      if (referral.outcome === 'WITHDRAWN') return {
        label: t('Withdrawn', 'Gi-withdraw'), tone: 'neutral',
        next: t('This referral was withdrawn. Contact your barangay office if you did not expect this.',
          'Gi-withdraw kini nga referral. Kontaka ang imong barangay office kung wala nimo kini gilauman.'),
      };
      return {
        label: t('Response recorded', 'Natala na ang tubag'), tone: 'neutral',
        next: t('The office recorded the answer to this referral. Ask your barangay office for the details.',
          'Natala na sa opisina ang tubag niini nga referral. Pangutana sa imong barangay office para sa detalye.'),
      };
    case 'DRAFT': case 'IN_REVIEW': case 'NEEDS_CORRECTION': return {
      label: t('Accepted · Documents being checked', 'Gidawat · Gisusi ang mga dokumento'), tone: 'info',
      next: t('Your barangay accepted the request and filed a referral. DSWD checks the documents next. This is not yet an approval of assistance.',
        'Gidawat sa imong barangay ang request ug nag-file og referral. Susihon sa DSWD ang mga dokumento. Dili pa kini pag-aprobar sa tabang.'),
    };
    default: return {
      label: t('Accepted by barangay', 'Gidawat sa barangay'), tone: 'info',
      next: t('Your barangay accepted the request and filed it as a burial assistance referral. This is not yet an approval of assistance.',
        'Gidawat sa imong barangay ang request ug gi-file isip burial assistance referral. Dili pa kini pag-aprobar sa tabang.'),
    };
  }
}
