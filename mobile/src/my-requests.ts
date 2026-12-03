import type { BurialReferralStatus } from './api';

/** "Mar 12, 2026": a date with the month name, never 03/12/2026, which reads differently around the world. */
export function requestDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-PH', { year: 'numeric', month: 'short', day: 'numeric',
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : 'Asia/Manila' }).format(date);
}

/**
 * A burial request is finished once its referral letter is issued or the office closed it (approved, not approved,
 * withdrawn). Only then can the person start another request; while one is being checked, prepared or corrected,
 * that request keeps its own next step.
 */
export function canRequestBurialAgain(referral: { status: BurialReferralStatus } | null | undefined): boolean {
  return referral?.status === 'ISSUED' || referral?.status === 'CLOSED';
}

export type BurialPrefill = { deceasedName: string; deathDate: string; relationship: string; purpose: string };

/** The details a new request copies from a finished one; documents are attached again. */
export function burialPrefill(details: Partial<Record<keyof BurialPrefill, unknown>> | null | undefined): BurialPrefill {
  const text = (value: unknown) => typeof value === 'string' ? value : '';
  const deathDate = text(details?.deathDate).slice(0, 10);
  return { deceasedName: text(details?.deceasedName), deathDate: /^\d{4}-\d{2}-\d{2}$/.test(deathDate) ? deathDate : '',
    relationship: text(details?.relationship), purpose: text(details?.purpose) };
}

/** Where a request goes on My requests: things the person must do first, then in progress, then finished. */
export type RequestGroup = 'action' | 'progress' | 'done';
export const REQUEST_GROUPS: RequestGroup[] = ['action', 'progress', 'done'];

export function burialGroup(intakeStatus: string, referral: { status: BurialReferralStatus } | null | undefined): RequestGroup {
  if (intakeStatus === 'CORRECTION') return 'action';
  return canRequestBurialAgain(referral) ? 'done' : 'progress';
}

const finishedEnrollment = ['approved', 'enrolled', 'active', 'rejected', 'denied', 'closed', 'completed', 'inactive', 'withdrawn', 'cancelled'];
export function programGroup({ missingDocuments, enrollmentStatus, closed }: { missingDocuments: boolean; enrollmentStatus?: string | null; closed?: boolean }): RequestGroup {
  if (missingDocuments) return 'action';
  if (closed || (enrollmentStatus && finishedEnrollment.includes(enrollmentStatus.toLowerCase()))) return 'done';
  return 'progress';
}
